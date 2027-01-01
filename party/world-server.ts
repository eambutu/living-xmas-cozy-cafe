import { Server, getServerByName, type ConnectionContext, type WSMessage } from "partyserver";
import {
  createDispatcher,
  heartbeat,
  withinFrameLimit,
  type WorldConnection,
  type WorldContext,
  type WorldState,
} from "./dispatch";
import { createDirectoryHandler } from "./handlers/world/directory";
import { createDmHandler } from "./handlers/world/dm";
import { createFollowHandler } from "./handlers/world/follow";
import {
  STORAGE_MODERATION_SALT_KEY,
  createModerationHandler,
  extractClientIp,
  generateIpSalt,
  hashClientIp,
} from "./handlers/world/moderation";
import { createShoulderTapHandler } from "./handlers/world/shoulder-tap";
import { readModerationSecret } from "./moderation-token";
import { KICKED_CLOSE_CODE, KICKED_CLOSE_REASON } from "./protocol/moderation";
import type { WorldEvent, WorldGuest, WorldRequest } from "./protocol/world";
import type { Env } from "./room";
import {
  STORAGE_VISITOR_KEY,
  admitVisitor,
  generateVisitorKey,
  type VisitorIdentity,
} from "./visitor-identity";

const MAX_WORLD_FRAME_BYTES = 4096;

export class WorldServer extends Server<Env> {
  static options = { hibernate: true };

  private guests = new Map<string, WorldGuest>();
  private sockets = new Map<string, WorldConnection>();
  private alarmAt?: number;
  private ipSalt?: string;
  private visitorKey?: string;
  private directory = createDirectoryHandler();
  private moderation = createModerationHandler();
  private dispatcher = createDispatcher([
    this.directory,
    createDmHandler(),
    createFollowHandler(),
    createShoulderTapHandler(),
    this.moderation,
  ]);

  private _worldContext?: WorldContext;

  private async getIpSalt(): Promise<string> {
    if (this.ipSalt) return this.ipSalt;
    const stored = await this.ctx.storage.get<string>(STORAGE_MODERATION_SALT_KEY);
    if (typeof stored === "string" && stored.length >= 16) {
      this.ipSalt = stored;
      return stored;
    }
    const created = generateIpSalt();
    this.ipSalt = created;
    await this.ctx.storage.put(STORAGE_MODERATION_SALT_KEY, created);
    return created;
  }

  private async getVisitorKey(): Promise<string> {
    if (this.visitorKey) return this.visitorKey;
    const stored = await this.ctx.storage.get<string>(STORAGE_VISITOR_KEY);
    if (typeof stored === "string" && stored.length >= 32) {
      this.visitorKey = stored;
      return stored;
    }
    const created = generateVisitorKey();
    this.visitorKey = created;
    await this.ctx.storage.put(STORAGE_VISITOR_KEY, created);
    return created;
  }

  private syncAlarms() {
    let next = Infinity;
    for (const handler of this.dispatcher.handlers) {
      const at = handler.nextAlarmAt?.();
      if (at !== undefined && at < next) next = at;
    }
    if (next === (this.alarmAt ?? Infinity)) return;
    this.alarmAt = Number.isFinite(next) ? next : undefined;
    if (this.alarmAt) void this.ctx.storage.setAlarm(this.alarmAt);
    else void this.ctx.storage.deleteAlarm();
  }

  private getWorldContext(): WorldContext {
    if (!this._worldContext) {
      this._worldContext = {
        guests: this.guests,
        sockets: this.sockets,
        storage: this.ctx.storage,
        getConnections: () => this.getConnections<WorldState>(),
        send: (socket, event) => {
          if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(event));
        },
        publish: (event) => this.publish(event),
        getRoomProfile: async (roomSlug, playerId, token) => {
          const room = await getServerByName(this.env.CozyRoomServer, roomSlug);
          return room.worldProfile(playerId, token);
        },
        onGuestJoined: (id, socket) => {
          const ctx = this.getWorldContext();
          for (const handler of this.dispatcher.handlers) {
            handler.onGuestJoined?.(ctx, id, socket);
          }
        },
        onGuestUpdated: (id, socket) => {
          const ctx = this.getWorldContext();
          for (const handler of this.dispatcher.handlers) {
            handler.onGuestUpdated?.(ctx, id, socket);
          }
        },
        removeGuest: (socket) => this.removeGuest(socket),
        syncAlarms: () => this.syncAlarms(),
        moderationSecret: () => readModerationSecret(this.env),
        isKicked: (visitorId, ipHash) => this.moderation.isKicked(visitorId, ipHash),
        kickRoomPlayer: async (roomSlug, playerId, token) => {
          const room = await getServerByName(this.env.CozyRoomServer, roomSlug);
          await room.kickPlayer(playerId, token);
        },
      };
    }
    return this._worldContext;
  }

  private publish(event: Extract<WorldEvent, { type: "present" | "left" }>) {
    const data = JSON.stringify(event);
    for (const socket of this.sockets.values()) {
      if (socket.readyState === WebSocket.OPEN) socket.send(data);
    }
  }

  async onStart() {
    this.ctx.setWebSocketAutoResponse(heartbeat());
    this.alarmAt = (await this.ctx.storage.getAlarm()) ?? undefined;
    await this.getIpSalt();
    const ctx = this.getWorldContext();
    for (const socket of this.getConnections<WorldState>()) {
      const state = socket.state;
      // Unverified and in-flight tickets never become directory entries.
      if (!state?.token || !state.guest) continue;
      this.guests.set(state.id, state.guest);
      this.sockets.set(state.id, socket);
      for (const handler of this.dispatcher.handlers) {
        handler.onRestore?.(ctx, socket, state);
      }
    }
    for (const handler of this.dispatcher.handlers) {
      await handler.onStart?.(ctx);
    }
    this.syncAlarms();
  }

  async onConnect(socket: WorldConnection, ctx: ConnectionContext) {
    const salt = await this.getIpSalt();
    const rawIp = extractClientIp(ctx.request);
    const hasClientIp = rawIp !== null;
    const ipHash = await hashClientIp(rawIp, salt);
    if (hasClientIp && this.moderation.isKicked(undefined, ipHash)) {
      socket.close(KICKED_CLOSE_CODE, KICKED_CLOSE_REASON);
      return;
    }
    const existing = socket.state;
    socket.setState({
      ...(existing ?? { id: crypto.randomUUID(), revision: 0, nextSync: 0 }),
      id: existing?.id || crypto.randomUUID(),
      connectedAt: existing?.connectedAt ?? Date.now(),
      ipHash,
      hasClientIp,
    });
  }

  private removeGuest(socket: WorldConnection) {
    const id = socket.state?.id;
    if (!id) return;
    // The hibernating iterator omits the closing socket on a cold close.
    const state = socket.state;
    if (!this.sockets.delete(id) && !state?.guest) return;
    socket.setState(null);
    const ctx = this.getWorldContext();
    for (const handler of this.dispatcher.handlers) {
      handler.onGuestRemoved?.(ctx, id, state ?? null);
    }
    this.guests.delete(id);
    this.publish({ type: "left", id });
  }

  onClose(socket: WorldConnection) {
    const deadline = socket.state?.closeAt;
    this.removeGuest(socket);
    if (deadline) return this.directory.expireSwitches(this.getWorldContext());
  }

  onError(socket: WorldConnection) {
    this.onClose(socket);
  }

  async onAlarm() {
    this.alarmAt = undefined;
    const ctx = this.getWorldContext();
    const now = Date.now();
    for (const handler of this.dispatcher.handlers) {
      await handler.onAlarm?.(ctx, now);
    }
    this.syncAlarms();
  }

  roomClosed(token: string, switching: boolean) {
    return this.directory.roomClosed(this.getWorldContext(), token, switching);
  }

  async hashClientIpForRoom(clientIp: string): Promise<{ ipHash: string; kicked: boolean }> {
    const ipHash = await hashClientIp(clientIp, await this.getIpSalt());
    return { ipHash, kicked: this.moderation.isKicked(undefined, ipHash) };
  }

  async admitVisitor(visitorId: unknown, visitorToken: unknown): Promise<VisitorIdentity> {
    return admitVisitor(visitorId, visitorToken, await this.getVisitorKey());
  }

  isVisitorKicked(visitorId?: string, ipHash?: string): boolean {
    return this.moderation.isKicked(visitorId, ipHash);
  }

  onMessage(socket: WorldConnection, raw: WSMessage) {
    if (!withinFrameLimit(raw, MAX_WORLD_FRAME_BYTES)) return;
    let request: WorldRequest;
    try {
      request = JSON.parse(raw) as WorldRequest;
    } catch {
      return;
    }
    if (!request || typeof request.type !== "string") return;
    const handler = this.dispatcher.get(request.type);
    if (!handler) return;
    if (!handler.allowUnauthenticated) {
      const senderId = socket.state?.id;
      if (!senderId || this.sockets.get(senderId) !== socket) return;
    }
    return handler.handle(this.getWorldContext(), socket, request);
  }
}

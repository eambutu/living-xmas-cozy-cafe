import {
  Server,
  getServerByName,
  routePartykitRequest,
  type Connection,
  type ConnectionContext,
  type WSMessage,
} from "partyserver";
import {
  createRoomTraffic,
  heartbeat,
  withinFrameLimit,
  type RoomConnection,
  type RoomContext,
  type RoomState,
  type WelcomeDraft,
} from "./dispatch";
import { createRoomDispatcher } from "./handlers";
import { extractClientIp } from "./handlers/world/moderation";
import type { KillSwitchEnv } from "./kill-switch";
import {
  CHAT_HEARING_RADIUS,
  CONNECTION_TIMEOUT_CODE,
  CONNECTION_TIMEOUT_MS,
  KICKED_CLOSE_CODE,
  KICKED_CLOSE_REASON,
  ROOM_SWITCH_CODE,
} from "./protocol";
import type { ClientMessage, PlayerState, ServerMessage } from "./protocol";
import { KEY_RE, KNOWN_ROOMS, loadRoomState } from "./storage";
import { WorldServer } from "./world-server";

export { WorldServer };

const MAX_ROOM_FRAME_BYTES = 16 * 1024;

export interface Env extends KillSwitchEnv {
  CozyRoomServer: DurableObjectNamespace<CozyRoomServer>;
  WorldServer: DurableObjectNamespace<WorldServer>;
  CONNECTION_TIMEOUT_MS?: string;
  MODERATION_SECRET?: string;
  SESSION_SECRET?: string;
}

export class CozyRoomServer extends Server<Env> {
  static options = { hibernate: true };

  private players = new Map<string, PlayerState>();
  private lastSeen = new Map<string, number>();
  private connectionTokens = new Map<string, string>();
  private messageQueue = new Map<string, Promise<void>>();
  private nextSweepAt = 0;
  private roomState = new Map<string, Record<string, unknown>>();
  private alarmAt?: number;
  private _roomContext?: RoomContext;
  private dispatcher = createRoomDispatcher();
  private traffic = createRoomTraffic(this.players, (msg, exclude) =>
    this.broadcastMessage(msg, exclude),
  );

  private getRoomContext(): RoomContext {
    if (!this._roomContext) {
      this._roomContext = {
        roomName: this.name,
        players: this.players,
        roomState: this.roomState,
        send: (conn, msg) => conn.send(JSON.stringify(msg)),
        sendTo: (id, msg) => {
          const target = this.getConnection<RoomState>(id);
          if (target && target.readyState === WebSocket.OPEN) {
            target.send(JSON.stringify(msg));
          }
        },
        broadcast: (msg, exclude) => this.broadcastMessage(msg, exclude),
        checkpoint: (id) => this.checkpoint(id),
        announceProfile: (conn) => this.announceProfile(conn),
        takeCooldown: (key, ms, now) => this.traffic.takeCooldown(key, ms, now),
        clearCooldown: (key) => this.traffic.clearCooldown(key),
        checkEventRateLimit: (connId, wick) => this.traffic.checkEventRateLimit(connId, wick),
        consumeRateLimitOverflow: (connId) => this.traffic.consumeRateLimitOverflow(connId),
        relayPlayer: (connId, echo) => this.traffic.relayPlayer(connId, echo),
        flushPlayer: (connId, echo) => this.traffic.flushPlayer(connId, echo),
        clearPendingRelay: (connId, bumpNextRelay) =>
          this.traffic.clearPendingRelay(connId, bumpNextRelay),
        hasPendingRelay: (connId) => this.traffic.hasPendingRelay(connId),
        syncAlarms: () => this.syncAlarms(),
        scheduleAlarm: (atMs) => this.ctx.storage.setAlarm(atMs),
        storage: this.ctx.storage,
        killSwitch: this.env,
        notifyWorldClosed: (token, switching) => {
          void getServerByName(this.env.WorldServer, "lobby").then((world) =>
            world.roomClosed(token, switching),
          );
        },
        isKicked: async (visitorId, conn) => {
          const world = await getServerByName(this.env.WorldServer, "lobby");
          return world.isVisitorKicked(visitorId, conn?.state?.ipHash);
        },
        admitVisitor: async (visitorId, visitorToken) => {
          const world = await getServerByName(this.env.WorldServer, "lobby");
          return world.admitVisitor(visitorId, visitorToken);
        },
      };
    }
    return this._roomContext;
  }

  // PartyServer serializes state at setState, not when a nested player mutates.
  private checkpoint(id: string) {
    const conn = this.getConnection<RoomState>(id);
    if (!conn || conn.readyState !== WebSocket.OPEN) return;
    const draft: RoomState = {
      token: this.connectionTokens.get(id),
      seen: this.lastSeen.get(id) ?? Date.now(),
      ipHash: conn.state?.ipHash,
      player: this.players.get(id),
    };
    const ctx = this.getRoomContext();
    for (const handler of this.dispatcher.handlers) handler.onCheckpoint?.(ctx, id, draft);
    conn.setState(draft);
  }

  private restore(conn: RoomConnection) {
    const state = conn.state;
    if (!state) return;
    this.lastSeen.set(conn.id, state.seen);
    if (!state.player || !state.token) return;
    const [x, y, z] = state.player.position;
    this.players.set(conn.id, { ...state.player, position: [x, y, z] });
    this.connectionTokens.set(conn.id, state.token);
    const ctx = this.getRoomContext();
    for (const handler of this.dispatcher.handlers) handler.onRestore?.(ctx, conn, state);
  }

  private broadcastMessage(msg: ServerMessage, exclude?: string[]) {
    if (msg.type === "player_updated" || msg.type === "player_joined") this.checkpoint(msg.player.id);
    if (msg.type === "look") this.checkpoint(msg.id);
    if (msg.type === "chat" || msg.type === "chat_reaction") {
      const encoded = JSON.stringify(msg);
      const excluded = exclude ? new Set(exclude) : undefined;
      for (const [id, player] of this.players.entries()) {
        if (excluded?.has(id)) continue;
        if (msg.type === "chat") {
          const { senderId, mentionedIds, position } = msg.message;
          if (senderId !== id && !mentionedIds?.includes(id)) {
            const dx = player.position[0] - position[0];
            const dy = player.position[1] - position[1];
            const dz = player.position[2] - position[2];
            if (Math.hypot(dx, dy, dz) > CHAT_HEARING_RADIUS) continue;
          }
        }
        const target = this.getConnection<RoomState>(id);
        if (target && target.readyState === WebSocket.OPEN) {
          target.send(encoded);
        }
      }
      return;
    }
    this.broadcast(JSON.stringify(msg), exclude);
  }

  private announceProfile(conn: RoomConnection) {
    const token = conn.state?.token ?? crypto.randomUUID();
    this.connectionTokens.set(conn.id, token);
    conn.send(JSON.stringify({ type: "presence", roomSlug: this.name, playerId: conn.id, token }));
  }

  private get connectionTimeoutMs(): number {
    const configured = Number(this.env.CONNECTION_TIMEOUT_MS);
    return Number.isFinite(configured) && configured > 0 ? configured : CONNECTION_TIMEOUT_MS;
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

  private async finishDueActions() {
    const ctx = this.getRoomContext();
    const now = Date.now();
    for (const handler of this.dispatcher.handlers) await handler.onAlarm?.(ctx, now);
    this.syncAlarms();
  }

  // A quiet room needs no periodic wake. Reap silent peers on the next
  // real activity, accounting for pings handled entirely by the runtime.
  private sweep(now: number) {
    if (now < this.nextSweepAt) return;
    const timeout = this.connectionTimeoutMs;
    this.nextSweepAt = now + timeout;
    for (const [id, last] of this.lastSeen) {
      const conn = this.getConnection<RoomState>(id);
      if (!conn || conn.readyState !== WebSocket.OPEN) continue;
      const ping = this.ctx.getWebSocketAutoResponseTimestamp(conn)?.getTime() ?? 0;
      const expiry = Math.max(last, ping) + timeout;
      if (expiry > now) {
        this.nextSweepAt = Math.min(this.nextSweepAt, expiry);
        continue;
      }
      const pending = this.cleanupConnection(id, CONNECTION_TIMEOUT_CODE);
      if (pending) this.ctx.waitUntil(pending);
      conn.setState(null);
      conn.close(CONNECTION_TIMEOUT_CODE, "Connection timed out");
    }
  }

  private cleanupConnection(id: string, code: number) {
    this.lastSeen.delete(id);
    this.messageQueue.delete(id);
    const ctx = this.getRoomContext();
    for (const handler of this.dispatcher.handlers) handler.onClose?.(ctx, id, code);
    if (this.players.delete(id)) this.broadcastMessage({ type: "player_left", id });
    this.traffic.cleanup(id);
    const token = this.connectionTokens.get(id);
    this.connectionTokens.delete(id);
    if (token) {
      return getServerByName(this.env.WorldServer, "lobby").then((world) =>
        world.roomClosed(token, code === ROOM_SWITCH_CODE),
      );
    }
  }

  getConnectionTags(conn: Connection) {
    this.sweep(Date.now());
    if (this.getConnection(conn.id)) throw new Error("Room connection already in use");
    return [];
  }

  worldProfile(playerId: string, token: string) {
    this.sweep(Date.now());
    const connection = this.getConnection<{ token: string }>(playerId);
    const player = this.players.get(playerId);
    if (!player || connection?.readyState !== WebSocket.OPEN || connection.state?.token !== token) {
      return null;
    }
    const { visitorId, name, avatarId, color, hatColor } = player;
    return { ...(visitorId ? { visitorId } : {}), name, avatarId, color, hatColor, away: !!player.away };
  }

  kickPlayer(playerId: string, token?: string) {
    const conn = this.getConnection<RoomState>(playerId);
    if (!conn) return;
    if (token !== undefined && conn.state?.token !== token) return;
    const pending = this.cleanupConnection(playerId, KICKED_CLOSE_CODE);
    if (pending) this.ctx.waitUntil(pending);
    conn.setState(null);
    conn.close(KICKED_CLOSE_CODE, KICKED_CLOSE_REASON);
  }

  async onStart(): Promise<void> {
    this.ctx.setWebSocketAutoResponse(heartbeat());
    this.alarmAt = (await this.ctx.storage.getAlarm()) ?? undefined;
    const loaded = await loadRoomState(this.ctx.storage, this.name);
    this.roomState.clear();
    for (const [ns, data] of loaded) this.roomState.set(ns, data);
    const ctx = this.getRoomContext();
    for (const handler of this.dispatcher.handlers) await handler.onStart?.(ctx);
    for (const conn of this.getConnections<RoomState>()) this.restore(conn);
    await this.finishDueActions();
  }

  async onConnect(conn: RoomConnection, connCtx: ConnectionContext) {
    const now = Date.now();
    const rawIp = extractClientIp(connCtx.request);
    let ipHash: string | undefined;
    if (rawIp) {
      const world = await getServerByName(this.env.WorldServer, "lobby");
      const checked = await world.hashClientIpForRoom(rawIp);
      if (conn.readyState !== WebSocket.OPEN) return;
      if (checked.kicked) {
        conn.close(KICKED_CLOSE_CODE, KICKED_CLOSE_REASON);
        return;
      }
      ipHash = checked.ipHash;
    }
    conn.setState({ seen: now, ipHash });
    this.lastSeen.set(conn.id, now);
    const playersObj: Record<string, PlayerState> = {};
    for (const [id, p] of this.players.entries()) playersObj[id] = p;
    const roomStateObj: Record<string, Record<string, unknown>> = {};
    for (const [ns, data] of this.roomState.entries()) roomStateObj[ns] = data;
    const welcome: WelcomeDraft = {
      type: "welcome",
      selfId: conn.id,
      players: playersObj,
      recentChat: [],
      roomState: roomStateObj,
      serverTime: Date.now(),
    };
    const ctx = this.getRoomContext();
    for (const handler of this.dispatcher.handlers) handler.onWelcome?.(ctx, conn, welcome);
    conn.send(JSON.stringify(welcome));
  }

  onClose(conn: RoomConnection, code: number) {
    if (!conn.state) return;
    if (!this.lastSeen.has(conn.id)) this.restore(conn);
    conn.setState(null);
    return this.cleanupConnection(conn.id, code);
  }

  onError(conn: RoomConnection) {
    return this.onClose(conn, 1006);
  }

  async onAlarm() {
    this.alarmAt = undefined;
    await this.finishDueActions();
  }

  onMessage(sender: RoomConnection, raw: WSMessage) {
    const id = sender.id;
    const prev = this.messageQueue.get(id) ?? Promise.resolve();
    const next = prev.then(() => this.handleMessage(sender, raw));
    const settled = next.catch(() => {}).finally(() => {
      if (this.messageQueue.get(id) === settled) this.messageQueue.delete(id);
    });
    this.messageQueue.set(id, settled);
    return next;
  }

  private async handleMessage(sender: RoomConnection, raw: WSMessage) {
    if (sender.readyState !== WebSocket.OPEN) return;
    if (!withinFrameLimit(raw, MAX_ROOM_FRAME_BYTES)) {
      sender.send(JSON.stringify({ type: "error", code: "INVALID_JSON", message: "Malformed message" }));
      return;
    }
    let msg: ClientMessage;
    try {
      msg = JSON.parse(raw) as ClientMessage;
    } catch {
      sender.send(JSON.stringify({ type: "error", code: "INVALID_JSON", message: "Malformed message" }));
      return;
    }
    if (!msg || typeof msg.type !== "string" || !sender.state) return;
    const now = Date.now();
    this.lastSeen.set(sender.id, now);
    this.sweep(now);
    if (now - sender.state.seen >= Math.min(1000, this.connectionTimeoutMs / 4)) {
      this.checkpoint(sender.id);
    }
    await this.dispatcher.dispatch(this.getRoomContext(), sender, msg);
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    // PartyServer stores the URI, id and id tag alongside our state in 2 KiB.
    const url = new URL(request.url);
    const id = url.searchParams.get("_pk");
    if (request.url.length > 320 || (id && !KEY_RE.test(id))) {
      return new Response("Invalid connection", { status: 400 });
    }
    const path = url.pathname;
    const room = /^\/parties\/cozy-room-server\/([^/]+)\/?$/.exec(path);
    if (path !== "/parties/world-server/lobby" && (!room || !KNOWN_ROOMS.has(room[1]))) {
      return new Response("Unknown room", { status: 404 });
    }
    return (await routePartykitRequest(request, env)) || new Response("Not found", { status: 404 });
  },
} satisfies ExportedHandler<Env>;

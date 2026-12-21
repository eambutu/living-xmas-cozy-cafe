import {
  beginHandoff, handoffSlot, initialSettings, isMenuItem, leaveOrder, prepareActivity, prepTime, readyOrder,
  requestOrder, sharedCounter, transfer,
} from "./servings";
import { atWorkstation, baristaOnDuty, changeBarista, type BaristaClaim } from "./barista";
import { newStride, stride, type Stride } from "./movement";
import {
  Server,
  routePartykitRequest,
  type Connection,
  type WSMessage,
} from "partyserver";
import { resolveMentions } from "./mentions";
import { isStickerId } from "./stickers";
import {
  CONNECTION_TIMEOUT_CODE,
  CONNECTION_TIMEOUT_MS,
  isConsoleCommand,
  PROP_COOLDOWN_MS,
  ROOM_JOIN_TIMEOUT_MS,
  ROOM_SWITCH_CODE,
  TAP_COOLDOWN_MS,
} from "./protocol";
import type {
  ClientMessage,
  HeadLook,
  MessageBody,
  Order,
  PlayerState,
  ServerMessage,
  SpatialChatMessage,
  Vec3,
  WorldEvent,
  WorldGuest,
  WorldRequest,
  WorldTicket,
} from "./protocol";
import { guestName, headLook, isActivity, JOIN_COOLDOWN_MS, LOOK_INTERVAL_MS, PLAYER_RELAY_INTERVAL_MS } from "./protocol";
import { changeCandles, initialCandles, type CandleAction } from "./candles";
import { courtAction, leaveCourt, finishPlay, serverId, type BeachMatch, type VolleyResult } from "./volleyball";
import { EMOTE_CHAT_COOLDOWN_MS, EMOTE_COOLDOWN_MS, EMOTE_EVENT, EMOTE_NAMESPACE, emoteChatActions, isEmote } from "./protocol";
import { resolveAvatar } from "../src/core/avatars/catalog";
import { sanitizeOutfit } from "../src/core/avatars/outfits";
import { initialHearth, stoke, type Hearth } from "./hearth";
import { INTERACTABLE_SLUGS, ROOM_SLUGS } from "../src/generated-slugs";

const NAMESPACE_RE = /^[a-z0-9-]{2,48}$/;
const KEY_RE = /^[a-zA-Z0-9._-]{1,64}$/;
const COLOR_RE = /^#[0-9a-fA-F]{6}$/;

const MAX_CHAT_LENGTH = 180;
const MAX_CHAT_HISTORY = 30;
const CHAT_COOLDOWN_MS = 600;
const FOLLOW_COOLDOWN_MS = 500;
const DM_INBOX_INTERVAL_MS = 250;
const DM_INBOX_BURST = 4;
const MAX_EVENTS_PER_SECOND = 20;
const MAX_WICK_ACTIONS_PER_SECOND = 4;
const LIGHTER_IDLE_MS = 120_000;
const EMOTE_JITTER_MS = 200;
const MAX_EVENT_BYTES = 4096;
const MAX_ROOM_FRAME_BYTES = 16 * 1024;

function withinFrameLimit(raw: WSMessage, limit: number): raw is string {
  return typeof raw === "string" && raw.length <= limit && new TextEncoder().encode(raw).length <= limit;
}
const MAX_STATE_BYTES = 8192;
const MAX_KEYS_PER_NAMESPACE = 32;
const MAX_NAMESPACE_BYTES = 64 * 1024;

// Only registered rooms get a Durable Object, and only registered content
// gets live-state storage, so each module's quota is its own.
const KNOWN_ROOMS = new Set(ROOM_SLUGS);
const STATE_NAMESPACES = new Set([...ROOM_SLUGS, ...INTERACTABLE_SLUGS]);
const WORLD_BOUND = 200;

const STORAGE_CHAT_KEY = "chat_history";
const STORAGE_HEARTH_KEY = "tavern_hearth";
const STORAGE_STATE_PREFIX = "state:";
const BARISTA_KEY = "bartender";
const MAX_DEPARTED = 64;

function clamp(n: number, min: number, max: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(min, Math.min(max, n));
}

function sanitizeVec3(pos: unknown, fallback: Vec3 = [0, 0, 3]): Vec3 {
  if (!Array.isArray(pos) || pos.length !== 3) return fallback;
  return [
    clamp(Number(pos[0]), -WORLD_BOUND, WORLD_BOUND),
    clamp(Number(pos[1]), -20, 50),
    clamp(Number(pos[2]), -WORLD_BOUND, WORLD_BOUND),
  ];
}

function sanitizeName(name: unknown): string {
  return guestName(name) || "Guest";
}

function sanitizeColor(color: unknown, fallback: string): string {
  return typeof color === "string" && COLOR_RE.test(color) ? color : fallback;
}

function sanitizeOptionalString(value: unknown, maxLength: number): string | null {
  if (typeof value !== "string") return null;
  const cleaned = value.trim().slice(0, maxLength);
  return cleaned.length > 0 ? cleaned : null;
}

function sanitizePortions(value: unknown) {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.floor(clamp(value, 0, 20))
    : undefined;
}

function fewest(a?: number, b?: number) {
  const left = Math.min(a ?? Infinity, b ?? Infinity);
  return Number.isFinite(left) ? left : undefined;
}

function sanitizeOrder(order: Order | null): Order | null {
  if (
    !order ||
    typeof order.id !== "string" ||
    !KEY_RE.test(order.id) ||
    typeof order.source !== "string" ||
    !NAMESPACE_RE.test(order.source) ||
    !["queued", "preparing", "ready"].includes(order.phase)
  ) return null;
  const item = sanitizeOptionalString(order.item, 40);
  if (!item) return null;
  const direct = order.direct === true;
  const stationId = direct && typeof order.stationId === "string" && KEY_RE.test(order.stationId)
    ? order.stationId : undefined;
  return { id: order.id, source: order.source, item, phase: order.phase, direct, stationId };
}

function sanitizeMessageBody(raw: { text?: unknown; stickerId?: unknown }): MessageBody | null {
  if (raw.stickerId !== undefined) {
    return raw.text === undefined && isStickerId(raw.stickerId) ? { stickerId: raw.stickerId } : null;
  }
  if (typeof raw.text !== "string") return null;
  const text = raw.text.replace(/[\r\n]+/g, " ").trim().slice(0, MAX_CHAT_LENGTH);
  return text ? { text } : null;
}

function sanitizeChatEntry(entry: unknown): SpatialChatMessage | null {
  if (!entry || typeof entry !== "object") return null;
  const raw = entry as Record<string, unknown>;
  if (typeof raw.id !== "string" || raw.id.length === 0 || raw.id.length > 64) {
    return null;
  }
  if (
    typeof raw.senderId !== "string" ||
    raw.senderId.length === 0 ||
    raw.senderId.length > 128
  ) {
    return null;
  }
  const body = sanitizeMessageBody(raw);
  if (!body) return null;
  if (typeof raw.timestamp !== "number" || !Number.isFinite(raw.timestamp)) {
    return null;
  }
  return {
    id: raw.id,
    senderId: raw.senderId,
    senderName: sanitizeName(raw.senderName),
    ...body,
    position: sanitizeVec3(raw.position),
    timestamp: raw.timestamp,
    mentions: body.text && Array.isArray(raw.mentions) ? raw.mentions : undefined,
  };
}

function namespaceUsage(
  bucket: Record<string, unknown>,
  ...except: (string | undefined)[]
): { keys: number; bytes: number } {
  let keys = 0;
  let bytes = 0;
  for (const [key, value] of Object.entries(bucket)) {
    if (except.includes(key)) continue;
    keys++;
    bytes += jsonByteLength(value);
  }
  return { keys, bytes };
}

// The usage passed in excludes the key being written.
function overQuota(usage: { keys: number; bytes: number }, size: number): boolean {
  return usage.keys >= MAX_KEYS_PER_NAMESPACE || usage.bytes + size > MAX_NAMESPACE_BYTES;
}

function jsonByteLength(value: unknown): number {
  try {
    const serialized = JSON.stringify(value);
    if (serialized === undefined) return 0;
    return new TextEncoder().encode(serialized).length;
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

export interface Env {
  CozyRoomServer: DurableObjectNamespace<CozyRoomServer>;
  WorldServer: DurableObjectNamespace<WorldServer>;
  CONNECTION_TIMEOUT_MS?: string;
}

interface WorldState {
  id: string;
  revision: number;
  nextSync: number;
  token?: string;
  checking?: string;
  pending?: WorldTicket;
}
type WorldConnection = Connection<WorldState>;
type RoomConnection = Connection<{ token: string }>;

export class WorldServer extends Server<Env> {
  private guests = new Map<string, WorldGuest>();
  private sockets = new Map<string, WorldConnection>();
  private nextTapAt = new Map<string, number>();
  private dmLimits = new Map<string, { sendAt: number; inboxAt: number }>();
  private following = new Map<string, string>();
  private nextFollowAt = new Map<string, number>();

  private publish(event: Extract<WorldEvent, { type: "present" | "left" }>) {
    const data = JSON.stringify(event);
    for (const socket of this.sockets.values()) {
      if (socket.readyState === WebSocket.OPEN) socket.send(data);
    }
  }

  onClose(socket: WorldConnection) {
    const id = socket.state?.id;
    if (!id || !this.sockets.delete(id)) return;
    this.dmLimits.delete(id);
    this.nextFollowAt.delete(id);
    this.nextTapAt.delete("send:" + id);
    this.nextTapAt.delete("receive:" + id);
    const departing = this.guests.get(id);
    const followed = this.following.get(id);
    this.following.delete(id);
    if (followed) {
      const target = this.sockets.get(followed);
      if (target?.readyState === WebSocket.OPEN) {
        target.send(JSON.stringify({
          type: "follower", followerId: id, followerName: departing?.name ?? "", active: false,
        } satisfies WorldEvent));
      }
    }
    for (const [followerId, targetId] of this.following) {
      if (targetId === id) this.following.delete(followerId);
    }
    this.guests.delete(id);
    this.publish({ type: "left", id });
  }

  onError(socket: WorldConnection) {
    this.onClose(socket);
  }

  roomClosed(token: string, switching: boolean) {
    // Only deliberate doorway transitions get a short handoff window. A
    // validated destination replaces the token and keeps the same thread.
    if (switching) {
      setTimeout(() => this.roomClosed(token, false), ROOM_JOIN_TIMEOUT_MS);
      return;
    }
    for (const socket of this.getConnections<WorldState>()) {
      const state = socket.state;
      if (state?.token === token) {
        this.onClose(socket);
        socket.close(4003, "Room connection ended");
      } else if (state?.checking === token) {
        socket.setState({ ...state, revision: state.revision + 1, checking: undefined });
      }
    }
  }

  private async syncProfile(socket: WorldConnection, ticket: WorldTicket) {
    const { roomSlug, playerId, token } = ticket;
    if (typeof roomSlug !== "string" || !KNOWN_ROOMS.has(roomSlug) ||
        typeof playerId !== "string" || typeof token !== "string" || token.length !== 36) return;
    // Coalesce rapid appearance changes without dropping the final edit.
    const now = Date.now();
    const state = socket.state;
    if (state && now < state.nextSync) {
      if (!state.pending) {
        setTimeout(() => {
          if (socket.state?.pending && socket.readyState === WebSocket.OPEN) {
            void this.syncProfile(socket, socket.state.pending);
          }
        }, state.nextSync - now);
      }
      socket.setState({ ...state, pending: ticket });
      return;
    }
    // Only the room can vouch for a player. A later room switch or close
    // supersedes a lookup that's still in flight.
    const id = state?.id ?? crypto.randomUUID();
    const revision = (state?.revision ?? 0) + 1;
    socket.setState({ id, revision, nextSync: now + 300, token: state?.token, checking: token });
    const room = this.env.CozyRoomServer.getByName(roomSlug);
    const profile = await room.worldProfile(playerId, token);
    if (!profile || socket.state?.revision !== revision || socket.readyState !== WebSocket.OPEN) return;
    // Claim the verified room connection atomically after the RPC. Two
    // concurrent registrations must never get separate IDs for one visit.
    for (const peer of this.sockets.values()) {
      if (peer !== socket && peer.state?.token === token) {
        socket.close(4001, "Room connection already listed");
        return;
      }
    }
    socket.setState({ ...socket.state, token, checking: undefined });
    const guest: WorldGuest = { id, roomSlug, playerId, ...profile };
    const existing = this.guests.get(id);
    if (existing && JSON.stringify(existing) === JSON.stringify(guest)) return;
    this.guests.set(id, guest);
    this.publish({ type: "present", guest });
    if (!this.sockets.has(id)) {
      this.sockets.set(id, socket);
      this.dmLimits.set(id, { sendAt: 0, inboxAt: 0 });
      socket.send(JSON.stringify({
        type: "directory", selfId: id, guests: [...this.guests.values()],
      } satisfies WorldEvent));
    }
  }

  private tap(senderId: string, recipientId: string) {
    const sender = this.guests.get(senderId);
    const target = this.guests.get(recipientId);
    if (!sender || !target?.away || senderId === recipientId) return;
    const now = Date.now();
    // Limit both ends, even if several guests tap the same person at once.
    const outbox = "send:" + senderId;
    const inbox = "receive:" + recipientId;
    if (now < (this.nextTapAt.get(outbox) ?? 0) || now < (this.nextTapAt.get(inbox) ?? 0)) return;
    this.nextTapAt.set(outbox, now + TAP_COOLDOWN_MS);
    this.nextTapAt.set(inbox, now + TAP_COOLDOWN_MS);

    // The sender sees the acknowledgement even when tapping across rooms.
    const data = JSON.stringify({
      type: "shoulder_tap", senderId, senderName: sender.name, recipientId,
    } satisfies WorldEvent);
    for (const [id, peer] of this.sockets) {
      if (id !== senderId && this.guests.get(id)?.roomSlug !== target.roomSlug) continue;
      if (peer.readyState === WebSocket.OPEN) peer.send(data);
    }
  }

  private setFollow(senderId: string, targetId: string | null) {
    const sender = this.guests.get(senderId);
    if (!sender) return;
    if (targetId !== null && (typeof targetId !== "string" || targetId === senderId || !this.guests.has(targetId))) return;
    const previous = this.following.get(senderId) ?? null;
    if (previous === targetId) return;
    if (targetId !== null) {
      const now = Date.now();
      if (now < (this.nextFollowAt.get(senderId) ?? 0)) return;
      this.nextFollowAt.set(senderId, now + FOLLOW_COOLDOWN_MS);
    }
    if (previous) {
      const oldTarget = this.sockets.get(previous);
      if (oldTarget?.readyState === WebSocket.OPEN) {
        oldTarget.send(JSON.stringify({
          type: "follower", followerId: senderId, followerName: sender.name, active: false,
        } satisfies WorldEvent));
      }
    }
    if (targetId) {
      this.following.set(senderId, targetId);
      const target = this.sockets.get(targetId);
      if (target?.readyState === WebSocket.OPEN) {
        target.send(JSON.stringify({
          type: "follower", followerId: senderId, followerName: sender.name, active: true,
        } satisfies WorldEvent));
      }
    } else {
      this.following.delete(senderId);
    }
  }

  onMessage(socket: WorldConnection, raw: WSMessage) {
    if (!withinFrameLimit(raw, 4096)) return;
    let request: WorldRequest;
    try {
      request = JSON.parse(raw);
    } catch {
      return;
    }
    if (request?.type === "presence") return this.syncProfile(socket, request);

    const senderId = socket.state?.id;
    if (!senderId || this.sockets.get(senderId) !== socket) return;
    if (request?.type === "shoulder_tap") return this.tap(senderId, request.recipientId);
    if (request?.type === "follow") return this.setFollow(senderId, request.targetId);
    if (request?.type !== "dm") return;
    const { recipientId } = request;
    if (typeof recipientId !== "string" || recipientId === senderId) return;
    const body = sanitizeMessageBody(request);
    if (!body) return;
    const recipient = this.sockets.get(recipientId);
    const now = Date.now();
    const outbox = this.dmLimits.get(senderId);
    const inbox = this.dmLimits.get(recipientId);
    const available = recipient?.readyState === WebSocket.OPEN && inbox;
    if (!available || !outbox || now < outbox.sendAt ||
        inbox.inboxAt > now + (DM_INBOX_BURST - 1) * DM_INBOX_INTERVAL_MS) {
      const reason = available ? "Wait a moment and try again." : "This guest has left.";
      socket.send(JSON.stringify({ type: "dm_failed", recipientId, reason } satisfies WorldEvent));
      return;
    }
    outbox.sendAt = now + CHAT_COOLDOWN_MS;
    inbox.inboxAt = Math.max(now, inbox.inboxAt) + DM_INBOX_INTERVAL_MS;
    const data = JSON.stringify({
      type: "dm", message: { id: crypto.randomUUID(), senderId, recipientId, ...body },
    } satisfies WorldEvent);
    recipient.send(data);
    socket.send(data);
  }
}

export class CozyRoomServer extends Server<Env> {
  private hearth = initialHearth();
  private candles = initialCandles;
  private lighterReturn?: ReturnType<typeof setTimeout>;
  private cooldowns = new Map<string, number>();
  private settings = initialSettings();
  private players = new Map<string, PlayerState>();
  private lastSeen = new Map<string, number>();
  private connectionTokens = new Map<string, string>();
  private nextSweepAt = 0;
  private barista: string | null = null;
  private prep = new Map<string, ReturnType<typeof setTimeout>>();
  private strides = new Map<string, Stride & { timer?: ReturnType<typeof setTimeout> }>();
  // Recipes a guest brought from another room or an earlier page. They can
  // still be finished, but never set down into this room's shared pool.
  private carried = new Set<string>();
  // Served recipes of recently dropped sockets, restored when they rejoin.
  private departed = new Map<string, { item: string; portionsLeft?: number }>();
  private recentChat: SpatialChatMessage[] = [];
  private roomState = new Map<string, Record<string, unknown>>();
  private match: BeachMatch | null = null;
  private courtTimer?: ReturnType<typeof setTimeout>;
  private nextEmoteAt = new Map<string, number>();
  private nextEmoteChatAt = new Map<string, number>();
  private lastChatAt = new Map<string, number>();
  private eventWindow = new Map<string, {
    count: number;
    wicks: number;
    resetAt: number;
    pendingLook?: { timer: ReturnType<typeof setTimeout>; pose: HeadLook };
    nextRelayAt: number;
    pendingRelay?: { timer: ReturnType<typeof setTimeout>; echo: boolean };
  }>();

  private send(conn: Connection, msg: ServerMessage) {
    conn.send(JSON.stringify(msg));
  }

  private broadcastMessage(msg: ServerMessage, exclude?: string[]) {
    this.broadcast(JSON.stringify(msg), exclude);
  }

  private async persistChatHistory(): Promise<void> {
    try {
      await this.ctx.storage.put(STORAGE_CHAT_KEY, this.recentChat);
    } catch {
      // Keep live room running if storage write fails
    }
  }

  private async persistRoomStateKey(
    namespace: string,
    key: string,
    value: unknown,
  ): Promise<void> {
    const storageKey = `${STORAGE_STATE_PREFIX}${namespace}:${key}`;
    try {
      if (value === undefined) {
        await this.ctx.storage.delete(storageKey);
      } else {
        await this.ctx.storage.put(storageKey, value);
      }
    } catch {
      // Keep live room running if storage write fails
    }
  }

  async onStart(): Promise<void> {
    if (this.name === "tavern") {
      try {
        const saved = await this.ctx.storage.get<Hearth>(STORAGE_HEARTH_KEY);
        if (saved) this.hearth = saved;
        else await this.ctx.storage.put(STORAGE_HEARTH_KEY, this.hearth);
      } catch {
        // Keep the initial fire if storage is temporarily unavailable.
      }
    }
    try {
      const storedChat = await this.ctx.storage.get(STORAGE_CHAT_KEY);
      if (Array.isArray(storedChat)) {
        const hydratedChat: SpatialChatMessage[] = [];
        for (const item of storedChat) {
          const sanitized = sanitizeChatEntry(item);
          if (sanitized) hydratedChat.push(sanitized);
        }
        this.recentChat = hydratedChat.slice(-MAX_CHAT_HISTORY);
      }
    } catch {
      this.recentChat = [];
    }

    try {
      const entries = await this.ctx.storage.list({
        prefix: STORAGE_STATE_PREFIX,
      });
      this.roomState.clear();
      const stale: string[] = [];
      for (const [storageKey, value] of entries) {
        if (!storageKey.startsWith(STORAGE_STATE_PREFIX)) continue;
        const remainder = storageKey.slice(STORAGE_STATE_PREFIX.length);
        const parts = remainder.split(":");
        const [namespace, key] = parts;
        const size = jsonByteLength(value);
        let bucket = parts.length === 2 ? this.roomState.get(namespace) : undefined;
        // Garbage-collect anything a registered module could not have saved,
        // including state left behind by removed modules.
        if (
          parts.length !== 2 || !STATE_NAMESPACES.has(namespace) || !KEY_RE.test(key) ||
          value === undefined || size > MAX_STATE_BYTES ||
          (namespace === this.name && key === "overheadLightsOn"
            ? typeof value !== "boolean"
            : bucket && overQuota(
                namespaceUsage(bucket, namespace === this.name ? "overheadLightsOn" : undefined),
                size,
              ))
        ) {
          stale.push(storageKey);
          continue;
        }
        if (!bucket) {
          bucket = Object.create(null) as Record<string, unknown>;
          this.roomState.set(namespace, bucket);
        }
        bucket[key] = value;
      }
      try {
        for (let i = 0; i < stale.length; i += 128) {
          await this.ctx.storage.delete(stale.slice(i, i + 128));
        }
      } catch {
        // Stale keys stay out of memory; the next start retries the cleanup.
      }
    } catch {
      this.roomState.clear();
    }

    // Older rooms persisted the barista claim. The room now owns it.
    const counter = this.roomState.get(sharedCounter);
    if (this.name === "tavern" && counter && Object.hasOwn(counter, BARISTA_KEY)) {
      delete counter[BARISTA_KEY];
      if (Object.keys(counter).length === 0) this.roomState.delete(sharedCounter);
      await this.persistRoomStateKey(sharedCounter, BARISTA_KEY, undefined);
    }
  }

  private windowFor(connId: string) {
    let entry = this.eventWindow.get(connId);
    if (!entry) {
      entry = { count: 0, wicks: 0, resetAt: 0, nextRelayAt: 0 };
      this.eventWindow.set(connId, entry);
    }
    return entry;
  }

  private checkEventRateLimit(connId: string, wick = false): boolean {
    const now = Date.now();
    const entry = this.windowFor(connId);
    if (now > entry.resetAt) {
      entry.count = 0;
      entry.wicks = 0;
      entry.resetAt = now + 1000;
    }
    if (entry.count >= MAX_EVENTS_PER_SECOND) return false;
    if (wick) {
      if (entry.wicks >= MAX_WICK_ACTIONS_PER_SECOND) return false;
      entry.wicks += 1;
    }
    entry.count += 1;
    return true;
  }

  // Coalesce move and profile relays into the latest snapshot so one guest
  // can't fan out an unbounded stream of player_updated frames.
  private relayPlayer(connId: string, echo: boolean) {
    const entry = this.windowFor(connId);
    if (entry.pendingRelay) {
      entry.pendingRelay.echo ||= echo;
      return;
    }
    const wait = entry.nextRelayAt - Date.now();
    if (wait <= 0) return this.flushPlayer(connId, echo);
    entry.pendingRelay = { timer: setTimeout(() => this.flushPlayer(connId), wait), echo };
  }

  private flushPlayer(connId: string, echo = false) {
    const entry = this.eventWindow.get(connId);
    const player = this.players.get(connId);
    if (!entry || !player) return;
    if (entry.pendingRelay) {
      clearTimeout(entry.pendingRelay.timer);
      echo ||= entry.pendingRelay.echo;
      entry.pendingRelay = undefined;
    }
    entry.nextRelayAt = Date.now() + PLAYER_RELAY_INTERVAL_MS;
    this.broadcastMessage({ type: "player_updated", player }, echo ? undefined : [connId]);
  }

  private takeCooldown(key: string, duration = PROP_COOLDOWN_MS): boolean {
    const now = Date.now();
    if (now < (this.cooldowns.get(key) ?? 0)) return false;
    this.cooldowns.set(key, now + duration);
    return true;
  }

  private handleCandle(senderId: string, action: CandleAction, automatic = false) {
    const next = changeCandles(this.candles, senderId, action);
    if (next === this.candles) return;
    // Limit repeated cycles on one prop across the room. The per-prop
    // cooldown never delays a relight or a return, including disconnects.
    if (action.kind === "blow" || action.kind === "take") {
      const prop = action.kind === "blow" ? action.id : "lighter";
      if (!this.takeCooldown(prop)) return;
    }
    this.candles = next;
    const player = this.players.get(senderId);
    if (action.kind === "take" && player?.activity) {
      player.activity = null;
      this.broadcastMessage({ type: "player_updated", player });
    }
    if (action.kind !== "blow") {
      if (this.lighterReturn !== undefined) clearTimeout(this.lighterReturn);
      if (next.holder) {
        this.lighterReturn = setTimeout(() => {
          this.handleCandle(senderId, { kind: "return" }, true);
        }, LIGHTER_IDLE_MS);
      }
    }
    // Automatic returns update the stand silently, like a welcome snapshot.
    const effect: CandleAction = action.kind === "blow" || action.kind === "light"
      ? { kind: action.kind, id: action.id }
      : { kind: action.kind };
    this.broadcastMessage({
      type: "ns_state_updated", namespace: "tavern", key: "candles",
      senderId, value: next,
      candleAction: automatic ? undefined : effect,
    });
  }

  private baristaId() {
    return baristaOnDuty(this.barista, this.players)?.id;
  }

  private baristaClaim(): BaristaClaim | null {
    const player = this.barista ? this.players.get(this.barista) : undefined;
    return player ? { playerId: player.id, playerName: player.name } : null;
  }

  private sendBarista(senderId: string, conn?: Connection) {
    const msg: ServerMessage = {
      type: "ns_state_updated", namespace: sharedCounter, key: BARISTA_KEY, value: this.baristaClaim(), senderId,
    };
    if (conn) this.send(conn, msg);
    else this.broadcastMessage(msg);
  }

  // The room owns the counter claim and the role it grants.
  private changeBaristaHolder(senderId: string, claim: boolean) {
    const next = changeBarista(this.barista, senderId, claim, this.players);
    if (next === this.barista) return false;
    const previous = this.barista ? this.players.get(this.barista) : undefined;
    this.barista = next;
    if (previous) {
      previous.role = null;
      this.broadcastMessage({ type: "player_updated", player: previous });
    }
    const holder = next ? this.players.get(next) : undefined;
    if (holder) {
      holder.role = "bartender";
      this.broadcastMessage({ type: "player_updated", player: holder });
    }
    this.sendBarista(senderId);
    return true;
  }

  private hold(player: PlayerState, item: string | null, portionsLeft?: number) {
    player.heldItem = item;
    player.portionsLeft = item ? portionsLeft : undefined;
    if (item) player.activity = null;
    this.carried.delete(player.id);
  }

  private setOrder(player: PlayerState, order: Order | null) {
    const timer = this.prep.get(player.id);
    if (timer) clearTimeout(timer);
    this.prep.delete(player.id);
    player.order = order;
    if (order?.source !== sharedCounter || order.phase !== "preparing") return;
    // Finish slightly ahead of the guest's own timer, which started before
    // this request arrived, so a quick sip or set-down is never refused.
    const delay = Math.max(0, prepTime(order.item) - 250);
    this.prep.set(player.id, setTimeout(() => this.finishOrder(player.id, order.id), delay));
  }

  private finishOrder(playerId: string, orderId: string) {
    this.prep.delete(playerId);
    const player = this.players.get(playerId);
    const order = player?.order;
    if (!player || order?.id !== orderId || order.phase !== "preparing") return;
    if (order.direct) {
      player.order = null;
      this.hold(player, order.item);
    } else {
      player.order = { ...order, phase: "ready" };
    }
    this.broadcastMessage({ type: "player_updated", player });
  }

  // Cap reported motion at walking speed. A longer jump is caught up once
  // the guest could have walked it, so other guests still see them arrive.
  private walk(player: PlayerState, target: Vec3): Vec3 {
    let state = this.strides.get(player.id);
    if (!state) {
      state = newStride(Date.now());
      this.strides.set(player.id, state);
    }
    if (state.timer) clearTimeout(state.timer);
    state.timer = undefined;
    const { position, waitMs } = stride(player.position, target, state, Date.now());
    if (waitMs) {
      state.timer = setTimeout(() => {
        const current = this.players.get(player.id);
        if (!current) return;
        current.position = this.walk(current, target);
        this.leftCounter(current);
        this.relayPlayer(current.id, false);
      }, waitMs);
    }
    return position;
  }

  private leftCounter(player: PlayerState) {
    if (this.barista === player.id && !atWorkstation(player.position)) this.changeBaristaHolder(player.id, false);
  }

  getConnectionTags(conn: Connection) {
    if (this.getConnection(conn.id)) throw new Error("Room connection already in use");
    return [];
  }

  worldProfile(playerId: string, token: string) {
    const connection = this.getConnection<{ token: string }>(playerId);
    const player = this.players.get(playerId);
    if (!player || !connection?.state || connection.state.token !== token) return null;
    const { name, avatarId, color, hatColor } = player;
    return { name, avatarId, color, hatColor, away: !!player.away };
  }

  private get connectionTimeoutMs(): number {
    const configured = Number(this.env.CONNECTION_TIMEOUT_MS);
    return Number.isFinite(configured) && configured > 0 ? configured : CONNECTION_TIMEOUT_MS;
  }

  private scheduleSweep(targetAt: number) {
    if (this.nextSweepAt > 0 && this.nextSweepAt <= targetAt) return;
    this.nextSweepAt = targetAt;
    void this.ctx.storage.setAlarm(targetAt).catch(() => {
      this.nextSweepAt = 0;
    });
  }

  async onAlarm(): Promise<void> {
    this.nextSweepAt = 0;
    const now = Date.now();
    const timeout = this.connectionTimeoutMs;
    const stale: string[] = [];
    let earliestExpiry = Number.POSITIVE_INFINITY;

    const trackedIds = new Set<string>([...this.lastSeen.keys(), ...this.players.keys()]);
    for (const id of trackedIds) {
      const seenAt = this.lastSeen.get(id) ?? 0;
      const conn = this.getConnection(id);
      if (!conn || conn.readyState !== WebSocket.OPEN || now - seenAt >= timeout) {
        stale.push(id);
      } else {
        earliestExpiry = Math.min(earliestExpiry, seenAt + timeout);
      }
    }

    const cleanups: Promise<void>[] = [];
    for (const id of stale) {
      const conn = this.getConnection<{ token: string }>(id);
      const pending = this.cleanupConnection(id, CONNECTION_TIMEOUT_CODE);
      if (pending) cleanups.push(pending);
      if (conn) {
        try {
          conn.close(CONNECTION_TIMEOUT_CODE, "Connection timed out");
        } catch {
          // Socket may already be closing or closed.
        }
      }
    }
    if (cleanups.length > 0) await Promise.allSettled(cleanups);

    if (this.lastSeen.size > 0 || this.players.size > 0) {
      const nextAt = Number.isFinite(earliestExpiry) ? Math.max(now + 100, earliestExpiry) : now + timeout;
      this.scheduleSweep(nextAt);
    }
  }

  private updateCourt(next: BeachMatch | null, senderId: string) {
    if (next === this.match) return;
    this.match = next;
    if (this.courtTimer !== undefined) clearTimeout(this.courtTimer);
    this.broadcastMessage({
      type: "ns_state_updated", namespace: "beach", key: "match", value: next, senderId,
    });
    if (!next) return;
    if (next.winner) {
      const names = (ids: string[]) => ids.map(id => this.players.get(id)?.name ?? "Guest");
      const result: VolleyResult = {
        winners: names(next.teams[next.winner]), players: names([...next.teams.west, ...next.teams.east]),
        longest: next.longest,
      };
      this.broadcastMessage({
        type: "ns_event", namespace: "beach", event: "matchWon", payload: result,
        senderId: serverId(next), timestamp: Date.now(),
      });
    }
    // One room timer owns the first contact, rematch or inactivity timeout.
    this.courtTimer = setTimeout(() => {
      if (this.match === next) this.updateCourt(finishPlay(next, next.deadline), senderId);
    }, Math.max(0, next.deadline - Date.now()));
  }

  private announceProfile(conn: RoomConnection) {
    const token = conn.state?.token ?? crypto.randomUUID();
    conn.setState({ token });
    this.connectionTokens.set(conn.id, token);
    this.send(conn, { type: "presence", roomSlug: this.name, playerId: conn.id, token });
  }

  onConnect(conn: Connection) {
    const now = Date.now();
    this.lastSeen.set(conn.id, now);
    this.scheduleSweep(now + this.connectionTimeoutMs);

    const playersObj: Record<string, PlayerState> = {};
    for (const [id, p] of this.players.entries()) {
      playersObj[id] = p;
    }

    const roomStateObj: Record<string, Record<string, unknown>> = {};
    for (const [ns, data] of this.roomState.entries()) {
      roomStateObj[ns] = data;
    }

    // Publish through room live state, but never persist a connection ID.
    if (this.name === "beach") {
      roomStateObj.beach = { ...roomStateObj.beach, match: this.match };
    }
    if (this.name === "tavern") {
      roomStateObj.tavern = { ...roomStateObj.tavern, candles: this.candles };
      roomStateObj[sharedCounter] = { ...roomStateObj[sharedCounter], [BARISTA_KEY]: this.baristaClaim() };
    }

    this.send(conn, {
      type: "welcome",
      settings: this.name === "tavern" ? this.settings : undefined,
      selfId: conn.id,
      players: playersObj,
      recentChat: this.recentChat,
      roomState: roomStateObj,
      hearth: this.name === "tavern" ? this.hearth : undefined,
      serverTime: Date.now(),
    });
  }

  private cleanupConnection(id: string, code: number) {
    this.lastSeen.delete(id);
    if (this.match) this.updateCourt(leaveCourt(this.match, id), id);
    if (this.candles.holder === id) this.handleCandle(id, { kind: "return" }, true);
    if (this.barista === id) this.changeBaristaHolder(id, false);
    const leaving = this.players.get(id);
    const order = readyOrder(leaving?.order);
    if (leaving?.heldItem && isMenuItem(leaving.heldItem) && !this.carried.has(id)) {
      if (this.departed.size >= MAX_DEPARTED) this.departed.delete(this.departed.keys().next().value!);
      this.departed.set(id, { item: leaving.heldItem, portionsLeft: leaving.portionsLeft });
    }
    const departed = this.players.delete(id);
    for (const timer of [this.prep.get(id), this.strides.get(id)?.timer]) if (timer) clearTimeout(timer);
    this.prep.delete(id);
    this.strides.delete(id);
    this.carried.delete(id);
    if (order && this.name === "tavern") {
      this.settings = leaveOrder(this.settings, order, [...this.players.values()]);
      this.broadcastMessage({ type: "serving_changed", settings: this.settings });
    }
    if (departed) {
      this.broadcastMessage({ type: "player_left", id });
    }
    this.nextEmoteAt.delete(id);
    this.nextEmoteChatAt.delete(id);
    this.lastChatAt.delete(id);
    this.cooldowns.delete("away:" + id);
    this.cooldowns.delete("join:" + id);
    this.cooldowns.delete("court-join:" + id);
    const limits = this.eventWindow.get(id);
    if (limits?.pendingLook) clearTimeout(limits.pendingLook.timer);
    if (limits?.pendingRelay) clearTimeout(limits.pendingRelay.timer);
    this.eventWindow.delete(id);
    if (this.lastSeen.size === 0 && this.players.size === 0 && this.nextSweepAt > 0) {
      this.nextSweepAt = 0;
      void this.ctx.storage.deleteAlarm().catch(() => {});
    }
    const token = this.connectionTokens.get(id);
    this.connectionTokens.delete(id);
    if (token) {
      return this.env.WorldServer.getByName("lobby").roomClosed(token, code === ROOM_SWITCH_CODE);
    }
  }

  onClose(conn: RoomConnection, code: number) {
    return this.cleanupConnection(conn.id, code);
  }

  onError(conn: RoomConnection) {
    return this.cleanupConnection(conn.id, 1006);
  }

  async onMessage(sender: RoomConnection, raw: WSMessage) {
    if (!withinFrameLimit(raw, MAX_ROOM_FRAME_BYTES)) {
      this.send(sender, {
        type: "error",
        code: "INVALID_JSON",
        message: "Malformed message",
      });
      return;
    }

    let msg: ClientMessage;
    try {
      msg = JSON.parse(raw) as ClientMessage;
    } catch {
      this.send(sender, {
        type: "error",
        code: "INVALID_JSON",
        message: "Malformed message",
      });
      return;
    }

    if (!msg || typeof msg.type !== "string") return;

    if (this.lastSeen.has(sender.id)) {
      this.lastSeen.set(sender.id, Date.now());
    }

    switch (msg.type) {
      case "ping":
        break;
      case "stoke": {
        if (this.name !== "tavern" || !this.players.has(sender.id)) return;
        // Check and commit synchronously so simultaneous clicks share a cooldown.
        const next = stoke(this.hearth, Date.now());
        if (!next) return;
        this.hearth = next;
        this.broadcastMessage({ type: "hearth_stoked", hearth: next });
        try {
          await this.ctx.storage.put(STORAGE_HEARTH_KEY, next);
        } catch {
          // The live room can still share this burn.
        }
        break;
      }
      case "join": {
        if (!this.takeCooldown("join:" + sender.id, JOIN_COOLDOWN_MS)) return;
        const previous = this.players.get(sender.id);
        let heldItem = sanitizeOptionalString(msg.heldItem, 40);
        let portionsLeft = heldItem ? sanitizePortions(msg.portionsLeft) : undefined;
        let carried = isMenuItem(heldItem);
        const handoff = this.name === "tavern" ? this.settings[handoffSlot(sender.id)] : undefined;
        const served = this.departed.get(sender.id);
        this.departed.delete(sender.id);
        if (previous) {
          ({ heldItem, portionsLeft } = previous);
          carried = this.carried.has(sender.id);
        } else if (handoff) {
          // The last transfer committed before the socket dropped.
          heldItem = handoff.item || null;
          portionsLeft = served?.item === heldItem ? fewest(handoff.portionsLeft, served.portionsLeft) : handoff.portionsLeft;
          carried = false;
        } else if (carried && served?.item === heldItem) {
          portionsLeft = fewest(portionsLeft, served.portionsLeft);
          carried = false;
        }
        if (carried) this.carried.add(sender.id);
        else this.carried.delete(sender.id);
        if (!previous) this.strides.set(sender.id, newStride(Date.now()));
        const player: PlayerState = {
          id: sender.id,
          name: sanitizeName(msg.name),
          color: sanitizeColor(msg.color, "#c2410c"),
          avatarId: resolveAvatar(msg.avatarId),
          preferredActivity: isActivity(msg.preferredActivity) ? msg.preferredActivity : "laptop",
          outfit: sanitizeOutfit(msg.outfit),
          hatColor: sanitizeColor(msg.hatColor, "#b91c1c"),
          position: previous?.position ?? sanitizeVec3(msg.position, [0, 0, 3]),
          walkEpoch: previous ? (previous.walkEpoch ?? 0) + 1 : 0,
          rotationY:
            typeof msg.rotationY === "number" && Number.isFinite(msg.rotationY)
              ? msg.rotationY
              : 0,
          heldItem,
          portionsLeft: heldItem ? portionsLeft : undefined,
          role: this.barista === sender.id ? "bartender" : null,
          order: previous?.order,
          joinedAt: Date.now(),
          // Only a fresh connection can seed presence from its join snapshot.
          away: this.players.get(sender.id)?.away ?? (msg.away === true),
        };
        const entry = this.windowFor(sender.id);
        if (entry.pendingLook) {
          clearTimeout(entry.pendingLook.timer);
          entry.pendingLook = undefined;
        }
        // player_joined carries the full snapshot.
        if (entry.pendingRelay) {
          clearTimeout(entry.pendingRelay.timer);
          entry.pendingRelay = undefined;
        }
        this.players.set(sender.id, player);
        this.announceProfile(sender);
        this.broadcastMessage({ type: "player_joined", player });
        break;
      }

      case "away": {
        const player = this.players.get(sender.id);
        if (!player || typeof msg.away !== "boolean" || player.away === msg.away) return;
        // Only throttle entering away. A visible tab must always clear immediately.
        if (msg.away && !this.takeCooldown("away:" + sender.id, 5000)) return;
        player.away = msg.away;
        this.broadcastMessage({ type: "player_updated", player }, [sender.id]);
        this.announceProfile(sender);
        break;
      }

      case "look": {
        const player = this.players.get(sender.id);
        if (!player || !Number.isFinite(msg.headYaw) || !Number.isFinite(msg.headPitch)) return;
        const look = headLook(msg.headYaw, msg.headPitch);
        // Keep pending poses out of player_updated and welcome snapshots
        // until the relay interval elapses, even if the player moves.
        const entry = this.windowFor(sender.id);
        if (entry.pendingLook) {
          entry.pendingLook.pose = look;
          return;
        }
        if (look.headYaw === (player.headYaw ?? 0) && look.headPitch === (player.headPitch ?? 0)) return;
        const timer = setTimeout(() => {
          const pose = entry.pendingLook?.pose;
          entry.pendingLook = undefined;
          const current = this.players.get(sender.id);
          if (!current || !pose) return;
          if (pose.headYaw === (current.headYaw ?? 0) && pose.headPitch === (current.headPitch ?? 0)) return;
          Object.assign(current, pose);
          this.broadcastMessage({ type: "look", id: current.id, ...pose }, [current.id]);
        }, LOOK_INTERVAL_MS);
        entry.pendingLook = { timer, pose: look };
        break;
      }

      case "move": {
        const existing = this.players.get(sender.id);
        if (!existing) return;
        // No await between testing and claiming a seat. Keeping its ID on
        // the occupant releases the seat on movement or disconnect.
        if (msg.seatId != null) {
          if (typeof msg.seatId !== "string" || !KEY_RE.test(msg.seatId)) return;
          for (const player of this.players.values()) {
            if (player.id !== sender.id && player.seatId === msg.seatId) {
              this.send(sender, {
                type: "error",
                code: "SEAT_TAKEN",
                message: "Someone just sat here.",
                seatId: msg.seatId,
              });
              return;
            }
          }
        }
        // Match the local movement path. Seated glances use "look".
        existing.activity = null;
        // A jump can be overwritten by a walk before the next relay. Keep
        // the boundary on the player, not just on the outgoing frame.
        existing.walking = typeof msg.walking === "boolean"
          ? msg.walking && !existing.seatId && msg.seatId == null
          : undefined;
        if (!existing.walking) existing.walkEpoch = (existing.walkEpoch ?? 0) + 1;
        existing.seatId = msg.seatId ?? null;
        existing.position = this.walk(existing, sanitizeVec3(msg.position, existing.position));
        existing.rotationY = Number.isFinite(msg.rotationY)
          ? msg.rotationY
          : existing.rotationY;
        this.leftCounter(existing);
        this.relayPlayer(sender.id, false);
        break;
      }

      case "set_activity": {
        const player = this.players.get(sender.id);
        if (!player || !player.seatId || player.seatId !== msg.seatId ||
            (player.activity ?? null) === msg.activity ||
            (msg.activity !== null && !isActivity(msg.activity)) || !this.checkEventRateLimit(sender.id)) return;
        const result = prepareActivity(this.settings, player, msg.activity);
        if (!result || (msg.activity && this.candles.holder === sender.id)) {
          if (msg.activity !== null) this.send(sender, { type: "player_updated", player });
          return;
        }
        // Reserve the center in the same turn as moving the original dish.
        player.activity = msg.activity;
        if (msg.activity) player.preferredActivity = msg.activity;
        this.settings = result.settings;
        this.broadcastMessage({
          type: "player_updated", player,
          slide: result.slide && { ...result.slide, settings: this.settings },
        });
        break;
      }

      case "confirm_serving": {
        const slot = handoffSlot(sender.id);
        if (this.settings[slot]?.id === msg.transferId) delete this.settings[slot];
        break;
      }
      case "set_down":
      case "take_order":
      case "take_dish": {
        const player = this.players.get(sender.id);
        const withinLimit = player && this.name === "tavern" && this.checkEventRateLimit(sender.id);
        const allowed = withinLimit &&
          typeof msg.transferId === "string" && KEY_RE.test(msg.transferId);
        const owner = msg.type === "take_order" ? this.players.get(msg.owner) : undefined;
        const result = !allowed || (msg.type === "set_down" && this.carried.has(sender.id))
          ? undefined
          : transfer(msg, this.settings, player, owner, this.players.values());
        if (!player || !result) {
          this.send(sender, { type: "serving_denied" });
          if (player && this.name === "tavern") {
            // Allow one correction on overflow, not a full snapshot per denied request.
            const window = this.windowFor(sender.id);
            if (withinLimit || window.count === MAX_EVENTS_PER_SECOND) {
              if (!withinLimit) window.count++;
              this.send(sender, { type: "player_updated", player });
            }
          }
          return;
        }
        this.settings = result.settings;
        beginHandoff(this.settings, sender.id, msg.transferId, result.heldItem, result.portionsLeft);
        this.hold(player, result.heldItem, result.portionsLeft);
        if (owner) this.setOrder(owner, null);
        this.broadcastMessage({
          type: "serving_changed", ...result, guestId: sender.id,
          collected: msg.type === "take_order" ? { owner: msg.owner, id: msg.id } : undefined,
        });
        if (owner && owner !== player) this.broadcastMessage({ type: "player_updated", player: owner });
        this.broadcastMessage({ type: "player_updated", player });
        break;
      }

      case "update_profile": {
        const existing = this.players.get(sender.id);
        if (!existing) return;
        const { name, avatarId } = existing;
        if (isActivity(msg.preferredActivity)) existing.preferredActivity = msg.preferredActivity;
        if (msg.avatarId !== undefined) {
          existing.avatarId = resolveAvatar(msg.avatarId);
        }
        if (msg.outfit !== undefined) {
          existing.outfit = sanitizeOutfit(msg.outfit, existing.outfit);
        }
        if (msg.name !== undefined) {
          existing.name = sanitizeName(msg.name);
        }
        // Café recipes reach a paw only through the room's serving
        // handlers. Guests may still put one down or hold other props.
        if (msg.heldItem !== undefined) {
          const item = sanitizeOptionalString(msg.heldItem, 40);
          if (!isMenuItem(item)) this.hold(existing, item);
        }
        // Portions only ever go down from a recipe's three, one sip or bite at a time.
        if (existing.heldItem && typeof msg.portionsLeft === "number") {
          const portions = sanitizePortions(msg.portionsLeft);
          const left = existing.portionsLeft ?? (isMenuItem(existing.heldItem) ? 3 : Infinity);
          if (portions !== undefined && portions < left) existing.portionsLeft = portions;
        }
        if (msg.order !== undefined) {
          const order = requestOrder(existing, sanitizeOrder(msg.order), this.baristaId());
          if (order !== undefined) this.setOrder(existing, order);
        }
        if (name !== existing.name || avatarId !== existing.avatarId) this.announceProfile(sender);
        this.relayPlayer(sender.id, true);
        break;
      }

      case "chat": {
        const existing = this.players.get(sender.id);
        if (!existing) return;
        const now = Date.now();
        const prev = this.lastChatAt.get(sender.id) ?? 0;
        if (now - prev < CHAT_COOLDOWN_MS) {
          this.send(sender, {
            type: "error",
            code: "RATE_LIMITED",
            message: "Slow down a little—cozy tavern pace!",
          });
          return;
        }
        const body = sanitizeMessageBody(msg);
        if (!body) return;

        this.lastChatAt.set(sender.id, now);
        const chatMsg: SpatialChatMessage = {
          id: crypto.randomUUID(),
          senderId: sender.id,
          senderName: existing.name,
          ...body,
          position: [...existing.position] as Vec3,
          timestamp: now,
          ...(body.text && resolveMentions(body.text, this.players.values())),
        };
        this.recentChat.push(chatMsg);
        if (this.recentChat.length > MAX_CHAT_HISTORY) {
          this.recentChat.shift();
        }
        this.broadcastMessage({ type: "chat", message: chatMsg });
        await this.persistChatHistory();
        break;
      }

      case "ns_event": {
        if (!this.checkEventRateLimit(sender.id)) return;
        if (this.name === "beach" && msg.namespace === "beach") {
          if (msg.event === "matchWon") return;
          if (msg.event === "court") {
            const player = this.players.get(sender.id);
            if (!player) return;
            const next = courtAction(this.match, player, msg.payload, Date.now());
            // Limit successful joins without delaying leaves, hits or other players.
            if (next !== this.match && next && (msg.payload as { action: string }).action === "join" &&
                !this.takeCooldown("court-join:" + sender.id, 2000)) return;
            this.updateCourt(next, sender.id);
            return;
          }
        }
        if (
          typeof msg.namespace !== "string" ||
          typeof msg.event !== "string" ||
          !NAMESPACE_RE.test(msg.namespace) ||
          !KEY_RE.test(msg.event)
        ) {
          this.send(sender, {
            type: "error",
            code: "INVALID_NAMESPACE",
            message: "Invalid namespace or event name",
          });
          return;
        }
        let emoteAction: { player: PlayerState; text: string; now: number } | undefined;
        if (msg.namespace === EMOTE_NAMESPACE && msg.event === EMOTE_EVENT) {
          const player = this.players.get(sender.id);
          if (!player || !isEmote(msg.payload)) return;
          const now = Date.now();
          // Allow a packet to arrive early but charge it against the next
          // interval, preserving the sustained client rate.
          const next = this.nextEmoteAt.get(sender.id) ?? now;
          if (now < next - EMOTE_JITTER_MS) return;
          this.nextEmoteAt.set(sender.id, Math.max(next, now) + EMOTE_COOLDOWN_MS);
          // Deliver a coalesced final step before the gesture it precedes.
          if (this.eventWindow.get(sender.id)?.pendingRelay) this.flushPlayer(sender.id);
          const actionText = emoteChatActions[msg.payload];
          if (actionText && now >= (this.nextEmoteChatAt.get(sender.id) ?? 0)) {
            this.nextEmoteChatAt.set(sender.id, now + EMOTE_CHAT_COOLDOWN_MS);
            emoteAction = { player, text: actionText, now };
          }
        }
        if (jsonByteLength(msg.payload) > MAX_EVENT_BYTES) {
          this.send(sender, {
            type: "error",
            code: "PAYLOAD_TOO_LARGE",
            message: "Event payload exceeds 4KB limit",
          });
          return;
        }
        if (this.name === "tavern" && msg.namespace === sharedCounter && msg.event === "order_served") {
          // Only the barista on duty can start a queued ticket.
          if (sender.id !== this.baristaId()) return;
          const ticket = msg.payload as { guestId?: unknown; orderId?: unknown } | null;
          const guest = typeof ticket?.guestId === "string" ? this.players.get(ticket.guestId) : undefined;
          const order = guest?.order;
          if (!guest || order?.source !== sharedCounter || order.phase !== "queued" || order.id !== ticket?.orderId) return;
          this.setOrder(guest, { ...order, phase: "preparing" });
          this.broadcastMessage({ type: "player_updated", player: guest });
        }
        const event: ServerMessage = {
          type: "ns_event",
          namespace: msg.namespace,
          event: msg.event,
          payload: msg.payload,
          senderId: sender.id,
          timestamp: Date.now(),
        };
        if (this.name === "basement" && msg.namespace === "devin-console" && msg.event === "celebrate") {
          if (!this.players.has(sender.id) || !isConsoleCommand(msg.payload)) return;
          // Let the 7.5s celebration finish and the orb rest between broadcasts.
          // The operator still sees the response to each command immediately.
          if (!this.takeCooldown("devin-console", 10_000)) {
            this.send(sender, event);
            return;
          }
        }
        this.broadcastMessage(event);
        if (emoteAction) {
          const actionMsg: SpatialChatMessage = {
            id: crypto.randomUUID(),
            senderId: sender.id,
            senderName: emoteAction.player.name,
            text: emoteAction.text,
            position: [...emoteAction.player.position] as Vec3,
            timestamp: emoteAction.now,
            kind: "action",
          };
          this.broadcastMessage({ type: "chat", message: actionMsg });
        }
        break;
      }

      case "candle": {
        if (this.name !== "tavern" || !this.players.has(sender.id)) return;
        const wick = msg.action?.kind === "blow" || msg.action?.kind === "light";
        if (!this.checkEventRateLimit(sender.id, wick)) return;
        this.handleCandle(sender.id, msg.action);
        break;
      }

      case "ns_state_set": {
        if (!this.players.has(sender.id)) return;
        if (this.name === "beach" && msg.namespace === "beach" && msg.key === "match") return;
        if (this.name === "tavern" && msg.namespace === "tavern" && msg.key === "candles") return;
        if (this.name === "tavern" && msg.namespace === sharedCounter && msg.key === BARISTA_KEY) {
          // Treat the write as a claim or release. Refusals restore the
          // sender's optimistic copy.
          if (!this.players.has(sender.id)) return;
          const changed = this.checkEventRateLimit(sender.id) && this.changeBaristaHolder(sender.id, msg.value != null);
          if (!changed) this.sendBarista(sender.id, sender);
          return;
        }
        const overhead = msg.namespace === this.name && msg.key === "overheadLightsOn";
        if (overhead && typeof msg.value !== "boolean") return;
        if (!this.checkEventRateLimit(sender.id)) return;
        if (
          typeof msg.namespace !== "string" ||
          typeof msg.key !== "string" ||
          !NAMESPACE_RE.test(msg.namespace) ||
          !KEY_RE.test(msg.key)
        ) {
          this.send(sender, {
            type: "error",
            code: "INVALID_NAMESPACE",
            message: "Invalid namespace or key",
          });
          return;
        }
        if (!STATE_NAMESPACES.has(msg.namespace)) {
          this.send(sender, {
            type: "error",
            code: "UNKNOWN_NAMESPACE",
            message: "Namespace is not a registered room or interactable",
          });
          return;
        }
        const size = jsonByteLength(msg.value);
        if (size > MAX_STATE_BYTES) {
          this.send(sender, {
            type: "error",
            code: "PAYLOAD_TOO_LARGE",
            message: "State value exceeds 8KB limit",
          });
          return;
        }
        let bucket = this.roomState.get(msg.namespace);
        if (msg.value === undefined) {
          if (!bucket || !Object.hasOwn(bucket, msg.key)) {
            break;
          }
          delete bucket[msg.key];
          if (Object.keys(bucket).length === 0) {
            this.roomState.delete(msg.namespace);
          }
          this.broadcastMessage({
            type: "ns_state_updated",
            namespace: msg.namespace,
            key: msg.key,
            value: msg.value,
            senderId: sender.id,
          });
          await this.persistRoomStateKey(msg.namespace, msg.key, msg.value);
          break;
        }
        const existing = bucket ?? {};
        // The room's boolean light switch is exempt so guest data can't disable it.
        if (
          !overhead &&
          overQuota(
            namespaceUsage(
              existing,
              msg.key,
              msg.namespace === this.name ? "overheadLightsOn" : undefined,
            ),
            size,
          )
        ) {
          this.send(sender, {
            type: "error",
            code: "NAMESPACE_FULL",
            message: "Namespace storage limit reached",
          });
          return;
        }
        if (!bucket) {
          bucket = Object.create(null) as Record<string, unknown>;
          this.roomState.set(msg.namespace, bucket);
        }
        if (overhead) {
          const on = bucket.overheadLightsOn !== false;
          if (msg.value === on || !this.takeCooldown("light-switch")) return;
        }
        bucket[msg.key] = msg.value;
        this.broadcastMessage({
          type: "ns_state_updated",
          namespace: msg.namespace,
          key: msg.key,
          value: msg.value,
          senderId: sender.id,
        });
        await this.persistRoomStateKey(msg.namespace, msg.key, msg.value);
        break;
      }
    }
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const path = new URL(request.url).pathname;
    const room = /^\/parties\/cozy-room-server\/([^/]+)\/?$/.exec(path);
    if (path !== "/parties/world-server/lobby" && (!room || !KNOWN_ROOMS.has(room[1]))) {
      return new Response("Unknown room", { status: 404 });
    }
    return (
      (await routePartykitRequest(request, env)) ||
      new Response("Not found", { status: 404 })
    );
  },
} satisfies ExportedHandler<Env>;

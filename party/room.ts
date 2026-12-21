import {
  beginHandoff, handoffSlot, initialSettings, isMenuItem, leaveOrder, prepareActivity, prepTime, readyOrder,
  requestOrder, sharedCounter, transfer,
} from "./servings";
import { atWorkstation, baristaOnDuty, changeBarista, type BaristaClaim } from "./barista";
import { newStride, stride, type Stride } from "./movement";
import {
  Server,
  getServerByName,
  routePartykitRequest,
  type Connection,
  type WSMessage,
} from "partyserver";
import { resolveMentions } from "./mentions";
import { atCooler } from "./water-cooler";
import {
  heartbeat,
  withinFrameLimit,
  type RoomConnection,
  type RoomState,
} from "./dispatch";
import {
  KEY_RE,
  KNOWN_ROOMS,
  MAX_CHAT_HISTORY,
  MAX_STATE_BYTES,
  NAMESPACE_RE,
  STATE_NAMESPACES,
  jsonByteLength,
  loadChatHistory,
  loadHearth,
  loadRoomState,
  namespaceUsage,
  overQuota,
  persistRoomStateKey,
  sanitizeMessageBody,
  saveChatHistory,
  saveHearth,
} from "./storage";
import { WorldServer } from "./world-server";
import {
  CONNECTION_TIMEOUT_CODE,
  CONNECTION_TIMEOUT_MS,
  DISCO_COOLDOWN_MS,
  DISCO_LEAD_MS,
  isConsoleCommand,
  musicBoxIds,
  PROP_COOLDOWN_MS,
  ROOM_SWITCH_CODE,
} from "./protocol";
import type {
  Activity,
  ClientMessage,
  HeadLook,
  Order,
  PlayerState,
  ServerMessage,
  SpatialChatMessage,
  Vec3,
} from "./protocol";
import { guestName, headLook, isActivity, JOIN_COOLDOWN_MS, LOOK_INTERVAL_MS, PLAYER_RELAY_INTERVAL_MS } from "./protocol";
import { changeCandles, initialCandles, type CandleAction } from "./candles";
import {
  canStartSpikeWindup, courtAction, courtSide, finishPlay, isVolleyBall, leaveCourt, plushieName, plushieShot, serverId,
  validateServerSpike, type BeachMatch, type VolleyResult,
} from "./volleyball";
import { EMOTE_CHAT_COOLDOWN_MS, EMOTE_COOLDOWN_MS, EMOTE_EVENT, EMOTE_NAMESPACE, emoteChatActions, isEmote } from "./protocol";
import { resolveAvatar } from "../src/core/avatars/catalog";
import { sanitizeOutfit } from "../src/core/avatars/outfits";
import { initialHearth, stoke } from "./hearth";

export { WorldServer };

const COLOR_RE = /^#[0-9a-fA-F]{6}$/;

const CHAT_COOLDOWN_MS = 600;
const MAX_EVENTS_PER_SECOND = 20;
const MAX_WICK_ACTIONS_PER_SECOND = 4;
const LIGHTER_IDLE_MS = 120_000;
const EMOTE_JITTER_MS = 200;
const MAX_EVENT_BYTES = 4096;
const MAX_ROOM_FRAME_BYTES = 16 * 1024;
const WORLD_BOUND = 200;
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

export interface Env {
  CozyRoomServer: DurableObjectNamespace<CozyRoomServer>;
  WorldServer: DurableObjectNamespace<WorldServer>;
  CONNECTION_TIMEOUT_MS?: string;
}

interface Inventory {
  settings: ReturnType<typeof initialSettings>;
  departed: Map<string, { item: string; portionsLeft?: number }>;
}

export class CozyRoomServer extends Server<Env> {
  static options = { hibernate: true };

  private hearth = initialHearth();
  private candles = initialCandles;
  private lighterReturn?: number;
  private cooldowns = new Map<string, number>();
  private settings = initialSettings();
  private players = new Map<string, PlayerState>();
  private lastSeen = new Map<string, number>();
  private connectionTokens = new Map<string, string>();
  private nextSweepAt = 0;
  private barista: string | null = null;
  private prep = new Map<string, number>();
  private strides = new Map<string, Stride & { timer?: ReturnType<typeof setTimeout> }>();
  // Recipes a guest brought from another room or an earlier page. They can
  // still be finished, but never set down into this room's shared pool.
  private carried = new Set<string>();
  // Served recipes of recently dropped sockets, restored when they rejoin.
  private departed: Inventory["departed"] = new Map();
  private recentChat: SpatialChatMessage[] = [];
  private roomState = new Map<string, Record<string, unknown>>();
  private match: BeachMatch | null = null;
  private courtTimer?: ReturnType<typeof setTimeout>;
  private beachJumps = new Map<string, number>();
  private beachSpikeWindups = new Map<string, number>();
  private beachLastSpikeAt = new Map<string, number>();
  private beachBallUpdatedAt = 0;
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

  // PartyServer serializes state at setState, not when a nested player mutates.
  private checkpoint(id: string) {
    const conn = this.getConnection<RoomState>(id);
    if (!conn || conn.readyState !== WebSocket.OPEN) return;
    conn.setState({
      token: this.connectionTokens.get(id), seen: this.lastSeen.get(id) ?? Date.now(),
      player: this.players.get(id), carried: this.carried.has(id),
      readyAt: this.prep.get(id), returnAt: this.candles.holder === id ? this.lighterReturn : undefined,
    });
  }

  private restore(conn: RoomConnection) {
    const state = conn.state;
    if (!state) return;
    this.lastSeen.set(conn.id, state.seen);
    if (!state.player || !state.token) return;
    const [x, y, z] = state.player.position;
    this.players.set(conn.id, { ...state.player, position: [x, y, z] });
    this.connectionTokens.set(conn.id, state.token);
    if (state.carried) this.carried.add(conn.id);
    if (state.player.role === "bartender") this.barista = conn.id;
    if (state.readyAt) this.prep.set(conn.id, state.readyAt);
    if (state.returnAt) {
      this.candles = { ...this.candles, holder: conn.id };
      this.lighterReturn = state.returnAt;
    }
  }

  private saveInventory() {
    if (this.name !== "tavern") return;
    return this.ctx.storage.put("inventory", { settings: this.settings, departed: this.departed });
  }

  private send(conn: Connection, msg: ServerMessage) {
    conn.send(JSON.stringify(msg));
  }

  private broadcastMessage(msg: ServerMessage, exclude?: string[]) {
    if (msg.type === "player_updated" || msg.type === "player_joined") this.checkpoint(msg.player.id);
    if (msg.type === "look") this.checkpoint(msg.id);
    this.broadcast(JSON.stringify(msg), exclude);
  }

  private persistChatHistory(): Promise<void> {
    return saveChatHistory(this.ctx.storage, this.recentChat);
  }

  private persistRoomStateKey(
    namespace: string,
    key: string,
    value: unknown,
  ): Promise<void> {
    return persistRoomStateKey(this.ctx.storage, namespace, key, value);
  }

  async onStart(): Promise<void> {
    this.ctx.setWebSocketAutoResponse(heartbeat());
    this.alarmAt = await this.ctx.storage.getAlarm() ?? undefined;
    if (this.name === "tavern") {
      const inventory = await this.ctx.storage.get<Inventory>("inventory");
      if (inventory) {
        this.settings = inventory.settings;
        this.departed = inventory.departed;
      }
      const out = await this.ctx.storage.get<typeof this.candles.out>("unlit");
      if (out) this.candles = { holder: null, out };
    }
    for (const conn of this.getConnections<RoomState>()) this.restore(conn);
    this.finishDueActions();
    if (this.name === "tavern") {
      this.hearth = await loadHearth(this.ctx.storage, this.hearth);
    }
    this.recentChat = await loadChatHistory(this.ctx.storage);
    this.roomState = await loadRoomState(this.ctx.storage, this.name);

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

  // The runtime cannot hibernate with a pending timeout. Only short-lived
  // coalescing uses timers here; orders and the lighter use durable alarms.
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

  private applyActivity(
    sender: RoomConnection,
    player: PlayerState,
    activity: Activity | null,
    echoRejection = true,
  ): boolean {
    if ((player.activity ?? null) === activity || (activity !== null && !isActivity(activity))) return false;
    if (!this.checkEventRateLimit(sender.id)) return false;
    const result = prepareActivity(this.settings, player, activity);
    if (!result || (activity && this.candles.holder === sender.id)) {
      if (echoRejection && activity !== null) this.send(sender, { type: "player_updated", player });
      return false;
    }
    // Reserve the center in the same turn as moving the original dish.
    player.activity = activity;
    if (activity) player.preferredActivity = activity;
    this.settings = result.settings;
    if (result.slide) void this.saveInventory();
    const entry = this.windowFor(sender.id);
    if (entry.pendingRelay) {
      clearTimeout(entry.pendingRelay.timer);
      entry.pendingRelay = undefined;
    }
    entry.nextRelayAt = Date.now() + PLAYER_RELAY_INTERVAL_MS;
    this.broadcastMessage({
      type: "player_updated", player,
      slide: result.slide && { ...result.slide, settings: this.settings },
    });
    return true;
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

  private takeCooldown(key: string, duration = PROP_COOLDOWN_MS, now = Date.now()): boolean {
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
    if (this.candles.out !== next.out) void this.ctx.storage.put("unlit", next.out);
    this.candles = next;
    const player = this.players.get(senderId);
    if (action.kind === "take" && player?.activity) {
      player.activity = null;
      this.broadcastMessage({ type: "player_updated", player });
    }
    if (action.kind !== "blow") {
      this.lighterReturn = next.holder ? Date.now() + LIGHTER_IDLE_MS : undefined;
      this.checkpoint(senderId);
      this.scheduleActions();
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
    this.prep.delete(player.id);
    player.order = order;
    if (order?.source === sharedCounter && order.phase === "preparing") {
      this.prep.set(player.id, Date.now() + Math.max(0, prepTime(order.item) - 250));
    }
    this.scheduleActions();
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
    this.sweep(Date.now());
    if (this.getConnection(conn.id)) throw new Error("Room connection already in use");
    return [];
  }

  worldProfile(playerId: string, token: string) {
    this.sweep(Date.now());
    const connection = this.getConnection<{ token: string }>(playerId);
    const player = this.players.get(playerId);
    if (!player || connection?.readyState !== WebSocket.OPEN || connection.state?.token !== token) return null;
    const { name, avatarId, color, hatColor } = player;
    return { name, avatarId, color, hatColor, away: !!player.away };
  }

  private get connectionTimeoutMs(): number {
    const configured = Number(this.env.CONNECTION_TIMEOUT_MS);
    return Number.isFinite(configured) && configured > 0 ? configured : CONNECTION_TIMEOUT_MS;
  }

  private alarmAt?: number;

  private scheduleActions() {
    const next = Math.min(this.lighterReturn ?? Infinity, ...this.prep.values());
    if (next === (this.alarmAt ?? Infinity)) return;
    this.alarmAt = Number.isFinite(next) ? next : undefined;
    if (this.alarmAt) void this.ctx.storage.setAlarm(this.alarmAt);
    else void this.ctx.storage.deleteAlarm();
  }

  private finishDueActions() {
    const now = Date.now();
    for (const [id, readyAt] of this.prep) {
      if (readyAt > now) continue;
      const order = this.players.get(id)?.order;
      if (order) this.finishOrder(id, order.id);
      else this.prep.delete(id);
    }
    if (this.candles.holder && this.lighterReturn && this.lighterReturn <= now) {
      this.handleCandle(this.candles.holder, { kind: "return" }, true);
    }
    this.scheduleActions();
  }

  onAlarm() {
    this.alarmAt = undefined;
    this.finishDueActions();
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

  private updateCourt(next: BeachMatch | null, senderId: string) {
    if (next === this.match) return;
    const previous = this.match;
    this.match = next;
    if (this.courtTimer !== undefined) clearTimeout(this.courtTimer);
    this.broadcastMessage({
      type: "ns_state_updated", namespace: "beach", key: "match", value: next, senderId,
    });
    if (!next) return;
    if (next.winner && !previous?.winner) {
      const human = (id: string) => !plushieName(id);
      const winners = next.teams[next.winner].filter(human);
      const players = [...next.teams.west, ...next.teams.east].filter(human);
      const names = (ids: string[]) => ids.map(id => this.players.get(id)?.name ?? "Guest");
      const result: VolleyResult = {
        winners: names(winners), players: next.longest ? names(players) : [],
        longest: next.longest,
      };
      this.broadcastMessage({
        type: "ns_event", namespace: "beach", event: "matchWon", payload: result,
        senderId: human(serverId(next)) ? serverId(next) : winners[0] ?? players[0], timestamp: Date.now(),
      });
    }
    // A human return replaces this snapshot and cancels its planned bear shot.
    const shot = plushieShot(next, Date.now());
    this.courtTimer = setTimeout(() => {
      if (this.match === next) this.updateCourt(shot?.next ?? finishPlay(next, next.deadline), senderId);
    }, Math.max(0, (shot?.at ?? next.deadline) - Date.now()));
  }

  private announceProfile(conn: RoomConnection) {
    const token = conn.state?.token ?? crypto.randomUUID();
    this.connectionTokens.set(conn.id, token);
    this.send(conn, { type: "presence", roomSlug: this.name, playerId: conn.id, token });
  }

  onConnect(conn: RoomConnection) {
    const now = Date.now();
    conn.setState({ seen: now });
    this.lastSeen.set(conn.id, now);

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
      void this.saveInventory();
    }
    const departed = this.players.delete(id);
    const walkTimer = this.strides.get(id)?.timer;
    if (walkTimer) clearTimeout(walkTimer);
    if (this.prep.delete(id)) this.scheduleActions();
    this.strides.delete(id);
    this.carried.delete(id);
    if (order && this.name === "tavern") {
      this.settings = leaveOrder(this.settings, order, [...this.players.values()]);
      void this.saveInventory();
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
    this.beachJumps.delete(id);
    this.beachSpikeWindups.delete(id);
    this.beachLastSpikeAt.delete(id);
    this.cooldowns.delete("pour:" + id);
    const limits = this.eventWindow.get(id);
    if (limits?.pendingLook) clearTimeout(limits.pendingLook.timer);
    if (limits?.pendingRelay) clearTimeout(limits.pendingRelay.timer);
    this.eventWindow.delete(id);
    const token = this.connectionTokens.get(id);
    this.connectionTokens.delete(id);
    if (token) {
      return getServerByName(this.env.WorldServer, "lobby").then(world => world.roomClosed(token, code === ROOM_SWITCH_CODE));
    }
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

    if (!sender.state) return;
    const now = Date.now();
    this.lastSeen.set(sender.id, now);
    this.sweep(now);
    // Keep activity-only writes bounded even for rejected frames. Player
    // changes are checkpointed separately when their relays are flushed.
    if (now - sender.state.seen >= Math.min(1000, this.connectionTimeoutMs / 4)) {
      this.checkpoint(sender.id);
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
        this.broadcastMessage({ type: "hearth_stoked", hearth: next }, [sender.id]);
        this.send(sender, { type: "hearth_stoked", hearth: next, byYou: true });
        await saveHearth(this.ctx.storage, next);
        break;
      }
      case "join": {
        if (!this.takeCooldown("join:" + sender.id, JOIN_COOLDOWN_MS, now)) return;
        const previous = this.players.get(sender.id);
        let heldItem = sanitizeOptionalString(msg.heldItem, 40);
        let portionsLeft = heldItem ? sanitizePortions(msg.portionsLeft) : undefined;
        let carried = isMenuItem(heldItem);
        const handoff = this.name === "tavern" ? this.settings[handoffSlot(sender.id)] : undefined;
        const served = this.departed.get(sender.id);
        if (this.departed.delete(sender.id)) void this.saveInventory();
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
          gait: msg.gait === "skate" ? "skate" : "walk",
          rotationY:
            typeof msg.rotationY === "number" && Number.isFinite(msg.rotationY)
              ? msg.rotationY
              : 0,
          heldItem,
          portionsLeft: heldItem ? portionsLeft : undefined,
          role: this.barista === sender.id ? "bartender" : null,
          order: previous?.order,
          joinedAt: now,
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

      case "set_gait": {
        const player = this.players.get(sender.id);
        if (!player || (msg.gait !== "walk" && msg.gait !== "skate") || player.gait === msg.gait) return;
        player.gait = msg.gait;
        player.coasting = undefined;
        this.relayPlayer(sender.id, false);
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
        const nextSeatId = msg.seatId ?? null;
        const sameSeat = nextSeatId !== null && existing.seatId === nextSeatId;
        // Match the local movement path. Seated glances use "look", while a
        // same-seat reconnect/reclaim keeps the guest's chosen activity only
        // while the seat's workspace rules still hold at the updated position.
        if (!sameSeat) existing.activity = null;
        // A jump can be overwritten by a walk before the next relay. Keep
        // the boundary on the player, not just on the outgoing frame.
        existing.walking = typeof msg.walking === "boolean"
          ? msg.walking && !existing.seatId && msg.seatId == null
          : undefined;
        if (!existing.walking) existing.walkEpoch = (existing.walkEpoch ?? 0) + 1;
        existing.coasting = existing.walking && existing.gait === "skate" && msg.coasting === true ? true : undefined;
        existing.seatId = nextSeatId;
        existing.position = this.walk(existing, sanitizeVec3(msg.position, existing.position));
        existing.rotationY = Number.isFinite(msg.rotationY)
          ? msg.rotationY
          : existing.rotationY;
        this.leftCounter(existing);
        let clearedWorkspace = false;
        if (sameSeat && existing.activity && (!prepareActivity(this.settings, existing, existing.activity) || this.candles.holder === sender.id)) {
          existing.activity = null;
          clearedWorkspace = true;
        }
        if (nextSeatId && msg.activity && isActivity(msg.activity) && (existing.activity ?? null) !== msg.activity) {
          if (this.applyActivity(sender, existing, msg.activity, false)) break;
          this.relayPlayer(sender.id, true);
          break;
        }
        this.relayPlayer(sender.id, clearedWorkspace);
        break;
      }

      case "set_activity": {
        const player = this.players.get(sender.id);
        if (!player || !player.seatId || player.seatId !== msg.seatId) return;
        this.applyActivity(sender, player, msg.activity);
        break;
      }

      case "confirm_serving": {
        const slot = handoffSlot(sender.id);
        if (this.settings[slot]?.id === msg.transferId) {
          delete this.settings[slot];
          void this.saveInventory();
        }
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
        void this.saveInventory();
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
          if (msg.event === "matchWon" || (msg.event === "bump" && this.match?.ball)) return;
          if (msg.event === "jump") {
            const player = this.players.get(sender.id);
            if (!player || player.seatId || !courtSide(player.position)) return;
            const now = Date.now();
            const prev = this.beachJumps.get(sender.id) ?? -Infinity;
            if (now - prev >= 750) {
              this.beachJumps.set(sender.id, now);
              this.beachSpikeWindups.delete(sender.id);
            }
          }
          if (msg.event === "spikeWindup") {
            if (this.match?.ball) return;
            const player = this.players.get(sender.id);
            const now = Date.now();
            if (!player || !canStartSpikeWindup(
              player, this.beachJumps.get(sender.id), this.beachSpikeWindups.get(sender.id), now,
            )) return;
            this.beachSpikeWindups.set(sender.id, now);
          }
          if (msg.event === "bump" && msg.payload && typeof msg.payload === "object" &&
              (msg.payload as { hit?: unknown }).hit === "spike") {
            const acceptedAt = this.beachLastSpikeAt.get(sender.id) ?? -Infinity;
            if (Date.now() - acceptedAt > 250) return;
          }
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
        if (msg.namespace === "water-cooler" && msg.event === "pour") {
          // Check the latest step here, before peers receive the coalesced player update.
          const player = this.players.get(sender.id);
          if (this.name !== "beach" || !player || !atCooler(player.position) ||
              (msg.payload !== "Ice water" && msg.payload !== "Lemonade") ||
              player.heldItem !== msg.payload || !this.takeCooldown("pour:" + sender.id, 3000)) return;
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
        if (
          this.name === "beach" && msg.namespace === "beach" && msg.key === "volleyball" &&
          msg.value && typeof msg.value === "object" && (msg.value as { hit?: unknown }).hit === "spike"
        ) {
          const player = this.players.get(sender.id);
          const now = Date.now();
          const existingBall = this.roomState.get("beach")?.volleyball;
          const prevBall = isVolleyBall(existingBall) ? existingBall : null;
          if (
            this.match?.ball ||
            !player ||
            !validateServerSpike({
              player,
              prevBall,
              prevBallUpdatedAt: this.beachBallUpdatedAt,
              jumpedAt: this.beachJumps.get(sender.id),
              windupAt: this.beachSpikeWindups.get(sender.id),
              lastSpikeAt: this.beachLastSpikeAt.get(sender.id),
              now,
            })
          ) {
            this.send(sender, {
              type: "ns_state_updated",
              namespace: "beach",
              key: "volleyball",
              value: existingBall,
              senderId: sender.id,
            });
            return;
          }
          this.beachSpikeWindups.delete(sender.id);
          this.beachLastSpikeAt.set(sender.id, now);
        }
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
        let serverTime: number | undefined;
        if (msg.namespace === "arcade-disco") {
          const pick = msg.value;
          if (this.name !== "arcade" || msg.key !== "song" || !pick || typeof pick !== "object" || !("id" in pick)) return;
          const id = musicBoxIds.find(track => track === pick.id);
          if (!id || !this.takeCooldown("arcade-disco", DISCO_COOLDOWN_MS)) return;
          serverTime = Date.now();
          msg.value = { id, startedAt: serverTime + DISCO_LEAD_MS };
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
        if (this.name === "beach" && msg.namespace === "beach" && msg.key === "volleyball") {
          this.beachBallUpdatedAt = Date.now();
        }
        this.broadcastMessage({
          type: "ns_state_updated",
          serverTime,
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
    return (
      (await routePartykitRequest(request, env)) ||
      new Response("Not found", { status: 404 })
    );
  },
} satisfies ExportedHandler<Env>;

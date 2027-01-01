import type { Connection, WSMessage } from "partyserver";
import type { KillSwitchEnv } from "./kill-switch";
import type { ClientMessage, ServerMessage } from "./protocol";
import { PLAYER_RELAY_INTERVAL_MS, PROP_COOLDOWN_MS } from "./protocol/common";
import type { PlayerState } from "./protocol/presence";
import type { WorldEvent, WorldGuest, WorldRequest, WorldTicket } from "./protocol/world";
import type { VisitorIdentity } from "./visitor-identity";

export const MAX_EVENTS_PER_SECOND = 20;
export const MAX_WICK_ACTIONS_PER_SECOND = 4;

export interface RoomState {
  token?: string;
  player?: PlayerState;
  carried?: boolean;
  seen: number;
  ipHash?: string;
  readyAt?: number;
  returnAt?: number;
}

export type RoomConnection = Connection<RoomState>;
export type RestoredRoomState = NonNullable<RoomConnection["state"]>;

export type WelcomeDraft = Extract<ServerMessage, { type: "welcome" }>;

export interface RoomContext {
  readonly roomName: string;
  readonly players: Map<string, PlayerState>;
  readonly roomState: Map<string, Record<string, unknown>>;
  send: (conn: RoomConnection, msg: ServerMessage) => void;
  sendTo: (id: string, msg: ServerMessage) => void;
  broadcast: (msg: ServerMessage, exclude?: string[]) => void;
  checkpoint: (id: string) => void;
  announceProfile: (conn: RoomConnection) => void;
  takeCooldown: (key: string, ms?: number, now?: number) => boolean;
  clearCooldown: (key: string) => void;
  checkEventRateLimit: (connId: string, wick?: boolean) => boolean;
  consumeRateLimitOverflow: (connId: string) => boolean;
  relayPlayer: (connId: string, echo: boolean) => void;
  flushPlayer: (connId: string, echo?: boolean) => void;
  clearPendingRelay: (connId: string, bumpNextRelay?: boolean) => void;
  hasPendingRelay: (connId: string) => boolean;
  syncAlarms: () => void;
  scheduleAlarm: (atMs: number) => Promise<void>;
  storage: DurableObjectStorage;
  killSwitch?: KillSwitchEnv;
  notifyWorldClosed: (token: string, switching: boolean) => void;
  isKicked?: (visitorId?: string, conn?: RoomConnection) => Promise<boolean>;
  admitVisitor?: (visitorId: unknown, visitorToken: unknown) => Promise<VisitorIdentity>;
}

export interface FeatureHandler<
  TCtx,
  TConn,
  TMsg extends { type: string },
> {
  readonly name: string;
  readonly types: readonly TMsg["type"][];
  handle: (ctx: TCtx, sender: TConn, msg: TMsg) => Promise<void> | void;
}

export interface RoomFeatureHandler extends FeatureHandler<RoomContext, RoomConnection, ClientMessage> {
  onStart?: (ctx: RoomContext) => Promise<void> | void;
  onRestore?: (ctx: RoomContext, conn: RoomConnection, state: RestoredRoomState) => void;
  onCheckpoint?: (ctx: RoomContext, id: string, draft: RoomState) => void;
  onWelcome?: (ctx: RoomContext, conn: RoomConnection, welcome: WelcomeDraft) => void;
  onClose?: (ctx: RoomContext, connId: string, code: number) => void;
  onAlarm?: (ctx: RoomContext, now: number) => Promise<void> | void;
  nextAlarmAt?: () => number | undefined;
}

interface EventWindowEntry {
  count: number;
  wicks: number;
  resetAt: number;
  nextRelayAt: number;
  pendingRelay?: { timer: ReturnType<typeof setTimeout>; echo: boolean };
}

export function createRoomTraffic(
  players: Map<string, PlayerState>,
  broadcast: (msg: ServerMessage, exclude?: string[]) => void,
) {
  const cooldowns = new Map<string, number>();
  const eventWindow = new Map<string, EventWindowEntry>();

  function windowFor(connId: string): EventWindowEntry {
    let entry = eventWindow.get(connId);
    if (!entry) {
      entry = { count: 0, wicks: 0, resetAt: 0, nextRelayAt: 0 };
      eventWindow.set(connId, entry);
    }
    return entry;
  }

  function flushPlayer(connId: string, echo = false) {
    const player = players.get(connId);
    if (!player) return;
    const entry = windowFor(connId);
    if (entry.pendingRelay) {
      clearTimeout(entry.pendingRelay.timer);
      echo ||= entry.pendingRelay.echo;
      entry.pendingRelay = undefined;
    }
    entry.nextRelayAt = Date.now() + PLAYER_RELAY_INTERVAL_MS;
    broadcast({ type: "player_updated", player }, echo ? undefined : [connId]);
  }

  return {
    takeCooldown(key: string, duration = PROP_COOLDOWN_MS, now = Date.now()): boolean {
      if (now < (cooldowns.get(key) ?? 0)) return false;
      cooldowns.set(key, now + duration);
      return true;
    },
    clearCooldown(key: string) {
      cooldowns.delete(key);
    },
    checkEventRateLimit(connId: string, wick = false): boolean {
      const now = Date.now();
      const entry = windowFor(connId);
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
    },
    consumeRateLimitOverflow(connId: string): boolean {
      const entry = windowFor(connId);
      if (entry.count !== MAX_EVENTS_PER_SECOND) return false;
      entry.count += 1;
      return true;
    },
    // The runtime cannot hibernate with a pending timeout. Only short-lived
    // coalescing uses timers here; orders and the lighter use durable alarms.
    relayPlayer(connId: string, echo: boolean) {
      const entry = windowFor(connId);
      if (entry.pendingRelay) {
        entry.pendingRelay.echo ||= echo;
        return;
      }
      const wait = entry.nextRelayAt - Date.now();
      if (wait <= 0) return flushPlayer(connId, echo);
      entry.pendingRelay = { timer: setTimeout(() => flushPlayer(connId), wait), echo };
    },
    flushPlayer,
    clearPendingRelay(connId: string, bumpNextRelay = false) {
      const entry = windowFor(connId);
      if (entry.pendingRelay) {
        clearTimeout(entry.pendingRelay.timer);
        entry.pendingRelay = undefined;
      }
      if (bumpNextRelay) entry.nextRelayAt = Date.now() + PLAYER_RELAY_INTERVAL_MS;
    },
    hasPendingRelay(connId: string): boolean {
      return Boolean(eventWindow.get(connId)?.pendingRelay);
    },
    cleanup(connId: string) {
      const limits = eventWindow.get(connId);
      if (limits?.pendingRelay) clearTimeout(limits.pendingRelay.timer);
      eventWindow.delete(connId);
      const voicePrefix = `voice:${connId}:`;
      for (const key of Array.from(cooldowns.keys())) {
        if (key.startsWith(voicePrefix)) cooldowns.delete(key);
      }
    },
  };
}

export interface WorldState {
  id: string;
  revision: number;
  nextSync: number;
  connectedAt?: number;
  ipHash?: string;
  hasClientIp?: boolean;
  token?: string;
  checking?: string;
  pending?: WorldTicket;
  guest?: WorldGuest;
  following?: string;
  closeAt?: number;
}

export type WorldConnection = Connection<WorldState>;

export interface WorldContext {
  readonly guests: Map<string, WorldGuest>;
  readonly sockets: Map<string, WorldConnection>;
  readonly storage: DurableObjectStorage;
  getConnections: () => Iterable<WorldConnection>;
  send: (socket: WorldConnection, event: WorldEvent) => void;
  publish: (event: Extract<WorldEvent, { type: "present" | "left" }>) => void;
  getRoomProfile: (
    roomSlug: string,
    playerId: string,
    token: string,
  ) => Promise<Omit<WorldGuest, "id" | "roomSlug" | "playerId"> | null>;
  onGuestJoined: (id: string, socket: WorldConnection) => void;
  onGuestUpdated: (id: string, socket: WorldConnection) => void;
  removeGuest: (socket: WorldConnection) => void;
  syncAlarms: () => void;
  moderationSecret?: () => string | null;
  isKicked?: (visitorId?: string, ipHash?: string) => boolean;
  kickRoomPlayer?: (roomSlug: string, playerId: string, token?: string) => Promise<void> | void;
}

export interface WorldFeatureHandler extends FeatureHandler<WorldContext, WorldConnection, WorldRequest> {
  readonly allowUnauthenticated?: boolean;
  onStart?: (ctx: WorldContext) => Promise<void> | void;
  onRestore?: (ctx: WorldContext, socket: WorldConnection, state: WorldState) => void;
  onGuestJoined?: (ctx: WorldContext, id: string, socket: WorldConnection) => void;
  onGuestUpdated?: (ctx: WorldContext, id: string, socket: WorldConnection) => void;
  onGuestRemoved?: (ctx: WorldContext, id: string, state: WorldState | null) => void;
  onAlarm?: (ctx: WorldContext, now: number) => Promise<void> | void;
  nextAlarmAt?: () => number | undefined;
}

export interface AnyFeatureHandler {
  readonly name: string;
  readonly types: readonly string[];
  handle: (ctx: never, sender: never, msg: never) => Promise<void> | void;
}

export interface Dispatcher<THandler extends AnyFeatureHandler> {
  readonly handlers: readonly THandler[];
  readonly byType: ReadonlyMap<THandler["types"][number], THandler>;
  get: (type: string) => THandler | undefined;
  dispatch: (
    ctx: Parameters<THandler["handle"]>[0],
    sender: Parameters<THandler["handle"]>[1],
    msg: Parameters<THandler["handle"]>[2],
  ) => Promise<boolean> | boolean;
}

export function createDispatcher<THandler extends AnyFeatureHandler>(
  handlers: readonly THandler[],
): Dispatcher<THandler> {
  const byType = new Map<THandler["types"][number], THandler>();
  for (const handler of handlers) {
    for (const type of handler.types) {
      const existing = byType.get(type);
      if (existing) {
        throw new Error(
          `Duplicate handler for message type "${type}": "${existing.name}" and "${handler.name}"`,
        );
      }
      byType.set(type, handler);
    }
  }
  return {
    handlers,
    byType,
    get: (type: string) => byType.get(type),
    dispatch: (ctx, sender, msg) => {
      const handler = byType.get((msg as { type: string }).type);
      if (!handler) return false;
      const result = handler.handle(ctx as never, sender as never, msg as never);
      if (result instanceof Promise) return result.then(() => true);
      return true;
    },
  };
}

export function withinFrameLimit(raw: WSMessage, limit: number): raw is string {
  return typeof raw === "string" && raw.length <= limit && new TextEncoder().encode(raw).length <= limit;
}

export const heartbeat = () =>
  new WebSocketRequestResponsePair('{"type":"ping"}', '{"type":"pong"}');

import type { Connection, WSMessage } from "partyserver";
import type { ClientMessage, ServerMessage } from "./protocol";
import type { PlayerState } from "./protocol/presence";
import type { WorldEvent, WorldGuest, WorldRequest, WorldTicket } from "./protocol/world";

export interface RoomState {
  token?: string;
  player?: PlayerState;
  carried?: boolean;
  seen: number;
  readyAt?: number;
  returnAt?: number;
}

export type RoomConnection = Connection<RoomState>;

export type WelcomeDraft = Extract<ServerMessage, { type: "welcome" }>;

export interface RoomContext {
  readonly roomName: string;
  readonly players: Map<string, PlayerState>;
  readonly roomState: Map<string, Record<string, unknown>>;
  send: (conn: RoomConnection, msg: ServerMessage) => void;
  broadcast: (msg: ServerMessage, exclude?: string[]) => void;
  takeCooldown: (key: string, ms?: number) => boolean;
  scheduleAlarm: (atMs: number) => Promise<void>;
  storage: DurableObjectStorage;
  notifyWorldClosed: (token: string, switching: boolean) => void;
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
  onWelcome?: (ctx: RoomContext, conn: RoomConnection, welcome: WelcomeDraft) => void;
  onClose?: (ctx: RoomContext, conn: RoomConnection, code: number) => void;
  onAlarm?: (ctx: RoomContext, now: number) => Promise<void> | void;
}

export interface WorldState {
  id: string;
  revision: number;
  nextSync: number;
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
  removeGuest: (socket: WorldConnection) => void;
}

export interface WorldFeatureHandler extends FeatureHandler<WorldContext, WorldConnection, WorldRequest> {
  readonly allowUnauthenticated?: boolean;
  onStart?: (ctx: WorldContext) => Promise<void> | void;
  onRestore?: (ctx: WorldContext, socket: WorldConnection, state: WorldState) => void;
  onGuestJoined?: (ctx: WorldContext, id: string, socket: WorldConnection) => void;
  onGuestRemoved?: (ctx: WorldContext, id: string, state: WorldState | null) => void;
  onAlarm?: (ctx: WorldContext, now: number) => Promise<void> | void;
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

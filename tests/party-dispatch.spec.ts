import { expect, test } from "@playwright/test";
import {
  MAX_EVENTS_PER_SECOND,
  createDispatcher,
  createRoomTraffic,
  withinFrameLimit,
  type RoomConnection,
  type RoomContext,
  type RoomFeatureHandler,
  type RoomState,
  type WelcomeDraft,
  type WorldConnection,
  type WorldContext,
  type WorldState,
} from "../party/dispatch";
import { createRoomDispatcher } from "../party/handlers";
import { createEmotesHook } from "../party/handlers/emotes";
import { createNamespaceHandler } from "../party/handlers/namespace";
import { validateStickerBody } from "../party/handlers/stickers";
import { createDmHandler } from "../party/handlers/world/dm";
import { createFollowHandler } from "../party/handlers/world/follow";
import { createShoulderTapHandler } from "../party/handlers/world/shoulder-tap";
import type { ClientMessage, PlayerState, ServerMessage } from "../party/protocol";
import { wispAgeMs, wispStartAt } from "../party/protocol/presence";
import {
  SNOWBALL_MELT_MS,
  SNOWBALL_WARM_MELT_RATE,
  snowballLife,
  snowballMeltsAt,
  snowballRemainingMs,
} from "../party/protocol/snowballs";
import { EMOTE_EVENT, EMOTE_NAMESPACE } from "../party/protocol/emotes";
import type { WorldEvent, WorldGuest } from "../party/protocol/world";
import {
  MAX_CHAT_HISTORY,
  MAX_KEYS_PER_NAMESPACE,
  MAX_NAMESPACE_BYTES,
  MAX_STATE_BYTES,
  STORAGE_CHAT_KEY,
  STORAGE_STATE_PREFIX,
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
  type RoomStorage,
} from "../party/storage";

function createMemoryStorage(): RoomStorage & { data: Map<string, unknown> } {
  const data = new Map<string, unknown>();
  return {
    data,
    async get<T = unknown>(key: string) {
      return data.get(key) as T | undefined;
    },
    async put(key: string, value: unknown) {
      data.set(key, value);
    },
    async delete(key: string | string[]) {
      if (Array.isArray(key)) {
        let deleted = 0;
        for (const k of key) {
          if (data.delete(k)) deleted++;
        }
        return deleted;
      }
      return data.delete(key);
    },
    async list(options?: { prefix?: string }) {
      const prefix = options?.prefix ?? "";
      const result = new Map<string, unknown>();
      for (const [k, v] of data) {
        if (k.startsWith(prefix)) result.set(k, v);
      }
      return result;
    },
  } as RoomStorage & { data: Map<string, unknown> };
}

function createFakeWorldSocket(id: string, guest: WorldGuest) {
  const sent: WorldEvent[] = [];
  let state: WorldState | null = { id, revision: 1, nextSync: 0, token: "0".repeat(36), guest };
  const socket = {
    readyState: WebSocket.OPEN,
    get state() {
      return state;
    },
    setState(next: WorldState | null) {
      state = next;
    },
    send(raw: string) {
      sent.push(JSON.parse(raw) as WorldEvent);
    },
    close() {
      socket.readyState = WebSocket.CLOSED;
    },
  } as unknown as WorldConnection;
  return { socket, sent };
}

function createFakeWorldContext(): WorldContext {
  const guests = new Map<string, WorldGuest>();
  const sockets = new Map<string, WorldConnection>();
  return {
    guests,
    sockets,
    storage: createMemoryStorage() as unknown as DurableObjectStorage,
    getConnections: () => sockets.values(),
    send(socket, event) {
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(event));
    },
    publish(event) {
      const data = JSON.stringify(event);
      for (const socket of sockets.values()) {
        if (socket.readyState === WebSocket.OPEN) socket.send(data);
      }
    },
    getRoomProfile: async () => null,
    onGuestJoined: () => {},
    onGuestUpdated: () => {},
    removeGuest: () => {},
    syncAlarms: () => {},
  };
}

test("createDispatcher rejects duplicate message type registrations", () => {
  const first: RoomFeatureHandler = {
    name: "alpha",
    types: ["ping", "chat"],
    handle: () => {},
  };
  const duplicate: RoomFeatureHandler = {
    name: "beta",
    types: ["chat"],
    handle: () => {},
  };

  expect(() => createDispatcher([first, duplicate])).toThrow(
    'Duplicate handler for message type "chat": "alpha" and "beta"',
  );
});

test("createDispatcher dispatches sync/async handlers and returns false for unknown types", async () => {
  const handled: string[] = [];
  const syncHandler: RoomFeatureHandler = {
    name: "sync",
    types: ["ping"],
    handle: (_ctx, _sender, msg) => {
      handled.push(msg.type);
    },
  };
  const asyncHandler: RoomFeatureHandler = {
    name: "async",
    types: ["stoke"],
    handle: async (_ctx, _sender, msg) => {
      await Promise.resolve();
      handled.push(msg.type);
    },
  };

  const dispatcher = createDispatcher([syncHandler, asyncHandler]);
  const dummyCtx = {} as Parameters<typeof dispatcher.dispatch>[0];
  const dummyConn = {} as Parameters<typeof dispatcher.dispatch>[1];

  expect(dispatcher.get("ping")?.name).toBe("sync");
  expect(dispatcher.get("unknown")).toBeUndefined();
  expect(dispatcher.dispatch(dummyCtx, dummyConn, { type: "ping" })).toBe(true);
  expect(await dispatcher.dispatch(dummyCtx, dummyConn, { type: "stoke" })).toBe(true);
  expect(dispatcher.dispatch(dummyCtx, dummyConn, { type: "nope" } as never)).toBe(false);
  expect(handled).toEqual(["ping", "stoke"]);
});

test("withinFrameLimit enforces UTF-8 byte length and rejects binary frames", () => {
  expect(withinFrameLimit("abc", 3)).toBe(true);
  expect(withinFrameLimit("abcd", 3)).toBe(false);
  // Multi-byte UTF-8 character (4 bytes) exceeds a 3-byte limit even though .length is 2.
  expect(withinFrameLimit("😀", 3)).toBe(false);
  expect(withinFrameLimit("😀", 4)).toBe(true);
  expect(withinFrameLimit(new Uint8Array([1, 2]).buffer, 10)).toBe(false);
});

test("storage quota and sanitization helpers enforce limits", () => {
  expect(sanitizeMessageBody({ text: "  hello\nworld  " })).toEqual({ text: "hello world" });
  expect(sanitizeMessageBody({ text: "   " })).toBeNull();
  expect(sanitizeMessageBody({ stickerId: "cocoa" })).toEqual({ stickerId: "cocoa" });
  expect(sanitizeMessageBody({ stickerId: "cocoa", text: "both" })).toBeNull();
  expect(sanitizeMessageBody({ stickerId: "not-a-sticker" })).toBeNull();

  const bucket: Record<string, unknown> = { a: "1", overheadLightsOn: true };
  const usage = namespaceUsage(bucket, "overheadLightsOn");
  expect(usage.keys).toBe(1);
  expect(usage.bytes).toBe(jsonByteLength("1"));
  expect(overQuota({ keys: MAX_KEYS_PER_NAMESPACE, bytes: 0 }, 1)).toBe(true);
  expect(overQuota({ keys: 0, bytes: MAX_NAMESPACE_BYTES - 2 }, 3)).toBe(true);
  expect(overQuota({ keys: 0, bytes: MAX_NAMESPACE_BYTES - 2 }, 2)).toBe(false);
});

test("storage persistence helpers hydrate valid data and garbage-collect stale room state", async () => {
  const storage = createMemoryStorage();

  const initial = { embers: 0.5, updatedAt: 100 };
  expect(await loadHearth(storage, initial)).toEqual(initial);
  const stoked = { embers: 1, updatedAt: 200 };
  await saveHearth(storage, stoked);
  expect(await loadHearth(storage, initial)).toEqual(stoked);

  const manyMessages = Array.from({ length: MAX_CHAT_HISTORY + 5 }, (_, i) => ({
    id: `m-${i}`,
    senderId: "p1",
    senderName: "Pip",
    text: `msg ${i}`,
    position: [0, 0, 0],
    timestamp: i,
  }));
  await storage.put(STORAGE_CHAT_KEY, [...manyMessages, { invalid: true }]);
  const hydratedChat = await loadChatHistory(storage);
  expect(hydratedChat).toHaveLength(MAX_CHAT_HISTORY);
  expect(hydratedChat[0].id).toBe("m-5");
  await saveChatHistory(storage, hydratedChat.slice(0, 2));
  expect(await loadChatHistory(storage)).toHaveLength(2);

  await persistRoomStateKey(storage, "tavern", "overheadLightsOn", false);
  await persistRoomStateKey(storage, "tavern", "note", "cozy");
  await storage.put(`${STORAGE_STATE_PREFIX}removed-mod:k`, "stale");
  await storage.put(`${STORAGE_STATE_PREFIX}tavern:huge`, "x".repeat(MAX_STATE_BYTES + 10));
  const state = await loadRoomState(storage, "tavern", new Set(["tavern"]));
  expect(state.get("tavern")).toEqual({ overheadLightsOn: false, note: "cozy" });
  expect(storage.data.has(`${STORAGE_STATE_PREFIX}removed-mod:k`)).toBe(false);
  expect(storage.data.has(`${STORAGE_STATE_PREFIX}tavern:huge`)).toBe(false);

  await persistRoomStateKey(storage, "tavern", "note", undefined);
  expect(storage.data.has(`${STORAGE_STATE_PREFIX}tavern:note`)).toBe(false);
});

test("weather hydration keeps cooldowns but discards old values with location fields", async () => {
  const storage = createMemoryStorage();
  const weather = { condition: "rain", changedAt: Date.now() };
  await persistRoomStateKey(storage, "tavern", "roomWeather", weather);
  await persistRoomStateKey(storage, "guestbook", "roomWeather", "custom");
  const restored = await loadRoomState(storage, "tavern");
  expect(restored.get("tavern")?.roomWeather).toEqual(weather);
  expect(restored.get("guestbook")?.roomWeather).toBe("custom");
  await persistRoomStateKey(storage, "tavern", "roomWeather", { ...weather, latitude: 42 });
  expect((await loadRoomState(storage, "tavern")).get("tavern")).toBeUndefined();
  expect(storage.data.has(`${STORAGE_STATE_PREFIX}tavern:roomWeather`)).toBe(false);
});

test("world handlers manage follow, shoulder-tap, and dm state and cleanup", () => {
  const ctx = createFakeWorldContext();
  const aliceGuest: WorldGuest = {
    id: "alice",
    roomSlug: "tavern",
    playerId: "p-alice",
    name: "Alice",
    avatarId: "bear",
    color: "#387779",
    hatColor: "#97435a",
    away: false,
  };
  const bobGuest: WorldGuest = {
    id: "bob",
    roomSlug: "arcade",
    playerId: "p-bob",
    name: "Bob",
    avatarId: "cat",
    color: "#387779",
    hatColor: "#97435a",
    away: true,
  };
  const alice = createFakeWorldSocket("alice", aliceGuest);
  const bob = createFakeWorldSocket("bob", bobGuest);
  ctx.guests.set("alice", aliceGuest);
  ctx.guests.set("bob", bobGuest);
  ctx.sockets.set("alice", alice.socket);
  ctx.sockets.set("bob", bob.socket);

  const follow = createFollowHandler();
  follow.handle(ctx, alice.socket, { type: "follow", targetId: "bob" });
  expect(bob.sent.at(-1)).toEqual({
    type: "follower",
    followerId: "alice",
    followerName: "Alice",
    active: true,
  });
  follow.onGuestRemoved?.(ctx, "alice", alice.socket.state);
  expect(bob.sent.at(-1)).toEqual({
    type: "follower",
    followerId: "alice",
    followerName: "Alice",
    active: false,
  });

  const tap = createShoulderTapHandler();
  tap.handle(ctx, alice.socket, { type: "shoulder_tap", recipientId: "bob" });
  expect(alice.sent.at(-1)).toMatchObject({ type: "shoulder_tap", senderId: "alice", recipientId: "bob" });
  expect(bob.sent.at(-1)).toMatchObject({ type: "shoulder_tap", senderId: "alice", recipientId: "bob" });
  // Immediate second tap is rate-limited.
  const countBefore = bob.sent.length;
  tap.handle(ctx, alice.socket, { type: "shoulder_tap", recipientId: "bob" });
  expect(bob.sent.length).toBe(countBefore);

  const dm = createDmHandler();
  dm.onGuestJoined?.(ctx, "alice", alice.socket);
  dm.onGuestJoined?.(ctx, "bob", bob.socket);
  dm.handle(ctx, alice.socket, { type: "dm", recipientId: "bob", text: "hi bob" });
  expect(bob.sent.at(-1)).toMatchObject({ type: "dm", message: { senderId: "alice", recipientId: "bob", text: "hi bob" } });
  // Immediate second DM hits outbox cooldown and sends dm_failed.
  dm.handle(ctx, alice.socket, { type: "dm", recipientId: "bob", text: "too fast" });
  expect(alice.sent.at(-1)).toEqual({
    type: "dm_failed",
    recipientId: "bob",
    reason: "Wait a moment and try again.",
  });
});

function createFakeRoomConnection(id: string) {
  const sent: ServerMessage[] = [];
  let state: RoomState | null = { seen: Date.now() };
  const conn = {
    id,
    readyState: WebSocket.OPEN,
    get state() {
      return state;
    },
    setState(next: RoomState | null) {
      state = next;
    },
    send(raw: string) {
      sent.push(JSON.parse(raw) as ServerMessage);
    },
  } as unknown as RoomConnection;
  return { conn, sent };
}

function createFakeRoomContext(roomName = "tavern") {
  const players = new Map<string, PlayerState>();
  const roomState = new Map<string, Record<string, unknown>>();
  const broadcasts: Array<{ msg: ServerMessage; exclude?: string[] }> = [];
  const storage = createMemoryStorage();
  const traffic = createRoomTraffic(players, (msg, exclude) => {
    broadcasts.push({ msg, exclude });
  });
  let alarmsSynced = 0;

  const ctx: RoomContext = {
    roomName,
    players,
    roomState,
    send(conn, msg) {
      conn.send(JSON.stringify(msg));
    },
    broadcast(msg, exclude) {
      broadcasts.push({ msg, exclude });
    },
    checkpoint: () => {},
    announceProfile(conn) {
      conn.send(JSON.stringify({ type: "presence", roomSlug: roomName, playerId: conn.id, token: "t".repeat(36) }));
    },
    takeCooldown: (key, ms, now) => traffic.takeCooldown(key, ms, now),
    clearCooldown: (key) => traffic.clearCooldown(key),
    checkEventRateLimit: (connId, wick) => traffic.checkEventRateLimit(connId, wick),
    consumeRateLimitOverflow: (connId) => traffic.consumeRateLimitOverflow(connId),
    relayPlayer: (connId, echo) => traffic.relayPlayer(connId, echo),
    flushPlayer: (connId, echo) => traffic.flushPlayer(connId, echo),
    clearPendingRelay: (connId, bump) => traffic.clearPendingRelay(connId, bump),
    hasPendingRelay: (connId) => traffic.hasPendingRelay(connId),
    syncAlarms: () => {
      alarmsSynced++;
    },
    scheduleAlarm: async () => {},
    storage: storage as unknown as DurableObjectStorage,
    notifyWorldClosed: () => {},
  };

  return { ctx, broadcasts, storage, traffic, getAlarmsSynced: () => alarmsSynced };
}

test("only the rink referee can publish hockey, including late joins and disconnects", async () => {
  const { ctx, broadcasts, storage } = createFakeRoomContext("skating-rink");
  const dispatcher = createRoomDispatcher();
  const { conn } = createFakeRoomConnection("pip");
  const join = { type: "ns_event", namespace: ctx.roomName, event: "hockey", payload: "join" } as const;
  await dispatcher.dispatch(ctx, conn, join);
  expect(broadcasts).toHaveLength(0);
  await dispatcher.dispatch(ctx, conn, { type: "join", name: "Pip", position: [0, 0, -1] });
  broadcasts.length = 0;
  await dispatcher.dispatch(ctx, conn, { type: "ns_state_set", namespace: ctx.roomName, key: "hockey", value: { score: 99 } });
  await dispatcher.dispatch(ctx, conn, { ...join, payload: { action: "join", id: "other" } });
  expect(broadcasts).toHaveLength(0);
  await dispatcher.dispatch(ctx, conn, join);
  expect(broadcasts).toHaveLength(1);
  const welcome: WelcomeDraft = {
    type: "welcome", selfId: "jun", players: {}, recentChat: [], roomState: {}, serverTime: Date.now(),
  };
  const restored = createRoomDispatcher();
  for (const handler of restored.handlers) await handler.onStart?.(ctx);
  for (const handler of restored.handlers) await handler.onAlarm?.(ctx, Date.now());
  for (const handler of restored.handlers) handler.onWelcome?.(ctx, createFakeRoomConnection("jun").conn, welcome);
  expect(welcome.roomState[ctx.roomName].hockey).toMatchObject({ teams: { Red: ["pip"], Blue: [] } });
  for (const handler of restored.handlers) handler.onClose?.(ctx, conn.id, 1000);
  expect(broadcasts.map(({ msg }) => msg)).toContainEqual(expect.objectContaining({
    type: "ns_state_updated", namespace: ctx.roomName, key: "hockey", value: null,
  }));
  expect(ctx.roomState.get(ctx.roomName)?.hockey).toBeUndefined();
  expect(storage.data.has("pickup-hockey")).toBe(false);
  expect(storage.data.has(STORAGE_STATE_PREFIX + ctx.roomName + ":hockey")).toBe(false);
});

test("tennis survives room hibernation, rejects guest scores and prunes missing players", async () => {
  const { ctx, broadcasts, storage } = createFakeRoomContext("tennis");
  const { dispatch } = createRoomDispatcher();
  const { conn } = createFakeRoomConnection("pip");
  await dispatch(ctx, conn, { type: "join", name: "Pip", position: [-4, 0, 0] });
  broadcasts.length = 0;
  await dispatch(ctx, conn, { type: "ns_state_set", namespace: "tennis", key: "match", value: { score: 99 } });
  expect(broadcasts).toHaveLength(0);
  await dispatch(ctx, conn, {
    type: "ns_event", namespace: "tennis", event: "play", payload: { action: "join", size: 2 },
  });
  const restored = createRoomDispatcher();
  const welcome: WelcomeDraft = {
    type: "welcome", selfId: "jun", players: {}, recentChat: [], roomState: {}, serverTime: Date.now(),
  };
  for (const handler of restored.handlers) await handler.onStart?.(ctx);
  for (const handler of restored.handlers) await handler.onAlarm?.(ctx, Date.now());
  for (const handler of restored.handlers) handler.onWelcome?.(ctx, createFakeRoomConnection("jun").conn, welcome);
  expect(welcome.roomState.tennis.match).toMatchObject({ phase: "waiting", teams: { west: ["pip"], east: [] } });
  ctx.players.clear();
  for (const handler of restored.handlers) await handler.onAlarm?.(ctx, Date.now());
  expect(broadcasts.at(-1)?.msg).toMatchObject({ type: "ns_state_updated", namespace: "tennis", key: "match", value: null });
  expect(storage.data.has("tennis-match")).toBe(false);
});

test("rapid snowball pose changes share the normal player relay", async () => {
  const { ctx, broadcasts } = createFakeRoomContext("town-square");
  const { dispatch } = createRoomDispatcher();
  const guest = createFakeRoomConnection("guest").conn;
  await dispatch(ctx, guest, { type: "join", name: "Guest", position: [-0.9, 0, 1.6] });
  broadcasts.length = 0;
  for (const type of ["pickup_snowball", "aim_snowball", "drop_snowball", "pickup_snowball"] as const) {
    await dispatch(ctx, guest, { type });
  }
  expect(broadcasts.length).toBeLessThan(4);
  expect(ctx.hasPendingRelay(guest.id)).toBe(true);
  ctx.flushPlayer(guest.id);
  expect(broadcasts.at(-1)).toMatchObject({
    msg: { type: "player_updated", player: { id: guest.id, snowball: "held" } }, exclude: undefined,
  });
});

test("only a nearby pile arms a guest; aiming is required and dropping or opting out clears it", async () => {
  const { ctx, broadcasts } = createFakeRoomContext("town-square");
  const { dispatch } = createRoomDispatcher();
  const alice = createFakeRoomConnection("alice").conn;
  const bob = createFakeRoomConnection("bob").conn;
  await dispatch(ctx, alice, { type: "join", name: "Alice", position: [0, 0, 5] });
  await dispatch(ctx, bob, { type: "join", name: "Bob", position: [0, 0, 1] });
  const player = ctx.players.get(alice.id)!;
  const toss = { type: "throw_snowball", targetId: bob.id } as const;
  await dispatch(ctx, alice, { type: "pickup_snowball" });
  await dispatch(ctx, alice, { type: "aim_snowball" });
  expect(player.snowball).toBeUndefined();
  await dispatch(ctx, alice, toss);
  player.position = [-0.9, 0, 1.6];
  await dispatch(ctx, alice, { type: "pickup_snowball" });
  await dispatch(ctx, alice, toss);
  expect(player.snowball).toBe("held");
  player.position = [0, 0, 5];
  await dispatch(ctx, alice, { type: "aim_snowball" });
  expect(player.snowball).toBe("aiming");
  await dispatch(ctx, alice, { type: "drop_snowball" });
  await dispatch(ctx, alice, toss);
  expect(player.snowball).toBeUndefined();
  player.position = [-0.9, 0, 1.6];
  await dispatch(ctx, alice, { type: "pickup_snowball" });
  await dispatch(ctx, alice, { type: "update_profile", snowballsOff: true });
  await dispatch(ctx, alice, { type: "pickup_snowball" });
  expect(player.snowball).toBeUndefined();
  expect(broadcasts.some(({ msg }) => msg.type === "snowball")).toBe(false);
});

test("only nearby Town Square guests can trigger a shared snowman smooch", async () => {
  const smooch = { type: "ns_event", namespace: "town-square", event: "smooch", payload: null } as const;
  for (const room of ["tavern", "town-square"]) {
    const { ctx, broadcasts } = createFakeRoomContext(room);
    const { dispatch } = createRoomDispatcher();
    const { conn } = createFakeRoomConnection("jun");
    await dispatch(ctx, conn, { type: "join", name: "Jun", position: [0, 0, 1] });
    broadcasts.length = 0;
    await dispatch(ctx, conn, smooch);
    ctx.players.get(conn.id)!.position = [6.2, 0, -1.5];
    await dispatch(ctx, conn, { ...smooch, payload: "custom text" });
    expect(broadcasts).toEqual([]);
    await dispatch(ctx, conn, smooch);
    await dispatch(ctx, conn, smooch);
    expect(broadcasts).toEqual(room === "town-square" ? [
      { msg: { ...smooch, senderId: conn.id, timestamp: expect.any(Number) } },
    ] : []);
  }
});

test("wisps wait five online minutes, then triple only the time spent downstairs", () => {
  const minute = 60_000;
  const start = wispStartAt(0, "tavern", 0);
  expect(start).toBe(5 * minute);
  const carried = wispAgeMs(start, "tavern", 4 * minute);
  // Two minutes offline between sockets don't count.
  const downstairs = wispStartAt(carried, "basement", 6 * minute);
  expect(downstairs).toBe(7 * minute);
  const afterTwo = wispAgeMs(downstairs, "basement", 9 * minute);
  expect(afterTwo).toBe(11 * minute);
  const upstairs = wispStartAt(afterTwo, "tavern", 9 * minute);
  expect(wispAgeMs(upstairs, "tavern", 10 * minute)).toBe(12 * minute);
  expect(wispAgeMs(upstairs, "tavern", 100 * minute)).toBe(20 * minute);
  for (const malformed of [-1, NaN, Infinity, "500000"]) {
    expect(wispStartAt(malformed, "basement", 0)).toBe(5 * minute);
  }
});

test("the room broadcasts a bounded wisp clock and freshens only the sender", async () => {
  const { ctx, broadcasts } = createFakeRoomContext("basement");
  const dispatcher = createRoomDispatcher();
  const { conn } = createFakeRoomConnection("alice");
  const bob = createFakeRoomConnection("bob").conn;
  await dispatcher.dispatch(ctx, conn, { type: "freshen_up" });
  expect(broadcasts).toHaveLength(0);
  await dispatcher.dispatch(ctx, bob, { type: "join", name: "Bob", wispAgeMs: 600_000 });
  const before = ctx.players.get(bob.id)!.wispsAt;
  await dispatcher.dispatch(ctx, conn, { type: "join", name: "Alice", wispAgeMs: 1e20 });
  const { joinedAt } = ctx.players.get(conn.id)!;
  expect(broadcasts.at(-1)?.msg).toMatchObject({
    type: "player_joined", player: { wispsAt: joinedAt - 300_000 },
  });
  await dispatcher.dispatch(ctx, conn, { type: "freshen_up", id: bob.id });
  const reset = ctx.players.get(conn.id)!.wispsAt!;
  expect(reset).toBeGreaterThanOrEqual(joinedAt + 300_000);
  expect(ctx.players.get(bob.id)!.wispsAt).toBe(before);
  expect(broadcasts.at(-1)?.msg).toMatchObject({
    type: "player_updated", player: { id: conn.id, wispsAt: reset, joinedAt },
  });
  expect(broadcasts.at(-1)?.exclude).toBeUndefined();
});

test("snowballs use room positions, broadcast once and independently limit throws and hits", async () => {
  const { ctx, broadcasts } = createFakeRoomContext("town-square");
  const { dispatch } = createRoomDispatcher();
  const guests = ["alice", "bob", "jun"].map((id) => createFakeRoomConnection(id).conn);
  for (const [i, conn] of guests.entries()) {
    await dispatch(ctx, conn, { type: "join", name: conn.id, position: [0 - i, 0, 1] });
  }
  const [alice, bob, jun] = guests;
  const ready = async (conn: RoomConnection) => {
    await dispatch(ctx, conn, { type: "pickup_snowball" });
    await dispatch(ctx, conn, { type: "aim_snowball" });
    expect(ctx.players.get(conn.id)?.snowball).toBe("aiming");
  };
  for (const guest of guests) await ready(guest);
  const throws = () => broadcasts.filter(({ msg }) => msg.type === "snowball");
  broadcasts.length = 0;
  await dispatch(ctx, alice, { type: "throw_snowball", targetId: bob.id, senderId: jun.id, from: [9, 9, 9] } as ClientMessage);
  expect(ctx.players.get(alice.id)?.snowball).toBeUndefined();
  await ready(alice);
  await dispatch(ctx, alice, { type: "throw_snowball", targetId: jun.id });
  await dispatch(ctx, jun, { type: "throw_snowball", targetId: bob.id });
  expect(throws()).toEqual([{ msg: {
    type: "snowball", senderId: alice.id, targetId: bob.id, from: [0, 0, 1], at: expect.any(Number),
  } }]);
  await dispatch(ctx, bob, { type: "throw_snowball", targetId: alice.id });
  expect(throws()).toHaveLength(2);
  expect(ctx.players.get(jun.id)?.snowball).toBe("aiming");
  expect(ctx.players.get(alice.id)?.snowball).toBe("aiming");
  expect(ctx.players.get(bob.id)?.snowball).toBeUndefined();
});

test("snowballs respect snowy rooms, membership, distance and saved or live opt-outs", async () => {
  const { dispatch } = createRoomDispatcher();
  const alice = createFakeRoomConnection("alice").conn;
  const bob = createFakeRoomConnection("bob").conn;
  const toss = { type: "throw_snowball", targetId: bob.id } as const;
  for (const room of ["tavern", "beach", "skating-rink"]) {
    const { ctx, broadcasts } = createFakeRoomContext(room);
    const throws = () => broadcasts.filter(({ msg }) => msg.type === "snowball");
    await dispatch(ctx, bob, { type: "join", name: "Bob", position: [0, 0, 1] });
    await dispatch(ctx, alice, toss);
    await dispatch(ctx, alice, { type: "join", name: "Alice", position: [0, 0, 5.4], snowballsOff: true });
    await dispatch(ctx, alice, { type: "pickup_snowball" });
    expect(ctx.players.get(alice.id)?.snowball).toBeUndefined();
    await dispatch(ctx, bob, { ...toss, targetId: alice.id });
    await dispatch(ctx, alice, toss);
    await dispatch(ctx, alice, { type: "update_profile", snowballsOff: false });
    await dispatch(ctx, alice, { type: "pickup_snowball" });
    await dispatch(ctx, alice, { type: "aim_snowball" });
    expect(ctx.players.get(alice.id)?.snowball).toBe(room === "skating-rink" ? "aiming" : undefined);
    await dispatch(ctx, alice, { ...toss, targetId: alice.id });
    await dispatch(ctx, alice, { ...toss, targetId: "missing" });
    await dispatch(ctx, bob, { type: "update_profile", snowballsOff: true });
    await dispatch(ctx, alice, toss);
    await dispatch(ctx, bob, { type: "update_profile", snowballsOff: false });
    ctx.players.get(bob.id)!.position = [0, 0, -9];
    await dispatch(ctx, alice, toss);
    expect(throws()).toHaveLength(0);
    ctx.players.get(bob.id)!.position = [0, 0, 1];
    await dispatch(ctx, alice, toss);
    expect(throws()).toHaveLength(room === "skating-rink" ? 1 : 0);
  }
});

test("snowball melt math carries seamlessly across cold and warm rooms and clamps malformed input", () => {
  const start = snowballMeltsAt(SNOWBALL_MELT_MS, "town-square", 10_000)!;
  expect(start).toBe(10_000 + SNOWBALL_MELT_MS);
  // After 15s outdoors, 30s of cold-equivalent budget remains (life = 2/3).
  const carried = snowballRemainingMs(start, "town-square", 25_000);
  expect(carried).toBe(SNOWBALL_MELT_MS - 15_000);
  expect(snowballLife(start, "town-square", 25_000)).toBeCloseTo(2 / 3, 5);
  // Carrying into a warm room keeps the same visual life while melting faster.
  const indoors = snowballMeltsAt(carried, "tavern", 26_000)!;
  expect(indoors).toBe(26_000 + Math.round(carried / SNOWBALL_WARM_MELT_RATE));
  expect(snowballLife(indoors, "tavern", 26_000)).toBeCloseTo(2 / 3, 5);
  // Returning to a snowy room slows melting back down without jumping life.
  const leftAfterWarm = snowballRemainingMs(indoors, "tavern", 36_000);
  expect(leftAfterWarm).toBe(carried - 10_000 * SNOWBALL_WARM_MELT_RATE);
  const backOutside = snowballMeltsAt(leftAfterWarm, "skating-rink", 36_000)!;
  expect(snowballLife(backOutside, "skating-rink", 36_000)).toBeCloseTo(
    snowballLife(indoors, "tavern", 36_000),
    5,
  );
  // Malformed or expired values yield no snowball; huge values clamp to SNOWBALL_MELT_MS.
  for (const bad of [0, -100, NaN, Infinity, "10000", null, undefined]) {
    expect(snowballMeltsAt(bad, "tavern", 0)).toBeUndefined();
  }
  expect(snowballMeltsAt(1e20, "town-square", 1000)).toBe(1000 + SNOWBALL_MELT_MS);
});

test("carried snowballs can be aimed and thrown in non-snowy rooms and melt on alarm or late actions", async () => {
  const { ctx, broadcasts } = createFakeRoomContext("tavern");
  const dispatcher = createRoomDispatcher();
  const { dispatch, handlers } = dispatcher;
  const snowballs = handlers.find((h) => h.name === "snowballs")!;
  const alice = createFakeRoomConnection("alice").conn;
  const bob = createFakeRoomConnection("bob").conn;

  await dispatch(ctx, bob, { type: "join", name: "Bob", position: [0, 0, 1] });
  await dispatch(ctx, alice, {
    type: "join",
    name: "Alice",
    position: [0, 0, 2],
    snowball: "aiming",
    snowballRemainingMs: 15_000,
  });
  const player = ctx.players.get(alice.id)!;
  expect(player.snowball).toBe("held");
  expect(player.snowballMeltsAt).toBe(player.joinedAt + Math.round(15_000 / SNOWBALL_WARM_MELT_RATE));
  expect(snowballs.nextAlarmAt?.()).toBe(player.snowballMeltsAt);
  expect(broadcasts.at(-1)?.msg).toMatchObject({
    type: "player_joined",
    player: { id: alice.id, snowball: "held", snowballMeltsAt: player.snowballMeltsAt },
  });

  // Aiming and throwing work in the Tavern when carrying a snowball.
  await dispatch(ctx, alice, { type: "aim_snowball" });
  expect(player.snowball).toBe("aiming");
  broadcasts.length = 0;
  await dispatch(ctx, alice, { type: "throw_snowball", targetId: bob.id });
  expect(player.snowball).toBeUndefined();
  expect(player.snowballMeltsAt).toBeUndefined();
  expect(snowballs.nextAlarmAt?.()).toBeUndefined();
  expect(broadcasts.some(({ msg }) => msg.type === "snowball" && msg.targetId === bob.id)).toBe(true);

  // Melting on alarm clears the snowball and broadcasts to peers and self.
  const carol = createFakeRoomConnection("carol").conn;
  await dispatch(ctx, carol, {
    type: "join",
    name: "Carol",
    position: [1, 0, 2],
    snowball: "held",
    snowballRemainingMs: 9_000,
  });
  const carolState = ctx.players.get(carol.id)!;
  const meltsAt = carolState.snowballMeltsAt!;
  expect(snowballs.nextAlarmAt?.()).toBe(meltsAt);
  broadcasts.length = 0;
  await snowballs.onAlarm?.(ctx, meltsAt);
  expect(carolState.snowball).toBeUndefined();
  expect(carolState.snowballMeltsAt).toBeUndefined();
  expect(snowballs.nextAlarmAt?.()).toBeUndefined();
  expect(broadcasts.at(-1)).toMatchObject({
    msg: { type: "player_updated", player: { id: carol.id, snowball: undefined } },
    exclude: undefined,
  });

  // A snowball already past its melt timestamp cannot be aimed or thrown even before alarm ticks.
  const dan = createFakeRoomConnection("dan").conn;
  await dispatch(ctx, dan, {
    type: "join",
    name: "Dan",
    position: [1, 0, 1],
    snowball: "held",
    snowballRemainingMs: 9_000,
  });
  const danState = ctx.players.get(dan.id)!;
  danState.snowballMeltsAt = Date.now() - 1;
  broadcasts.length = 0;
  await dispatch(ctx, dan, { type: "aim_snowball" });
  expect(danState.snowball).toBeUndefined();
  expect(danState.snowballMeltsAt).toBeUndefined();
  expect(broadcasts.some(({ msg }) => msg.type === "player_updated" && msg.player.id === dan.id)).toBe(true);

  // Hibernation restore re-registers the melt alarm and broadcasts expiry even without prior relay state.
  const eve = createFakeRoomConnection("eve").conn;
  const restoredAt = Date.now() + 12_000;
  const restoredPlayers = new Map<string, PlayerState>([
    [eve.id, { ...carolState, id: eve.id, snowball: "held", snowballMeltsAt: restoredAt }],
  ]);
  const restoredBroadcasts: { msg: ServerMessage; exclude?: string[] }[] = [];
  const traffic = createRoomTraffic(restoredPlayers, (msg, exclude) => {
    restoredBroadcasts.push({ msg, exclude });
  });
  const restoredCtx: RoomContext = { ...ctx, players: restoredPlayers, flushPlayer: traffic.flushPlayer };
  snowballs.onRestore?.(restoredCtx, eve, { seen: Date.now(), player: restoredPlayers.get(eve.id)! });
  expect(snowballs.nextAlarmAt?.()).toBe(restoredAt);
  await snowballs.onAlarm?.(restoredCtx, restoredAt);
  expect(restoredPlayers.get(eve.id)?.snowball).toBeUndefined();
  expect(restoredBroadcasts).toEqual([
    { msg: { type: "player_updated", player: restoredPlayers.get(eve.id)! }, exclude: undefined },
  ]);
  expect(snowballs.nextAlarmAt?.()).toBeUndefined();
});

test("validateStickerBody accepts valid stickers and rejects mixed or unknown payloads", () => {
  expect(validateStickerBody({ stickerId: "cocoa" })).toEqual({ stickerId: "cocoa" });
  expect(validateStickerBody({ stickerId: "wave" })).toEqual({ stickerId: "wave" });
  expect(validateStickerBody({ stickerId: "cocoa", text: "hi" })).toBeNull();
  expect(validateStickerBody({ stickerId: "unknown" })).toBeNull();
  expect(validateStickerBody({ text: "hello" })).toBeNull();
});

test("a skater's pending first step onto the ice arrives before their trick", async () => {
  const { ctx, broadcasts } = createFakeRoomContext("skating-rink");
  const { dispatch } = createRoomDispatcher();
  const { conn } = createFakeRoomConnection("jun");
  await dispatch(ctx, conn, { type: "join", name: "Jun", gait: "skate", position: [0, 0, 2.5] });
  ctx.flushPlayer(conn.id);
  broadcasts.length = 0;
  ctx.players.get(conn.id)!.position = [0, 0, 2.3];
  ctx.relayPlayer(conn.id, false);
  expect(ctx.hasPendingRelay(conn.id)).toBe(true);
  await dispatch(ctx, conn, { type: "ns_event", namespace: "skating-rink", event: "trick", payload: "jump" });
  expect(broadcasts.map(({ msg }) => msg)).toMatchObject([
    { type: "player_updated", player: { position: [0, 0, 2.3] } },
    { type: "ns_event", senderId: conn.id, payload: "jump" },
  ]);
  expect(ctx.hasPendingRelay(conn.id)).toBe(false);
});

test("tricks reject invalid IDs and limit all moves together per skater", async () => {
  const { ctx, broadcasts } = createFakeRoomContext("skating-rink");
  const { dispatch } = createRoomDispatcher();
  const jun = createFakeRoomConnection("jun").conn;
  const pip = createFakeRoomConnection("pip").conn;
  const trick = { type: "ns_event", namespace: "skating-rink", event: "trick", payload: "spin" } as const;
  await dispatch(ctx, jun, { type: "join", name: "Jun", gait: "skate" });
  await dispatch(ctx, pip, { type: "join", name: "Pip" });
  await dispatch(ctx, pip, trick);
  await dispatch(ctx, pip, { type: "set_gait", gait: "skate" });
  await dispatch(ctx, jun, { ...trick, payload: "unknown" });
  await dispatch(ctx, jun, trick);
  await dispatch(ctx, jun, { ...trick, payload: "jump" });
  await dispatch(ctx, pip, { ...trick, payload: "axel" });
  expect(broadcasts.filter(({ msg }) => msg.type === "ns_event")).toMatchObject([
    { msg: { senderId: "jun", payload: "spin" } },
    { msg: { senderId: "pip", payload: "axel" } },
  ]);
});

test("namespace handler enforces shared rate limit before emote cooldown and delegates hooks", async () => {
  const { ctx, broadcasts } = createFakeRoomContext("tavern");
  const alice = createFakeRoomConnection("alice");
  ctx.players.set("alice", {
    id: "alice",
    name: "Alice",
    color: "#c2410c",
    avatarId: "bear",
    hatColor: "#b91c1c",
    position: [0, 0, 0],
    rotationY: 0,
    joinedAt: Date.now(),
  });

  const namespace = createNamespaceHandler();
  namespace.registerNamespaceEventHook(createEmotesHook());

  // First emote succeeds and broadcasts both ns_event and chat action line.
  await namespace.handle(ctx, alice.conn, {
    type: "ns_event",
    namespace: EMOTE_NAMESPACE,
    event: EMOTE_EVENT,
    payload: "wave",
  });
  expect(broadcasts.map((b) => b.msg.type)).toEqual(["ns_event", "chat"]);
  expect(broadcasts[1].msg).toMatchObject({
    type: "chat",
    message: { senderId: "alice", text: "waves", kind: "action" },
  });

  // Immediate second emote is blocked by emote cooldown.
  const afterFirst = broadcasts.length;
  await namespace.handle(ctx, alice.conn, {
    type: "ns_event",
    namespace: EMOTE_NAMESPACE,
    event: EMOTE_EVENT,
    payload: "cheer",
  });
  expect(broadcasts.length).toBe(afterFirst);

  // Exhaust the shared event rate limit and verify custom hooks are not invoked once limited.
  let hookCalled = false;
  namespace.registerNamespaceEventHook({
    namespace: "custom-mod",
    beforeBroadcast() {
      hookCalled = true;
      return { allow: true };
    },
  });
  for (let i = 0; i < MAX_EVENTS_PER_SECOND; i++) {
    ctx.checkEventRateLimit("alice");
  }
  await namespace.handle(ctx, alice.conn, {
    type: "ns_event",
    namespace: "custom-mod",
    event: "ping",
    payload: null,
  });
  expect(hookCalled).toBe(false);

  // Protected server-owned keys are blocked from direct ns_state_set writes.
  const beforeProtected = broadcasts.length;
  await namespace.handle(ctx, alice.conn, {
    type: "ns_state_set",
    namespace: "tavern",
    key: "candles",
    value: { holder: "alice", out: [] },
  });
  expect(broadcasts.length).toBe(beforeProtected);
});

test("Factory presence accepts only known cues and leaves seated activities intact", async () => {
  const { ctx, broadcasts } = createFakeRoomContext();
  const dispatcher = createRoomDispatcher();
  const { conn } = createFakeRoomConnection("alice");
  await dispatcher.dispatch(ctx, conn, { type: "join", name: "Alice", nametagStatus: "viewing_factory" });
  expect(broadcasts.at(-1)?.msg).toMatchObject({ type: "player_joined", player: { nametagStatus: "viewing_factory" } });
  const player = ctx.players.get("alice")!;
  player.seatId = "east-left";
  player.activity = "journal";
  broadcasts.length = 0;
  for (const status of ["viewing_factory", "private draft", {}, undefined]) {
    await dispatcher.dispatch(ctx, conn, { type: "nametag_status", status });
  }
  expect(broadcasts).toHaveLength(0);
  expect(player.nametagStatus).toBe("viewing_factory");
  for (const status of ["typing_chat", "viewing_factory", "typing_chat", "typing_idea"]) {
    await dispatcher.dispatch(ctx, conn, { type: "nametag_status", status, draft: "private draft" });
  }
  expect(player.nametagStatus).toBe("viewing_factory");
  expect(broadcasts).toHaveLength(0);
  await expect.poll(() => broadcasts.length).toBe(1);
  expect(broadcasts.at(-1)).toMatchObject({
    msg: { type: "player_updated", player: { nametagStatus: "typing_idea", activity: "journal" } },
    exclude: ["alice"],
  });
  expect(JSON.stringify(broadcasts)).not.toContain("private draft");
  await dispatcher.dispatch(ctx, conn, { type: "nametag_status", status: "typing_chat" });
  await dispatcher.dispatch(ctx, conn, { type: "nametag_status", status: null });
  if (ctx.hasPendingRelay("alice")) ctx.flushPlayer("alice");
  expect(player.nametagStatus).toBeNull();
  await dispatcher.dispatch(ctx, conn, { type: "nametag_status", status: "viewing_factory" });
  await expect.poll(() => player.nametagStatus).toBe("viewing_factory");
  await dispatcher.dispatch(ctx, conn, { type: "nametag_status", status: null });
  if (ctx.hasPendingRelay("alice")) ctx.flushPlayer("alice");
  expect(broadcasts).toHaveLength(4);
  expect(player).toMatchObject({ nametagStatus: null, seatId: "east-left", activity: "journal" });
});

test("chat reactions belong to joined guests and survive room history reloads", async () => {
  const { ctx, broadcasts, storage } = createFakeRoomContext();
  const dispatcher = createRoomDispatcher();
  const alice = createFakeRoomConnection("alice").conn;
  const bob = createFakeRoomConnection("bob").conn;
  await dispatcher.dispatch(ctx, alice, { type: "join", name: "Alice" });
  await dispatcher.dispatch(ctx, alice, { type: "chat", text: "Welcome!" });
  const chat = broadcasts.at(-1)!.msg;
  if (chat.type !== "chat") throw new Error("Expected a chat message");
  const messageId = chat.message.id;
  const reaction = { type: "chat_reaction", messageId, emoji: "☕" } as const;
  broadcasts.length = 0;
  await dispatcher.dispatch(ctx, bob, reaction);
  await dispatcher.dispatch(ctx, alice, { ...reaction, messageId: "unknown" });
  await dispatcher.dispatch(ctx, alice, { ...reaction, emoji: "nope" } as never);
  await dispatcher.dispatch(ctx, alice, { ...reaction, emoji: null });
  expect(broadcasts).toHaveLength(0);

  await dispatcher.dispatch(ctx, bob, { type: "join", name: "Bob" });
  broadcasts.length = 0;
  await dispatcher.dispatch(ctx, bob, { ...reaction, playerId: "alice" } as never);
  await dispatcher.dispatch(ctx, bob, reaction);
  await dispatcher.dispatch(ctx, bob, { ...reaction, emoji: "😂" });
  expect(broadcasts).toEqual([{ msg: { type: "chat_reaction", messageId, reactions: { bob: "☕" } } }]);
  await dispatcher.dispatch(ctx, alice, reaction);
  ctx.clearCooldown("reaction:bob");
  await dispatcher.dispatch(ctx, bob, { ...reaction, emoji: "❄️" });
  expect(broadcasts.at(-1)?.msg).toMatchObject({ reactions: { alice: "☕", bob: "❄️" } });
  ctx.clearCooldown("reaction:alice");
  await dispatcher.dispatch(ctx, alice, { ...reaction, emoji: null });
  expect(broadcasts.at(-1)?.msg).toEqual({ type: "chat_reaction", messageId, reactions: { bob: "❄️" } });
  const [saved] = await loadChatHistory(storage);
  expect(saved.reactions).toEqual({ bob: "❄️" });
  expect(saved.timestamp).toBe(chat.message.timestamp);
  dispatcher.get("chat")!.onClose?.(ctx, bob.id, 1000);
  expect((await loadChatHistory(storage))[0].reactions).toEqual({});
});

test("createRoomDispatcher wires all CozyRoomServer handlers without conflicts and handles core messages", async () => {
  const { ctx, broadcasts } = createFakeRoomContext("tavern");
  const dispatcher = createRoomDispatcher();

  const expectedTypes: ClientMessage["type"][] = [
    "ping",
    "join",
    "freshen_up",
    "away",
    "nametag_status",
    "look",
    "update_profile",
    "move",
    "set_gait",
    "chat",
    "chat_reaction",
    "confirm_serving",
    "set_down",
    "take_order",
    "take_dish",
    "set_activity",
    "stoke",
    "candle",
    "ns_event",
    "ns_state_set",
  ];
  for (const type of expectedTypes) {
    expect(dispatcher.get(type), `missing handler for ${type}`).toBeDefined();
  }

  for (const h of dispatcher.handlers) await h.onStart?.(ctx);

  const alice = createFakeRoomConnection("alice");
  const welcome: WelcomeDraft = {
    type: "welcome",
    selfId: "alice",
    players: {},
    recentChat: [],
    roomState: {},
    serverTime: Date.now(),
  };
  for (const h of dispatcher.handlers) h.onWelcome?.(ctx, alice.conn, welcome);
  expect(welcome.hearth).toBeDefined();
  expect(welcome.settings).toBeDefined();
  expect(welcome.roomState.tavern?.candles).toBeDefined();

  // Join -> chat with sticker -> stoke hearth -> take lighter -> disconnect cleanup.
  await dispatcher.dispatch(ctx, alice.conn, { type: "join", name: "Alice" });
  expect(ctx.players.get("alice")?.name).toBe("Alice");
  expect(broadcasts.at(-1)?.msg).toMatchObject({ type: "player_joined", player: { id: "alice", name: "Alice" } });

  await dispatcher.dispatch(ctx, alice.conn, { type: "chat", stickerId: "cocoa" });
  expect(broadcasts.at(-1)?.msg).toMatchObject({
    type: "chat",
    message: { senderId: "alice", stickerId: "cocoa" },
  });

  await dispatcher.dispatch(ctx, alice.conn, { type: "stoke" });
  expect(alice.sent.at(-1)).toMatchObject({ type: "hearth_stoked", byYou: true });

  await dispatcher.dispatch(ctx, alice.conn, {
    type: "ns_event",
    namespace: EMOTE_NAMESPACE,
    event: EMOTE_EVENT,
    payload: "wave",
  });
  expect(broadcasts.some((b) => b.msg.type === "chat" && b.msg.message.kind === "action")).toBe(true);

  await dispatcher.dispatch(ctx, alice.conn, { type: "candle", action: { kind: "take" } });
  const candleHandler = dispatcher.get("candle")!;
  expect(broadcasts.at(-1)?.msg).toMatchObject({
    type: "ns_state_updated",
    namespace: "tavern",
    key: "candles",
    value: { holder: "alice" },
  });
  expect(candleHandler.nextAlarmAt?.()).toBeGreaterThan(Date.now());

  for (const h of dispatcher.handlers) h.onClose?.(ctx, "alice", 1000);
  expect(candleHandler.nextAlarmAt?.()).toBeUndefined();
});

test("chat handler omits pre-arrival history on welcome while keeping reaction targets across reconnects", async () => {
  const { ctx, broadcasts, storage } = createFakeRoomContext("tavern");
  const dispatcher = createRoomDispatcher();
  const alice = createFakeRoomConnection("alice").conn;
  const bob = createFakeRoomConnection("bob").conn;

  await dispatcher.dispatch(ctx, alice, { type: "join", name: "Alice" });
  await dispatcher.dispatch(ctx, alice, { type: "chat", text: "Earlier chat" });
  const sent = broadcasts.at(-1)!.msg;
  if (sent.type !== "chat") throw new Error("Expected a chat message");
  expect(await loadChatHistory(storage)).toHaveLength(1);

  const bobWelcome: WelcomeDraft = {
    type: "welcome",
    selfId: "bob",
    players: {},
    recentChat: [],
    roomState: {},
    serverTime: Date.now(),
  };
  for (const h of dispatcher.handlers) h.onWelcome?.(ctx, bob, bobWelcome);
  expect(bobWelcome.recentChat).toEqual([]);

  // Even after a simulated hibernation restart, newly connecting guests still get no history.
  const restarted = createRoomDispatcher();
  for (const h of restarted.handlers) await h.onStart?.(ctx);
  const carol = createFakeRoomConnection("carol").conn;
  const carolWelcome: WelcomeDraft = {
    type: "welcome",
    selfId: "carol",
    players: {},
    recentChat: [],
    roomState: {},
    serverTime: Date.now(),
  };
  for (const h of restarted.handlers) h.onWelcome?.(ctx, carol, carolWelcome);
  expect(carolWelcome.recentChat).toEqual([]);

  // When the sole guest briefly disconnects and rejoins, their prior reaction is cleared
  // on disconnect, while the message remains reactable on reconnect.
  await dispatcher.dispatch(ctx, alice, { type: "chat_reaction", messageId: sent.message.id, emoji: "❤️" });
  for (const h of dispatcher.handlers) h.onClose?.(ctx, alice.id, 1006);
  ctx.players.delete(alice.id);
  await Promise.resolve();
  expect((await loadChatHistory(storage))[0].reactions).toEqual({});

  await dispatcher.dispatch(ctx, alice, { type: "join", name: "Alice" });
  broadcasts.length = 0;
  await dispatcher.dispatch(ctx, alice, { type: "chat_reaction", messageId: sent.message.id, emoji: "☕" });
  expect(broadcasts).toEqual([
    { msg: { type: "chat_reaction", messageId: sent.message.id, reactions: { alice: "☕" } } },
  ]);
});

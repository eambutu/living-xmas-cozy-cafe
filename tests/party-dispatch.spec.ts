import { expect, test } from "@playwright/test";
import {
  createDispatcher,
  withinFrameLimit,
  type RoomFeatureHandler,
  type WorldConnection,
  type WorldContext,
  type WorldState,
} from "../party/dispatch";
import { createDmHandler } from "../party/handlers/world/dm";
import { createFollowHandler } from "../party/handlers/world/follow";
import { createShoulderTapHandler } from "../party/handlers/world/shoulder-tap";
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
    removeGuest: () => {},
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

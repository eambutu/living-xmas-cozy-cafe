import { expect, test } from "@playwright/test";
import type { RoomConnection, RoomContext, WorldConnection, WorldContext, WorldState } from "../party/dispatch";
import { createActivitiesHandler } from "../party/handlers/activities";
import { createMovementHandler } from "../party/handlers/movement";
import { createPresenceHandler } from "../party/handlers/presence";
import { createServingsHandler } from "../party/handlers/servings";
import { createSnowballsHandler } from "../party/handlers/snowballs";
import { createModerationHandler } from "../party/handlers/world/moderation";
import { signModToken } from "../party/moderation-token";
import {
  KICKED_CLOSE_CODE,
  MAINTAINER_LOGIN,
  type PlayerState,
  type ServerMessage,
  type WorldEvent,
  type WorldGuest,
} from "../party/protocol";
import {
  admitVisitor,
  generateVisitorKey,
  signVisitorId,
  verifyVisitorToken,
} from "../party/visitor-identity";

const MOD_SECRET = "test-moderation-secret-fedcba9876543210";

function createRoom(options: { key?: string }) {
  const servings = createServingsHandler();
  const snowballs = createSnowballsHandler();
  const activities = createActivitiesHandler({ servings });
  const movement = createMovementHandler({ servings, activities });
  const presence = createPresenceHandler({ servings, movement, snowballs });
  const players = new Map<string, PlayerState>();
  const sent = new Map<string, ServerMessage[]>();
  const ctx = {
    roomName: "tavern",
    players,
    roomState: new Map(),
    takeCooldown: () => true,
    clearCooldown: () => {},
    clearPendingRelay: () => {},
    announceProfile: () => {},
    broadcast: () => {},
    syncAlarms: () => {},
    send: (conn: RoomConnection, msg: ServerMessage) => sent.get(conn.id)?.push(msg),
    ...(options.key
      ? { admitVisitor: (visitorId: unknown, token: unknown) => admitVisitor(visitorId, token, options.key!) }
      : {}),
  } as unknown as RoomContext;

  async function join(id: string, visitorId?: string, visitorToken?: string) {
    if (!sent.has(id)) sent.set(id, []);
    const conn = { id, readyState: WebSocket.OPEN, state: { seen: 0 }, send() {}, close() {} } as unknown as RoomConnection;
    await presence.handle(ctx, conn, {
      type: "join",
      visitorId,
      visitorToken,
      name: "Guest",
      color: "#387779",
      hatColor: "#97435a",
      avatarId: "classic",
      position: [0, 0, 3],
      rotationY: 0,
    });
    const identity = sent.get(id)?.findLast((msg) => msg.type === "visitor_identity");
    const error = sent.get(id)?.findLast((msg) => msg.type === "error");
    return {
      player: players.get(id),
      identity: identity?.type === "visitor_identity" ? identity : undefined,
      error: error?.type === "error" ? error : undefined,
    };
  }
  return { join, players };
}

function worldSocket(guest: WorldGuest, ipHash: string) {
  const events: WorldEvent[] = [];
  let closedCode: number | undefined;
  let state: WorldState | null = {
    id: guest.id,
    revision: 1,
    nextSync: 0,
    token: guest.id.padEnd(36, "0"),
    guest,
    connectedAt: 0,
    ipHash,
  };
  const socket = {
    readyState: WebSocket.OPEN,
    get state() {
      return state;
    },
    setState(next: WorldState | null) {
      state = next;
    },
    send(raw: string) {
      events.push(JSON.parse(raw) as WorldEvent);
    },
    close(code?: number) {
      closedCode = code;
      socket.readyState = WebSocket.CLOSED;
    },
  } as unknown as WorldConnection;
  return { socket, events, closedCode: () => closedCode };
}

function createWorld() {
  const guests = new Map<string, WorldGuest>();
  const sockets = new Map<string, WorldConnection>();
  const data = new Map<string, unknown>();
  const ctx: WorldContext = {
    guests,
    sockets,
    storage: {
      get: async (key: string) => data.get(key),
      put: async (key: string, value: unknown) => void data.set(key, value),
      delete: async (key: string) => data.delete(key),
    } as unknown as DurableObjectStorage,
    getConnections: () => sockets.values(),
    send: (socket, event) => {
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(event));
    },
    publish: () => {},
    getRoomProfile: async () => null,
    onGuestJoined: () => {},
    onGuestUpdated: () => {},
    removeGuest: (socket) => {
      const id = socket.state?.id;
      if (!id) return;
      sockets.delete(id);
      guests.delete(id);
    },
    syncAlarms: () => {},
    moderationSecret: () => MOD_SECRET,
    kickRoomPlayer: async () => {},
  };
  function add(id: string, visitorId: string, ipHash: string) {
    const guest: WorldGuest = {
      id,
      playerId: `p-${id}`,
      visitorId,
      name: id,
      roomSlug: "tavern",
      color: "#387779",
      hatColor: "#97435a",
      avatarId: "classic",
    };
    const fake = worldSocket(guest, ipHash);
    guests.set(id, guest);
    sockets.set(id, fake.socket);
    return fake;
  }
  return { ctx, add };
}

function lastResult(events: WorldEvent[]) {
  return events.filter((event) => event.type === "mod_action_result").at(-1);
}

test.describe("Verified visitor identity", () => {
  test("visitor tokens verify only for the signed visitorId and key", async () => {
    const key = generateVisitorKey();
    const token = await signVisitorId("vis-a", key);
    expect(await verifyVisitorToken("vis-a", token, key)).toBe(true);
    expect(await verifyVisitorToken("vis-b", token, key)).toBe(false);
    expect(await verifyVisitorToken("vis-a", token, generateVisitorKey())).toBe(false);
    expect(await verifyVisitorToken("vis-a", "x".repeat(43), key)).toBe(false);
    expect(await verifyVisitorToken("vis-a", undefined, key)).toBe(false);
  });

  test("a second join claiming a live guest's visitorId without its token gets a different identity", async () => {
    const room = createRoom({ key: generateVisitorKey() });
    const alice = await room.join("conn-alice", "legacy-unsigned-id");
    expect(alice.identity).toBeDefined();
    expect(alice.player?.visitorId).toBe(alice.identity?.visitorId);
    expect(alice.player?.visitorId).not.toBe("legacy-unsigned-id");

    const mallory = await room.join("conn-mallory", alice.identity!.visitorId);
    expect(mallory.player?.visitorId).toBeDefined();
    expect(mallory.player?.visitorId).not.toBe(alice.identity!.visitorId);
    expect(mallory.identity?.visitorId).toBe(mallory.player?.visitorId);

    const forged = await room.join("conn-forged", alice.identity!.visitorId, "A".repeat(43));
    expect(forged.player?.visitorId).not.toBe(alice.identity!.visitorId);

    // The same browser in a second tab presents the signed pair and keeps its identity.
    const aliceTab = await room.join("conn-alice-tab", alice.identity!.visitorId, alice.identity!.visitorToken);
    expect(aliceTab.player?.visitorId).toBe(alice.identity!.visitorId);
    expect(aliceTab.identity?.visitorToken).toBe(alice.identity!.visitorToken);
  });

  test("without a verifier, a join is refused another live guest's visitorId", async () => {
    const room = createRoom({});
    const alice = await room.join("conn-alice", "vis-alice");
    expect(alice.player?.visitorId).toBe("vis-alice");
    const mallory = await room.join("conn-mallory", "vis-alice");
    expect(mallory.player).toBeUndefined();
    expect(mallory.error?.code).toBe("VISITOR_TAKEN");
  });

  test("a retained player with an unsigned visitorId is re-admitted on rejoin", async () => {
    const room = createRoom({ key: generateVisitorKey() });
    const first = await room.join("conn-legacy");
    room.players.set("conn-legacy", { ...first.player!, visitorId: "legacy-unsigned-id" });
    const rejoin = await room.join("conn-legacy", "legacy-unsigned-id");
    expect(rejoin.player?.visitorId).not.toBe("legacy-unsigned-id");
    expect(rejoin.player?.visitorId).toBe(rejoin.identity?.visitorId);
  });

  test("maintainer can kick an impostor sharing their visitorId without kicking themselves", async () => {
    const { ctx, add } = createWorld();
    const handler = createModerationHandler({ now: () => 1_000 });
    const maintainer = add("w-mod", "vis-mod", "ip-mod");
    const impostor = add("w-imp", "vis-mod", "ip-imp");
    const token = (await signModToken(MAINTAINER_LOGIN, MOD_SECRET, { nowMs: 1_000 })).token;

    await handler.handle(ctx, maintainer.socket, { type: "mod_action", action: "kick", visitorId: "vis-mod", token });
    expect(lastResult(maintainer.events)).toMatchObject({ ok: false, error: "cannot_target_self" });

    await handler.handle(ctx, maintainer.socket, {
      type: "mod_action", action: "kick", visitorId: "vis-mod", guestId: "w-mod", token,
    });
    expect(lastResult(maintainer.events)).toMatchObject({ ok: false, error: "cannot_target_self" });
    expect(impostor.closedCode()).toBeUndefined();

    await handler.handle(ctx, maintainer.socket, {
      type: "mod_action", action: "kick", visitorId: "vis-mod", guestId: "w-imp", token,
    });
    expect(lastResult(maintainer.events)).toMatchObject({ ok: true, action: "kick" });
    expect(impostor.closedCode()).toBe(KICKED_CLOSE_CODE);
    expect(maintainer.closedCode()).toBeUndefined();
    expect(ctx.guests.has("w-imp")).toBe(false);
    expect(ctx.guests.has("w-mod")).toBe(true);
    expect(handler.isKicked(undefined, "ip-imp")).toBe(true);
    expect(handler.isKicked("vis-mod", "ip-mod")).toBe(false);
  });

  test("kicking a chosen guest bans its socket and IP but never the maintainer's shared IP", async () => {
    const { ctx, add } = createWorld();
    const handler = createModerationHandler({ now: () => 1_000 });
    const maintainer = add("w-mod", "vis-mod", "ip-shared");
    const bob = add("w-bob", "vis-bob", "ip-shared");
    const carol = add("w-carol", "vis-carol", "ip-carol");
    const token = (await signModToken(MAINTAINER_LOGIN, MOD_SECRET, { nowMs: 1_000 })).token;

    await handler.handle(ctx, maintainer.socket, {
      type: "mod_action", action: "kick", visitorId: "vis-bob", guestId: "w-bob", token,
    });
    expect(bob.closedCode()).toBe(KICKED_CLOSE_CODE);
    expect(carol.closedCode()).toBeUndefined();
    expect(maintainer.closedCode()).toBeUndefined();
    expect(handler.isKicked("vis-bob")).toBe(true);
    expect(handler.isKicked(undefined, "ip-shared")).toBe(false);
  });
});

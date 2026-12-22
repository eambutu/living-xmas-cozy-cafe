import { expect, test, type Page, type WebSocketRoute } from "@playwright/test";
import type { RoomConnection, RoomContext, WorldConnection, WorldContext, WorldState } from "../party/dispatch";
import { createDirectoryHandler } from "../party/handlers/world/directory";
import {
  STORAGE_MODERATION_KICKS_KEY,
  STORAGE_MODERATION_OVERRIDES_KEY,
  createModerationHandler,
} from "../party/handlers/world/moderation";
import { createActivitiesHandler } from "../party/handlers/activities";
import { createMovementHandler } from "../party/handlers/movement";
import { createPresenceHandler } from "../party/handlers/presence";
import { createServingsHandler } from "../party/handlers/servings";
import {
  isMaintainerLogin,
  readModerationSecret,
  signModToken,
  verifyModToken,
} from "../party/moderation-token";
import {
  KICK_COOLDOWN_MS,
  KICKED_CLOSE_CODE,
  KICKED_CLOSE_REASON,
  MAINTAINER_LOGIN,
  MAX_MOD_TOKEN_TTL_MS,
  type PlayerState,
  type ServerMessage,
  type WorldEvent,
  type WorldGuest,
  type WorldRequest,
} from "../party/protocol";
import { POST as modTokenPost } from "../src/app/api/auth/github/mod-token/route";
import { SESSION_COOKIE, encryptSession, type GitHubSession } from "../src/app/api/auth/github/session";
import { RELOAD_SNAPSHOT_KEY } from "../src/core/features/presence/reloadSnapshot";

const TEST_SESSION_SECRET = "test-session-secret-0123456789abcdef";
const TEST_MOD_SECRET = "test-moderation-secret-fedcba9876543210";

function createMemoryStorage() {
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
  };
}

function makeWorldGuest(
  id: string,
  visitorId: string,
  name: string,
  roomSlug = "tavern",
): WorldGuest {
  return {
    id,
    playerId: `p-${id}`,
    visitorId,
    name,
    roomSlug,
    color: "#387779",
    hatColor: "#97435a",
    avatarId: "classic",
  };
}

function createFakeWorldSocket(
  guest: WorldGuest,
  options: { connectedAt: number; ipHash: string; token?: string },
) {
  const sent: WorldEvent[] = [];
  let closedWith: { code?: number; reason?: string } | null = null;
  let state: WorldState | null = {
    id: guest.id,
    revision: 1,
    nextSync: 0,
    token: options.token ?? "0".repeat(36),
    guest,
    connectedAt: options.connectedAt,
    ipHash: options.ipHash,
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
      sent.push(JSON.parse(raw) as WorldEvent);
    },
    close(code?: number, reason?: string) {
      closedWith = { code, reason };
      socket.readyState = WebSocket.CLOSED;
    },
  } as unknown as WorldConnection;
  return { socket, sent, getClosedWith: () => closedWith };
}

function createFakeWorldContext(options?: {
  storage?: ReturnType<typeof createMemoryStorage>;
  secret?: string | null;
}) {
  const storage = options?.storage ?? createMemoryStorage();
  const guests = new Map<string, WorldGuest>();
  const sockets = new Map<string, WorldConnection>();
  const kickedRoomCalls: Array<{ roomSlug: string; playerId: string; token?: string }> = [];
  const removedGuestIds: string[] = [];
  let syncAlarmsCount = 0;
  const ctx: WorldContext = {
    guests,
    sockets,
    storage: storage as unknown as DurableObjectStorage,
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
    removeGuest: (socket) => {
      const id = socket.state?.id;
      if (id) {
        removedGuestIds.push(id);
        sockets.delete(id);
        guests.delete(id);
      }
    },
    syncAlarms: () => {
      syncAlarmsCount += 1;
    },
    moderationSecret: () => (options?.secret === undefined ? TEST_MOD_SECRET : options.secret),
    kickRoomPlayer: async (roomSlug, playerId, token) => {
      kickedRoomCalls.push({ roomSlug, playerId, token });
    },
  };
  return {
    ctx,
    storage,
    kickedRoomCalls,
    removedGuestIds,
    getSyncAlarmsCount: () => syncAlarmsCount,
  };
}

function addGuestToWorld(
  ctx: WorldContext,
  id: string,
  visitorId: string,
  name: string,
  opts: { connectedAt: number; ipHash: string; roomSlug?: string; token?: string },
) {
  const guest = makeWorldGuest(id, visitorId, name, opts.roomSlug ?? "tavern");
  const fake = createFakeWorldSocket(guest, {
    connectedAt: opts.connectedAt,
    ipHash: opts.ipHash,
    token: opts.token,
  });
  ctx.guests.set(id, guest);
  ctx.sockets.set(id, fake.socket);
  return fake;
}

function makePlayer(overrides: Partial<PlayerState> & Pick<PlayerState, "id" | "name">): PlayerState {
  return {
    color: "#387779",
    hatColor: "#97435a",
    avatarId: "classic",
    position: [0.8, 0, 2.5],
    rotationY: 0,
    ...overrides,
  };
}

async function seedJoinedGuest(page: Page, name = "Aoi") {
  await page.addInitScript(
    ({ key, name }) => {
      sessionStorage.setItem(
        key,
        JSON.stringify({
          name,
          avatarId: "classic",
          roomSlug: "tavern",
          rotationY: 0,
          position: [0, 0, 3],
          color: "#c2410c",
          hatColor: "#97435a",
          savedAt: Date.now(),
        }),
      );
    },
    { key: RELOAD_SNAPSHOT_KEY, name },
  );
}

const participantsPill = (page: Page) => page.getByRole("button", { name: /^Participants/ });
const participantsPanel = (page: Page) => page.getByRole("region", { name: "Participants" });

test.describe("HMAC moderation token signing & verification", () => {
  test("verifies valid maintainer token and rejects forged, expired, wrong-secret, and non-owner tokens", async () => {
    const now = 1_700_000_000_000;
    expect(isMaintainerLogin("eambutu")).toBe(true);
    expect(isMaintainerLogin("EAMBUTU")).toBe(true);
    expect(isMaintainerLogin("maple-dev")).toBe(false);
    expect(isMaintainerLogin(null)).toBe(false);

    expect(readModerationSecret({ MODERATION_SECRET: "mod-sec", SESSION_SECRET: "sess-sec" })).toBe("mod-sec");
    expect(readModerationSecret({ SESSION_SECRET: "sess-sec" })).toBe("sess-sec");
    expect(readModerationSecret({})).toBeNull();

    const minted = await signModToken(MAINTAINER_LOGIN, TEST_MOD_SECRET, { nowMs: now });
    expect(minted.actor).toBe(MAINTAINER_LOGIN);
    expect(minted.expiresAt).toBeGreaterThan(now);

    const valid = await verifyModToken(minted.token, TEST_MOD_SECRET, now + 1000);
    expect(valid).toEqual({
      ok: true,
      payload: { actor: MAINTAINER_LOGIN, exp: minted.expiresAt },
    });

    // Wrong secret
    const wrongSecret = await verifyModToken(minted.token, "different-secret", now + 1000);
    expect(wrongSecret).toEqual({ ok: false, reason: "invalid_signature" });

    // Unconfigured secret
    const unconfigured = await verifyModToken(minted.token, "", now + 1000);
    expect(unconfigured).toEqual({ ok: false, reason: "unconfigured" });

    // Tampered signature
    const parts = minted.token.split(".");
    const flippedLast = parts[2].endsWith("A") ? "B" : "A";
    const tamperedSig = `${parts[0]}.${parts[1]}.${parts[2].slice(0, -1)}${flippedLast}`;
    expect(await verifyModToken(tamperedSig, TEST_MOD_SECRET, now + 1000)).toEqual({
      ok: false,
      reason: "invalid_signature",
    });

    // Expired token
    expect(await verifyModToken(minted.token, TEST_MOD_SECRET, minted.expiresAt + 1)).toEqual({
      ok: false,
      reason: "expired",
    });

    // Far-future exp rejected even if signed with the real secret
    const farFuture = await signModToken(MAINTAINER_LOGIN, TEST_MOD_SECRET, {
      nowMs: now,
      ttlMs: MAX_MOD_TOKEN_TTL_MS + 120_000,
    });
    expect(await verifyModToken(farFuture.token, TEST_MOD_SECRET, now)).toEqual({
      ok: false,
      reason: "expired",
    });

    // Non-owner actor rejected even if signed with the real secret
    const nonOwner = await signModToken("maple-dev", TEST_MOD_SECRET, { nowMs: now });
    expect(await verifyModToken(nonOwner.token, TEST_MOD_SECRET, now + 1000)).toEqual({
      ok: false,
      reason: "unauthorized_actor",
    });

    // Malformed / unsigned
    expect(await verifyModToken("", TEST_MOD_SECRET, now)).toEqual({ ok: false, reason: "malformed" });
    expect(await verifyModToken("not.a.real.token", TEST_MOD_SECRET, now)).toEqual({
      ok: false,
      reason: "malformed",
    });
  });
});

test.describe("POST /api/auth/github/mod-token", () => {
  const savedEnv: Record<string, string | undefined> = {};

  test.beforeEach(() => {
    for (const key of [
      "GITHUB_APP_CLIENT_ID",
      "GITHUB_APP_CLIENT_SECRET",
      "SESSION_SECRET",
      "MODERATION_SECRET",
    ]) {
      savedEnv[key] = process.env[key];
    }
    process.env.GITHUB_APP_CLIENT_ID = "Iv1.testclientid";
    process.env.GITHUB_APP_CLIENT_SECRET = "test-client-secret";
    process.env.SESSION_SECRET = TEST_SESSION_SECRET;
    delete process.env.MODERATION_SECRET;
  });

  test.afterEach(() => {
    for (const [key, value] of Object.entries(savedEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  function makeSessionCookie(login: string): string {
    const now = Date.now();
    const session: GitHubSession = {
      accessToken: "ghu_test_token",
      accessTokenExpiresAt: now + 3_600_000,
      user: { login, avatarUrl: "https://avatars.githubusercontent.com/u/1" },
      issuedAt: now,
    };
    return `${SESSION_COOKIE}=${encryptSession(session, TEST_SESSION_SECRET)}`;
  }

  test("enforces same-origin, valid session, and maintainer login, and mints verifiable HMAC token", async () => {
    // Cross-origin rejected
    const crossOrigin = await modTokenPost(
      new Request("https://cafe.example/api/auth/github/mod-token", {
        method: "POST",
        headers: { origin: "https://evil.example", cookie: makeSessionCookie("eambutu") },
      }),
    );
    expect(crossOrigin.status).toBe(403);

    // Unauthenticated rejected
    const noCookie = await modTokenPost(
      new Request("https://cafe.example/api/auth/github/mod-token", {
        method: "POST",
        headers: { origin: "https://cafe.example" },
      }),
    );
    expect(noCookie.status).toBe(401);

    // Invalid cookie rejected and cleared
    const badCookie = await modTokenPost(
      new Request("https://cafe.example/api/auth/github/mod-token", {
        method: "POST",
        headers: {
          origin: "https://cafe.example",
          cookie: `${SESSION_COOKIE}=v1.invalid.cookie.value`,
        },
      }),
    );
    expect(badCookie.status).toBe(401);
    expect(badCookie.headers.get("set-cookie")).toContain("Max-Age=0");

    // Non-maintainer signed-in user rejected with 403
    const nonOwnerRes = await modTokenPost(
      new Request("https://cafe.example/api/auth/github/mod-token", {
        method: "POST",
        headers: {
          origin: "https://cafe.example",
          cookie: makeSessionCookie("maple-dev"),
        },
      }),
    );
    expect(nonOwnerRes.status).toBe(403);

    // Signed-in maintainer succeeds with SESSION_SECRET fallback
    const fallbackRes = await modTokenPost(
      new Request("https://cafe.example/api/auth/github/mod-token", {
        method: "POST",
        headers: {
          origin: "https://cafe.example",
          cookie: makeSessionCookie("eambutu"),
        },
      }),
    );
    expect(fallbackRes.status).toBe(200);
    const fallbackBody = (await fallbackRes.json()) as { token: string; actor: string; expiresAt: number };
    expect(fallbackBody.actor).toBe("eambutu");
    expect((await verifyModToken(fallbackBody.token, TEST_SESSION_SECRET)).ok).toBe(true);

    // Dedicated MODERATION_SECRET takes precedence when set
    process.env.MODERATION_SECRET = TEST_MOD_SECRET;
    const dedicatedRes = await modTokenPost(
      new Request("https://cafe.example/api/auth/github/mod-token", {
        method: "POST",
        headers: {
          origin: "https://cafe.example",
          cookie: makeSessionCookie("eambutu"),
        },
      }),
    );
    expect(dedicatedRes.status).toBe(200);
    const dedicatedBody = (await dedicatedRes.json()) as { token: string; actor: string; expiresAt: number };
    expect((await verifyModToken(dedicatedBody.token, TEST_MOD_SECRET)).ok).toBe(true);
    expect((await verifyModToken(dedicatedBody.token, TEST_SESSION_SECRET)).ok).toBe(false);
  });
});

test.describe("PartyServer maintainer moderation actions", () => {
  test("rejects unsigned, forged, expired, and non-owner mod_action requests without mutating state", async () => {
    const clock = 500_000;
    const { ctx } = createFakeWorldContext({ secret: TEST_MOD_SECRET });
    const handler = createModerationHandler({ now: () => clock });

    const troll = addGuestToWorld(ctx, "w-troll", "vis-troll", "Troll", { connectedAt: 0, ipHash: "ip-troll" });
    const attacker = addGuestToWorld(ctx, "w-attacker", "vis-attacker", "Attacker", {
      connectedAt: 0,
      ipHash: "ip-attacker",
    });

    const expiredToken = (
      await signModToken(MAINTAINER_LOGIN, TEST_MOD_SECRET, { nowMs: clock - 10_000, ttlMs: 5_000 })
    ).token;
    const nonOwnerToken = (
      await signModToken("maple-dev", TEST_MOD_SECRET, { nowMs: clock })
    ).token;
    const wrongSecretToken = (
      await signModToken(MAINTAINER_LOGIN, "wrong-secret", { nowMs: clock })
    ).token;

    const badTokens: Array<[string, string]> = [
      ["", "malformed"],
      ["v1.fake.payload", "malformed"],
      [wrongSecretToken, "invalid_signature"],
      [expiredToken, "expired"],
      [nonOwnerToken, "unauthorized_actor"],
    ];

    for (const [token, expectedError] of badTokens) {
      await handler.handle(ctx, attacker.socket, {
        type: "mod_action",
        action: "shadow_mute",
        visitorId: "vis-troll",
        token,
      });
      expect(attacker.sent.at(-1)).toEqual({
        type: "mod_action_result",
        ok: false,
        action: "shadow_mute",
        visitorId: "vis-troll",
        error: expectedError,
      });
    }

    expect(handler.getCommunityMutedFor("vis-attacker")).toEqual([]);
    expect(handler.getMaintainerMutes()).toEqual([]);
    expect(troll.sent).toHaveLength(0);
    expect(troll.getClosedWith()).toBeNull();
  });

  test("shadow_mute forces mute quietly without alerting target, persists across hibernation, and unmute clears both maintainer and community mutes", async () => {
    const clock = 200_000;
    const storage = createMemoryStorage();
    const { ctx } = createFakeWorldContext({ storage, secret: TEST_MOD_SECRET });

    const troll = addGuestToWorld(ctx, "w-troll", "vis-troll", "Troll", { connectedAt: 0, ipHash: "ip-troll" });
    const mod = addGuestToWorld(ctx, "w-mod", "vis-mod", "eambutu", { connectedAt: 0, ipHash: "ip-mod" });
    const alice = addGuestToWorld(ctx, "w-alice", "vis-alice", "Alice", { connectedAt: 0, ipHash: "ip-alice" });
    const bob = addGuestToWorld(ctx, "w-bob", "vis-bob", "Bob", { connectedAt: 0, ipHash: "ip-bob" });

    const handler1 = createModerationHandler({ now: () => clock });
    const token = (await signModToken(MAINTAINER_LOGIN, TEST_MOD_SECRET, { nowMs: clock })).token;

    // Self-target shadow_mute is rejected
    await handler1.handle(ctx, mod.socket, {
      type: "mod_action",
      action: "shadow_mute",
      visitorId: "vis-mod",
      token,
    });
    expect(mod.sent.at(-1)).toEqual({
      type: "mod_action_result",
      ok: false,
      action: "shadow_mute",
      visitorId: "vis-mod",
      error: "cannot_target_self",
    });

    // Shadow-mute Troll with 0 community block votes
    await handler1.handle(ctx, mod.socket, {
      type: "mod_action",
      action: "shadow_mute",
      visitorId: "vis-troll",
      token,
    });

    expect(storage.data.has(STORAGE_MODERATION_OVERRIDES_KEY)).toBe(true);
    expect(alice.sent.at(-1)).toEqual({ type: "community_mutes", visitorIds: ["vis-troll"] });
    expect(bob.sent.at(-1)).toEqual({ type: "community_mutes", visitorIds: ["vis-troll"] });
    expect(mod.sent).toContainEqual({ type: "community_mutes", visitorIds: ["vis-troll"] });
    expect(mod.sent.at(-1)).toEqual({
      type: "mod_action_result",
      ok: true,
      action: "shadow_mute",
      visitorId: "vis-troll",
    });
    // Shadow-isolated: muted guest receives nothing
    expect(troll.sent).toHaveLength(0);
    expect(handler1.getCommunityMutedFor("vis-troll")).toEqual([]);

    // Also add 2 community block votes so both maintainer & community mute are active
    await handler1.handle(ctx, alice.socket, { type: "block_guest", visitorId: "vis-troll" });
    await handler1.handle(ctx, bob.socket, { type: "block_guest", visitorId: "vis-troll" });
    expect(handler1.getActiveVotes("vis-troll")).toHaveLength(2);

    // Simulate hibernation restart
    const handler2 = createModerationHandler({ now: () => clock });
    await handler2.onStart?.(ctx);
    expect(handler2.getCommunityMutedFor("vis-alice")).toEqual(["vis-troll"]);
    expect(handler2.getMaintainerMutes()).toEqual(["vis-troll"]);

    // Maintainer unmute clears BOTH maintainer shadow-mute and community block votes
    await handler2.handle(ctx, mod.socket, {
      type: "mod_action",
      action: "unmute",
      visitorId: "vis-troll",
      token,
    });

    expect(handler2.getCommunityMutedFor("vis-alice")).toEqual([]);
    expect(handler2.getMaintainerMutes()).toEqual([]);
    expect(handler2.getActiveVotes("vis-troll")).toHaveLength(0);
    expect(storage.data.has(STORAGE_MODERATION_OVERRIDES_KEY)).toBe(false);
    expect(alice.sent.at(-1)).toEqual({ type: "community_mutes", visitorIds: [] });
    expect(troll.sent).toHaveLength(0);
  });

  test("kick disconnects world & room sockets, enforces 5-minute cooldown by visitorId and ipHash, and expires on alarm", async () => {
    let clock = 300_000;
    const storage = createMemoryStorage();
    const { ctx, kickedRoomCalls, removedGuestIds } = createFakeWorldContext({
      storage,
      secret: TEST_MOD_SECRET,
    });

    const trollToken = "1".repeat(36);
    const troll = addGuestToWorld(ctx, "w-troll", "vis-troll", "Troll", {
      connectedAt: 0,
      ipHash: "ip-troll-hash",
      roomSlug: "tavern",
      token: trollToken,
    });
    const mod = addGuestToWorld(ctx, "w-mod", "vis-mod", "eambutu", {
      connectedAt: 0,
      ipHash: "ip-mod-hash",
    });

    const handler = createModerationHandler({ now: () => clock });
    const token = (await signModToken(MAINTAINER_LOGIN, TEST_MOD_SECRET, { nowMs: clock })).token;

    await handler.handle(ctx, mod.socket, {
      type: "mod_action",
      action: "kick",
      visitorId: "vis-troll",
      token,
    });

    expect(removedGuestIds).toContain("w-troll");
    expect(troll.getClosedWith()).toEqual({ code: KICKED_CLOSE_CODE, reason: KICKED_CLOSE_REASON });
    expect(kickedRoomCalls).toEqual([
      { roomSlug: "tavern", playerId: "p-w-troll", token: trollToken },
    ]);
    expect(storage.data.has(STORAGE_MODERATION_KICKS_KEY)).toBe(true);
    expect(handler.nextAlarmAt?.()).toBe(clock + KICK_COOLDOWN_MS);

    // Cooldown blocks both visitorId (from a new IP) and ipHash (with a new visitorId)
    expect(handler.isKicked("vis-troll", "ip-new-vpn")).toBe(true);
    expect(handler.isKicked("vis-alt-account", "ip-troll-hash")).toBe(true);
    expect(handler.isKicked("vis-innocent", "ip-innocent")).toBe(false);

    // Directory handler rejects kicked visitor during cooldown
    const directory = createDirectoryHandler();
    ctx.isKicked = (v, ip) => handler.isKicked(v, ip);
    ctx.getRoomProfile = async () => ({
      visitorId: "vis-troll",
      name: "Troll",
      avatarId: "classic",
      color: "#387779",
      hatColor: "#97435a",
      away: false,
    });
    const retryGuest = makeWorldGuest("w-retry", "vis-troll", "Troll");
    const retrySocket = createFakeWorldSocket(retryGuest, {
      connectedAt: clock,
      ipHash: "ip-new-vpn",
      token: "2".repeat(36),
    });
    await directory.handle(ctx, retrySocket.socket, {
      type: "presence",
      roomSlug: "tavern",
      playerId: "p-retry",
      token: "2".repeat(36),
    });
    expect(retrySocket.getClosedWith()).toEqual({ code: KICKED_CLOSE_CODE, reason: KICKED_CLOSE_REASON });

    // Room presence handler rejects kicked visitor on join
    const servings = createServingsHandler();
    const activities = createActivitiesHandler({ servings });
    const movement = createMovementHandler({ servings, activities });
    const presence = createPresenceHandler({ servings, movement });
    let roomClosedWith: { code?: number; reason?: string } | null = null;
    const fakeRoomConn = {
      id: "conn-retry",
      readyState: WebSocket.OPEN,
      state: { seen: clock, clientIp: "203.0.113.5" },
      send() {},
      close(code?: number, reason?: string) {
        roomClosedWith = { code, reason };
        fakeRoomConn.readyState = WebSocket.CLOSED;
      },
    } as unknown as RoomConnection;
    const fakeRoomCtx = {
      roomName: "tavern",
      players: new Map(),
      roomState: new Map(),
      takeCooldown: () => true,
      clearCooldown: () => {},
      clearPendingRelay: () => {},
      announceProfile: () => {},
      broadcast: () => {},
      isKicked: async (visitorId?: string) => handler.isKicked(visitorId),
    } as unknown as RoomContext;
    await presence.handle(fakeRoomCtx, fakeRoomConn, {
      type: "join",
      visitorId: "vis-troll",
      name: "Troll",
      color: "#387779",
      hatColor: "#97435a",
      avatarId: "classic",
      position: [0, 0, 3],
      rotationY: 0,
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(roomClosedWith).toEqual({ code: KICKED_CLOSE_CODE, reason: KICKED_CLOSE_REASON });
    expect(fakeRoomCtx.players.size).toBe(0);

    // Persists across hibernation
    const restored = createModerationHandler({ now: () => clock });
    await restored.onStart?.(ctx);
    expect(restored.isKicked("vis-troll", "ip-other")).toBe(true);
    expect(restored.isKicked("vis-other", "ip-troll-hash")).toBe(true);

    // Expires cleanly on alarm after 5 minutes
    clock += KICK_COOLDOWN_MS;
    await restored.onAlarm?.(ctx, clock);
    expect(restored.isKicked("vis-troll", "ip-troll-hash")).toBe(false);
    expect(storage.data.has(STORAGE_MODERATION_KICKS_KEY)).toBe(false);
    expect(restored.nextAlarmAt?.()).toBeUndefined();
  });
});

test.describe("Maintainer moderation UI", () => {
  async function mockRoomAndWorld(
    page: Page,
    options: {
      bramVisitorId: string;
      cloverVisitorId: string;
      sentWorldRequests: WorldRequest[];
      initialCommunityMuted?: string[];
      onWorldSocket?: (socket: WebSocketRoute) => void;
    },
  ) {
    await page.routeWebSocket("**/parties/cozy-room-server/**", (socket) => {
      const selfPlayer = makePlayer({ id: "self-1", visitorId: "visitor-self", name: "Aoi", position: [0, 0, 3] });
      const bramPlayer = makePlayer({
        id: "bram-1",
        visitorId: options.bramVisitorId,
        name: "Bram",
        position: [0.9, 0, 2.2],
      });
      const cloverPlayer = makePlayer({
        id: "clover-1",
        visitorId: options.cloverVisitorId,
        name: "Clover",
        position: [-0.9, 0, 2.2],
      });
      const welcome: ServerMessage = {
        type: "welcome",
        selfId: "self-1",
        players: {
          "self-1": selfPlayer,
          "bram-1": bramPlayer,
          "clover-1": cloverPlayer,
        },
        recentChat: [],
        roomState: {},
      };
      socket.send(JSON.stringify(welcome));
      socket.send(JSON.stringify({ type: "presence", roomSlug: "tavern", playerId: "self-1", token: "tok" }));
    });

    await page.routeWebSocket("**/parties/world-server/lobby**", (socket) => {
      options.onWorldSocket?.(socket);
      socket.onMessage((raw) => {
        if (typeof raw !== "string") return;
        const parsed = JSON.parse(raw) as WorldRequest;
        options.sentWorldRequests.push(parsed);
        if (parsed.type === "mod_action") {
          if (parsed.action === "shadow_mute") {
            socket.send(JSON.stringify({ type: "community_mutes", visitorIds: [parsed.visitorId] } satisfies WorldEvent));
          } else if (parsed.action === "unmute") {
            socket.send(JSON.stringify({ type: "community_mutes", visitorIds: [] } satisfies WorldEvent));
          } else if (parsed.action === "kick") {
            const leftId = parsed.visitorId === options.bramVisitorId ? "w-bram" : "w-clover";
            socket.send(JSON.stringify({ type: "left", id: leftId } satisfies WorldEvent));
          }
          socket.send(
            JSON.stringify({
              type: "mod_action_result",
              ok: true,
              action: parsed.action,
              visitorId: parsed.visitorId,
            } satisfies WorldEvent),
          );
        }
      });

      const directory: WorldEvent = {
        type: "directory",
        selfId: "w-self",
        guests: [
          {
            id: "w-self",
            playerId: "self-1",
            visitorId: "visitor-self",
            name: "Aoi",
            roomSlug: "tavern",
            color: "#c2410c",
            hatColor: "#97435a",
            avatarId: "classic",
          },
          {
            id: "w-bram",
            playerId: "bram-1",
            visitorId: options.bramVisitorId,
            name: "Bram",
            roomSlug: "tavern",
            color: "#387779",
            hatColor: "#97435a",
            avatarId: "classic",
          },
          {
            id: "w-clover",
            playerId: "clover-1",
            visitorId: options.cloverVisitorId,
            name: "Clover",
            roomSlug: "tavern",
            color: "#2f6b56",
            hatColor: "#97435a",
            avatarId: "classic",
          },
        ],
        communityMuted: options.initialCommunityMuted ?? [],
      };
      socket.send(JSON.stringify(directory));
    });
  }

  test("hides maintainer controls completely for non-maintainer visitors", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await seedJoinedGuest(page, "Aoi");
    const sentWorldRequests: WorldRequest[] = [];

    await page.route("**/api/auth/github/session", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          configured: true,
          signedIn: true,
          user: { login: "maple-dev", avatarUrl: "https://avatars.githubusercontent.com/u/42" },
        }),
      });
    });

    let modTokenCalled = false;
    await page.route("**/api/auth/github/mod-token", async (route) => {
      modTokenCalled = true;
      await route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ error: "Forbidden" }) });
    });

    await mockRoomAndWorld(page, {
      bramVisitorId: "visitor-bram",
      cloverVisitorId: "visitor-clover",
      sentWorldRequests,
    });

    await page.goto("/?room=tavern", { waitUntil: "domcontentloaded" });
    await expect(participantsPill(page)).toBeVisible({ timeout: 20_000 });

    await participantsPill(page).click();
    const panel = participantsPanel(page);
    await expect(panel).toBeVisible();
    await expect(panel.getByTestId("participant-block-w-bram")).toBeVisible();
    await expect(panel.locator('[data-testid^="participant-mod-"]')).toHaveCount(0);
    await expect(panel.locator('[data-testid^="muted-mod-"]')).toHaveCount(0);
    expect(modTokenCalled).toBe(false);

    // Close Participants and open 3D GuestCard for Bram
    await participantsPill(page).click();
    const bramTag = page.locator('[data-guest-nametag="w-bram"]');
    await expect(bramTag).toBeVisible();
    await bramTag.click();
    const card = page.getByTestId("guest-card");
    await expect(card).toBeVisible();
    await expect(card.getByTestId("guest-card-block")).toBeVisible();
    await expect(card.getByTestId("guest-card-maintainer-controls")).toHaveCount(0);
  });

  test("renders Shadow-mute, Unmute, and Kick for signed-in @eambutu in Participants and GuestCard (desktop)", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await seedJoinedGuest(page, "Aoi");
    const sentWorldRequests: WorldRequest[] = [];
    const fakeSignedToken = "v1.eyJhY3RvciI6ImVhbWJ1dHUiLCJleHAiOjIwMDAwMDAwMDAwMDB9.signed";

    await page.route("**/api/auth/github/session", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          configured: true,
          signedIn: true,
          user: { login: "eambutu", avatarUrl: "https://avatars.githubusercontent.com/u/1" },
        }),
      });
    });

    await page.route("**/api/auth/github/mod-token", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          token: fakeSignedToken,
          actor: "eambutu",
          expiresAt: Date.now() + 300_000,
        }),
      });
    });

    await mockRoomAndWorld(page, {
      bramVisitorId: "visitor-bram",
      cloverVisitorId: "visitor-clover",
      sentWorldRequests,
    });

    await page.goto("/?room=tavern", { waitUntil: "domcontentloaded" });
    await expect(participantsPill(page)).toBeVisible({ timeout: 20_000 });

    // Open Participants: Shadow-mute and Kick buttons appear for Bram and Clover, not for self
    await participantsPill(page).click();
    const panel = participantsPanel(page);
    await expect(panel).toBeVisible();
    await expect(panel.getByTestId("participant-mod-shadow-mute-visitor-bram")).toBeVisible();
    await expect(panel.getByTestId("participant-mod-kick-visitor-bram")).toBeVisible();
    await expect(panel.getByTestId("participant-mod-shadow-mute-visitor-self")).toHaveCount(0);

    // Zero horizontal overflow
    const desktopOverflow = await panel.evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(desktopOverflow).toBeLessThanOrEqual(1);

    // Shadow-mute Bram -> sends signed mod_action and moves Bram into Muted by room with Unmute & Kick
    await panel.getByTestId("participant-mod-shadow-mute-visitor-bram").click();
    await expect
      .poll(() =>
        sentWorldRequests.some(
          (req) =>
            req.type === "mod_action" &&
            req.action === "shadow_mute" &&
            req.visitorId === "visitor-bram" &&
            req.token === fakeSignedToken,
        ),
      )
      .toBe(true);

    const mutedList = panel.getByTestId("community-muted-guests-list");
    await expect(mutedList).toBeVisible();
    await expect(mutedList.getByTestId("muted-mod-unmute-visitor-bram")).toBeVisible();
    await expect(mutedList.getByTestId("muted-mod-kick-visitor-bram")).toBeVisible();

    // Unmute Bram -> sends signed unmute and restores Bram to active list
    await mutedList.getByTestId("muted-mod-unmute-visitor-bram").click();
    await expect
      .poll(() =>
        sentWorldRequests.some(
          (req) =>
            req.type === "mod_action" &&
            req.action === "unmute" &&
            req.visitorId === "visitor-bram" &&
            req.token === fakeSignedToken,
        ),
      )
      .toBe(true);
    await expect(mutedList).toHaveCount(0);
    await expect(panel.getByTestId("participant-mod-shadow-mute-visitor-bram")).toBeVisible();

    // Close Participants and verify 3D GuestCard shows maintainer controls and sends Kick
    await participantsPill(page).click();
    const cloverTag = page.locator('[data-guest-nametag="w-clover"]');
    await expect(cloverTag).toBeVisible();
    await cloverTag.click();
    const card = page.getByTestId("guest-card");
    await expect(card).toBeVisible();
    await expect(card.getByTestId("guest-card-mod-shadow-mute")).toBeVisible();
    await expect(card.getByTestId("guest-card-mod-kick")).toBeVisible();

    await card.getByTestId("guest-card-mod-kick").click();
    await expect
      .poll(() =>
        sentWorldRequests.some(
          (req) =>
            req.type === "mod_action" &&
            req.action === "kick" &&
            req.visitorId === "visitor-clover" &&
            req.token === fakeSignedToken,
        ),
      )
      .toBe(true);
  });

  test("mobile parity (390x844): maintainer controls in Participants and GuestCard have zero overflow", async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    });
    const page = await context.newPage();
    await seedJoinedGuest(page, "Aoi");
    const sentWorldRequests: WorldRequest[] = [];
    const fakeSignedToken = "v1.eyJhY3RvciI6ImVhbWJ1dHUiLCJleHAiOjIwMDAwMDAwMDAwMDB9.signed";

    await page.route("**/api/auth/github/session", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          configured: true,
          signedIn: true,
          user: { login: "eambutu", avatarUrl: "https://avatars.githubusercontent.com/u/1" },
        }),
      });
    });

    await page.route("**/api/auth/github/mod-token", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          token: fakeSignedToken,
          actor: "eambutu",
          expiresAt: Date.now() + 300_000,
        }),
      });
    });

    await mockRoomAndWorld(page, {
      bramVisitorId: "visitor-bram-mobile",
      cloverVisitorId: "visitor-clover-mobile",
      sentWorldRequests,
      initialCommunityMuted: ["visitor-bram-mobile"],
    });

    await page.goto("/?room=tavern", { waitUntil: "domcontentloaded" });
    await expect(participantsPill(page)).toBeVisible({ timeout: 20_000 });

    await participantsPill(page).tap();
    const panel = participantsPanel(page);
    await expect(panel).toBeVisible();
    await expect(panel.getByTestId("participant-mod-shadow-mute-visitor-clover-mobile")).toBeVisible();
    await expect(panel.getByTestId("participant-mod-kick-visitor-clover-mobile")).toBeVisible();
    await expect(panel.getByTestId("muted-mod-unmute-visitor-bram-mobile")).toBeVisible();
    await expect(panel.getByTestId("muted-mod-kick-visitor-bram-mobile")).toBeVisible();

    const mobileOverflow = await panel.evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(mobileOverflow).toBeLessThanOrEqual(1);

    await panel.getByTestId("muted-mod-unmute-visitor-bram-mobile").tap();
    await expect
      .poll(() =>
        sentWorldRequests.some(
          (req) =>
            req.type === "mod_action" &&
            req.action === "unmute" &&
            req.visitorId === "visitor-bram-mobile",
        ),
      )
      .toBe(true);

    await context.close();
  });
});

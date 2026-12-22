import { expect, test, type Page, type WebSocketRoute } from "@playwright/test";
import type { WorldConnection, WorldContext, WorldState } from "../party/dispatch";
import {
  STORAGE_MODERATION_VOTES_KEY,
  countUniqueBlockers,
  createModerationHandler,
  extractClientIp,
  hashClientIp,
} from "../party/handlers/world/moderation";
import {
  COMMUNITY_MUTE_DECAY_MS,
  MIN_BLOCKER_PRESENCE_MS,
  type PlayerState,
  type ServerMessage,
  type SpatialChatMessage,
  type WorldEvent,
  type WorldGuest,
  type WorldRequest,
} from "../party/protocol";
import { RELOAD_SNAPSHOT_KEY } from "../src/core/features/presence/reloadSnapshot";
import {
  OPTED_IN_GUESTS_STORAGE_KEY,
  addOptedInId,
  isTargetEffectivelyBlocked,
  loadOptedInIds,
  removeOptedInId,
  saveOptedInIds,
} from "../src/core/features/moderation/blockList";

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
  options: { connectedAt: number; ipHash: string },
) {
  const sent: WorldEvent[] = [];
  let state: WorldState | null = {
    id: guest.id,
    revision: 1,
    nextSync: 0,
    token: "0".repeat(36),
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
    close() {
      socket.readyState = WebSocket.CLOSED;
    },
  } as unknown as WorldConnection;
  return { socket, sent };
}

function createFakeWorldContext(storage = createMemoryStorage()) {
  const guests = new Map<string, WorldGuest>();
  const sockets = new Map<string, WorldConnection>();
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
    removeGuest: () => {},
    syncAlarms: () => {
      syncAlarmsCount += 1;
    },
  };
  return { ctx, storage, getSyncAlarmsCount: () => syncAlarmsCount };
}

function addGuestToWorld(
  ctx: WorldContext,
  id: string,
  visitorId: string,
  name: string,
  opts: { connectedAt: number; ipHash: string; roomSlug?: string },
) {
  const guest = makeWorldGuest(id, visitorId, name, opts.roomSlug ?? "tavern");
  const fake = createFakeWorldSocket(guest, {
    connectedAt: opts.connectedAt,
    ipHash: opts.ipHash,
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

test.describe("community mute server moderation", () => {
  test("extractClientIp and hashClientIp normalize headers and salt hashes", async () => {
    const cfReq = new Request("https://example.com", {
      headers: { "cf-connecting-ip": "203.0.113.42", "x-forwarded-for": "198.51.100.1" },
    });
    expect(extractClientIp(cfReq)).toBe("203.0.113.42");

    const xffReq = new Request("https://example.com", {
      headers: { "x-forwarded-for": "198.51.100.9:54321, 10.0.0.1" },
    });
    expect(extractClientIp(xffReq)).toBe("198.51.100.9");

    const emptyReq = new Request("https://example.com");
    expect(extractClientIp(emptyReq)).toBeNull();

    const hashA1 = await hashClientIp("203.0.113.42", "salt-1");
    const hashA2 = await hashClientIp("203.0.113.42", "salt-1");
    const hashDiffSalt = await hashClientIp("203.0.113.42", "salt-2");
    const hashDiffIp = await hashClientIp("198.51.100.9", "salt-1");

    expect(hashA1).toBe(hashA2);
    expect(hashA1).not.toBe(hashDiffSalt);
    expect(hashA1).not.toBe(hashDiffIp);
    expect(hashA1.length).toBe(32);
  });

  test("triggers community mute at 2 unique IPs when room population <= 6 and shadow-isolates the muted guest", async () => {
    let clock = 100_000;
    const handler = createModerationHandler({ now: () => clock });
    const { ctx } = createFakeWorldContext();

    const troll = addGuestToWorld(ctx, "w-troll", "vis-troll", "Troll", { connectedAt: 0, ipHash: "ip-troll" });
    const alice = addGuestToWorld(ctx, "w-alice", "vis-alice", "Alice", { connectedAt: 0, ipHash: "ip-alice" });
    const bob = addGuestToWorld(ctx, "w-bob", "vis-bob", "Bob", { connectedAt: 0, ipHash: "ip-bob" });
    const bystander = addGuestToWorld(ctx, "w-carol", "vis-carol", "Carol", { connectedAt: 0, ipHash: "ip-carol" });

    // First valid block: below threshold of 2
    await handler.handle(ctx, alice.socket, { type: "block_guest", visitorId: "vis-troll" });
    expect(alice.sent).toHaveLength(0);
    expect(bystander.sent).toHaveLength(0);
    expect(troll.sent).toHaveLength(0);

    // Second unique-IP block: reaches threshold (population = 4 <= 6)
    await handler.handle(ctx, bob.socket, { type: "block_guest", visitorId: "vis-troll" });

    expect(alice.sent).toEqual([{ type: "community_mutes", visitorIds: ["vis-troll"] }]);
    expect(bob.sent).toEqual([{ type: "community_mutes", visitorIds: ["vis-troll"] }]);
    expect(bystander.sent).toEqual([{ type: "community_mutes", visitorIds: ["vis-troll"] }]);
    // Shadow-isolated: muted guest receives NO community_mutes frame
    expect(troll.sent).toHaveLength(0);
    expect(handler.getCommunityMutedFor("vis-troll")).toEqual([]);
    expect(handler.getCommunityMutedFor("vis-carol")).toEqual(["vis-troll"]);

    // Unblocking drops unique count to 1 -> clears community mute for everyone else
    await handler.handle(ctx, bob.socket, { type: "unblock_guest", visitorId: "vis-troll" });
    expect(bystander.sent.at(-1)).toEqual({ type: "community_mutes", visitorIds: [] });
    expect(troll.sent).toHaveLength(0);

    // Newly joining guest after mute is cleared gets reconciled empty list
    clock += 1000;
    const dave = addGuestToWorld(ctx, "w-dave", "vis-dave", "Dave", { connectedAt: clock, ipHash: "ip-dave" });
    handler.onGuestJoined?.(ctx, "w-dave", dave.socket);
    expect(dave.sent).toEqual([{ type: "community_mutes", visitorIds: [] }]);
  });

  test("requires 3 unique IPs when active room population > 6 and re-evaluates when population drops to 6", async () => {
    const clock = 100_000;
    const handler = createModerationHandler({ now: () => clock });
    const { ctx } = createFakeWorldContext();

    const troll = addGuestToWorld(ctx, "w-troll", "vis-troll", "Troll", { connectedAt: 0, ipHash: "ip-troll" });
    const g1 = addGuestToWorld(ctx, "w-1", "vis-1", "G1", { connectedAt: 0, ipHash: "ip-1" });
    const g2 = addGuestToWorld(ctx, "w-2", "vis-2", "G2", { connectedAt: 0, ipHash: "ip-2" });
    const g3 = addGuestToWorld(ctx, "w-3", "vis-3", "G3", { connectedAt: 0, ipHash: "ip-3" });
    addGuestToWorld(ctx, "w-4", "vis-4", "G4", { connectedAt: 0, ipHash: "ip-4" });
    addGuestToWorld(ctx, "w-5", "vis-5", "G5", { connectedAt: 0, ipHash: "ip-5" });
    const g6 = addGuestToWorld(ctx, "w-6", "vis-6", "G6", { connectedAt: 0, ipHash: "ip-6" });

    // Population is 7 (> 6), so 2 blocks must NOT trigger mute
    await handler.handle(ctx, g1.socket, { type: "block_guest", visitorId: "vis-troll" });
    await handler.handle(ctx, g2.socket, { type: "block_guest", visitorId: "vis-troll" });
    expect(g3.sent).toHaveLength(0);

    // 3rd unique IP triggers mute
    await handler.handle(ctx, g3.socket, { type: "block_guest", visitorId: "vis-troll" });
    expect(g6.sent.at(-1)).toEqual({ type: "community_mutes", visitorIds: ["vis-troll"] });
    expect(troll.sent).toHaveLength(0);

    // Unblock by g3 drops count to 2 (still population 7 -> clears mute)
    await handler.handle(ctx, g3.socket, { type: "unblock_guest", visitorId: "vis-troll" });
    expect(g6.sent.at(-1)).toEqual({ type: "community_mutes", visitorIds: [] });

    // Now g6 leaves -> population drops to 6 (<= 6), so 2 votes re-trigger mute!
    ctx.sockets.delete("w-6");
    handler.onGuestRemoved?.(ctx, "w-6", g6.socket.state);
    ctx.guests.delete("w-6");
    expect(g3.sent.at(-1)).toEqual({ type: "community_mutes", visitorIds: ["vis-troll"] });
    expect(troll.sent).toHaveLength(0);
  });

  test("rejects duplicate-IP Sybil tabs and enforces minimum presence cooldown", async () => {
    let clock = 50_000;
    const handler = createModerationHandler({ now: () => clock });
    const { ctx } = createFakeWorldContext();

    addGuestToWorld(ctx, "w-troll", "vis-troll", "Troll", { connectedAt: 0, ipHash: "ip-troll" });
    const sybil1 = addGuestToWorld(ctx, "w-s1", "vis-sybil-1", "Tab1", { connectedAt: 0, ipHash: "ip-same" });
    const sybil2 = addGuestToWorld(ctx, "w-s2", "vis-sybil-2", "Tab2", { connectedAt: 0, ipHash: "ip-same" });
    const sybil3 = addGuestToWorld(ctx, "w-s3", "vis-sybil-3", "Tab3", { connectedAt: 0, ipHash: "ip-same" });
    const newcomer = addGuestToWorld(ctx, "w-new", "vis-new", "Newcomer", {
      connectedAt: clock - (MIN_BLOCKER_PRESENCE_MS - 5_000),
      ipHash: "ip-new",
    });

    // Three different visitorIds on the same IP count as only 1 unique blocker
    await handler.handle(ctx, sybil1.socket, { type: "block_guest", visitorId: "vis-troll" });
    await handler.handle(ctx, sybil2.socket, { type: "block_guest", visitorId: "vis-troll" });
    await handler.handle(ctx, sybil3.socket, { type: "block_guest", visitorId: "vis-troll" });
    expect(countUniqueBlockers(handler.getActiveVotes("vis-troll"))).toBe(1);
    expect(newcomer.sent).toHaveLength(0);

    // Newcomer hasn't met the 30s presence cooldown yet -> vote ignored
    await handler.handle(ctx, newcomer.socket, { type: "block_guest", visitorId: "vis-troll" });
    expect(newcomer.sent).toHaveLength(0);

    // After 5 more seconds, newcomer reaches 30s presence -> 2nd unique IP triggers mute
    clock += 5_000;
    await handler.handle(ctx, newcomer.socket, { type: "block_guest", visitorId: "vis-troll" });
    expect(newcomer.sent.at(-1)).toEqual({ type: "community_mutes", visitorIds: ["vis-troll"] });
  });

  test("persists votes across hibernation restore and clears automatically after 2-hour decay alarm", async () => {
    let clock = 200_000;
    const storage = createMemoryStorage();
    const { ctx } = createFakeWorldContext(storage);

    addGuestToWorld(ctx, "w-troll", "vis-troll", "Troll", { connectedAt: 0, ipHash: "ip-troll" });
    const alice = addGuestToWorld(ctx, "w-alice", "vis-alice", "Alice", { connectedAt: 0, ipHash: "ip-alice" });
    const bob = addGuestToWorld(ctx, "w-bob", "vis-bob", "Bob", { connectedAt: 0, ipHash: "ip-bob" });

    const handler1 = createModerationHandler({ now: () => clock });
    await handler1.handle(ctx, alice.socket, { type: "block_guest", visitorId: "vis-troll" });
    clock += 10_000;
    await handler1.handle(ctx, bob.socket, { type: "block_guest", visitorId: "vis-troll" });

    expect(storage.data.has(STORAGE_MODERATION_VOTES_KEY)).toBe(true);
    expect(handler1.nextAlarmAt?.()).toBe(200_000 + COMMUNITY_MUTE_DECAY_MS);

    // Simulate DO hibernation restart with a fresh handler reading from storage
    const handler2 = createModerationHandler({ now: () => clock });
    await handler2.onStart?.(ctx);
    expect(handler2.getCommunityMutedFor("vis-alice")).toEqual(["vis-troll"]);

    // Advance to the exact 2-hour decay of Alice's vote -> unique count drops to 1 -> mute clears
    clock = 200_000 + COMMUNITY_MUTE_DECAY_MS;
    await handler2.onAlarm?.(ctx, clock);
    expect(handler2.getCommunityMutedFor("vis-alice")).toEqual([]);
    expect(alice.sent.at(-1)).toEqual({ type: "community_mutes", visitorIds: [] });

    // Advance 10s further -> Bob's vote also decays and storage entry is cleaned up
    clock += 10_000;
    await handler2.onAlarm?.(ctx, clock);
    expect(storage.data.has(STORAGE_MODERATION_VOTES_KEY)).toBe(false);
    expect(handler2.nextAlarmAt?.()).toBeUndefined();
  });

  test("rejects spoofed-IP vote withdrawal, fabricated targets, and rapid spam, and notifies on hibernation expiry", async () => {
    let clock = 200_000;
    const storage = createMemoryStorage();
    const { ctx } = createFakeWorldContext(storage);

    addGuestToWorld(ctx, "w-troll", "vis-troll", "Troll", { connectedAt: 0, ipHash: "ip-troll" });
    const alice = addGuestToWorld(ctx, "w-alice", "vis-alice", "Alice", { connectedAt: 0, ipHash: "ip-alice" });
    const bob = addGuestToWorld(ctx, "w-bob", "vis-bob", "Bob", { connectedAt: 0, ipHash: "ip-bob" });
    // Attacker spoofs Alice's visitorId from a different IP
    const spoofedAlice = addGuestToWorld(ctx, "w-spoof", "vis-alice", "Spoof", {
      connectedAt: 0,
      ipHash: "ip-attacker",
    });

    const handler = createModerationHandler({ now: () => clock });
    await handler.handle(ctx, alice.socket, { type: "block_guest", visitorId: "vis-troll" });
    await handler.handle(ctx, bob.socket, { type: "block_guest", visitorId: "vis-troll" });
    expect(handler.getCommunityMutedFor("vis-alice")).toEqual(["vis-troll"]);

    // Spoofed visitorId from a different IP cannot withdraw or overwrite Alice's vote
    await handler.handle(ctx, spoofedAlice.socket, { type: "unblock_guest", visitorId: "vis-troll" });
    expect(handler.getCommunityMutedFor("vis-alice")).toEqual(["vis-troll"]);
    await handler.handle(ctx, spoofedAlice.socket, { type: "block_guest", visitorId: "vis-troll" });
    const aliceVote = handler.getActiveVotes("vis-troll").find((v) => v.blockerVisitorId === "vis-alice");
    expect(aliceVote?.ipHash).toBe("ip-alice");

    // Recently departed guest remains a valid block target (e.g. blocked from nearby chat)
    const departed = addGuestToWorld(ctx, "w-departed", "vis-departed", "Departed", {
      connectedAt: 0,
      ipHash: "ip-departed",
    });
    handler.onGuestJoined?.(ctx, "w-departed", departed.socket);
    ctx.guests.delete("w-departed");
    ctx.sockets.delete("w-departed");
    handler.onGuestRemoved?.(ctx, "w-departed", departed.socket.state);
    await handler.handle(ctx, alice.socket, { type: "block_guest", visitorId: "vis-departed" });
    expect(handler.getActiveVotes("vis-departed")).toHaveLength(1);

    // Fabricated target visitorId not present in directory is ignored
    await handler.handle(ctx, alice.socket, { type: "block_guest", visitorId: "vis-nonexistent" });
    expect(handler.getActiveVotes("vis-nonexistent")).toHaveLength(0);

    // Rapid spam from one blocker is rate-limited
    for (let i = 0; i < 12; i += 1) {
      await handler.handle(ctx, bob.socket, {
        type: i % 2 === 0 ? "unblock_guest" : "block_guest",
        visitorId: "vis-troll",
      });
    }
    const eventsAfterSpam = alice.sent.length;
    await handler.handle(ctx, bob.socket, { type: "unblock_guest", visitorId: "vis-troll" });
    expect(alice.sent.length).toBe(eventsAfterSpam);

    // Wake after 2-hour decay: onStart prunes expired votes AND notifies restored sockets
    clock += COMMUNITY_MUTE_DECAY_MS + 1000;
    const restored = createModerationHandler({ now: () => clock });
    const prevSent = alice.sent.length;
    await restored.onStart?.(ctx);
    expect(restored.getCommunityMutedFor("vis-alice")).toEqual([]);
    expect(alice.sent.length).toBeGreaterThan(prevSent);
    expect(alice.sent.at(-1)).toEqual({ type: "community_mutes", visitorIds: [] });
  });
});

test.describe("moderation opt-in helpers", () => {
  test("opt-in persistence and effective block calculation", () => {
    const map = new Map<string, string>();
    const storage = {
      getItem: (key: string) => map.get(key) ?? null,
      setItem: (key: string, value: string) => {
        map.set(key, value);
      },
    };

    const next = addOptedInId([], "vis-friend");
    saveOptedInIds(next, storage);
    expect(loadOptedInIds(storage)).toEqual(["vis-friend"]);
    expect(map.has(OPTED_IN_GUESTS_STORAGE_KEY)).toBe(true);

    const personal = new Set(["vis-personal"]);
    const community = new Set(["vis-muted", "vis-friend", "vis-personal"]);
    const optedIn = new Set(["vis-friend", "vis-personal"]);

    expect(isTargetEffectivelyBlocked(personal, community, optedIn, { visitorId: "vis-muted" })).toBe(true);
    expect(isTargetEffectivelyBlocked(personal, community, optedIn, { visitorId: "vis-friend" })).toBe(false);
    // Personal block still wins over opt-in
    expect(isTargetEffectivelyBlocked(personal, community, optedIn, { visitorId: "vis-personal" })).toBe(true);

    expect(removeOptedInId(next, "vis-friend")).toEqual([]);
  });
});

test.describe("community default-mute + local opt-in UI", () => {
  test("hides community-muted guest by default, allows opt-in unhide, persists opt-in, and sends block/unblock events", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await seedJoinedGuest(page, "Aoi");

    let worldSocket: WebSocketRoute | undefined;
    const sentWorldRequests: WorldRequest[] = [];
    const bramVisitorId = "visitor-bram-muted";
    const cloverVisitorId = "visitor-clover-ok";

    await page.routeWebSocket("**/parties/cozy-room-server/**", (socket) => {
      const selfPlayer = makePlayer({ id: "self-1", visitorId: "visitor-aoi", name: "Aoi", position: [0, 0, 3] });
      const bramPlayer = makePlayer({
        id: "bram-1",
        visitorId: bramVisitorId,
        name: "Bram",
        position: [1.0, 0, 2.2],
      });
      const cloverPlayer = makePlayer({
        id: "clover-1",
        visitorId: cloverVisitorId,
        name: "Clover",
        position: [-1.0, 0, 2.2],
      });
      const bramMsg: SpatialChatMessage = {
        id: "msg-bram-1",
        senderId: "bram-1",
        senderVisitorId: bramVisitorId,
        senderName: "Bram",
        text: "Bram muted chat line",
        position: bramPlayer.position,
        timestamp: Date.now() - 400,
      };
      const cloverMsg: SpatialChatMessage = {
        id: "msg-clover-1",
        senderId: "clover-1",
        senderVisitorId: cloverVisitorId,
        senderName: "Clover",
        text: "Clover visible chat line",
        position: cloverPlayer.position,
        timestamp: Date.now() - 200,
      };
      const welcome: ServerMessage = {
        type: "welcome",
        selfId: "self-1",
        players: {
          "self-1": selfPlayer,
          "bram-1": bramPlayer,
          "clover-1": cloverPlayer,
        },
        recentChat: [bramMsg, cloverMsg],
        roomState: {},
      };
      socket.send(JSON.stringify(welcome));
      socket.send(JSON.stringify({ type: "presence", roomSlug: "tavern", playerId: "self-1", token: "tok" }));
    });

    await page.routeWebSocket("**/parties/world-server/**", (socket) => {
      worldSocket = socket;
      socket.onMessage((raw) => {
        if (typeof raw !== "string") return;
        try {
          sentWorldRequests.push(JSON.parse(raw) as WorldRequest);
        } catch {
          // ignore malformed test frames
        }
      });
      const directory: WorldEvent = {
        type: "directory",
        selfId: "w-self",
        guests: [
          {
            id: "w-self",
            playerId: "self-1",
            visitorId: "visitor-aoi",
            name: "Aoi",
            roomSlug: "tavern",
            color: "#c2410c",
            hatColor: "#97435a",
            avatarId: "classic",
          },
          {
            id: "w-bram",
            playerId: "bram-1",
            visitorId: bramVisitorId,
            name: "Bram",
            roomSlug: "tavern",
            color: "#387779",
            hatColor: "#97435a",
            avatarId: "classic",
          },
          {
            id: "w-clover",
            playerId: "clover-1",
            visitorId: cloverVisitorId,
            name: "Clover",
            roomSlug: "tavern",
            color: "#2f6b56",
            hatColor: "#97435a",
            avatarId: "classic",
          },
        ],
        communityMuted: [bramVisitorId],
      };
      socket.send(JSON.stringify(directory));
    });

    await page.goto("/?room=tavern", { waitUntil: "domcontentloaded" });
    await expect(participantsPill(page)).toBeVisible({ timeout: 20_000 });

    // Bram is muted by default -> only Aoi + Clover count as active guests, and Bram's 3D nametag is hidden
    await expect(page.getByTestId("guest-count")).toContainText("2");
    await expect(page.locator('[data-guest-nametag="w-bram"]')).toHaveCount(0);
    await expect(page.locator('[data-guest-nametag="w-clover"]')).toBeVisible();

    // Bram's chat is hidden while Clover's chat is visible
    const chatLog = page.getByRole("log", { name: "Nearby spatial chat" });
    await expect(chatLog).toContainText("Clover visible chat line");
    await expect(chatLog).not.toContainText("Bram muted chat line");

    // Incoming DM from community-muted Bram is ignored
    worldSocket?.send(
      JSON.stringify({
        type: "dm",
        message: {
          id: "dm-bram-hidden",
          senderId: "w-bram",
          recipientId: "w-self",
          text: "Hidden DM while muted",
        },
      } satisfies WorldEvent),
    );
    await expect(participantsPill(page)).not.toHaveAttribute("aria-label", /Unread DM/);

    // Open Participants: Bram appears under "Muted by room" with "Opt in to show"
    await participantsPill(page).click();
    const panel = participantsPanel(page);
    await expect(panel).toBeVisible();
    const mutedList = panel.getByTestId("community-muted-guests-list");
    await expect(mutedList).toBeVisible();
    await expect(mutedList).toContainText("Bram");

    // Zero horizontal overflow on desktop
    const desktopOverflow = await panel.evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(desktopOverflow).toBeLessThanOrEqual(1);

    // Opt in to show Bram locally
    await panel.getByTestId(`opt-in-guest-${bramVisitorId}`).click();
    await expect(page.getByTestId("guest-count")).toContainText("3");
    await expect(mutedList).toHaveCount(0);
    await expect(panel.getByTestId(`opt-out-guest-${bramVisitorId}`)).toBeVisible();

    // Close Participants and confirm Bram's 3D nametag and chat are now visible
    await participantsPill(page).click();
    await expect(page.locator('[data-guest-nametag="w-bram"]')).toBeVisible();
    await expect(chatLog).toContainText("Bram muted chat line");

    // Reload and verify local opt-in persisted
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(participantsPill(page)).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("guest-count")).toContainText("3");

    // Personal block sends block_guest over world socket, and Unblock sends unblock_guest
    await participantsPill(page).click();
    await panel.getByTestId("participant-block-w-clover").click();
    await expect
      .poll(() =>
        sentWorldRequests.some(
          (req) => req.type === "block_guest" && req.visitorId === cloverVisitorId,
        ),
      )
      .toBe(true);

    await panel.getByTestId(`unblock-guest-${cloverVisitorId}`).click();
    await expect
      .poll(() =>
        sentWorldRequests.some(
          (req) => req.type === "unblock_guest" && req.visitorId === cloverVisitorId,
        ),
      )
      .toBe(true);
  });

  test("mobile parity: Muted by room opt-in and Hide again have zero layout overflow", async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    });
    const page = await context.newPage();
    await seedJoinedGuest(page, "Aoi");
    const bramVisitorId = "visitor-bram-mobile";

    await page.routeWebSocket("**/parties/cozy-room-server/**", (socket) => {
      const selfPlayer = makePlayer({ id: "self-1", visitorId: "visitor-aoi", name: "Aoi", position: [0, 0, 3] });
      const bramPlayer = makePlayer({ id: "bram-1", visitorId: bramVisitorId, name: "Bram", position: [1, 0, 2.2] });
      const welcome: ServerMessage = {
        type: "welcome",
        selfId: "self-1",
        players: { "self-1": selfPlayer, "bram-1": bramPlayer },
        recentChat: [],
        roomState: {},
      };
      socket.send(JSON.stringify(welcome));
      socket.send(JSON.stringify({ type: "presence", roomSlug: "tavern", playerId: "self-1", token: "tok" }));
    });

    await page.routeWebSocket("**/parties/world-server/**", (socket) => {
      const directory: WorldEvent = {
        type: "directory",
        selfId: "w-self",
        guests: [
          {
            id: "w-self",
            playerId: "self-1",
            visitorId: "visitor-aoi",
            name: "Aoi",
            roomSlug: "tavern",
            color: "#c2410c",
            hatColor: "#97435a",
            avatarId: "classic",
          },
          {
            id: "w-bram",
            playerId: "bram-1",
            visitorId: bramVisitorId,
            name: "Bram",
            roomSlug: "tavern",
            color: "#387779",
            hatColor: "#97435a",
            avatarId: "classic",
          },
        ],
        communityMuted: [bramVisitorId],
      };
      socket.send(JSON.stringify(directory));
    });

    await page.goto("/?room=tavern", { waitUntil: "domcontentloaded" });
    await expect(participantsPill(page)).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("guest-count")).toContainText("1");

    await participantsPill(page).tap();
    const panel = participantsPanel(page);
    await expect(panel).toBeVisible();

    const optInBtn = panel.getByTestId(`opt-in-guest-${bramVisitorId}`);
    await expect(optInBtn).toBeVisible();

    const mobileMetrics = await panel.evaluate((el) => ({
      overflow: el.scrollWidth - el.clientWidth,
      viewportOverflow: document.documentElement.scrollWidth - window.innerWidth,
    }));
    expect(mobileMetrics.overflow).toBeLessThanOrEqual(1);
    expect(mobileMetrics.viewportOverflow).toBeLessThanOrEqual(1);

    const optInBox = await optInBtn.boundingBox();
    expect(optInBox?.height ?? 0).toBeGreaterThanOrEqual(36);

    // Tap "Opt in to show" -> Bram appears in active list with "Hide again"
    await optInBtn.tap();
    await expect(page.getByTestId("guest-count")).toContainText("2");
    const optOutBtn = panel.getByTestId(`opt-out-guest-${bramVisitorId}`);
    await expect(optOutBtn).toBeVisible();

    const optedInOverflow = await panel.evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(optedInOverflow).toBeLessThanOrEqual(1);

    // Tap "Hide again" -> returns Bram to Muted by room
    await optOutBtn.tap();
    await expect(page.getByTestId("guest-count")).toContainText("1");
    await expect(panel.getByTestId(`opt-in-guest-${bramVisitorId}`)).toBeVisible();

    await context.close();
  });
});

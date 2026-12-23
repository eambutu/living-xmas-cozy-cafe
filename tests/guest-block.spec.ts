import { expect, test, type Page, type WebSocketRoute } from "@playwright/test";
import type { PlayerState, ServerMessage, SpatialChatMessage, WorldEvent } from "../party/protocol";
import { MAX_CHAT_REACTIONS } from "../party/protocol/chat";
import { RELOAD_SNAPSHOT_KEY } from "../src/core/features/presence/reloadSnapshot";
import {
  BLOCKED_GUESTS_STORAGE_KEY,
  MAX_BLOCKED_GUESTS,
  addBlockedGuest,
  isKeyBlocked,
  loadBlockedGuests,
  removeBlockedGuest,
  resolveBlockKey,
  sanitizeBlockedGuests,
  saveBlockedGuests,
} from "../src/core/features/moderation/blockList";

function makeStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
  };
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

test.describe("blockList unit helpers", () => {
  test("resolveBlockKey prefers durable visitorId and falls back to socket/player id", () => {
    expect(resolveBlockKey({ visitorId: "vis-123", id: "sock-1", playerId: "sock-1" })).toBe("vis-123");
    expect(resolveBlockKey({ id: "world-2", playerId: "player-2" })).toBe("player-2");
    expect(resolveBlockKey({ id: "sock-3" })).toBe("sock-3");
    expect(resolveBlockKey("  vis-abc  ")).toBe("vis-abc");
    expect(resolveBlockKey("")).toBeNull();
    expect(resolveBlockKey(null)).toBeNull();
  });

  test("addBlockedGuest, removeBlockedGuest, and isKeyBlocked manage entries and deduplicate", () => {
    const first = addBlockedGuest([], "vis-b", "Bram", 1000);
    expect(first).toEqual([{ id: "vis-b", name: "Bram", blockedAt: 1000 }]);

    const updated = addBlockedGuest(first, "vis-b", "Bram Renamed", 2000);
    expect(updated).toEqual([{ id: "vis-b", name: "Bram Renamed", blockedAt: 1000 }]);

    const withSecond = addBlockedGuest(updated, "sock-only", "Clover", 3000);
    const ids = new Set(withSecond.map((e) => e.id));
    expect(isKeyBlocked(ids, { visitorId: "vis-b", id: "new-socket-99" })).toBe(true);
    expect(isKeyBlocked(ids, { id: "sock-only" })).toBe(true);
    expect(isKeyBlocked(ids, { visitorId: "vis-other", id: "sock-other" })).toBe(false);

    const afterRemove = removeBlockedGuest(withSecond, "vis-b");
    expect(afterRemove.map((e) => e.id)).toEqual(["sock-only"]);
  });

  test("loadBlockedGuests and saveBlockedGuests persist cleanly and tolerate malformed data", () => {
    const storage = makeStorage();
    const entries = addBlockedGuest([], "vis-persist", "Milo", 4200);
    saveBlockedGuests(entries, storage);
    expect(loadBlockedGuests(storage)).toEqual(entries);

    storage.setItem(BLOCKED_GUESTS_STORAGE_KEY, "{not-json");
    expect(loadBlockedGuests(storage)).toEqual([]);

    const legacy = sanitizeBlockedGuests(["vis-1", { id: "vis-1", name: "Dup" }, { id: "vis-2", name: "  Pip\n" }]);
    expect(legacy).toEqual([
      { id: "vis-1", name: "Guest", blockedAt: 0 },
      { id: "vis-2", name: "Pip", blockedAt: 0 },
    ]);

    const overCap = sanitizeBlockedGuests(
      Array.from({ length: MAX_BLOCKED_GUESTS + 25 }, (_, i) => `vis-${i}`),
    );
    expect(overCap).toHaveLength(MAX_BLOCKED_GUESTS);
  });
});

test.describe("one-tap personal Block", () => {
  test("blocks from Participants, isolates chat/reactions/taps/voice/avatar, persists across reload, and restores on unblock", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await seedJoinedGuest(page, "Aoi");

    let roomSocket: WebSocketRoute | undefined;
    let worldSocket: WebSocketRoute | undefined;
    let connectionCount = 0;

    const bramVisitorId = "visitor-bram-durable";
    const cloverVisitorId = "visitor-clover-durable";

    await page.routeWebSocket("**/parties/cozy-room-server/**", (socket) => {
      roomSocket = socket;
      connectionCount += 1;
      const bramSocketId = connectionCount === 1 ? "bram-sock-1" : "bram-sock-2";
      const cloverSocketId = "clover-sock-1";
      const selfPlayer = makePlayer({ id: "self-1", visitorId: "visitor-aoi", name: "Aoi", position: [0, 0, 3] });
      const bramPlayer = makePlayer({
        id: bramSocketId,
        visitorId: bramVisitorId,
        name: "Bram",
        position: [1.1, 0, 2.2],
        voiceEnabled: true,
        voiceSpeaking: true,
      });
      const cloverPlayer = makePlayer({
        id: cloverSocketId,
        visitorId: cloverVisitorId,
        name: "Clover",
        position: [-1.1, 0, 2.2],
      });

      const bramMsg: SpatialChatMessage = {
        id: `msg-bram-${connectionCount}`,
        senderId: bramSocketId,
        senderVisitorId: bramVisitorId,
        senderName: "Bram",
        text: "Bram noisy hello",
        position: bramPlayer.position,
        timestamp: Date.now() - 500,
      };
      const cloverMsg: SpatialChatMessage = {
        id: `msg-clover-${connectionCount}`,
        senderId: cloverSocketId,
        senderVisitorId: cloverVisitorId,
        senderName: "Clover",
        text: "Clover cozy wave",
        position: cloverPlayer.position,
        timestamp: Date.now() - 300,
        reactions: {
          [bramSocketId]: "☕",
          [cloverSocketId]: "❤️",
        },
      };

      const welcome: ServerMessage = {
        type: "welcome",
        selfId: "self-1",
        players: {
          "self-1": selfPlayer,
          [bramSocketId]: bramPlayer,
          [cloverSocketId]: cloverPlayer,
        },
        recentChat: [bramMsg, cloverMsg],
        roomState: {},
      };
      socket.send(JSON.stringify(welcome));
      socket.send(JSON.stringify({ type: "presence", roomSlug: "tavern", playerId: "self-1", token: "tok" }));
    });

    await page.routeWebSocket("**/parties/world-server/**", (socket) => {
      worldSocket = socket;
      const bramWorldId = connectionCount <= 1 ? "w-bram-1" : "w-bram-2";
      const bramPlayerId = connectionCount <= 1 ? "bram-sock-1" : "bram-sock-2";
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
            id: bramWorldId,
            playerId: bramPlayerId,
            visitorId: bramVisitorId,
            name: "Bram",
            roomSlug: "tavern",
            color: "#387779",
            hatColor: "#97435a",
            avatarId: "classic",
          },
          {
            id: "w-clover",
            playerId: "clover-sock-1",
            visitorId: cloverVisitorId,
            name: "Clover",
            roomSlug: "tavern",
            color: "#5f7d5b",
            hatColor: "#97435a",
            avatarId: "classic",
          },
        ],
      };
      socket.send(JSON.stringify(directory));
    });

    await page.goto("/?style=2", { waitUntil: "domcontentloaded" });
    await expect(participantsPill(page)).toHaveAccessibleName(/3 guests in world/, { timeout: 20_000 });

    // Before blocking: Bram's 3D nametag/speaking badge, chat message, and reaction are visible.
    const bramTag = page.locator('[data-guest-nametag="w-bram-1"]');
    await expect(bramTag).toBeVisible();
    await expect(bramTag.getByRole("img", { name: "Speaking" })).toBeVisible();
    const chatLog = page.getByRole("log", { name: "Nearby spatial chat" });
    await expect(chatLog).toContainText("Bram noisy hello");
    await expect(chatLog).toContainText("Clover cozy wave");
    await expect(chatLog).toContainText("☕");

    // Open Participants and block Bram in one tap.
    await participantsPill(page).click();
    await expect(participantsPanel(page)).toBeVisible();
    await participantsPanel(page).getByRole("button", { name: "Block Bram" }).click();

    // Active list drops to 2 guests (Aoi + Clover), Bram appears in Blocked section, and 3D avatar/nametag disappears.
    await expect(participantsPill(page)).toHaveAccessibleName(/2 guests in world/);
    await expect(bramTag).toHaveCount(0);
    const blockedList = participantsPanel(page).getByTestId("blocked-guests-list");
    await expect(blockedList).toBeVisible();
    await expect(blockedList).toContainText("Bram");
    await page.screenshot({ path: "smoke-screenshots/guest-block-participants.png" });

    // Close Participants and verify Bram's chat & reaction are gone while Clover's remain.
    await participantsPanel(page).getByRole("button", { name: "Close" }).click();
    await expect(chatLog).not.toContainText("Bram noisy hello");
    await expect(chatLog).toContainText("Clover cozy wave");
    await expect(chatLog).not.toContainText("☕");
    await expect(chatLog).toContainText("❤️");

    // Incoming chat, shoulder tap, and DM from blocked Bram are ignored.
    roomSocket?.send(
      JSON.stringify({
        type: "chat",
        message: {
          id: "msg-bram-after-block",
          senderId: "bram-sock-1",
          senderVisitorId: bramVisitorId,
          senderName: "Bram",
          text: "Should never show up",
          position: [1.1, 0, 2.2],
          timestamp: Date.now(),
        },
      } satisfies ServerMessage),
    );
    worldSocket?.send(
      JSON.stringify({
        type: "shoulder_tap",
        senderId: "w-bram-1",
        senderName: "Bram",
        recipientId: "w-self",
      } satisfies WorldEvent),
    );
    worldSocket?.send(
      JSON.stringify({
        type: "dm",
        message: {
          id: "dm-bram-blocked",
          senderId: "w-bram-1",
          recipientId: "w-self",
          text: "Blocked DM ping",
          timestamp: Date.now(),
        },
      } satisfies WorldEvent),
    );
    await expect(chatLog).not.toContainText("Should never show up");
    await expect(participantsPill(page)).not.toHaveAccessibleName(/Unread DM/);
    await expect(page.getByRole("status").filter({ hasText: /tapped you|sent you a DM/i })).toHaveCount(0);

    // Reload page: Bram reconnects with a BRAND NEW socket ID (bram-sock-2 / w-bram-2) but same durable visitorId.
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(participantsPill(page)).toHaveAccessibleName(/2 guests in world/, { timeout: 20_000 });
    await expect(page.locator('[data-guest-nametag="w-bram-2"]')).toHaveCount(0);
    await expect(chatLog).not.toContainText("Bram noisy hello");
    await expect(chatLog).toContainText("Clover cozy wave");

    // Unblock Bram from Participants -> immediately restores Bram to active list, 3D avatar, and chat!
    await participantsPill(page).click();
    await participantsPanel(page).getByRole("button", { name: "Unblock Bram" }).click();
    await expect(participantsPill(page)).toHaveAccessibleName(/3 guests in world/);
    await expect(participantsPanel(page).getByTestId("blocked-guests-list")).toHaveCount(0);
    await participantsPanel(page).getByRole("button", { name: "Close" }).click();
    await expect(page.locator('[data-guest-nametag="w-bram-2"]')).toBeVisible();
    await expect(chatLog).toContainText("Bram noisy hello");
  });

  test("supports one-tap Block from 3D GuestCard menu", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await seedJoinedGuest(page, "Aoi");

    await page.routeWebSocket("**/parties/cozy-room-server/**", (socket) => {
      socket.send(
        JSON.stringify({
          type: "welcome",
          selfId: "self-1",
          players: {
            "self-1": makePlayer({ id: "self-1", visitorId: "vis-aoi", name: "Aoi", position: [0, 0, 3] }),
            "kai-1": makePlayer({ id: "kai-1", visitorId: "vis-kai", name: "Kai", position: [0.9, 0, 2.2] }),
          },
          recentChat: [],
          roomState: {},
        } satisfies ServerMessage),
      );
      socket.send(JSON.stringify({ type: "presence", roomSlug: "tavern", playerId: "self-1", token: "tok" }));
    });
    await page.routeWebSocket("**/parties/world-server/**", (socket) => {
      socket.send(
        JSON.stringify({
          type: "directory",
          selfId: "w-self",
          guests: [
            { id: "w-self", playerId: "self-1", visitorId: "vis-aoi", name: "Aoi", roomSlug: "tavern", color: "#c2410c", hatColor: "#97435a" },
            { id: "w-kai", playerId: "kai-1", visitorId: "vis-kai", name: "Kai", roomSlug: "tavern", color: "#387779", hatColor: "#97435a" },
          ],
        } satisfies WorldEvent),
      );
    });

    await page.goto("/?style=2", { waitUntil: "domcontentloaded" });
    await expect(participantsPill(page)).toHaveAccessibleName(/2 guests in world/, { timeout: 20_000 });

    const kaiTag = page.locator('[data-guest-nametag="w-kai"]');
    await expect(kaiTag).toBeVisible();
    await kaiTag.click();

    const card = page.getByTestId("guest-card");
    await expect(card).toBeVisible();
    await expect(card.getByTestId("guest-card-block")).toBeVisible();
    await page.screenshot({ path: "smoke-screenshots/guest-block-card.png" });

    await card.getByTestId("guest-card-block").click();
    await expect(card).toBeHidden();
    await expect(kaiTag).toHaveCount(0);
    await expect(participantsPill(page)).toHaveAccessibleName(/1 guest in world/);
  });

  test("supports one-tap Block from Private DM thread", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await seedJoinedGuest(page, "Aoi");

    await page.routeWebSocket("**/parties/cozy-room-server/**", (socket) => {
      socket.send(
        JSON.stringify({
          type: "welcome",
          selfId: "self-1",
          players: {
            "self-1": makePlayer({ id: "self-1", visitorId: "vis-aoi", name: "Aoi", position: [0, 0, 3] }),
            "pip-1": makePlayer({ id: "pip-1", visitorId: "vis-pip", name: "Pippin", position: [1, 0, 2.5] }),
          },
          recentChat: [],
          roomState: {},
        } satisfies ServerMessage),
      );
      socket.send(JSON.stringify({ type: "presence", roomSlug: "tavern", playerId: "self-1", token: "tok" }));
    });
    await page.routeWebSocket("**/parties/world-server/**", (socket) => {
      socket.send(
        JSON.stringify({
          type: "directory",
          selfId: "w-self",
          guests: [
            { id: "w-self", playerId: "self-1", visitorId: "vis-aoi", name: "Aoi", roomSlug: "tavern", color: "#c2410c", hatColor: "#97435a" },
            { id: "w-pip", playerId: "pip-1", visitorId: "vis-pip", name: "Pippin", roomSlug: "tavern", color: "#387779", hatColor: "#97435a" },
          ],
        } satisfies WorldEvent),
      );
    });

    await page.goto("/?style=2", { waitUntil: "domcontentloaded" });
    await expect(participantsPill(page)).toHaveAccessibleName(/2 guests in world/, { timeout: 20_000 });
    await participantsPill(page).click();
    await participantsPanel(page).getByRole("listitem").filter({ hasText: "Pippin" }).getByRole("button", { name: "DM" }).click();

    const dmBlock = participantsPanel(page).getByTestId("dm-block-button");
    await expect(dmBlock).toBeVisible();
    await dmBlock.click();

    // Returns to Participants list with Pippin moved into Blocked.
    await expect(participantsPanel(page).getByTestId("blocked-guests-list")).toContainText("Pippin");
    await expect(participantsPill(page)).toHaveAccessibleName(/1 guest in world/);
  });
});

test.describe("spatial chat Block", () => {
  test.describe.configure({ timeout: 120_000 });

  test.beforeEach(async ({ page }) => {
    await seedJoinedGuest(page, "Aoi");

    await page.routeWebSocket("**/parties/cozy-room-server/**", (socket) => {
      const mossPlayer = makePlayer({ id: "moss-1", visitorId: "vis-moss", name: "Moss", position: [0.6, 0, 2.5] });
      // Keep mocked bubbles/rows inside the 8s/9s recency window on slow software WebGL runners
      // without `page.clock.setFixedTime`, whose fake-timer catch-up loop starves `setTimeout`
      // behind queued 16ms WebGL `requestAnimationFrame` callbacks.
      const keepAliveNow = Date.now() + 120_000;
      socket.send(
        JSON.stringify({
          type: "welcome",
          selfId: "self-1",
          players: {
            "self-1": makePlayer({ id: "self-1", visitorId: "vis-aoi", name: "Aoi", position: [0, 0, 3] }),
            "moss-1": mossPlayer,
          },
          recentChat: [
            {
              id: "wave",
              kind: "action",
              senderId: "moss-1",
              senderName: "Moss",
              text: "waves hello",
              position: mossPlayer.position,
              timestamp: keepAliveNow - 500,
            },
            {
              id: "msg-moss-1",
              senderId: "moss-1",
              senderVisitorId: "vis-moss",
              senderName: "Moss",
              text: "Anyone for cocoa?",
              reactions: Object.fromEntries(Array.from({ length: MAX_CHAT_REACTIONS }, (_, i) => [`guest-${i}`, "☕"])),
              position: mossPlayer.position,
              timestamp: keepAliveNow - 200,
            },
          ],
          roomState: {},
        } satisfies ServerMessage),
      );
      socket.send(JSON.stringify({ type: "presence", roomSlug: "tavern", playerId: "self-1", token: "tok" }));
    });
    await page.routeWebSocket("**/parties/world-server/**", (socket) => {
      socket.send(
        JSON.stringify({
          type: "directory",
          selfId: "w-self",
          guests: [
            { id: "w-self", playerId: "self-1", visitorId: "vis-aoi", name: "Aoi", roomSlug: "tavern", color: "#c2410c", hatColor: "#97435a" },
            { id: "w-moss", playerId: "moss-1", visitorId: "vis-moss", name: "Moss", roomSlug: "tavern", color: "#387779", hatColor: "#97435a" },
          ],
        } satisfies WorldEvent),
      );
    });

    await page.goto("/?style=2", { waitUntil: "domcontentloaded" });
    await expect(participantsPill(page)).toHaveAccessibleName(/2 guests in world/, { timeout: 20_000 });
  });

  test("only the hovered or keyboard-focused row reveals Block", async ({ page }) => {
    const input = page.getByRole("textbox", { name: "Spatial chat" });
    const log = page.getByRole("log", { name: "Nearby spatial chat" });
    const block = page.getByTestId("chat-block-msg-moss-1");
    await input.focus();
    await expect(log).toContainText("Anyone for cocoa?");
    await expect(log.getByRole("button")).toHaveCount(0);
    await log.locator('[data-chat-kind="chat"]').hover();
    await expect(block).toBeVisible();
    await expect(log.getByRole("button")).toHaveCount(1);
    await expect(page.getByRole("group", { name: /Choose a reaction/ })).toBeHidden();
    await page.screenshot({ path: "smoke-screenshots/chat-block-hover.png" });
    await input.hover();
    await expect(block).toBeHidden();

    await log.press("Tab");
    const actionBlock = page.getByTestId("chat-block-wave");
    await expect(actionBlock).toBeVisible();
    await page.keyboard.press("Tab");
    await expect(actionBlock).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(log).toHaveCount(0);
    await expect(participantsPill(page)).toHaveAccessibleName(/1 guest in world/);
    await expect(input).toBeFocused();
    await expect(page.locator("[data-avatar-id]")).not.toContainText("Typing in chat…");
  });

  test("Block stays available in the overhead menu when reactions are full", async ({ page }) => {
    const bubble = page.getByRole("button", { name: /React to Moss/ });
    const picker = page.getByRole("group", { name: /Choose a reaction/ });
    const block = picker.getByRole("button", { name: "Block Moss" });
    await expect(block).toBeHidden();
    await bubble.hover();
    await expect(picker.getByRole("button", { name: "Coffee" })).toBeDisabled();
    await expect(block).toBeVisible();
    await page.screenshot({ path: "smoke-screenshots/chat-block-picker.png" });
    await page.mouse.move(0, 0);
    await expect(block).toBeHidden({ timeout: 15_000 });
    await bubble.press("Enter");
    await page.keyboard.press("Tab");
    await expect(block).toBeFocused();
    await page.keyboard.press("Space");
    await expect(bubble).toHaveCount(0);
    await expect(participantsPill(page)).toHaveAccessibleName(/1 guest in world/);
  });

  test.describe("mobile", () => {
    test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

    test("tap the overhead bubble to block alongside reactions", async ({ page }) => {
      const bubble = page.getByRole("button", { name: /React to Moss/ });
      await bubble.tap();
      const menu = page.getByRole("group", { name: /Choose a reaction/ });
      await expect(menu).toBeInViewport({ ratio: 1 });
      await menu.getByRole("button", { name: "Block Moss" }).tap();
      await expect(bubble).toHaveCount(0);
      await expect(participantsPill(page)).toHaveAccessibleName(/1 guest in world/);
    });

    test("tap a message to reveal Block, then block the sender", async ({ page }) => {
      const chatInput = page.getByRole("textbox", { name: "Spatial chat" });
      const log = page.getByRole("log", { name: "Nearby spatial chat" });
      const blockBtn = page.getByTestId("chat-block-msg-moss-1");
      await chatInput.tap();
      await expect(blockBtn).toBeHidden();
      await log.locator('[data-chat-kind="chat"]').tap();
      await expect(blockBtn).toBeVisible();
      await expect(page.getByTestId("chat-block-wave")).toBeHidden();
      await chatInput.tap();
      await expect(blockBtn).toBeHidden();
      await log.locator('[data-chat-kind="chat"]').tap();
      await expect(blockBtn).toBeInViewport({ ratio: 1 });
      expect((await blockBtn.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await page.screenshot({ path: "smoke-screenshots/guest-block-mobile-chat.png" });

      await blockBtn.tap();
      await expect(log).toHaveCount(0);
      await expect(participantsPill(page)).toHaveAccessibleName(/1 guest in world/);
      await participantsPill(page).tap();
      await expect(participantsPanel(page).getByTestId("blocked-guests-list")).toContainText("Moss");
      expect(await participantsPanel(page).evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
      await page.screenshot({ path: "smoke-screenshots/guest-block-mobile-participants.png" });
    });
  });
});

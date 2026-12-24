import { expect, test, type Page } from "@playwright/test";
import { once } from "node:events";
import { unstable_dev } from "wrangler";
import { ROOM_JOIN_TIMEOUT_MS } from "../party/protocol";
import { RELOAD_SNAPSHOT_KEY } from "../src/core/features/presence/reloadSnapshot";
import { connectToParty, observeWorld, openRooms } from "./world";

const participants = (page: Page) => page.getByRole("button", { name: /^Participants/ });
const chatLog = (page: Page) => page.getByRole("log", { name: "Nearby spatial chat" });

async function visitRoom(page: Page, port: number, name: string, roomSlug = "tavern") {
  await connectToParty(page, port);
  await observeWorld(page);
  await page.addInitScript(({ key, name, roomSlug }) => {
    sessionStorage.setItem(key, JSON.stringify({
      roomSlug,
      name,
      avatarId: name === "Maple" ? "honey-bear" : "snow-fox",
      color: "#387779",
      hatColor: "#97435a",
      rotationY: 0,
      savedAt: Date.now(),
      position: [name === "Maple" ? -1 : 1, 0, 3],
    }));
  }, { key: RELOAD_SNAPSHOT_KEY, name, roomSlug });
  await page.goto(roomSlug === "tavern" ? "/?style=2" : `/?room=${roomSlug}&style=2`, {
    waitUntil: "domcontentloaded",
  });
  await expect(participants(page)).toHaveAccessibleName(/in world/, {
    timeout: Math.max(ROOM_JOIN_TIMEOUT_MS, 30_000),
  });
  await page.waitForFunction(() => !!window.cafeCamera);
}

test("guests only see chat sent while they are present in the room", async ({ page }) => {
  test.setTimeout(180_000);
  const worker = await unstable_dev("party/room.ts", {
    port: 0,
    persist: false,
    logLevel: "error",
    experimental: { disableExperimentalWarning: true, disableDevRegistry: true },
  });
  const maple = new WebSocket(`ws://127.0.0.1:${worker.port}/parties/cozy-room-server/tavern?_pk=maple`);
  const mapleMessages: string[] = [];
  maple.onmessage = ({ data }) => {
    const frame = JSON.parse(String(data));
    if (frame.type === "chat" && typeof frame.message?.text === "string") {
      mapleMessages.push(frame.message.text);
    }
  };

  try {
    await once(maple, "open");
    maple.send(JSON.stringify({ type: "join", name: "Maple", position: [-1, 0, 3] }));
    maple.send(JSON.stringify({ type: "chat", text: "Before you arrived" }));
    await expect.poll(() => mapleMessages).toContain("Before you arrived");

    await visitRoom(page, worker.port, "Jun", "tavern");
    await expect(page.locator("[data-guest-nametag]").filter({ hasText: "Maple" })).toBeVisible({
      timeout: 20_000,
    });

    const input = page.getByRole("textbox", { name: "Spatial chat" });
    await input.focus();
    const log = chatLog(page);
    await expect(log).toHaveCount(0);

    maple.send(JSON.stringify({ type: "chat", text: "Glad you made it!" }));
    await expect(log).toContainText("Glad you made it!", { timeout: 10_000 });
    await expect(log).not.toContainText("Before you arrived");

    // Leave for another room while Maple sends another message, then return.
    await openRooms(page);
    await page.getByRole("button", { name: "Backroom Arcade" }).click();
    await expect(page.getByRole("heading", { name: "Backroom Arcade" })).toBeVisible({
      timeout: 15_000,
    });

    maple.send(JSON.stringify({ type: "chat", text: "While you were away" }));
    await expect.poll(() => mapleMessages).toContain("While you were away");

    await openRooms(page);
    await page.getByRole("button", { name: "The Hearth & Mug Tavern" }).click();
    await expect(page.locator("[data-guest-nametag]").filter({ hasText: "Maple" })).toBeVisible({
      timeout: 20_000,
    });

    await input.focus();
    await expect(log).toHaveCount(0);

    maple.send(JSON.stringify({ type: "chat", text: "Welcome back!" }));
    await expect(log).toContainText("Welcome back!", { timeout: 10_000 });
    await expect(log).not.toContainText("Glad you made it!");
    await expect(log).not.toContainText("While you were away");
  } finally {
    maple.close();
    await worker.stop();
  }
});

test("transient reconnect in the same room preserves messages already seen and prunes departed reactions", async ({ page }) => {
  await observeWorld(page);
  let activeSocket: Parameters<Parameters<Page["routeWebSocket"]>[1]>[0] | null = null;
  let connections = 0;
  const maple = {
    id: "maple",
    name: "Maple",
    color: "#387779",
    hatColor: "#97435a",
    position: [0, 0, 3],
    rotationY: 0,
    role: null,
    heldItem: null,
    joinedAt: 1,
  };
  const bob = { ...maple, id: "bob", name: "Bob" };

  await page.routeWebSocket("**/parties/cozy-room-server/**", (socket) => {
    activeSocket = socket;
    connections += 1;
    // On reconnect (connection #2), Bob left during the outage while Maple stayed.
    socket.send(JSON.stringify({
      type: "welcome",
      selfId: "me",
      players: connections === 1 ? { maple, bob } : { maple },
      recentChat: [],
      roomState: {},
    }));
  });

  await page.goto("/", { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.cafeCamera);
  await expect.poll(() => connections).toBe(1);

  activeSocket!.send(JSON.stringify({
    type: "chat",
    message: {
      id: "seen-1",
      senderId: "maple",
      senderName: "Maple",
      text: "Still here after reconnect",
      position: [0, 0, 3],
      timestamp: Date.now(),
      reactions: { maple: "❤️", bob: "☕", me: "❄️" },
    },
  }));

  const input = page.getByRole("textbox", { name: "Spatial chat" });
  const log = chatLog(page);
  await input.focus();
  await expect(log).toContainText("Still here after reconnect");
  await expect(log).toContainText("❤️ 1");
  await expect(log).toContainText("☕ 1");
  await expect(log).toContainText("❄️ 1");

  // Drop the socket and wait for PartySocket to reconnect and receive an empty welcome.
  activeSocket!.close({ code: 1006, reason: "transient drop" });
  await expect.poll(() => connections, { timeout: 15_000 }).toBeGreaterThanOrEqual(2);
  await expect(log).toContainText("Still here after reconnect");
  await expect(log).toContainText("❤️ 1");
  await expect(log).not.toContainText("☕");
  await expect(log).not.toContainText("❄️");
});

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
  const unjoined = new WebSocket(`ws://127.0.0.1:${worker.port}/parties/cozy-room-server/tavern?_pk=lurker`);
  const distant = new WebSocket(`ws://127.0.0.1:${worker.port}/parties/cozy-room-server/tavern?_pk=distant`);
  const mapleMessages: string[] = [];
  const unjoinedMessages: string[] = [];
  const distantMessages: string[] = [];
  let distantWelcomed = false;
  maple.onmessage = ({ data }) => {
    const frame = JSON.parse(String(data));
    if (frame.type === "chat" && typeof frame.message?.text === "string") {
      mapleMessages.push(frame.message.text);
    }
  };
  unjoined.onmessage = ({ data }) => {
    const frame = JSON.parse(String(data));
    if (frame.type === "chat" && typeof frame.message?.text === "string") {
      unjoinedMessages.push(frame.message.text);
    }
  };
  distant.onmessage = ({ data }) => {
    const frame = JSON.parse(String(data));
    if (frame.type === "welcome") distantWelcomed = true;
    if (frame.type === "chat" && typeof frame.message?.text === "string") {
      distantMessages.push(frame.message.text);
    }
  };

  try {
    await Promise.all([once(maple, "open"), once(unjoined, "open"), once(distant, "open")]);
    maple.send(JSON.stringify({ type: "join", name: "Maple", position: [-1, 0, 3] }));
    distant.send(JSON.stringify({ type: "join", name: "Birch", position: [30, 0, 3] }));
    await expect.poll(() => distantWelcomed).toBe(true);
    maple.send(JSON.stringify({ type: "chat", text: "Before you arrived" }));
    await expect.poll(() => mapleMessages).toContain("Before you arrived");
    expect(unjoinedMessages).toEqual([]);
    expect(distantMessages).toEqual([]);

    unjoined.send(JSON.stringify({ type: "join", name: "Cedar", position: [0, 0, 3] }));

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
    await expect.poll(() => unjoinedMessages).toEqual(["Glad you made it!"]);
    expect(distantMessages).toEqual([]);

    await new Promise((r) => setTimeout(r, 650));
    maple.send(JSON.stringify({ type: "chat", text: "Wave to @Birch!" }));
    await expect.poll(() => distantMessages).toEqual(["Wave to @Birch!"]);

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
    unjoined.close();
    distant.close();
    await worker.stop();
  }
});

test("guests do not see earlier out-of-earshot chat after moving nearby", async ({ page }) => {
  test.setTimeout(90_000);
  await observeWorld(page);
  let sendFrame!: (frame: Record<string, unknown>) => void;
  const farJun = {
    id: "jun",
    name: "Jun",
    color: "#123456",
    hatColor: "#654321",
    position: [30, 0, 3],
    rotationY: 0,
    role: null,
    heldItem: null,
    joinedAt: 1,
  };
  await page.routeWebSocket("**/parties/cozy-room-server/**", (socket) => {
    sendFrame = (frame) => socket.send(JSON.stringify(frame));
    socket.onMessage((raw) => {
      const frame = JSON.parse(String(raw));
      if (frame.type !== "join") return;
      sendFrame({
        type: "welcome",
        selfId: "me",
        players: { jun: farJun },
        recentChat: [],
        roomState: {},
      });
    });
  });

  await page.goto("/", { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.cafeCamera);
  await expect(page.getByTestId("guest-count")).toHaveText("2 guests");

  const log = chatLog(page);
  sendFrame({
    type: "chat",
    message: {
      id: "far-msg",
      senderId: "jun",
      senderName: "Jun",
      text: "Too far to hear",
      position: [30, 0, 3],
      timestamp: Date.now(),
    },
  });
  sendFrame({
    type: "chat",
    message: {
      id: "far-mention",
      senderId: "jun",
      senderName: "Jun",
      text: "Hey @Maple!",
      mentions: [{ start: 4, end: 10 }],
      mentionedIds: ["me"],
      position: [30, 0, 3],
      timestamp: Date.now(),
    },
  });
  await expect(log).toContainText("Hey @Maple!");
  await expect(log).not.toContainText("Too far to hear");

  // Once Jun walks nearby, the earlier out-of-earshot message must still stay hidden.
  sendFrame({
    type: "player_updated",
    player: { ...farJun, position: [1, 0, 3] },
  });
  sendFrame({
    type: "chat",
    message: {
      id: "near-msg",
      senderId: "jun",
      senderName: "Jun",
      text: "Now we are nearby",
      position: [1, 0, 3],
      timestamp: Date.now(),
    },
  });
  await expect(log).toContainText("Now we are nearby");
  await expect(log).not.toContainText("Too far to hear");
});

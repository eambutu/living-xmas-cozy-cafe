import { expect, test, type Page } from "@playwright/test";
import { once } from "node:events";
import { unstable_dev } from "wrangler";
import { ROOM_JOIN_TIMEOUT_MS } from "../party/protocol";
import { stickerIds } from "../party/stickers";
import { RELOAD_SNAPSHOT_KEY } from "../src/core/features/presence/reloadSnapshot";
import { connectToParty, observeWorld } from "./world";

const participants = (page: Page) => page.getByRole("button", { name: /^Participants/ });
const picker = (page: Page) => page.getByRole("region", { name: "Choose a sticker" });
const thread = (page: Page) => page.getByRole("log", { name: "Direct messages" });

async function visit(page: Page, port: number, name: string) {
  await connectToParty(page, port);
  await observeWorld(page);
  await page.addInitScript(({ key, name }) => {
    sessionStorage.setItem(key, JSON.stringify({
      roomSlug: "tavern", name, avatarId: name === "Maple" ? "honey-bear" : "snow-fox",
      color: "#387779", hatColor: "#97435a", rotationY: 0, savedAt: Date.now(),
      position: [name === "Maple" ? -1 : 1, 0, 3],
    }));
  }, { key: RELOAD_SNAPSHOT_KEY, name });
  await page.goto("/?style=2", { waitUntil: "domcontentloaded" });
  await expect(participants(page)).toHaveAccessibleName(/in world/, {
    timeout: Math.max(ROOM_JOIN_TIMEOUT_MS, 30_000),
  });
  await page.waitForFunction(() => !!window.cafeCamera);
}

async function openThread(page: Page, name: string) {
  await participants(page).click();
  const row = page.getByRole("region", { name: "Participants" }).getByRole("listitem").filter({ hasText: name });
  await row.getByRole("button", { name: /DM/ }).click();
}

test("two guests exchange room and private stickers, rejecting unknown IDs and mixed messages", async ({ page, browser }) => {
  test.setTimeout(180_000);
  const worker = await unstable_dev("party/room.ts", {
    port: 0, persist: false, logLevel: "error",
    experimental: { disableExperimentalWarning: true, disableDevRegistry: true },
  });
  const jun = await browser.newPage({ viewport: { width: 560, height: 440 } });
  const received: unknown[] = [];
  jun.on("websocket", (socket) => socket.on("framereceived", ({ payload }) => {
    const frame = JSON.parse(String(payload));
    if (frame.type === "chat" || frame.type === "dm") received.push(frame.message);
  }));

  try {
    // Malformed frames precede each valid send on the same connection.
    // They must neither arrive nor consume the sender's cooldown.
    await page.addInitScript(() => {
      const send = WebSocket.prototype.send;
      WebSocket.prototype.send = function (data) {
        if (typeof data === "string" && this.url.includes("/parties/")) {
          const frame = JSON.parse(data);
          if (frame.stickerId) {
            send.call(this, JSON.stringify({ ...frame, stickerId: "unknown" }));
            send.call(this, JSON.stringify({ ...frame, stickerId: "constructor" }));
            send.call(this, JSON.stringify({ ...frame, text: "mixed" }));
          }
        }
        send.call(this, data);
      };
    });
    await page.setViewportSize({ width: 320, height: 640 });
    await visit(page, worker.port, "Maple");
    await visit(jun, worker.port, "Jun");
    await expect(participants(page)).toHaveAccessibleName(/2 guests in world/);

    const trigger = page.getByRole("button", { name: "Stickers", exact: true });
    await trigger.click();
    await expect(picker(page).getByRole("button")).toHaveCount(stickerIds.length);
    await expect(picker(page)).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: "smoke-screenshots/sticker-picker.png" });
    await picker(page).getByRole("button", { name: "Steaming cocoa" }).click();
    const room = jun.getByRole("log", { name: "Nearby spatial chat" });
    await expect(room.getByRole("img", { name: "Steaming cocoa" })).toBeVisible();
    await expect(jun.locator('[data-avatar-id="honey-bear"]').getByRole("img", { name: "Steaming cocoa" })).toBeVisible();
    await jun.screenshot({ path: "smoke-screenshots/sticker-room.png" });

    await openThread(page, "Jun");
    const draft = page.getByLabel("Direct message", { exact: true });
    await draft.fill("For later");
    const dmTrigger = page.getByRole("button", { name: "DM stickers" });
    await dmTrigger.click();
    await expect(picker(page)).toBeVisible();
    await expect(dmTrigger).toBeFocused();
    await page.screenshot({ path: "smoke-screenshots/sticker-thread-picker.png" });
    await page.keyboard.press("Escape");
    await expect(dmTrigger).toBeFocused();
    await dmTrigger.click();
    await expect(picker(page)).toBeInViewport({ ratio: 1 });
    await picker(page).getByRole("button", { name: "Sleepy cat" }).click();
    await expect(thread(page).getByRole("img", { name: "Sleepy cat" })).toBeVisible();
    await expect(draft).toHaveValue("For later");
    await expect(participants(jun)).toHaveAccessibleName(/Unread DM/);
    await jun.setViewportSize({ width: 800, height: 680 });
    await openThread(jun, "Maple");
    await expect(thread(jun).getByRole("img", { name: "Sleepy cat" })).toBeVisible();
    await jun.screenshot({ path: "smoke-screenshots/sticker-dm.png" });
    expect(received).toMatchObject([{ stickerId: "cocoa" }, { stickerId: "nap" }]);
    for (const message of received) expect(message).not.toHaveProperty("text");

    const history = new WebSocket(`ws://127.0.0.1:${worker.port}/parties/cozy-room-server/tavern`);
    try {
      const [welcome] = await once(history, "message", { signal: AbortSignal.timeout(5000) });
      expect(JSON.parse(welcome.data).recentChat).toMatchObject([{ senderName: "Maple", stickerId: "cocoa" }]);
    } finally {
      history.close();
    }
  } finally {
    await jun.close();
    await worker.stop();
  }
});

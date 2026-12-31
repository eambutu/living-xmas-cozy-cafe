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

// Headless Chromium keeps every Playwright tab visible, so two open Tavern tabs
// run competing SwiftShader WebGL loops on the same GPU process. Pause the
// inactive tab's rAF loop while the other guest boots or interacts.
async function controlFrames(page: Page) {
  await page.addInitScript(() => {
    const nativeRaf = window.requestAnimationFrame.bind(window);
    const nativeCancel = window.cancelAnimationFrame.bind(window);
    let paused = false;
    let nextId = 1;
    const queued = new Map<number, FrameRequestCallback>();
    const active = new Map<number, { nativeId: number; cb: FrameRequestCallback }>();
    const schedule = (id: number, cb: FrameRequestCallback) => {
      const nativeId = nativeRaf((ts) => {
        active.delete(id);
        cb(ts);
      });
      active.set(id, { nativeId, cb });
    };
    window.requestAnimationFrame = (cb) => {
      const id = nextId++;
      if (paused) queued.set(id, cb);
      else schedule(id, cb);
      return id;
    };
    window.cancelAnimationFrame = (id) => {
      queued.delete(id);
      const entry = active.get(id);
      if (entry) {
        active.delete(id);
        nativeCancel(entry.nativeId);
      }
    };
    Object.assign(window, {
      cafePauseFrames(value: boolean) {
        if (paused === value) return;
        paused = value;
        if (paused) {
          for (const [id, entry] of active) {
            nativeCancel(entry.nativeId);
            queued.set(id, entry.cb);
          }
          active.clear();
        } else {
          const pending = [...queued.entries()];
          queued.clear();
          for (const [id, cb] of pending) schedule(id, cb);
        }
      },
    });
  });
  return (paused: boolean) =>
    page.evaluate((value) => {
      (window as Window & { cafePauseFrames?: (v: boolean) => void }).cafePauseFrames?.(value);
    }, paused);
}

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
    const pauseMaple = await controlFrames(page);
    const pauseJun = await controlFrames(jun);
    await page.setViewportSize({ width: 320, height: 640 });
    await visit(page, worker.port, "Maple");
    await pauseMaple(true);
    await visit(jun, worker.port, "Jun");
    await pauseJun(true);
    await pauseMaple(false);
    await expect(participants(page)).toHaveAccessibleName(/2 guests in world/);

    const trigger = page.getByRole("button", { name: "Stickers", exact: true });
    await trigger.click();
    await expect(picker(page).getByRole("button")).toHaveCount(stickerIds.length);
    await expect(picker(page)).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: "smoke-screenshots/sticker-picker.png" });
    await picker(page).getByRole("button", { name: "Steaming cocoa" }).click();
    await pauseMaple(true);
    await pauseJun(false);
    const room = jun.getByRole("log", { name: "Nearby spatial chat" });
    await expect(room.getByRole("img", { name: "Steaming cocoa" })).toBeVisible();
    await expect(jun.locator('[data-avatar-id="honey-bear"]').getByRole("img", { name: "Steaming cocoa" })).toBeVisible();
    await jun.screenshot({ path: "smoke-screenshots/sticker-room.png" });

    await pauseJun(true);
    await pauseMaple(false);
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
    await pauseMaple(true);
    await pauseJun(false);
    await expect(participants(jun)).toHaveAccessibleName(/Unread DM/);
    await jun.setViewportSize({ width: 800, height: 680 });
    await openThread(jun, "Maple");
    await expect(thread(jun).getByRole("img", { name: "Sleepy cat" })).toBeVisible();
    await jun.screenshot({ path: "smoke-screenshots/sticker-dm.png" });
    expect(received).toMatchObject([{ stickerId: "cocoa" }, { stickerId: "nap" }]);
    for (const message of received) expect(message).not.toHaveProperty("text");

    const lateJoiner = new WebSocket(`ws://127.0.0.1:${worker.port}/parties/cozy-room-server/tavern`);
    try {
      const [welcome] = await once(lateJoiner, "message", { signal: AbortSignal.timeout(5000) });
      expect(JSON.parse(welcome.data).recentChat).toEqual([]);
    } finally {
      lateJoiner.close();
    }
  } finally {
    await jun.close();
    await worker.stop();
  }
});

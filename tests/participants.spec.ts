import { expect, test, type Page } from "@playwright/test";
import { once } from "node:events";
import { unstable_dev } from "wrangler";
import { ROOM_JOIN_TIMEOUT_MS, type ClientMessage, type WorldEvent } from "../party/protocol";
import { RELOAD_SNAPSHOT_KEY } from "../src/core/features/presence/reloadSnapshot";
import { connectToParty, observeWorld } from "./world";

const pill = (page: Page) => page.getByRole("button", { name: /^Participants/ });
const panel = (page: Page) => page.getByRole("region", { name: "Participants" });
const row = (page: Page, name: string) => panel(page).getByRole("listitem").filter({ hasText: name });
const log = (page: Page) => page.getByRole("log", { name: "Direct messages" });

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

async function visit(page: Page, port: number, name: string, avatarId: string, roomSlug: string) {
  await connectToParty(page, port);
  await observeWorld(page);
  await page.addInitScript(({ key, name, avatarId, roomSlug }) => {
    sessionStorage.setItem(key, JSON.stringify({
      name, avatarId, roomSlug, rotationY: 0, position: roomSlug === "arcade" ? [0, 0, 1.4] : [0, 0, 3],
      color: "#387779", hatColor: "#97435a", savedAt: Date.now(),
    }));
  }, { key: RELOAD_SNAPSHOT_KEY, name, avatarId, roomSlug });
  await page.goto("/?style=2", { waitUntil: "domcontentloaded" });
  await expect(pill(page)).toHaveAccessibleName(/in world/, { timeout: 20_000 });
  await page.waitForFunction(() => !!window.cafeCamera);
}

async function send(page: Page, text: string) {
  await page.getByLabel("Direct message", { exact: true }).fill(text);
  await panel(page).getByRole("button", { name: "Send" }).click();
  await expect(log(page)).toContainText(text);
}

async function capture(page: Page, view: string) {
  for (const width of [1280, 390, 320]) {
    await page.setViewportSize({ width, height: width === 1280 ? 800 : 844 });
    await expect(pill(page)).toBeInViewport({ ratio: 1 });
    const elements = [page.getByRole("main"), page.locator("[data-hud-controls]").filter({ has: pill(page) })];
    if (view !== "pill") {
      await expect(panel(page)).toBeInViewport({ ratio: 1 });
      elements.push(panel(page));
    }
    for (const element of elements) {
      expect(await element.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
    }
    if (width !== 320) await page.screenshot({ path: `smoke-screenshots/participants-${view}-${width}.png` });
  }
}

test("phone Participants keeps guest details readable and actions inside the sheet", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.routeWebSocket("**/parties/cozy-room-server/**", (socket) => {
    socket.send(JSON.stringify({ type: "welcome", selfId: "me", players: {}, recentChat: [], roomState: {} }));
    socket.send(JSON.stringify({ type: "presence", roomSlug: "tavern", playerId: "me", token: "test" }));
  });
  await page.routeWebSocket("**/parties/world-server/**", (socket) => {
    const guest = { roomSlug: "skating-rink", color: "#387779", hatColor: "#97435a" };
    socket.send(JSON.stringify({
      type: "directory", selfId: "me", guests: [
        { ...guest, id: "jun", playerId: "jun", name: "Juniper" },
        { ...guest, id: "pip", playerId: "pip", name: "Pippin", away: true },
      ],
    } satisfies WorldEvent));
  });
  await page.goto("/");
  await expect(pill(page)).toHaveAccessibleName(/2 guests in world/, { timeout: 20_000 });
  await pill(page).click();
  await expect(row(page, "Pippin").getByRole("button", { name: "Tap on shoulder" })).toBeVisible();
  await page.screenshot({ path: "smoke-screenshots/participants-phone.png" });
  expect(await panel(page).evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  for (const name of ["Juniper", "Pippin"]) {
    const guest = row(page, name);
    const room = guest.getByRole("paragraph");
    await expect(room).toHaveText("Snowy Skating Rink");
    for (const label of [guest.getByRole("strong"), room]) {
      expect(await label.evaluate((el) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        return range.getClientRects().length;
      })).toBe(1);
    }
    const roomBottom = await room.evaluate((el) => el.getBoundingClientRect().bottom);
    const actions = guest.getByRole("button");
    await expect(actions).toHaveCount(name === "Pippin" ? 6 : 5);
    for (const button of await actions.all()) {
      await expect(button).toBeInViewport({ ratio: 1 });
      expect(await button.evaluate((el) => el.getBoundingClientRect().top)).toBeGreaterThan(roomBottom);
    }
  }
});

test("world guests, private delivery, unread badges and walks across and within rooms", async ({ page, browser }) => {
  test.setTimeout(240_000);
  const worker = await unstable_dev("party/room.ts", {
    port: 0, persist: false, logLevel: "error",
    experimental: { disableExperimentalWarning: true, disableDevRegistry: true },
  });
  const jun = await browser.newPage({ viewport: { width: 560, height: 440 } });
  // A third guest listens directly on the wire, without a third WebGL scene.
  const observer = new WebSocket(`ws://127.0.0.1:${worker.port}/parties/world-server/lobby`);
  const roomSocket = new WebSocket(`ws://127.0.0.1:${worker.port}/parties/cozy-room-server/arcade`);
  const invite = "Meet me by the arcade cabinets?";
  const reply = "Yes! I'll bring the cocoa.";
  const publicFrames: string[] = [];
  const moves: Extract<ClientMessage, { type: "move" }>[] = [];
  observer.addEventListener("message", (event) => publicFrames.push(String(event.data)));
  let registration = "";
  roomSocket.addEventListener("message", (event) => {
    if (JSON.parse(event.data).type === "presence") {
      registration = event.data;
      observer.send(registration);
    } else publicFrames.push(event.data);
  });
  for (const guest of [page, jun]) {
    guest.on("websocket", (socket) => {
      const room = socket.url().includes("/cozy-room-server/");
      if (!room) return;
      socket.on("framereceived", ({ payload }) => publicFrames.push(String(payload)));
      if (guest === page) socket.on("framesent", ({ payload }) => {
        const frame: ClientMessage = JSON.parse(String(payload));
        if (frame.type === "move") moves.push(frame);
      });
    });
  }

  async function locate() {
    await row(page, "Jun").getByRole("button", { name: "Locate" }).click();
    await expect(panel(page)).toBeHidden();
  }

  async function checkArrival() {
    await expect.poll(() => moves.at(-1)?.seatId, { timeout: 45_000 }).toBeNull();
    expect(moves.length).toBeGreaterThan(3);
    const { position: [x, , z], rotationY } = moves.at(-1)!;
    const distance = Math.hypot(x, z - 1.4);
    expect(distance).toBeGreaterThanOrEqual(1);
    expect(distance).toBeLessThanOrEqual(1.45);
    expect(rotationY).toBeCloseTo(Math.atan2(-x, 1.4 - z));
    await page.waitForFunction(([x, z]) => {
      const player = window.cafeScene.getObjectByName("players:arcade")?.getObjectByName("local-player");
      return player?.position.x === x && player.position.z === z;
    }, [x, z]);
  }

  try {
    await page.addInitScript(() => {
      const start = OscillatorNode.prototype.start;
      const notes: number[] = [];
      Object.assign(window, { notes });
      OscillatorNode.prototype.start = function (at) {
        notes.push(this.frequency.value);
        start.call(this, at);
      };
    });
    const notes = () => page.evaluate(() => (window as Window & { notes: number[] }).notes);
    const pauseMaple = await controlFrames(page);
    const pauseJun = await controlFrames(jun);
    await page.setViewportSize({ width: 390, height: 640 });
    await visit(page, worker.port, "Maple", "honey-bear", "tavern");
    await pauseMaple(true);
    await visit(jun, worker.port, "Jun", "snow-fox", "arcade");
    await expect(pill(jun)).toHaveAccessibleName(/2 guests in world/);
    await pauseJun(true);
    await pauseMaple(false);
    await expect(pill(page)).toHaveAccessibleName(/2 guests in world/);
    await pill(page).click();
    await expect(row(page, "Maple")).toContainText("(you)");
    await expect(row(page, "Maple")).toContainText("The Hearth & Mug Tavern");
    await expect(row(page, "Jun")).toContainText("Backroom Arcade");
    await page.keyboard.press("Escape");

    roomSocket.send(JSON.stringify({
      type: "join", name: "Pip", avatarId: "mochi-bunny", position: [3, 0, 2],
      color: "#ba6243", hatColor: "#97435a",
    }));
    await expect(pill(page)).toHaveAccessibleName(/3 guests in world/);
    const duplicate = new WebSocket(observer.url);
    await once(duplicate, "open");
    const closed = once(duplicate, "close", { signal: AbortSignal.timeout(5000) });
    duplicate.send(registration);
    expect((await closed)[0].code).toBe(4001);
    await pauseMaple(true);
    await pauseJun(false);
    await pill(jun).click();
    await row(jun, "Maple").getByRole("button", { name: "DM" }).click();
    await send(jun, invite);
    await pauseJun(true);
    await pauseMaple(false);
    await expect(pill(page)).toHaveAccessibleName(/Unread DM/);
    await expect.poll(notes).toHaveLength(2);
    await capture(page, "pill");
    await pill(page).click();
    await expect(row(page, "Jun").getByLabel("Unread DM")).toBeVisible();
    await capture(page, "directory");
    await row(page, "Jun").getByRole("button", { name: /DM/ }).click();
    await expect(log(page)).toContainText(invite);
    await expect(pill(page)).not.toHaveAccessibleName(/Unread DM/);
    await send(page, reply);
    await expect(log(jun)).toContainText(reply);
    await capture(page, "thread");
    for (const guest of [page, jun]) {
      await expect(guest.getByRole("log", { name: "Nearby spatial chat" })).toHaveCount(0);
    }
    await panel(page).getByRole("button", { name: /Guests/ }).click();
    await locate();
    await expect(page.getByRole("heading", { name: "Backroom Arcade" })).toBeVisible({ timeout: ROOM_JOIN_TIMEOUT_MS });
    await checkArrival();
    await expect(pill(jun)).toHaveAccessibleName(/3 guests in world/);
    await page.getByRole("button", { name: /change character/ }).click();
    await page.getByRole("switch", { name: "Notification chimes" }).click();
    await page.keyboard.press("Escape");
    const before = await notes();
    await pauseMaple(true);
    await pauseJun(false);
    await send(jun, "Welcome to the arcade!");
    await pauseJun(true);
    await pauseMaple(false);
    await expect(pill(page)).toHaveAccessibleName(/Unread DM/);
    expect(await notes()).toEqual(before);
    // Losing the room alone must also revoke the directory connection.
    roomSocket.close();
    await expect(pill(page)).toHaveAccessibleName(/2 guests in world/);
    await expect.poll(() => observer.readyState).toBe(WebSocket.CLOSED);
    // Clear the beanbag lounge and the tavern doorway band (z = -1.75 +/- 0.72)
    // before walking left across the arcade, so a slow-frame overshoot cannot
    // cross back into the tavern and the return walk spans > 2 max-frame steps.
    await page.keyboard.down("w");
    await page.waitForFunction(() => window.cafeScene.getObjectByName("local-player")!.position.z < -2.7);
    await page.keyboard.up("w");
    await page.keyboard.down("a");
    await page.waitForFunction(() => window.cafeScene.getObjectByName("local-player")!.position.x < -5);
    await page.keyboard.up("a");
    await expect.poll(() => moves.at(-1)?.seatId).toBeNull();
    moves.length = 0;
    const chat = page.getByRole("textbox", { name: "Spatial chat" });
    await chat.fill("/change Add a cozy chair beside the arcade.");
    await chat.press("Enter");
    const idea = page.getByRole("dialog", { name: "Prompt a Change" });
    await expect(idea).toBeVisible();
    await pill(page).click();
    await locate();
    await checkArrival();
    await expect(idea).toBeVisible();
    await idea.getByRole("button", { name: "Close", exact: true }).click();
    for (const text of ["Add a cozy chair beside the arcade.", invite, reply, "Welcome to the arcade!"]) {
      expect(publicFrames.some((frame) => frame.includes(text))).toBe(false);
    }
    await jun.close();
    await expect(pill(page)).toHaveAccessibleName(/1 guest in world/);
  } finally {
    await jun.close();
    observer.close();
    roomSocket.close();
    await worker.stop();
  }
});

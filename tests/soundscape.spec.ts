import { expect, test, type Page, type WebSocketRoute } from "@playwright/test";
import { fireLevel, stoke } from "../party/hearth";
import { ROOM_JOIN_TIMEOUT_MS } from "../party/protocol";
import { RELOAD_SNAPSHOT_KEY } from "../src/core/features/presence/reloadSnapshot";
import { acceptOrders, haloOpacity, observeWorld, project, openRooms } from "./world";

declare global {
  interface Window {
    soundTrace: { loops: number; tones: number; bursts: number; level: number; active: number };
    firstToneDelay?: number;
  }
}

test.use({ viewport: { width: 1024, height: 576 } });

async function visit(page: Page, connect?: (socket: WebSocketRoute) => void, byFire = !!connect) {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.routeWebSocket("**/parties/cozy-room-server/**", connect ?? acceptOrders);
  await page.route("**/api/state/bar-counter/stats", (route) => route.fulfill({ json: { value: null } }));
  await page.addInitScript(({ key, position }) => {
    sessionStorage.setItem(key, JSON.stringify({
      roomSlug: "tavern", position, rotationY: 0, name: "Pip",
      color: "#3e6955", hatColor: "#97435a", savedAt: Date.now(),
    }));

    // Observe real Web Audio scheduling even with Chromium's output muted.
    const trace = window.soundTrace = { loops: 0, tones: 0, bursts: 0, level: 0, active: 0 };
    const tone = OscillatorNode.prototype.start;
    OscillatorNode.prototype.start = function (at) {
      if (at !== undefined) window.firstToneDelay ??= at - this.context.currentTime;
      tone.call(this, at);
      trace.tones++;
      trace.active++;
    };
    const buffer = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      buffer.apply(this, args);
      if (this.loop) trace.loops++;
      else trace.bursts++;
      trace.active++;
    };
    const disconnect = AudioNode.prototype.disconnect;
    AudioNode.prototype.disconnect = function (...args: unknown[]) {
      if (this instanceof AudioScheduledSourceNode) trace.active--;
      Reflect.apply(disconnect, this, args);
    };
    const target = AudioParam.prototype.setTargetAtTime;
    AudioParam.prototype.setTargetAtTime = function (value, at, timeConstant) {
      trace.level = value;
      return target.call(this, value, at, timeConstant);
    };
  }, { key: RELOAD_SNAPSHOT_KEY, position: byFire ? [-13.54, 0, -3.1] : [1.97, 0, -1.3] });
  await observeWorld(page);
  await page.goto("/?style=2&time=23", { waitUntil: "domcontentloaded" });
  const prompt = page.getByRole("button", { name: byFire ? "Add firewood" : /Sit$/ });
  await expect(prompt).toBeVisible({ timeout: 20_000 });
  // Wait for the first WebGL render so initial SwiftShader shader compilation
  // does not block the main thread during subsequent audio unlock/poll checks.
  await page.waitForFunction(() => !!window.cafeScene);
  return {
    prompt,
    errors,
    trace: () => page.evaluate(() => window.soundTrace),
    profile: page.getByRole("button", { name: /change character/ }),
    toggle: page.getByRole("switch", { name: "Notification chimes" }),
    arcade: page.getByRole("navigation", { name: "Switch room" })
      .getByRole("button", { name: "Backroom Arcade" }),
    openBar: () => page.keyboard.press("b"),
  };
}

test("the room shares a five-minute burn and cooldown while mute stays personal", async ({ page }) => {
  let now = Date.now();
  // The previous log must be out even at the first toss's backdated start.
  let hearth = { stokedAt: now - 303_000, fromLevel: 1 };
  let connection: WebSocketRoute;
  let requests = 0;
  function addLog(delay = 0) {
    const next = stoke(hearth, now - delay);
    if (!next) return;
    hearth = next;
    connection.send(JSON.stringify({ type: "hearth_stoked", hearth }));
  }
  const advance = async (ms: number) => {
    now += ms;
    // The guest clock trails the server by ten minutes.
    await page.evaluate((time) => { Date.now = () => time; }, now - 600_000);
  };
  const height = () => page.evaluate(() => window.cafeScene.getObjectByName("hearth-flames")?.scale.y);
  const light = () => page.evaluate(() =>
    (window.cafeScene.getObjectByName("lounge-light") as import("three").PointLight).intensity);
  await page.addInitScript((time) => { Date.now = () => time; }, now - 600_000);
  const { trace, errors, profile, toggle, prompt } = await visit(page, (socket) => {
    connection = socket;
    socket.send(JSON.stringify({
      type: "welcome", selfId: "me", players: {}, recentChat: [], roomState: {}, serverTime: now - 750, hearth,
    }));
    socket.onMessage((data) => {
      const msg = JSON.parse(String(data));
      if (msg.type === "join") {
        socket.send(JSON.stringify({ type: "player_joined", player: { ...msg, id: "me", joinedAt: now } }));
      }
      if (msg.type === "stoke") {
        requests++;
        addLog(requests === 1 ? 240 : 0);
      }
    });
  });
  await expect(prompt).toHaveAttribute("aria-keyshortcuts", "E");
  await expect.poll(() => haloOpacity(page, "firewood")).toBe(1);
  await expect.poll(height).toBe(0);
  expect(await light()).toBe(4);
  expect(await trace()).toMatchObject({ loops: 0, active: 0 });
  await page.screenshot({ path: "smoke-screenshots/hearth-embers.png" });

  await page.keyboard.press("e");
  await expect.poll(trace).toMatchObject({ loops: 1, tones: 2, bursts: 8 });
  const quiet = (await trace()).level;
  // The first update reached this guest halfway through the toss.
  expect(await page.evaluate(() => window.firstToneDelay)).toBeCloseTo(0.24, 1);
  await expect.poll(() => page.evaluate(() =>
    window.cafeScene.getObjectByName("hearth-log")?.position.x)).toBeCloseTo(0.545);
  await advance(1210);
  await expect.poll(height).toBeGreaterThan(1);
  await expect.poll(light).toBeGreaterThan(8);
  await expect.poll(async () => (await trace()).level).toBeGreaterThan(quiet * 2);
  await page.screenshot({ path: "smoke-screenshots/hearth-stoked.png" });
  await page.getByTestId("world-canvas").locator("canvas").hover({ position: await project(page, [-12.54, 0.66, -4.68]) });
  await prompt.click();
  await expect.poll(() => requests).toBe(2);
  expect(hearth.stokedAt).toBe(now - 1450);

  await advance(150_530);
  expect(fireLevel(hearth, now)).toBe(0.5);
  await expect.poll(height).toBeCloseTo(0.515);
  await advance(150_000);
  await expect.poll(height).toBe(0);
  await expect.poll(async () => (await trace()).level).toBe(quiet);
  // At 300 ms after impact, only the whoosh and three pops remain.
  await expect.poll(trace).toMatchObject({ active: 1 });
  addLog(780);
  await expect.poll(trace).toMatchObject({ loops: 1, tones: 2, bursts: 12 });
  await advance(302_000);
  await profile.click();
  await toggle.click();
  await profile.click();
  const rack = await project(page, [-12.54, 0.66, -4.68]);
  await page.getByTestId("world-canvas").locator("canvas").click({ position: rack });
  await expect.poll(() => requests).toBe(3);
  expect(hearth.stokedAt).toBe(now);

  // A second guest rekindles the hearth while this tab is muted.
  await advance(302_000);
  await expect.poll(height).toBe(0);
  addLog();
  await expect.poll(() => page.evaluate(() =>
    window.cafeScene.getObjectByName("hearth-log")?.position.x)).toBeGreaterThan(1);
  await advance(2000);
  await expect.poll(height).toBeGreaterThan(1);
  expect(await trace()).toMatchObject({ loops: 1, tones: 2, bursts: 12, active: 0 });
  expect(errors).toEqual([]);
});

test("one hearth follows distance and visibility, seats and doors release their sources", async ({ page }) => {
  // Isolate distance attenuation from the five-minute decay.
  await page.addInitScript((time) => { Date.now = () => time; }, Date.now());
  const { trace, errors, profile, toggle, arcade } = await visit(page);
  expect(await trace()).toMatchObject({ loops: 0, active: 0 });
  await page.keyboard.press("Shift");
  await expect.poll(trace).toMatchObject({ loops: 1, active: 1 });
  const standing = await trace();
  expect(standing.level).toBeGreaterThan(0);
  await page.keyboard.press("e");
  await expect.poll(trace).toMatchObject({ loops: 1, tones: 1, bursts: 1 });
  expect((await trace()).level).toBeGreaterThan(standing.level);
  await page.getByRole("button", { name: /Stand up$/ }).click();
  await expect.poll(trace).toMatchObject({ level: standing.level, tones: 2, bursts: 2, active: 1 });

  const hide = (hidden: boolean) => page.evaluate((hidden) => {
    Object.defineProperty(document, "hidden", { configurable: true, value: hidden });
    document.dispatchEvent(new Event("visibilitychange"));
  }, hidden);
  await hide(true);
  expect((await trace()).active).toBe(0);
  await hide(false);
  await expect.poll(trace).toMatchObject({ loops: 2, active: 1 });
  await profile.click();
  await toggle.click();
  await expect.poll(trace).toMatchObject({ active: 0 });
  await toggle.click();
  await expect.poll(trace).toMatchObject({ loops: 3, active: 1 });
  await openRooms(page);
  await arcade.click();
  await expect(page.getByRole("heading", { name: "Backroom Arcade" })).toBeVisible({ timeout: ROOM_JOIN_TIMEOUT_MS });
  await expect.poll(trace).toMatchObject({ loops: 3, tones: 5, bursts: 4, active: 0 });
  expect(errors).toEqual([]);
});

test("brew, serve, pickup and sip sound once, then a persisted mute silences every action", async ({ page }) => {
  const { trace, errors, profile, toggle, arcade, openBar } = await visit(page);
  test.setTimeout(90_000 + ROOM_JOIN_TIMEOUT_MS);
  const order = async () => {
    await openBar();
    await page.getByRole("button", { name: "Hot Cocoa" }).click();
  };
  // The closer stool owns E, so the tray glows without a second pill.
  const pickup = async () => {
    await expect.poll(() => haloOpacity(page, "pickup:bar-counter"), { timeout: 10_000 }).toBeGreaterThan(0);
    await page.keyboard.press("c");
  };
  const sip = page.getByRole("button", { name: /^Sip Hot Cocoa/ });
  await order();
  await expect.poll(trace).toMatchObject({ bursts: 7, tones: 7 });
  await expect.poll(trace).toMatchObject({ tones: 10 });
  await pickup();
  await expect.poll(trace).toMatchObject({ tones: 13 });
  await sip.click();
  await page.keyboard.press("c");
  await expect.poll(trace).toMatchObject({ tones: 17, bursts: 8, active: 1 });

  await profile.click();
  await toggle.click();
  await expect(toggle).not.toBeChecked();
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByRole("button", { name: /Sit$/ })).toBeVisible();
  await page.getByRole("button", { name: /Sit$/ }).press("Space");
  await page.getByRole("button", { name: /Stand up$/ }).click();
  await order();
  await pickup();
  await sip.click();
  await expect(sip).toHaveAccessibleName(/2 sips left/);
  expect(await trace()).toEqual({ loops: 0, tones: 0, bursts: 0, level: 0, active: 0 });
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByRole("button", { name: /Sit$/ })).toBeVisible();
  await openBar();
  await page.getByRole("button", { name: "Pastries" }).click();
  await page.getByRole("button", { name: "Cinnamon Roll" }).click();
  await pickup();
  await page.getByRole("button", { name: /^Eat Cinnamon Roll/ }).click();
  await profile.click();
  await expect(toggle).not.toBeChecked();
  await openRooms(page);
  await arcade.click();
  await expect(page.getByRole("heading", { name: "Backroom Arcade" })).toBeVisible({ timeout: ROOM_JOIN_TIMEOUT_MS });
  expect(await trace()).toEqual({ loops: 0, tones: 0, bursts: 0, level: 0, active: 0 });
  expect(errors).toEqual([]);
});

test("pastry service skips the steam and a bite has a short flaky crunch", async ({ page }) => {
  const { trace, errors, openBar } = await visit(page);
  await openBar();
  await page.getByRole("button", { name: "Pastries" }).click();
  await page.getByRole("button", { name: "Butter Croissant" }).click();
  await expect.poll(() => haloOpacity(page, "pickup:bar-counter"), { timeout: 10_000 }).toBeGreaterThan(0);
  // The halo appears while the camera is still moving back from the menu.
  // Wait for the pickup view halfway between the guest and the tray.
  await page.waitForFunction(() => Math.abs(window.cafeCamera.position.x - (1.97 + 2.99) / 2) < 0.02);
  const tray = await project(page, [2.99, 1.48, -3.585]);
  await page.getByTestId("world-canvas").locator("canvas").click({ position: tray });
  await expect.poll(trace).toMatchObject({ tones: 7, bursts: 2 });
  await page.getByRole("button", { name: /^Eat Butter Croissant/ }).click();
  await expect.poll(trace).toMatchObject({ tones: 7, bursts: 5, active: 1 });
  expect(errors).toEqual([]);
});

test("my seated activities sound locally, except while scrolling or muted", async ({ page }) => {
  const { trace, errors, profile, toggle } = await visit(page, (socket) => {
    socket.send(JSON.stringify({ type: "welcome", selfId: "me", players: {}, recentChat: [], roomState: {} }));
    socket.onMessage((raw) => {
      const msg = JSON.parse(String(raw));
      if (msg.type === "set_activity") {
        socket.send(JSON.stringify({ type: "player_updated", player: { id: "me", ...msg } }));
      }
    });
  }, false);
  await page.keyboard.press("Shift");
  await expect.poll(trace).toMatchObject({ loops: 1, active: 1 });
  await page.keyboard.press("e");
  await expect.poll(trace).toMatchObject({ tones: 1, bursts: 1 });
  const trigger = page.getByRole("button", { name: "Choose seated activity" });
  const choices = page.getByRole("region", { name: "Activity choices" });
  for (const name of ["Laptop", "Journal", "Book"]) {
    await trigger.click();
    await choices.getByRole("button", { name }).click();
    const before = await trace();
    await expect.poll(async () => (await trace()).bursts, { timeout: 15_000 }).toBeGreaterThan(before.bursts);
    if (name === "Laptop") expect((await trace()).tones).toBeGreaterThan(before.tones);
  }

  await trigger.click();
  await choices.getByRole("button", { name: "Phone" }).click();
  await trigger.click();
  await expect(choices.getByRole("button", { name: "Phone", pressed: true })).toBeVisible();
  await trigger.click();
  const scrolling = await trace();
  await page.waitForTimeout(3600); // Beyond a typing interval plus two 300 ms ticks.
  expect((await trace()).bursts).toBe(scrolling.bursts);
  await profile.click();
  await toggle.click();
  await expect.poll(trace).toMatchObject({ active: 0 });
  await page.keyboard.press("Escape");
  await trigger.click();
  await choices.getByRole("button", { name: "Laptop" }).click();
  await trigger.click();
  await expect(choices.getByRole("button", { name: "Laptop", pressed: true })).toBeVisible();
  await page.waitForTimeout(3600);
  expect(await trace()).toMatchObject({ active: 0, bursts: scrolling.bursts, tones: scrolling.tones });
  expect(errors).toEqual([]);
});

test("remote saucers fade with distance and guest sounds share three voices, unlock and mute", async ({ page }) => {
  // Rendering a new prop can delay the following React audio effect in software WebGL.
  const transition = expect.configure({ timeout: 15_000 });
  let socket: WebSocketRoute;
  const jun = {
    id: "jun", name: "Jun", color: "#387779", hatColor: "#b33732", joinedAt: 1,
    position: [0.97, 0, -1.3], rotationY: 0, heldItem: "Hot Cocoa", role: null,
  };
  const send = (event: object) => socket.send(JSON.stringify(event));
  const update = (patch: object) => send({ type: "player_updated", player: { ...jun, ...patch } });
  const saucer = () => send({ type: "serving_changed", guestId: jun.id, settings: {}, heldItem: null });
  await page.addInitScript(() => {
    const peaks: number[] = [];
    Object.assign(window, { peaks });
    // Freeze only the scheduling clock so even slow WebGL frames exercise the cap.
    Object.defineProperty(AudioContext.prototype, "currentTime", { configurable: true, value: 0 });
    const ramp = AudioParam.prototype.linearRampToValueAtTime;
    AudioParam.prototype.linearRampToValueAtTime = function (value, end) {
      peaks.push(value);
      return ramp.call(this, value, end);
    };
  });
  const levels = () => page.evaluate(() => (window as Window & { peaks: number[] }).peaks);
  const { trace, errors, profile, toggle } = await visit(page, (connection) => {
    socket = connection;
    send({ type: "welcome", selfId: "me", players: { jun }, recentChat: [], roomState: {} });
    saucer();
  }, false);
  await expect(page.getByTestId("guest-count")).toHaveText("2 guests");
  expect(await levels()).toEqual([]);
  await page.keyboard.press("Shift");
  await transition.poll(trace).toMatchObject({ loops: 1 });
  saucer();
  await transition.poll(levels).toHaveLength(4);
  const [near] = await levels();
  expect(near).toBeGreaterThan(0);
  expect(near).toBeLessThan(0.003);
  await page.evaluate(() => {
    Object.defineProperty(AudioContext.prototype, "currentTime", { value: 2 });
  });
  update({ position: [-10, 0, -1.3] });
  saucer();
  update({ position: [-4.03, 0, -1.3] });
  saucer();
  await transition.poll(levels).toHaveLength(8);
  expect((await levels())[4] / near).toBeCloseTo((3 / 8) ** 2);

  update({ portionsLeft: 2 });
  await transition.poll(trace).toMatchObject({ tones: 12, bursts: 1 });
  update({ heldItem: null, order: { id: "coffee", source: "bar-counter", phase: "preparing", item: "Espresso", direct: true } });
  await transition.poll(trace).toMatchObject({ tones: 13, bursts: 3 });
  update({ name: "Ready", heldItem: "Butter Croissant" });
  const label = page.locator('[data-avatar-id]').filter({ hasText: "Ready" });
  await transition(label).toHaveCount(1);
  update({ name: "Eating", heldItem: "Butter Croissant", portionsLeft: 1 });
  await transition(label).toHaveCount(0);
  expect(await trace()).toMatchObject({ tones: 13, bursts: 3 });

  await profile.click();
  await toggle.click();
  await transition.poll(trace).toMatchObject({ active: 0 });
  saucer();
  update({ name: "Ready", heldItem: "Butter Croissant", portionsLeft: 0 });
  await transition(label).toHaveCount(1);
  expect(await trace()).toMatchObject({ active: 0, tones: 13, bursts: 3 });

  // Let the queued pour and recurring activity sounds expire normally.
  await page.evaluate(() => Reflect.deleteProperty(AudioContext.prototype, "currentTime"));
  await toggle.click();
  await transition.poll(trace).toMatchObject({ loops: 2 });
  // A customer across the room can still have a drink poured at the nearby counter.
  const ticket = { id: "queued", source: "bar-counter", item: "Espresso" };
  const customer = { position: [-10, 0, -1.3], heldItem: null };
  update({ ...customer, name: "Waiting", order: { ...ticket, phase: "queued" } });
  await transition(label).toHaveCount(0);
  update({ ...customer, order: { ...ticket, phase: "preparing" } });
  await transition.poll(trace).toMatchObject({ tones: 14, bursts: 5 });

  for (const activity of ["laptop", "journal", "book"]) {
    const before = await trace();
    update({ activity, away: activity === "book", seatId: "east-left", heldItem: null });
    await expect.poll(async () => (await trace()).bursts, { timeout: 15_000 }).toBeGreaterThan(before.bursts);
    if (activity === "laptop") expect((await trace()).tones).toBeGreaterThan(before.tones);
  }
  // A reader switching tabs keeps the book, with no second laptop or key taps.
  await page.waitForFunction(() => window.cafeScene.getObjectByName("activity:book")?.visible);
  expect(await page.evaluate(() => !!window.cafeScene.getObjectByName("laptop"))).toBe(false);
  const reading = await trace();
  update({ away: true, seatId: "east-left", heldItem: null });
  await page.waitForFunction(() => window.cafeScene.getObjectByName("laptop")?.visible);
  await expect.poll(async () => (await trace()).tones, { timeout: 15_000 }).toBeGreaterThan(reading.tones);
  expect(errors).toEqual([]);
});

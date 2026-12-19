import { expect, test, type Page } from "@playwright/test";
import { RELOAD_SNAPSHOT_KEY } from "../src/core/reloadSnapshot";
import { haloOpacity, observeWorld, project } from "./world";

declare global {
  interface Window {
    soundTrace: { loops: number; tones: number; bursts: number; level: number; active: number };
  }
}

test.use({ viewport: { width: 1024, height: 576 } });

async function visit(page: Page) {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.routeWebSocket("**/parties/cozy-room-server/**", () => {});
  await page.route("**/api/state/bar-counter/stats", (route) => route.fulfill({ json: { value: null } }));
  await page.addInitScript((key) => {
    // Start within reach of both a stool and the tray.
    sessionStorage.setItem(key, JSON.stringify({
      roomSlug: "tavern", position: [1.97, 0, -1.3], rotationY: 0, name: "Pip",
      color: "#3e6955", hatColor: "#97435a", savedAt: Date.now(),
    }));

    // Observe real Web Audio scheduling even with Chromium's output muted.
    const trace = window.soundTrace = { loops: 0, tones: 0, bursts: 0, level: 0, active: 0 };
    const tone = OscillatorNode.prototype.start;
    OscillatorNode.prototype.start = function (at) {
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
  }, RELOAD_SNAPSHOT_KEY);
  await observeWorld(page);
  await page.goto("/?style=2", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("button", { name: /Sit$/ })).toBeVisible();
  return {
    errors,
    trace: () => page.evaluate(() => window.soundTrace),
    menu: page.getByRole("button", { name: "Menu", exact: true }),
    toggle: page.getByRole("switch", { name: "Notification chimes" }),
    arcade: page.getByRole("navigation", { name: "Switch room" })
      .getByRole("button", { name: "Backroom Arcade" }),
    openBar: () => page.keyboard.press("b"),
  };
}

test("one hearth follows distance and visibility, seats and doors release their sources", async ({ page }) => {
  const { trace, errors, menu, toggle, arcade } = await visit(page);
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
  await menu.click();
  await toggle.click();
  await expect.poll(trace).toMatchObject({ active: 0 });
  await toggle.click();
  await expect.poll(trace).toMatchObject({ loops: 3, active: 1 });
  await arcade.click();
  await expect.poll(trace).toMatchObject({ loops: 3, tones: 5, bursts: 4, active: 0 });
  expect(errors).toEqual([]);
});

test("brew, serve, pickup and sip sound once, then a persisted mute silences every action", async ({ page }) => {
  const { trace, errors, menu, toggle, arcade, openBar } = await visit(page);
  const order = async () => {
    await openBar();
    await page.getByRole("button", { name: "Hot Cocoa" }).click();
  };
  // The closer stool owns E, so the tray glows without a second pill.
  const pickup = async () => {
    await expect.poll(() => haloOpacity(page, "pickup:bar-counter"), { timeout: 10_000 }).toBeGreaterThan(0);
    await page.keyboard.press("f");
  };
  const sip = page.getByRole("button", { name: /^Sip Hot Cocoa/ });
  await order();
  await expect.poll(trace).toMatchObject({ bursts: 7, tones: 7 });
  await expect.poll(trace).toMatchObject({ tones: 10 });
  await pickup();
  await expect.poll(trace).toMatchObject({ tones: 13 });
  await sip.click();
  await page.keyboard.press("f");
  await expect.poll(trace).toMatchObject({ tones: 17, bursts: 8, active: 1 });

  await menu.click();
  await toggle.click();
  await expect(toggle).not.toBeChecked();
  await page.reload();
  await page.getByRole("button", { name: /Sit$/ }).click();
  await page.getByRole("button", { name: /Stand up$/ }).click();
  await order();
  await pickup();
  await sip.click();
  await expect(sip).toHaveAccessibleName(/2 sips left/);
  expect(await trace()).toEqual({ loops: 0, tones: 0, bursts: 0, level: 0, active: 0 });
  await page.reload();
  await expect(page.getByRole("button", { name: /Sit$/ })).toBeVisible();
  await openBar();
  await page.getByRole("button", { name: "Pastries" }).click();
  await page.getByRole("button", { name: "Cinnamon Roll" }).click();
  await pickup();
  await page.getByRole("button", { name: /^Eat Cinnamon Roll/ }).click();
  await menu.click();
  await expect(toggle).not.toBeChecked();
  await arcade.click();
  await expect(page.getByRole("heading", { name: "Backroom Arcade" })).toBeVisible();
  expect(await trace()).toEqual({ loops: 0, tones: 0, bursts: 0, level: 0, active: 0 });
  expect(errors).toEqual([]);
});

test("pastry service skips the steam and a bite has a short flaky crunch", async ({ page }) => {
  const { trace, errors, openBar } = await visit(page);
  await openBar();
  await page.getByRole("button", { name: "Pastries" }).click();
  await page.getByRole("button", { name: "Butter Croissant" }).click();
  await expect.poll(() => haloOpacity(page, "pickup:bar-counter"), { timeout: 10_000 }).toBeGreaterThan(0);
  const tray = await project(page, [2.99, 1.48, -3.585]);
  await page.getByTestId("world-canvas").locator("canvas").click({ position: tray });
  await expect.poll(trace).toMatchObject({ tones: 7, bursts: 2 });
  await page.getByRole("button", { name: /^Eat Butter Croissant/ }).click();
  await expect.poll(trace).toMatchObject({ tones: 7, bursts: 5, active: 1 });
  expect(errors).toEqual([]);
});

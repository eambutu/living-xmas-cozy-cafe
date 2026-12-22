import { expect, test, type Page } from "@playwright/test";
import { unstable_dev } from "wrangler";
import { changeCandles, initialCandles } from "../party/candles";
import { RELOAD_SNAPSHOT_KEY } from "../src/core/features/presence/reloadSnapshot";
import { clickPoint, connectToParty, haloOpacity, hoverPoint, observeWorld, waitForParty, watchRender } from "./world";

test("concurrent candle actions preserve other wicks and only the holder can return or light", () => {
  const taken = changeCandles(initialCandles, "pip", { kind: "take" });
  expect(changeCandles(taken, "jun", { kind: "take" })).toBe(taken);
  expect(changeCandles(taken, "jun", { kind: "return" })).toBe(taken);
  const east = changeCandles(taken, "jun", { kind: "blow", id: "east" });
  expect(changeCandles(east, "pip", { kind: "blow", id: "east" })).toBe(east);
  expect(changeCandles(east, "jun", { kind: "light", id: "east" })).toBe(east);
  const both = changeCandles(east, "pip", { kind: "blow", id: "west" });
  expect(changeCandles(both, "pip", { kind: "light", id: "east" }).out).toEqual(["west"]);
});

test("the lighter holder can relight one communal wick without changing the others", () => {
  const taken = changeCandles(initialCandles, "pip", { kind: "take" });
  const wicks = ["oak-left", "oak-center", "oak-right"] as const;
  const dark = wicks.reduce((state, id) => changeCandles(state, "jun", { kind: "blow", id }), taken);
  expect(dark.out).toEqual(wicks);
  const relit = changeCandles(dark, "pip", { kind: "light", id: "oak-center" });
  expect(relit.out).toEqual(["oak-left", "oak-right"]);
});

async function visit(page: Page, port: number, guest = false) {
  await observeWorld(page);
  await page.route("**/api/state/**", (route) => route.fulfill({ json: { value: null } }));
  await connectToParty(page, port);
  await page.addInitScript(({ key, guest }) => {
    sessionStorage.setItem(key, JSON.stringify({
      roomSlug: "tavern", position: guest ? [3.55, 0, 4.15] : [1.75, 0, 1.22],
      rotationY: 0, name: guest ? "Jun" : "Maple", color: "#387779",
      hatColor: "#97435a", avatarId: "honey-bear", heldItem: null, savedAt: Date.now(),
    }));
    const sounds: string[] = [];
    Object.assign(window, { candleSounds: sounds });
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      if (!this.loop) sounds.push("noise");
      start.apply(this, args);
    };
    const tone = OscillatorNode.prototype.start;
    OscillatorNode.prototype.start = function (at) {
      sounds.push("tone");
      tone.call(this, at);
    };
  }, { key: RELOAD_SNAPSHOT_KEY, guest });
  await page.goto("/?style=2", { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.cafeCamera);
  await waitForParty(page);
}

test("blow, carry, relight and return with shared wicks, paw, smoke and mute", async ({ page, context }) => {
  test.setTimeout(180_000);
  const worker = await unstable_dev("party/room.ts", {
    port: 0, persist: false, logLevel: "error",
    experimental: { disableExperimentalWarning: true, disableDevRegistry: true },
  });
  try {
    // Keep viewports compact so software WebGL renders smoothly across both tabs.
    await page.setViewportSize({ width: 900, height: 540 });
    await visit(page, worker.port);
    const world = page.getByTestId("world-canvas");
    const canvas = world.locator("canvas");
    const wick = world.locator('[data-target="candle:east"]');
    const putDown = page.locator("[data-hud-controls]").getByRole("button", { name: "Put down lighter", exact: true });
    const sounds = () => page.evaluate(() => (window as Window & { candleSounds: string[] }).candleSounds);
    await expect(wick).toHaveAttribute("aria-keyshortcuts", "E");
    await expect(wick).toHaveAccessibleName("Blow out candle");
    await expect.poll(() => haloOpacity(page, "candle:east")).toBe(1);
    expect(await sounds()).toEqual([]);
    await page.screenshot({ path: "smoke-screenshots/candle-lit.png" });
    const sawSmoke = await watchRender(page, "wick-smoke", (scene) => {
      const candle = scene.getObjectByName("halo:candle:east")?.parent;
      const smoke = candle?.getObjectByName("wick-smoke");
      return Boolean(smoke?.visible && smoke.scale.y > 0.54 && !candle?.getObjectByName("candle-flame")?.visible);
    });
    await page.keyboard.press("Shift");
    await page.keyboard.press("e");
    await expect(wick).toHaveAccessibleName("Needs candle lighter");
    await expect(wick).toBeDisabled();
    await expect(world.locator('button[data-target][aria-keyshortcuts="E"]')).toBeEnabled();
    await sawSmoke(15_000);
    await expect.poll(sounds).toEqual(["noise", "noise", "noise"]);
    await page.screenshot({ path: "smoke-screenshots/candle-smoke.png" });

    // Aim at the brass base so the cocoa prompt never covers the handle.
    const brassBase: [number, number, number] = [3.54, 1.155, 2.89];
    const stand = await hoverPoint(page, brassBase);
    await expect(world.getByRole("button", { name: "Pick up candle lighter" })).toBeVisible();
    await canvas.click({ position: stand });
    await page.mouse.move(10, 100);
    await expect(putDown).toBeVisible();
    await expect(wick).toHaveAccessibleName("Light candle");
    await page.waitForFunction(() => !!window.cafeScene.getObjectByName("local-player")
      ?.getObjectByName("left-paw")?.getObjectByName("brass-lighter"));
    await expect.poll(async () => (await sounds()).slice(3)).toEqual(["tone", "tone", "tone"]);
    await expect(world.locator('[data-target="lighter-stand"]')).toBeHidden();
    await page.screenshot({ path: "smoke-screenshots/candle-carried.png" });
    await test.step("Drafting an idea temporarily stows the lighter without returning it", async () => {
      const chat = page.getByRole("textbox", { name: "Spatial chat" });
      await chat.fill("/change More candle colors");
      await page.waitForFunction(() => {
        const guest = window.cafeScene.getObjectByName("local-player");
        return guest?.getObjectByName("activity:phone") && !guest.getObjectByName("brass-lighter");
      });
      await chat.clear();
      await chat.blur();
      await page.waitForFunction(() => !!window.cafeScene.getObjectByName("local-player")
        ?.getObjectByName("left-paw")?.getObjectByName("brass-lighter"));
    });
    const candle = await hoverPoint(page, [2.69, 1.42, 2.535]);
    // Latch inside onAfterRender before clicking so a slow software renderer
    // cannot miss the brief overlap of the lighter tip and candle flame.
    const sawRelit = await watchRender(page, "lighter-relit", (scene) => {
      const tip = scene.getObjectByName("lighter-flame");
      const flame = scene.getObjectByName("halo:candle:east")?.parent?.getObjectByName("candle-flame");
      return Boolean(tip?.visible && flame?.visible && flame.scale.x > 0.95);
    });
    await canvas.click({ position: candle });
    await sawRelit(15_000);
    await expect(wick).toHaveAccessibleName("Blow out candle");
    await expect.poll(async () => (await sounds()).slice(6)).toEqual(["noise", "tone", "noise", "noise"]);
    await page.screenshot({ path: "smoke-screenshots/candle-relit.png" });
    await putDown.click();
    await expect(putDown).toBeHidden();
    await expect.poll(async () => (await sounds()).slice(10)).toEqual(["tone", "tone", "tone"]);

    const profile = page.getByRole("button", { name: /change character/ });
    await profile.click();
    await page.getByRole("switch", { name: "Notification chimes" }).click();
    await page.reload({ waitUntil: "domcontentloaded" });
    // Wait for the live room and the projected shortcut after reloading.
    await waitForParty(page);
    await expect(wick).toHaveAccessibleName("Blow out candle", { timeout: 15_000 });
    await expect(wick).toHaveAttribute("aria-keyshortcuts", "E");
    await expect(wick).toBeVisible();
    await page.keyboard.press("e");
    await expect(wick).toHaveAccessibleName("Needs candle lighter", { timeout: 15_000 });
    const peer = await context.newPage();
    await peer.setViewportSize({ width: 800, height: 500 });
    await visit(peer, worker.port, true);
    const lighter = peer.locator('[data-target="lighter"]');
    await expect(lighter).toHaveAttribute("aria-keyshortcuts", "E");
    await peer.keyboard.press("e");
    await expect(wick).toHaveAccessibleName("Needs candle lighter");
    await page.waitForFunction(() => window.cafeScene.getObjectByName("players:tavern")?.children.some(
      (child) => !child.getObjectByName("local-player") && child.getObjectByName("brass-lighter"),
    ), undefined, { timeout: 15_000 });
    const peerWick = peer.locator('[data-target="candle:east"]');
    // Aim at the lower candle body so the nearby cocoa prompt never covers the wick.
    const candleBase: [number, number, number] = [2.69, 1.12, 2.535];
    await hoverPoint(peer, candleBase);
    await expect(peerWick).toHaveAccessibleName("Light candle");
    await clickPoint(peer, candleBase);
    await expect(wick).toHaveAccessibleName("Blow out candle", { timeout: 15_000 });
    await page.keyboard.press("e");
    await expect(peerWick).toHaveAccessibleName("Light candle");
    await peer.close();
    await expect(page.getByTestId("guest-count")).toHaveText("1 guest");
    const returned = await hoverPoint(page, brassBase);
    await expect(world.getByRole("button", { name: "Pick up candle lighter" })).toBeVisible();
    await canvas.click({ position: returned });
    await expect(wick).toHaveAccessibleName("Light candle");
    await page.keyboard.press("e");
    await expect(wick).toHaveAccessibleName("Blow out candle");
    await putDown.click();
    await expect(putDown).toBeHidden();
    expect(await sounds()).toEqual([]);
  } finally {
    await worker.stop();
  }
});

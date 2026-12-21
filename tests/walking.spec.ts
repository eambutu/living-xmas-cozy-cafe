import { expect, test, type Page } from "@playwright/test";
import { RELOAD_SNAPSHOT_KEY } from "../src/core/reloadSnapshot";
import { observeWorld } from "./world";

async function visit(page: Page, position: number[]) {
  await page.clock.install();
  await observeWorld(page);
  await page.routeWebSocket("**/parties/cozy-room-server/**", () => {});
  await page.addInitScript(({ key, position }) => {
    sessionStorage.setItem(key, JSON.stringify({
      name: "Maple", avatarId: "honey-bear", roomSlug: "tavern", position,
      rotationY: 0, color: "#387779", hatColor: "#97435a", savedAt: Date.now(),
    }));
  }, { key: RELOAD_SNAPSHOT_KEY, position });
  await page.goto("/?style=2", { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.cafeCamera);
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
}

for (const fps of [2, 5]) {
  test(`walking at ${fps} frames per second covers a full second of travel`, async ({ page }) => {
    await visit(page, [0, 0, -1.6]);
    const z = () => page.evaluate(() => window.cafeScene.getObjectByName("local-player")!.position.z);
    const start = await z();
    await page.keyboard.down("s");
    for (let i = 0; i < fps; i++) await page.clock.fastForward(1000 / fps);
    await page.keyboard.up("s");
    await page.clock.runFor(160);
    // Allow for acceleration and braking at the ends of the 4.6 m/s walk.
    const distance = await z() - start;
    expect(distance).toBeGreaterThan(4.2);
    expect(distance).toBeLessThan(4.9);
  });
}

test("releasing or changing direction discards the deferred first stride", async ({ page }) => {
  await visit(page, [0, 0, 0.65]);
  const x = () => page.evaluate(() => window.cafeScene.getObjectByName("local-player")!.position.x);
  await page.keyboard.down("d");
  await page.clock.fastForward(500);
  const first = await x();
  expect(first).toBeGreaterThan(0);
  expect(first).toBeLessThan(0.35);
  await page.keyboard.up("d");
  await page.clock.fastForward(500);
  // Only normal braking, not another 425 ms of walking.
  expect(await x() - first).toBeLessThan(0.05);

  await page.keyboard.down("d");
  await page.clock.fastForward(500);
  const turn = await x();
  await page.keyboard.down("s");
  await page.clock.fastForward(75);
  expect(await x() - turn).toBeGreaterThan(0);
  expect(await x() - turn).toBeLessThan(0.35);
  await page.keyboard.up("d");
  await page.keyboard.up("s");
  await page.clock.fastForward(500);

  const tap = await x();
  await page.keyboard.down("a");
  await page.clock.fastForward(25);
  await page.keyboard.up("a");
  await page.clock.fastForward(500);
  expect(tap - await x()).toBeGreaterThan(0);
  expect(tap - await x()).toBeLessThan(0.15);
});

test("a slow frame stops at the communal table and resume ignores hidden time", async ({ page }) => {
  await visit(page, [0, 0, 1.48]);
  const x = () => page.evaluate(() => window.cafeScene.getObjectByName("local-player")!.position.x);
  await page.keyboard.down("a");
  await page.clock.fastForward(200);
  expect(await x()).toBeLessThan(0);
  expect(await x()).toBeGreaterThan(-0.35);
  await page.clock.fastForward(500);
  // Render the actual collision this frame, not the prior React snapshot.
  expect(await x()).toBeCloseTo(-2.13, 2);
  await page.keyboard.up("a");
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    document.dispatchEvent(new Event("visibilitychange"));
    Reflect.deleteProperty(document, "hidden");
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await page.keyboard.down("d");
  await page.clock.fastForward(30_000);
  expect(await x()).toBeCloseTo(-2.13, 2);
  await page.clock.fastForward(75);
  await page.clock.fastForward(200);
  expect(await x()).toBeGreaterThan(-1.5);
  await page.keyboard.up("d");
});

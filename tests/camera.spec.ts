import { expect, test, type Page } from "@playwright/test";
import { unstable_dev } from "wrangler";
import { ALL_ROOMS } from "../src/generated-content";
import { seats } from "../src/content/rooms/tavern/layout";
import { RELOAD_SNAPSHOT_KEY } from "../src/core/reloadSnapshot";
import { connectToParty, observeWorld, project } from "./world";

const tavern = ALL_ROOMS.find((room) => room.slug === "tavern")!;
const table = seats.find((seat) => seat.id === "east-right")!.lookTarget!;
test.use({ viewport: { width: 960, height: 540 } });

async function visit(page: Page, seatId: string | null = null) {
  await observeWorld(page);
  await page.route("**/api/state/**", (route) => route.fulfill({ json: { value: null } }));
  await page.addInitScript(({ key, seatId }) => {
    const peer = seatId === "east-left";
    sessionStorage.setItem(key, JSON.stringify({
      roomSlug: "tavern", position: peer ? [0, 0, 0.65] : [4.25, 0, 0.85],
      seatId, rotationY: 0, name: peer ? "Jun" : "Maple",
      color: "#387779", hatColor: "#b33732", avatarId: peer ? "snow-fox" : "honey-bear",
      heldItem: null, savedAt: Date.now(),
    }));
  }, { key: RELOAD_SNAPSHOT_KEY, seatId });
  await page.goto("/?style=2", { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.cafeCamera);
}

async function drag(page: Page, x: number, y: number, dx: number, dy: number, button: "left" | "right" = "left") {
  await page.mouse.move(x, y);
  await page.mouse.down({ button });
  await page.mouse.move(x + dx, y + dy);
  await page.mouse.up({ button });
}

test("sit and stand ease the table into and out of frame, and both guests see the same glance", async ({ page, context }) => {
  test.setTimeout(180_000);
  const worker = await unstable_dev("party/room.ts", {
    port: 0, persist: false, logLevel: "error",
    experimental: { disableExperimentalWarning: true, disableDevRegistry: true },
  });
  const errors: string[] = [];
  try {
    const peer = await context.newPage();
    await peer.setViewportSize({ width: 480, height: 270 });
    for (const guest of [peer, page]) {
      guest.on("pageerror", (error) => errors.push(error.message));
      guest.on("console", (msg) => { if (msg.type() === "error") errors.push(msg.text()); });
      await connectToParty(guest, worker.port);
      await visit(guest, guest === peer ? "east-left" : null);
    }
    await expect(page.getByTestId("guest-count")).toHaveText("2 guests");
    const walking = await page.evaluate(() => window.cafeCamera.position.toArray());
    const samples = await page.evaluateHandle((point) => {
      const frames: { error: number; yaw: number; pitch: number; eye: number }[] = [];
      const scene = window.cafeScene;
      const render = scene.onAfterRender;
      scene.onAfterRender = function (...args) {
        render.apply(this, args);
        const camera = window.cafeCamera;
        const head = scene.getObjectByName("local-player")!.getObjectByName("head")!;
        const projected = camera.position.clone().set(...point).project(camera);
        frames.push({
          error: Math.hypot(projected.x, projected.y), eye: camera.position.x,
          yaw: head.rotation.y, pitch: head.rotation.x,
        });
      };
      return frames;
    }, table);
    await page.locator('[data-target="seat:east-right"]').press("Enter");
    await page.waitForFunction((frames) => (frames.at(-1)?.error ?? 1) < 0.003, samples);
    expect(await samples.evaluate((frames) => frames.splice(0).some((f) => f.error > 0.02 && f.error < 0.2))).toBe(true);
    await page.mouse.move(40, 160);
    await page.screenshot({ path: "smoke-screenshots/table-centered.png" });

    await drag(page, 675, 290, -176, 38);
    await page.waitForFunction((frames) => (frames.at(-1)?.yaw ?? 0) > 0.68, samples);
    await peer.waitForFunction(() => {
      const scene = window.cafeScene;
      const local = scene.getObjectByName("local-player")!.getObjectByName("head");
      return scene.getObjectsByProperty("name", "head").some((head) => head !== local && head.rotation.y > 0.68);
    });
    await page.screenshot({ path: "smoke-screenshots/table-glance.png" });
    await drag(page, 680, 390, -560, -340, "right");
    await page.waitForFunction((frames) => (frames.at(-1)?.pitch ?? 0) > 0.25, samples);
    const glance = await samples.evaluate((frames) => frames.splice(0));
    expect(glance.some((f) => f.yaw > 0.15 && f.yaw < 0.67)).toBe(true);
    expect(glance.every((f) => f.eye >= tavern.bounds.minX - 0.001 && f.eye <= tavern.bounds.maxX + 0.001 &&
      Math.abs(f.yaw) <= 40 * Math.PI / 180 &&
      Math.abs(f.pitch) <= Math.PI / 12)).toBe(true);
    await page.getByRole("button", { name: /Stand up/ }).click();
    await page.waitForFunction(([x, y, z]) => {
      const eye = window.cafeCamera.position;
      return Math.hypot(eye.x - x, eye.y - y, eye.z - z) < 0.02;
    }, walking);
    expect(await samples.evaluate((frames) => frames.some((f) => f.yaw > 0.05 && f.yaw < 0.6))).toBe(true);
    expect(errors).toEqual([]);
  } finally {
    await worker.stop();
  }
});

test("the reading sofa keeps chat above the seated guest in frame", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.routeWebSocket("**/parties/cozy-room-server/**", () => {});
  await visit(page, "reading-center");
  await expect(page.getByRole("button", { name: /Stand up/ })).toBeVisible();
  const nameplate = page.locator('[data-avatar-id="honey-bear"]');
  await expect(nameplate).toBeInViewport({ ratio: 1 });
  expect((await nameplate.boundingBox())!.y).toBeGreaterThan(65);
  const center = await project(page, seats.find((seat) => seat.id === "reading-center")!.lookTarget!);
  expect(center.x).toBeCloseTo(640);
  expect(center.y).toBeCloseTo(360);
});

test("a six-pixel excursion consumes the prop click, double click restores framing and a five-pixel click sits", async ({ page }) => {
  await page.routeWebSocket("**/parties/cozy-room-server/**", () => {});
  await visit(page);
  const stand = page.getByRole("button", { name: /Stand up/ });
  const label = page.locator('[data-target="seat:east-right"]');
  const { x, y } = await project(page, [4.33, 1.416, 1.65]);
  await page.mouse.move(x, y);
  await label.hover();
  const box = (await label.boundingBox())!;
  await drag(page, box.x + box.width / 2, box.y + box.height / 2, 8, 0);
  await expect(stand).toBeHidden();
  for (const dismissMenu of [true, false]) {
    if (dismissMenu) await page.getByRole("button", { name: "Menu", exact: true }).click();
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 6, y);
    await page.mouse.move(x, y);
    await page.mouse.up();
    await expect(page.locator("#cafe-menu")).toBeHidden();
    await expect(stand).toBeHidden();
  }
  await drag(page, x, y, 180, 0);
  await page.waitForFunction(() => window.cafeCamera.rotation.y > 0.13);
  await expect(stand).toBeHidden();
  // The left edge sweeps over the reading nook as the pan settles.
  const aisle = await project(page, [0, 0, 0]);
  await page.mouse.dblclick(aisle.x, aisle.y);
  await page.waitForFunction(() => Math.abs(window.cafeCamera.rotation.y) < 0.001);
  await drag(page, x, y, 5, 0);
  await expect(stand).toBeVisible();
});

test.describe("touch", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });
  test("only empty scenery pans, and walking with the stick recenters", async ({ page, context }) => {
    await page.routeWebSocket("**/parties/cozy-room-server/**", () => {});
    await visit(page);
    const session = await context.newCDPSession(page);
    async function swipe(x: number, y: number, dx: number, dy: number) {
      await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
      await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x + dx, y: y + dy }] });
      await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    }
    const chair = await project(page, [4.33, 1.416, 1.65]);
    await swipe(chair.x, chair.y, -120, 0);
    await page.getByRole("button", { name: "Menu", exact: true }).tap();
    await expect(page.locator("#cafe-menu")).toBeVisible();
    await swipe(310, 660, -150, 0);
    expect(await page.evaluate(() => window.cafeCamera.rotation.y)).toBe(0);
    await page.keyboard.press("Escape");
    await swipe(310, 660, -150, 0);
    await page.waitForFunction(() => window.cafeCamera.rotation.y < -0.3);
    const stick = await page.getByRole("group", { name: "Drag to walk" }).boundingBox();
    await session.send("Input.dispatchTouchEvent", {
      type: "touchStart", touchPoints: [{ x: stick!.x + 12, y: stick!.y + 35 }],
    });
    await page.waitForFunction(() => Math.abs(window.cafeCamera.rotation.y) < 0.01);
    await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  });
});

import { expect, test, type Page } from "@playwright/test";
import { Vector3 } from "three";
import { unstable_dev } from "wrangler";
import { RELOAD_SNAPSHOT_KEY } from "../src/core/reloadSnapshot";
import { BEACH_COURT, beachHopHeight, beachMoveStart, onBeachCourt } from "../src/sdk/beachCourt";
import {
  BALL_RADIUS, INITIAL_BALL, computeRestPosition, launchBall, sampleBallPosition, sanitizeBallState,
} from "../src/content/rooms/beach/ball";
import { connectToParty, observeWorld, pauseBeforeWalking, waitForParty } from "./world";

test("the hop is confined to standing guests on the chalk and hits share reach and cooldown", () => {
  expect(onBeachCourt({ position: [-4.6, 0, 3.2] })).toBe(true);
  expect(onBeachCourt({ position: [6.61, 0, 0] })).toBe(false);
  expect(onBeachCourt({ position: [0, 0, -3.21] })).toBe(false);
  expect(onBeachCourt({ position: [0, 0, 0], seatId: "bench" })).toBe(false);
  expect([0, 400, 800].map(beachHopHeight)).toEqual([0, 1, 0]);
  const ball = new Vector3(...INITIAL_BALL.origin);
  expect(launchBall("set", INITIAL_BALL, ball, [2, 0, 0], false, 1000, 0)).toBeNull();
  expect(launchBall("set", INITIAL_BALL, ball, [0, 0, 0], false, 1000, 501)).toBeNull();
  expect(launchBall("spike", INITIAL_BALL, ball, [0, 0, 0], false, 1000, 0)).toBeNull();
  expect(launchBall("spike", INITIAL_BALL, ball, [-2, 0, 0], true, 1000, 0)).toBeNull();
});

test("a peer 400 ms behind still sees the hop and set without scheduling a future launch", () => {
  const start = beachMoveStart(1400, 1000)!;
  expect(beachHopHeight(1400 - start)).toBe(1);
  const pos = new Vector3(...INITIAL_BALL.origin);
  const pass = launchBall("set", INITIAL_BALL, pos, [0, 0, 0], false, 1400, 0)!;
  expect(sanitizeBallState(pass, 1000)).toEqual({ ...pass, launchedAt: 1000 });
  expect(sanitizeBallState(pass, 1700)).toEqual(pass);
  expect(beachMoveStart(Infinity, 1000)).toBeNull();
});

test("high sets stay put; spikes clear the tape both ways and stop inside the lines", () => {
  const pos = new Vector3(...INITIAL_BALL.origin);
  const pass = launchBall("set", INITIAL_BALL, pos, [0, 0, 0], false, 1000, 500)!;
  sampleBallPosition(pass, 0.9, pos);
  expect(pos.y).toBeGreaterThan(4);
  expect(computeRestPosition(pass)).toEqual([pos.x, pos.z]);
  for (const side of [-1, 1]) {
    const x = 1 + side * 1.25;
    pos.set(x, 3, 3.2);
    const spike = launchBall("spike", pass, pos, [x, 0, 3.2], true, 2000, 1000)!;
    expect(spike.velocity[1]).toBeLessThan(0);
    expect(spike.flightDuration).toBeLessThan(0.65);
    sampleBallPosition(spike, (1 - x) / spike.velocity[0], pos);
    expect(pos.y - BALL_RADIUS).toBeGreaterThan(2.23);
    expect(sampleBallPosition(spike, 3, pos).settled).toBe(true);
    expect((pos.x - 1) * side).toBeLessThan(0);
    expect(pos.y).toBe(BALL_RADIUS);
    expect(computeRestPosition(spike)).toEqual([pos.x, pos.z]);
  }

  const bad = { ...pass, origin: [99, 8, -80], velocity: [-99, 99, 99], flightDuration: 40 };
  expect(sanitizeBallState({ ...bad, launchedAt: 1e14 }, 1000)).toBe(INITIAL_BALL);
  const safe = sanitizeBallState(bad, 1000);
  for (let t = 0; t <= 10; t += 0.1) {
    sampleBallPosition(safe, t, pos);
    expect(onBeachCourt({ position: pos.toArray() })).toBe(true);
    expect(pos.z + BALL_RADIUS).toBeLessThanOrEqual(BEACH_COURT.maxZ);
  }
  expect(pos.y).toBe(BALL_RADIUS);
  expect(computeRestPosition(safe)).toEqual([pos.x, pos.z]);
});

test.use({ hasTouch: true, viewport: { width: 390, height: 640 } });

async function enter(page: Page, x: number, z: number) {
  await observeWorld(page, "volleyball");
  await page.addInitScript(({ key, x, z }) => {
    sessionStorage.setItem(key, JSON.stringify({
      roomSlug: "beach", position: [x, 0, z], rotationY: 0, name: x === 0 ? "Pip" : "Jun",
      color: "#387779", hatColor: "#97435a", heldItem: null, savedAt: Date.now(),
    }));
  }, { key: RELOAD_SNAPSHOT_KEY, x, z });
  await page.goto("/?room=beach");
  await page.waitForFunction(() => !!window.cafeScene);
}

test("a quick set, jump and spike connects once when the set cooldown ends", async ({ page }) => {
  await page.clock.install();
  const hits: string[] = [];
  await page.routeWebSocket("**/parties/cozy-room-server/**", socket => {
    socket.onMessage(raw => {
      const message = JSON.parse(String(raw));
      if (message.type === "ns_state_set" && message.namespace === "beach" && message.key === "volleyball") {
        hits.push(message.value.hit);
      }
    });
  });
  await enter(page, 0, 0.3);
  await expect(page.getByRole("button", { name: "Spike" })).toBeVisible();
  await pauseBeforeWalking(page);
  await page.keyboard.press("j");
  await expect.poll(() => hits).toEqual(["set"]);
  await page.clock.fastForward(100);
  await page.keyboard.press("Space");
  await page.clock.fastForward(200);
  await page.keyboard.press("k");
  await page.clock.fastForward(190);
  expect(hits).toEqual(["set"]);
  await page.clock.fastForward(40);
  await expect.poll(() => hits).toEqual(["set", "spike"]);
  await page.clock.fastForward(300);
  const x = await page.evaluate(() => {
    const ball = window.cafeScene.getObjectByName("volleyball")!;
    return ball.getWorldPosition(ball.position.clone()).x;
  });
  expect(x).toBeGreaterThan(1);
  expect(hits).toHaveLength(2);
});

test("two guests share the hop, set, spike and resting spot over PartyServer", async ({ page, context }) => {
  test.setTimeout(90_000);
  const worker = await unstable_dev("party/room.ts", {
    port: 0, persist: false, logLevel: "error",
    experimental: { disableExperimentalWarning: true, disableDevRegistry: true },
  });
  try {
    const peer = await context.newPage();
    const guests = [page, peer];
    for (const [i, tab] of guests.entries()) {
      await connectToParty(tab, worker.port);
      await enter(tab, i * 2, 0.3);
      await waitForParty(tab, "beach");
    }
    await Promise.all(guests.map(tab => tab.waitForFunction(() =>
      window.cafeScene.getObjectByName("players:beach")?.children.length === 2)));
    const controls = page.getByRole("group", { name: "Volleyball controls" });
    await expect(controls).toBeInViewport({ ratio: 1 });
    expect(await controls.getByRole("button").evaluateAll(buttons =>
      buttons.every(button => button.scrollWidth <= button.clientWidth),
    )).toBe(true);
    await page.screenshot({ path: "smoke-screenshots/beach-volleyball.png" });

    // Keep the stepped clock ahead of real HTTP Date updates throughout the rally.
    const start = Date.now() + 90_000;
    const step = (ms: number) => Promise.all(guests.map(tab => tab.evaluate(time => {
      performance.now = () => time - performance.timeOrigin;
      return new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    }, start + ms)));
    const read = (tab: Page) => tab.evaluate(() => {
      const scene = window.cafeScene;
      const ball = scene.getObjectByName("volleyball")!;
      const pip = scene.getObjectByName("players:beach")!.children
        .map(group => group.getObjectByName("pose")!).find(pose => pose.parent!.position.x === 0)!;
      const pos = ball.getWorldPosition(ball.position.clone());
      return { x: pos.x, y: pos.y, hop: pip.position.y, floor: pip.parent!.position.y };
    });
    await step(0);
    await page.keyboard.press("k");
    await page.keyboard.press("j");
    for (const tab of guests) {
      await expect(tab.getByRole("region", { name: "Beach volleyball" })).toContainText("Rally 1");
    }
    await step(600);
    await controls.getByRole("button", { name: "Jump" }).tap();
    await step(950);
    for (const tab of guests) {
      await expect.poll(() => read(tab)).toMatchObject({ x: -1.8, floor: 0 });
      await expect.poll(async () => (await read(tab)).y).toBeGreaterThan(4);
      await expect.poll(async () => (await read(tab)).hop).toBeGreaterThan(0.75);
    }
    await controls.getByRole("button", { name: "Spike" }).tap();
    await step(1250);
    for (const tab of guests) {
      await expect.poll(async () => (await read(tab)).x).toBeGreaterThan(1);
      expect((await read(tab)).y).toBeGreaterThan(BALL_RADIUS);
    }
    await step(4000);
    for (const tab of guests) {
      await expect.poll(() => read(tab)).toMatchObject({ y: BALL_RADIUS, hop: 0 });
    }
    expect(await read(peer)).toEqual(await read(page));
    expect((await read(peer)).x).toBeGreaterThan(5);
  } finally {
    await worker.stop();
  }
});

test("off-court guests keep normal keyboard input and have no volleyball pad", async ({ page }) => {
  await page.clock.install();
  await page.routeWebSocket("**/parties/cozy-room-server/**", () => {});
  await enter(page, -1.8, 3.3);
  await expect(page.getByRole("group", { name: "Volleyball controls" })).toHaveCount(0);
  expect(await page.evaluate(() => [" ", "j", "k"].every(key =>
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key, cancelable: true, bubbles: true })),
  ))).toBe(true);
  await page.keyboard.down("w");
  await expect(page.getByRole("group", { name: "Volleyball controls" })).toBeVisible();
  await page.keyboard.up("w");
  const records = page.getByRole("button", { name: "Records" });
  await records.click();
  await page.keyboard.press("Escape");
  await expect(records).toHaveAttribute("aria-expanded", "false");
  await records.focus();
  await page.keyboard.press("Enter");
  await expect(records).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Escape");
  await expect(records).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(records).toHaveAttribute("aria-expanded", "true");
  await records.click();
  await expect(records).not.toBeFocused();
  await pauseBeforeWalking(page);
  await page.keyboard.press("Space");
  await page.clock.fastForward(400);
  await expect.poll(() => page.evaluate(() =>
    window.cafeScene.getObjectByName("local-player")!.getObjectByName("pose")!.position.y,
  )).toBeGreaterThan(0.9);
});

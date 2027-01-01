import { expect, test, type Page, type WebSocketRoute } from "@playwright/test";
import { LANDING_MS } from "../party/hearth";
import { RELOAD_SNAPSHOT_KEY } from "../src/core/features/presence/reloadSnapshot";
import { sampleFeed } from "../src/sdk/worldFeed";
import { observeWorld, project } from "./world";

test.use({ hasTouch: true, viewport: { width: 760, height: 520 } });

const start = Date.now();

async function visit(page: Page) {
  await observeWorld(page);
  await page.route("**/api/github/feed*", route => route.fulfill({ json: { ...sampleFeed, issues: [] } }));
  await page.addInitScript(({ key, time }) => {
    Date.now = () => time;
    sessionStorage.setItem(key, JSON.stringify({
      roomSlug: "tavern", position: [-11.64, 0, -3.1], rotationY: 0, name: "Pip",
      color: "#387779", hatColor: "#97435a", avatarId: "honey-bear", savedAt: time,
    }));
  }, { key: RELOAD_SNAPSHOT_KEY, time: start });
  await page.goto("/?style=2&time=23", { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.cafeScene?.getObjectByName("hearth-log"));
  const prompt = page.getByRole("button", { name: "Add firewood" });
  await expect(prompt).toBeVisible();
  return prompt;
}

function advance(page: Page, elapsed: number) {
  return page.evaluate(async time => {
    Date.now = () => time;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }, start + elapsed);
}

function pose(page: Page, guest = "local-player") {
  return page.evaluate(id => {
    const actor = window.cafeScene.getObjectByName(id)!;
    const torso = actor.getObjectByName("torso")!;
    const left = torso.getObjectByName("left-paw")!;
    const right = torso.getObjectByName("right-paw")!;
    const log = window.cafeScene.getObjectByName("hearth-log")!;
    const middle = left.getWorldPosition(left.position.clone()).lerp(right.getWorldPosition(right.position.clone()), 0.5);
    return {
      turn: Math.abs(actor.getObjectByName("pose")!.rotation.y),
      lean: torso.rotation.x,
      reach: Math.min(left.position.z, right.position.z),
      gap: middle.distanceTo(log.getWorldPosition(log.position.clone())),
      landed: log.position.x === 0 && log.position.z === 0.89,
    };
  }, guest);
}

test("touch loads one log through the accepted guest's paws, then restores the pose", async ({ page }) => {
  let room: WebSocketRoute;
  let requests = 0;
  await page.routeWebSocket("**/parties/cozy-room-server/**", socket => {
    room = socket;
    socket.send(JSON.stringify({
      type: "welcome", selfId: "me", serverTime: start, recentChat: [], roomState: {},
      hearth: { stokedAt: start - 10_000, fromLevel: 1 },
      players: { jun: {
        id: "jun", name: "Jun", position: [-14.83, 0, -3.48], rotationY: 0,
        color: "#97435a", hatColor: "#387779", joinedAt: start, gait: "walk",
      } },
    }));
    socket.onMessage(raw => {
      if (JSON.parse(String(raw)).type === "stoke") requests++;
    });
  });
  await visit(page);
  const hearth = await project(page, [-13.54, 0.78, -4.68]);
  await page.getByTestId("world-canvas").locator("canvas").tap({ position: hearth });
  await expect.poll(() => requests).toBe(1);
  await advance(page, LANDING_MS / 2);
  expect(await pose(page)).toMatchObject({ turn: 0, landed: true });
  room!.send(JSON.stringify({ type: "hearth_stoked", hearth: { stokedAt: start, fromLevel: 1 }, byYou: true }));
  await expect.poll(async () => (await pose(page)).gap).toBeLessThan(0.15);
  const holding = await pose(page);
  expect(holding.turn).toBeGreaterThan(1.5);
  expect(holding.reach).toBeGreaterThan(0.35);
  expect((await pose(page, "jun")).turn).toBe(0);
  await page.screenshot({ path: "smoke-screenshots/firewood-lift.png" });
  await advance(page, LANDING_MS * 0.6);
  const release = await pose(page);
  expect(release.lean).toBeGreaterThan(0.2);
  expect(release.lean).toBeGreaterThan(holding.lean);
  expect(release.reach).toBeGreaterThan(holding.reach);
  expect(release.gap).toBeLessThan(0.15);
  await advance(page, LANDING_MS);
  await expect.poll(async () => (await pose(page)).landed).toBe(true);
  expect((await pose(page)).lean).toBeGreaterThan(0.1);
  await advance(page, 2 * LANDING_MS);
  await expect.poll(() => pose(page)).toMatchObject({ turn: 0, lean: 0, landed: true });
  expect((await pose(page)).reach).toBeLessThan(0.15);

  await advance(page, 9000 + LANDING_MS / 2);
  room!.send(JSON.stringify({
    type: "hearth_stoked", hearth: { stokedAt: start + 9000, fromLevel: 1 }, senderId: "jun",
  }));
  await expect.poll(async () => (await pose(page, "jun")).gap).toBeLessThan(0.15);
  expect((await pose(page)).turn).toBe(0);
});

test("offline keyboard stokes animate once, not again on cooldown", async ({ page }) => {
  await page.routeWebSocket("**/parties/cozy-room-server/**", socket => socket.close());
  const prompt = await visit(page);
  await expect(prompt).toHaveAttribute("aria-keyshortcuts", "E");
  await page.keyboard.press("e");
  await advance(page, LANDING_MS / 2);
  await expect.poll(async () => (await pose(page)).gap).toBeLessThan(0.15);
  await advance(page, 2 * LANDING_MS);
  await expect.poll(() => pose(page)).toMatchObject({ turn: 0, landed: true });
  await page.keyboard.press("e");
  await advance(page, 2.5 * LANDING_MS);
  expect(await pose(page)).toMatchObject({ turn: 0, landed: true });

  await advance(page, 9000);
  await page.keyboard.press("e");
  await advance(page, 9000 + LANDING_MS / 2);
  await expect.poll(async () => (await pose(page)).gap).toBeLessThan(0.15);

  // Hiding the paws mid-lift must release the log to the direct toss.
  await page.keyboard.press("f");
  await page.waitForFunction(() => !window.cafeScene.getObjectByName("local-player")!.visible);
  await expect.poll(() => page.evaluate(() =>
    window.cafeScene.getObjectByName("hearth-log")!.position.x)).toBeCloseTo(0.545);
  expect((await pose(page)).turn).toBe(0);
});

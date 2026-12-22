import { expect, test } from "@playwright/test";
import { unstable_dev } from "wrangler";
import { RINK, goalAt, hockeyAction, hockeyTick, leaveHockey, puckAt } from "../party/hockey";
import { RELOAD_SNAPSHOT_KEY } from "../src/core/features/presence/reloadSnapshot";
import { eyeLevel } from "../src/core/avatars/eyeLevel";
import { connectToParty, observeWorld, project, waitForParty } from "./world";

function guest(id: string, x: number, z = 0) {
  return { id, position: [x, 0, RINK.z + z] as [number, number, number] };
}

const red = guest("pip", -1);
const blue = guest("jun", 1);
const solo = hockeyAction(null, red, "join", 0)!;
const game = hockeyAction(solo, blue, "join", 0)!;

test("pickup balances teams, checks reach and clears the empty rink", () => {
  expect(hockeyAction(null, guest("pip", 8), "join", 0)).toBeNull();
  expect(game.teams).toEqual({ Red: ["pip"], Blue: ["jun"] });
  expect(hockeyAction(game, red, "join", 0)).toBe(game);
  for (const p of [guest("pip", 3), guest("other", 0), { ...red, away: true }, { ...blue, seatId: "bench" }]) {
    expect(hockeyAction(game, p, "shoot", 100)).toBe(game);
  }
  const left = hockeyAction(game, { ...red, away: true }, "leave", 200)!;
  expect(left.teams.Red).toEqual([]);
  expect(leaveHockey(left, blue.id)).toBeNull();
});

test("a defender can intercept a shot before the line, then score once and face off", () => {
  const hit = hockeyAction(game, red, "shoot", 100)!;
  expect(puckAt(hit.shot, 200).x).toBeGreaterThan(0);
  expect(hockeyAction(hit, red, "shoot", 120)).toBe(hit);
  const save = hockeyAction(hit, blue, "shoot", 200)!;
  expect(hockeyAction(save, red, "shoot", 300)).toBe(save);
  expect(hockeyAction(save, guest("pip", -2.2), "shoot", 600)).not.toBe(save);
  const deadline = goalAt(save.shot!);
  expect(deadline).toBeGreaterThan(goalAt(hit.shot!));
  expect(hockeyTick(save, deadline - 1)).toBe(save);
  expect(hockeyAction(save, guest("pip", -6), "shoot", deadline)).toBe(save);
  const scored = hockeyTick(save, deadline);
  expect(scored.goal).toBe("Blue");
  expect(scored.score).toEqual({ Red: 0, Blue: 1 });
  expect(hockeyAction(scored, red, "shoot", deadline + 100)).toBe(scored);
  expect(hockeyTick(scored, deadline + 1800)).toEqual({ ...game, score: scored.score });
});

test("an angled miss banks off the boards and comes to rest on the ice", () => {
  const { shot } = hockeyAction(game, guest("pip", 0, -1.5), "shoot", 0)!;
  expect(goalAt(shot!)).toBe(Infinity);
  let furthest = 0;
  for (let ms = 0; ms <= 3000; ms += 50) {
    const { x, z } = puckAt(shot, ms);
    expect(Math.abs(x)).toBeLessThan(RINK.w / 2);
    expect(Math.abs(z)).toBeLessThan(RINK.d / 2);
    furthest = Math.max(x, furthest);
  }
  expect(puckAt(shot, 3000).x).toBeLessThan(furthest);
  expect(puckAt(shot, 9000)).toEqual(puckAt(shot, 3000));
});

test("desktop and phone share goals, the faceoff and leaving over PartyServer", async ({ page, browser, baseURL }) => {
  test.setTimeout(120_000);
  const worker = await unstable_dev("party/room.ts", {
    port: 0, persist: false, logLevel: "error",
    experimental: { disableExperimentalWarning: true, disableDevRegistry: true },
  });
  const phone = await browser.newPage({ baseURL, hasTouch: true, viewport: { width: 390, height: 844 } });
  try {
    for (const [tab, player] of [[page, red], [phone, blue]] as const) {
      await connectToParty(tab, worker.port);
      await observeWorld(tab, tab === page ? "local-player" : "hockey-puck");
      await tab.addInitScript(({ key, player }) => {
        sessionStorage.setItem(key, JSON.stringify({
          roomSlug: "skating-rink", position: player.position, rotationY: Math.PI, name: player.id, avatarId: "honey-bear",
          color: "#387779", hatColor: "#97435a", heldItem: null, savedAt: Date.now(),
        }));
      }, { key: RELOAD_SNAPSHOT_KEY, player });
      await tab.goto("/?room=skating-rink");
      await waitForParty(tab, "skating-rink", 30_000);
      const join = tab.getByRole("button", { name: "Join hockey" });
      if (tab === page) {
        // Force the fullscreen dock to re-project with the room origin behind the camera.
        await expect(join).toBeVisible();
        await page.keyboard.press("f");
        await page.waitForFunction((y) => window.cafeCamera?.position.y === y, eyeLevel("honey-bear"));
        await page.setViewportSize({ width: 1100, height: 720 });
        await join.click();
      } else await join.tap();
      await expect(tab.getByRole("button", { name: "Shoot puck" })).toBeEnabled({ timeout: 15000 });
    }
    const rink = page.getByRole("region", { name: "Pickup hockey" });
    const touch = phone.getByRole("region", { name: "Pickup hockey" });
    await expect(touch).toContainText("You: Blue");
    const dockBox = (await touch.boundingBox())!;
    expect(dockBox.y + dockBox.height).toBeLessThan((await project(phone, [RINK.x, 0.2, RINK.z])).y);
    expect(dockBox.x).toBeGreaterThanOrEqual(0);
    expect(dockBox.x + dockBox.width).toBeLessThanOrEqual(390);
    await page.keyboard.press("h");
    for (const dock of [rink, touch]) await expect(dock.getByRole("status")).toHaveText("Red 1 · 0 Blue", { timeout: 15000 });
    await touch.getByRole("button", { name: "Shoot puck" }).tap();
    for (const dock of [rink, touch]) await expect(dock.getByRole("status")).toHaveText("Red 1 · 1 Blue", { timeout: 15000 });
    await expect(touch.getByRole("button", { name: "Shoot puck" })).toBeEnabled({ timeout: 15000 });
    const puck = await project(phone, [RINK.x, 0.19, RINK.z]);
    await phone.touchscreen.tap(puck.x, puck.y);
    await phone.waitForFunction(() => window.cafeScene.getObjectByName("local-player")!.position.x < 0.7);
    await touch.getByRole("button", { name: "Leave hockey" }).tap();
    await expect(touch.getByRole("button", { name: "Join hockey" })).toBeVisible();
    await rink.getByRole("button", { name: "Leave hockey" }).click();
    await expect(touch.getByRole("status")).toHaveCount(0);
  } finally {
    await phone.close();
    await worker.stop();
  }
});

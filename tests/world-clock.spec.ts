import { expect, test, type Page, type WebSocketRoute } from "@playwright/test";
import type { AmbientLight, Mesh, MeshBasicMaterial, ShaderMaterial } from "three";
import { atmosphere, CYCLE_MS, parseWorldTime, worldHour, worldTimeLabel } from "../src/sdk/worldClock";
import { observeWorld } from "./world";

test("one UTC minute advances an hour, wrapping continuously at midnight", () => {
  const start = Date.parse("2026-01-15T00:00:00Z");
  expect(worldHour(start + 60_000)).toBe(1);
  expect(worldHour(start + CYCLE_MS)).toBe(0);
  expect(worldTimeLabel(worldHour(start + 615_000))).toBe("Morning · 10:15");
  expect(parseWorldTime("24")).toBe(0);
  for (const invalid of [null, "", "abc", "-1", "25"]) expect(parseWorldTime(invalid)).toBeNull();
  for (const boundary of [5.5, 6.5, 7.5, 16, 17, 17.5, 18.5, 19.5, 20, 24]) {
    const time = start + boundary * 60_000;
    const before = atmosphere(worldHour(time - 1));
    const after = atmosphere(worldHour(time));
    for (const weight of ["daylight", "dawn", "golden", "stars"] as const) {
      expect(before[weight]).toBeCloseTo(after[weight], 4);
    }
  }
});

test("a late morning welcome fades out the local night without a flash", () => {
  const sample = atmosphere(23);
  for (let frame = 1; frame <= 4; frame++) {
    atmosphere(10, sample, 0.25);
    expect(sample.daylight).toBe(frame / 4);
    expect(sample.stars).toBe(1 - frame / 4);
    expect(sample.settled).toBe(frame === 4);
  }
  expect(sample).toEqual(atmosphere(10));
});

function lighting(page: Page) {
  return page.evaluate(() => {
    const scene = window.cafeScene;
    const sky = scene.getObjectByName("winter-sky") as Mesh;
    const rays = scene.getObjectByName("window-rays") as Mesh;
    const uniforms = (sky.material as ShaderMaterial).uniforms;
    return {
      sky: uniforms.sky.value.getHexString(),
      stars: uniforms.starLight.value,
      rays: (rays.material as MeshBasicMaterial).opacity,
      fill: (scene.getObjectByName("tavern-fill") as AmbientLight).intensity,
      lights: scene.getObjectsByProperty("type", "PointLight").length,
    };
  });
}

test("the live HUD and lighting follow server UTC with a ten-minute device skew", async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 540 });
  const serverTime = Date.parse("2026-01-15T00:10:00Z");
  await page.clock.install({ time: serverTime - 600_000 });
  let responseTime = serverTime;
  await page.route("**/api/kill-switch", route => route.fulfill({
    headers: { Date: new Date(responseTime).toUTCString() },
    json: { disabled: [] },
  }));
  await observeWorld(page);
  let connection: WebSocketRoute;
  const welcome = JSON.stringify({
    type: "welcome", serverTime, selfId: "guest", players: {}, recentChat: [], roomState: {},
  });
  await page.routeWebSocket("**/parties/cozy-room-server/**", socket => {
    connection = socket;
    socket.send(welcome);
  });
  await page.goto("/?style=0");
  await page.getByRole("button", { name: "Menu", exact: true }).click();
  const hud = page.getByTestId("world-time");
  await expect(hud).toHaveText(/^Morning · 10:\d{2}$/, { timeout: 15_000 });
  await page.waitForFunction(() => !!window.cafeScene?.getObjectByName("winter-sky"));
  await expect.poll(() => lighting(page)).toMatchObject({ stars: 0, rays: 0.36 });
  // Correct the wall clock mid-visit. Only the elapsed minute should advance the world.
  await page.clock.setSystemTime(serverTime);
  await page.clock.fastForward(60_000);
  // A stale join echo must not roll the welcome estimate back half a minute.
  connection!.send(JSON.stringify({
    type: "player_joined", player: { id: "guest", joinedAt: serverTime },
  }));
  await page.clock.fastForward(2_000);
  await expect(hud).toHaveText(/^Morning · 11:\d{2}$/, { timeout: 15_000 });
  await expect.poll(() => lighting(page)).toMatchObject({ stars: 0, rays: 0.36 });

  // Resume with the same socket after a sleep that paused the browser timer.
  responseTime = serverTime + 13 * 60_000;
  const refreshed = page.waitForResponse(response =>
    response.url().endsWith("/api/kill-switch") && response.headers().date === new Date(responseTime).toUTCString()
  );
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await (await refreshed).finished();
  await page.clock.fastForward(2_000);
  await expect(hud).toHaveText(/^Starry Night · 23:\d{2}$/, { timeout: 15_000 });
  // A pre-sleep timestamp arriving after the refresh cannot rewind the sky.
  connection!.send(welcome);
  await page.clock.fastForward(2_000);
  await expect(hud).toHaveText(/^Starry Night · 23:\d{2}$/);
  await expect.poll(() => lighting(page), { timeout: 15_000 }).toMatchObject({ stars: 1, rays: 0 });
});

test("world time drives the sky and shafts independently of decor on desktop and mobile", async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => {
    if (message.type() === "error") errors.push(message.text());
  });
  await observeWorld(page);
  await page.routeWebSocket("**/parties/cozy-room-server/**", () => {});
  const menu = page.getByRole("button", { name: "Menu", exact: true });
  const control = page.getByRole("combobox", { name: "World time" });
  const panel = page.getByRole("region", { name: "Cafe menu" });
  const labels = ["Morning · 10:00", "Golden Hour · 17:30", "Starry Night · 23:00"];
  const readings = [];
  for (const [index, hour] of [10, 17.5, 23].entries()) {
    await page.setViewportSize({ width: 1024, height: 648 });
    await page.goto(`/?time=${hour}&style=2`, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => !!window.cafeScene?.getObjectByName("winter-sky"));
    readings.push(await lighting(page));
    await menu.click();
    await expect(control).toHaveValue(String(hour));
    await expect(panel.getByTestId("world-time")).toHaveText(labels[index]);
    for (const width of [1024, 320]) {
      await page.setViewportSize({ width, height: 720 });
      await expect(panel).toBeInViewport({ ratio: 1 });
      expect(await panel.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
    }
  }
  const [morning, sunset, night] = readings;
  expect(new Set(readings.map(reading => reading.sky)).size).toBe(3);
  expect(readings.every(reading => reading.lights === 2)).toBe(true);
  expect(morning.fill).toBeGreaterThan(night.fill);
  expect(morning.rays).toBeGreaterThan(0.3);
  expect(sunset.rays).toBeGreaterThan(morning.rays);
  expect(night.rays).toBe(0);
  expect(readings.map(reading => reading.stars)).toEqual([0, 0, 1]);
  await control.selectOption("10");
  await expect.poll(() => lighting(page)).toEqual(morning);
  await control.selectOption("live");
  await expect(page).toHaveURL(/\?style=2$/);
  await expect(control).toHaveValue("live");
  expect(errors).toEqual([]);
});

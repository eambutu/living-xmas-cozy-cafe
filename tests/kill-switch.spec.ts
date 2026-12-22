import { expect, test, type Page, type Route } from "@playwright/test";
import { ALL_ROOMS } from "../src/generated-content";
import { RELOAD_SNAPSHOT_KEY } from "../src/core/features/presence/reloadSnapshot";
import { observeWorld } from "./world";

test.use({ viewport: { width: 640, height: 400 } });

const tavern = ALL_ROOMS.find((room) => room.slug === "tavern")!;
const arcade = ALL_ROOMS.find((room) => room.slug === "arcade")!;

// A module's own strings only reach the page if its code was downloaded.
// Compare the longest ASCII run, since bundlers may escape other characters.
const marker = (text: string) => text.split(/[^\x20-\x7e]/).sort((a, b) => b.length - a.length)[0];

function recordScripts(page: Page) {
  const bodies: Promise<string>[] = [];
  page.on("response", (response) => {
    if (response.request().resourceType() === "script") bodies.push(response.text().catch(() => ""));
  });
  return async (text: string) => (await Promise.all(bodies)).some((body) => body.includes(marker(text)));
}

function sceneHas(page: Page, name: string) {
  return page.evaluate((name) => !!window.cafeScene?.getObjectByName(name), name);
}

test("a disabled room is never downloaded or mounted, even from a direct link", async ({ page }) => {
  await observeWorld(page);
  const downloaded = recordScripts(page);
  await page.route("**/api/kill-switch", (route) => route.fulfill({ json: { disabled: ["arcade"] } }));
  await page.goto("/?room=arcade");
  await expect.poll(() => sceneHas(page, "room:tavern"), { timeout: 15_000 }).toBe(true);
  expect(await sceneHas(page, "room:arcade")).toBe(false);
  expect(await downloaded(tavern.description)).toBe(true);
  expect(await downloaded(arcade.description)).toBe(false);
});

const failures: [string, (route: Route) => Promise<void>][] = [
  ["HTTP 500", (route) => route.fulfill({ status: 500, json: { error: "unavailable" } })],
  ["a partial 503 list", (route) => route.fulfill({ status: 503, json: { disabled: [], partial: true } })],
  ["a network error", (route) => route.abort("failed")],
];

for (const [name, fail] of failures) {
  test(`community content stays unloaded while the kill switch returns ${name}`, async ({ page }) => {
    await observeWorld(page);
    const downloaded = recordScripts(page);
    let answered = false;
    let attempts = 0;
    await page.route("**/api/kill-switch", (route) => {
      attempts++;
      return answered ? route.fulfill({ json: { disabled: ["arcade"] } }) : fail(route);
    });
    await page.goto("/?room=arcade");
    await expect(page.getByTestId("world-gate")).toHaveText(/Trying again/);
    await expect.poll(() => attempts, { timeout: 10_000 }).toBeGreaterThanOrEqual(2);
    await expect(page.getByTestId("world-gate")).toBeVisible();
    await expect(page.getByTestId("world-canvas")).toHaveCount(0);
    expect(await downloaded(tavern.description)).toBe(false);
    expect(await downloaded(arcade.description)).toBe(false);

    answered = true;
    await expect.poll(() => sceneHas(page, "room:tavern"), { timeout: 15_000 }).toBe(true);
    expect(await sceneHas(page, "room:arcade")).toBe(false);
    expect(await downloaded(arcade.description)).toBe(false);
  });
}

test("a stalled first kill-switch request times out and retries", async ({ page }) => {
  await observeWorld(page);
  let attempts = 0;
  await page.route("**/api/kill-switch", (route) => {
    // Leave the first request hanging, as a stalled connection would.
    if (attempts++ === 0) return;
    return route.fulfill({ json: { disabled: [] } });
  });
  await page.goto("/");
  await expect(page.getByTestId("world-gate")).toBeVisible();
  await expect.poll(() => sceneHas(page, "room:tavern"), { timeout: 30_000 }).toBe(true);
  expect(attempts).toBeGreaterThanOrEqual(2);
});

test("a reload keeps the guest's place while the kill switch is slow to answer", async ({ page }) => {
  test.setTimeout(75_000);
  await observeWorld(page);
  await page.addInitScript((key) => {
    sessionStorage.setItem(key, JSON.stringify({
      roomSlug: "tavern", position: [-7.12, 0, 7.3], rotationY: 0, name: "Maple", color: "#387779",
      hatColor: "#97435a", heldItem: null, role: null, savedAt: Date.now() - 50_000,
    }));
  }, RELOAD_SNAPSHOT_KEY);
  const openAt = Date.now() + 15_000;
  await page.route("**/api/kill-switch", (route) =>
    Date.now() < openAt
      ? route.fulfill({ status: 500, json: { error: "unavailable" } })
      : route.fulfill({ json: { disabled: [] } }));
  await page.goto("/");
  await expect.poll(() => sceneHas(page, "local-player"), { timeout: 40_000 }).toBe(true);
  expect(Date.now()).toBeGreaterThanOrEqual(openAt);
  const position = await page.evaluate(() => window.cafeScene.getObjectByName("local-player")!.position.toArray());
  expect(position[0]).toBeCloseTo(-7.12, 1);
  expect(position[2]).toBeCloseTo(7.3, 1);
});

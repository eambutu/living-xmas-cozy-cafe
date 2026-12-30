import { expect, test, type Page } from "@playwright/test";
import { RELOAD_SNAPSHOT_KEY } from "../src/core/features/presence/reloadSnapshot";
import { sampleFeed } from "../src/sdk/worldFeed";
import { observeWorld, project } from "./world";

test.use({ storageState: { cookies: [], origins: [] }, reducedMotion: "reduce" });

test.beforeEach(async ({ context }) => {
  await context.route("**/api/github/feed", route => route.fulfill({ json: sampleFeed }));
});

test("unavailable Idea Drop ends the tour instead of repeating the last hint", async ({ page }) => {
  await page.route("**/api/kill-switch", route => route.fulfill({ json: { disabled: ["idea-intake"] } }));
  await page.addInitScript(() => {
    localStorage.setItem("cozy-cafe:guest-profile:v1", JSON.stringify({ name: "Jun" }));
    localStorage.setItem("cozy-cafe:tutorial:v1", "idea");
  });
  await page.goto("/");
  await expect(menu(page)).toBeVisible();
  await expect.poll(() => page.evaluate(() => localStorage.getItem("cozy-cafe:tutorial:v1")), { timeout: 20000 }).toBe("done");
  await expect(page.getByRole("complementary", { name: "Tavern tutorial" })).toHaveCount(0);
});

test("Beach skips the doorway hint when Arcade is disabled", async ({ page }) => {
  await page.route("**/api/kill-switch", route => route.fulfill({ json: { disabled: ["arcade"] } }));
  await page.addInitScript(() => {
    localStorage.setItem("cozy-cafe:guest-profile:v1", JSON.stringify({ name: "Jun" }));
    localStorage.setItem("cozy-cafe:tutorial:v1", "door");
  });
  await page.goto("/?room=beach");
  await expect(page.getByRole("button", { name: "Open Idea Drop" })).toBeVisible();
});

async function arrive(page: Page) {
  await observeWorld(page);
  await page.goto("/", { waitUntil: "domcontentloaded" });
  const guide = page.getByRole("complementary", { name: "Tavern tutorial" });
  const name = page.getByRole("textbox", { name: "What should we call you?" });
  await expect(name).toBeVisible();
  await expect(guide).toHaveCount(0);
  await name.fill("Maple");
  await name.press("Enter");
  await expect(guide).toContainText("Take a stroll");
  await page.waitForFunction(() => !!window.cafeCamera);
  return guide;
}

const menu = (page: Page) => page.getByRole("button", { name: "Menu", exact: true });
const help = (page: Page) => page.locator("#cafe-menu summary").filter({ hasText: "Help & controls" });

test("active tours follow progress and skip in another tab", async ({ page, context }) => {
  await page.addInitScript(() => {
    localStorage.setItem("cozy-cafe:guest-profile:v1", JSON.stringify({ name: "Jun" }));
    localStorage.setItem("cozy-cafe:tutorial:v1", "move");
  });
  await page.goto("/");
  const guide = page.getByRole("complementary", { name: "Tavern tutorial" });
  await expect(guide).toBeVisible();
  const other = await context.newPage();
  await other.route("**/other", route => route.fulfill({ contentType: "text/html", body: "<html></html>" }));
  await other.goto("/other");
  await other.evaluate(() => localStorage.setItem("cozy-cafe:tutorial:v1", "greet"));
  await expect(guide).toContainText("Say hello", { timeout: 20000 });
  await other.evaluate(() => localStorage.setItem("cozy-cafe:tutorial:v1", "done"));
  await other.close();
  await expect.poll(() => page.evaluate(() => localStorage.getItem("cozy-cafe:tutorial:v1")), { timeout: 20000 }).toBe("done");
  await expect(guide).toHaveCount(0, { timeout: 20000 });
});

test.describe("touch", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  test("short landscape chat keeps the composer visible during the tutorial", async ({ page }) => {
    const guide = await arrive(page);
    await page.setViewportSize({ width: 480, height: 320 });
    const chat = page.getByRole("textbox", { name: "Spatial chat" });
    await chat.tap();
    await page.getByRole("button", { name: "Expand chat" }).tap();
    await expect(chat).toBeInViewport({ ratio: 1 });
    await page.getByRole("button", { name: "Collapse chat" }).tap();
    await page.keyboard.press("Escape");
    await expect(guide).toBeVisible();
  });

  test("skip survives reload and a replay accepts floor taps", async ({ page }) => {
    const guide = await arrive(page);
    const skip = guide.getByRole("button", { name: "Skip" });
    await expect(guide).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: "smoke-screenshots/tour-touch.png" });
    await skip.tap();
    await expect(guide).toHaveCount(0);
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(menu(page)).toBeVisible();
    await expect(guide).toHaveCount(0);
    await menu(page).tap();
    await help(page).tap();
    await page.getByRole("button", { name: "Replay tutorial" }).tap();
    await expect(guide).toContainText("Take a stroll");
    const point = await project(page, [1.2, 0, 0.65]);
    await page.touchscreen.tap(point.x, point.y);
    await expect(guide).toContainText("Try a seat", { timeout: 15000 });
    await skip.tap();
    await expect(guide).toHaveCount(0);
  });
});

test("only guest actions advance the tour; room suggestions follow the guest", async ({ page }) => {
  test.setTimeout(90000);
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  const guide = await arrive(page);
  await page.keyboard.down("w");
  await expect(guide).toContainText("Try a seat");
  await page.keyboard.up("w");

  // Restore beside the wall switch without seeding any tutorial progress.
  await page.evaluate(key => {
    sessionStorage.setItem(key, JSON.stringify({
      roomSlug: "tavern", position: [0.32, 0, -5.47], rotationY: 0, name: "Maple",
      color: "#387779", hatColor: "#97435a", avatarId: "honey-bear", heldItem: null, savedAt: Date.now(),
    }));
  }, RELOAD_SNAPSHOT_KEY);
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(guide).toContainText("Try a seat");
  await page.locator('[data-target="light-switch"]').press("Space");
  await expect(guide).toContainText("Say hello");
  const chat = page.getByRole("textbox", { name: "Spatial chat" });
  await chat.fill("Hello!");
  await expect(guide).toContainText("Say hello");
  await chat.press("Enter");
  await expect(guide).toContainText("Explore another room");

  const things = page.locator("details").filter({ has: page.locator(":scope > summary", { hasText: "Things to try" }) });
  await menu(page).press("Space");
  await help(page).press("Space");
  await things.locator("summary").press("Space");
  await expect(things).toContainText("Order a warm drink");
  await page.getByRole("navigation", { name: "Switch room" }).locator("summary").press("Space");
  await page.getByRole("button", { name: "Backroom Arcade", exact: true }).press("Space");
  const door = page.getByRole("button", { name: "Enter Back to Tavern" });
  await expect(door).toBeVisible({ timeout: 15000 });
  await expect(page.getByTestId("room-veil")).toHaveCSS("opacity", "0", { timeout: 15000 });
  await expect(guide).toContainText("Explore another room");
  await menu(page).press("Space");
  await help(page).press("Space");
  await things.locator("summary").press("Space");
  await expect(things).toContainText("Play Starlight Sleigh");
  await expect(things).not.toContainText("Order a warm drink");
  await things.getByRole("listitem").last().scrollIntoViewIfNeeded();
  await page.screenshot({ path: "smoke-screenshots/tour-arcade.png" });
  await page.keyboard.press("Escape");
  await door.press("Space");
  await guide.getByRole("button", { name: "Open Idea Drop" }).press("Space");
  await expect(page.locator('[data-overlay="idea-intake"]')).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator('[data-overlay="idea-intake"]')).toHaveCount(0);
  await expect(guide).toHaveCount(0);
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(menu(page)).toBeVisible();
  await expect(guide).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("a pre-tour guest can replay and greet by emote", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("cozy-cafe:guest-profile:v1", JSON.stringify({ name: "Jun", soundMuted: true }));
  });
  await page.goto("/");
  await expect(menu(page)).toBeVisible();
  const guide = page.getByRole("complementary", { name: "Tavern tutorial" });
  await expect(guide).toHaveCount(0);
  await menu(page).press("Space");
  await help(page).press("Space");
  await page.getByRole("button", { name: "Replay tutorial" }).press("Space");
  await expect(guide).toContainText("Take a stroll");
  await expect(menu(page)).toBeFocused();
  await page.evaluate(() => localStorage.setItem("cozy-cafe:tutorial:v1", "greet"));
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(guide).toContainText("Say hello");
  await page.keyboard.press("1");
  await expect(guide).toContainText("Explore another room");
  await guide.getByRole("button", { name: "Skip" }).press("Space");
  await expect(guide).toHaveCount(0);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("cozy-cafe:guest-profile:v1")!).soundMuted)).toBe(true);
});

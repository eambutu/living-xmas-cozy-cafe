import { expect, test, type Page } from "@playwright/test";
import {
  LAST_ROOM_STORAGE_KEY,
  readLastRoom,
  sanitizeRoomSlug,
  writeLastRoom,
} from "../src/core/features/presence/lastRoom";
import { RELOAD_SNAPSHOT_KEY } from "../src/core/features/presence/reloadSnapshot";
import { openRooms } from "./world";

test.use({ viewport: { width: 890, height: 500 } });

async function switchRoom(page: Page, title: string) {
  await openRooms(page);
  await page
    .getByRole("navigation", { name: "Switch room" })
    .getByRole("button", { name: title, exact: true })
    .click();
  await expect(page.getByRole("heading", { name: title })).toBeVisible({ timeout: 15_000 });
}

test("sanitizeRoomSlug accepts valid room slugs and rejects invalid values", () => {
  expect(sanitizeRoomSlug("arcade")).toBe("arcade");
  expect(sanitizeRoomSlug("  town-square  ")).toBe("town-square");
  expect(sanitizeRoomSlug("a")).toBeNull();
  expect(sanitizeRoomSlug("UpperCase")).toBeNull();
  expect(sanitizeRoomSlug("../tavern")).toBeNull();
  expect(sanitizeRoomSlug("")).toBeNull();
  expect(sanitizeRoomSlug(null)).toBeNull();
  expect(sanitizeRoomSlug(42)).toBeNull();
});

test("readLastRoom and writeLastRoom handle SSR without window", () => {
  expect(readLastRoom()).toBeNull();
  expect(() => writeLastRoom("arcade")).not.toThrow();
});

test("reloading restores the last room visited and updates when returning to Tavern", async ({ page }) => {
  test.setTimeout(90_000);
  await page.routeWebSocket(/\/parties\/cozy-room-server\//, () => {});
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { name: "The Hearth & Mug Tavern" })).toBeVisible({ timeout: 15_000 });

  await switchRoom(page, "Backroom Arcade");
  await expect
    .poll(() => page.evaluate((key) => localStorage.getItem(key), LAST_ROOM_STORAGE_KEY))
    .toBe("arcade");
  expect(await page.evaluate((key) => sessionStorage.getItem(key), LAST_ROOM_STORAGE_KEY)).toBe("arcade");

  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { name: "Backroom Arcade" })).toBeVisible({ timeout: 15_000 });

  await switchRoom(page, "The Hearth & Mug Tavern");
  await expect
    .poll(() => page.evaluate((key) => localStorage.getItem(key), LAST_ROOM_STORAGE_KEY))
    .toBe("tavern");

  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { name: "The Hearth & Mug Tavern" })).toBeVisible({ timeout: 15_000 });
});

test("explicit deep links and reload snapshots take precedence over the saved last room", async ({ page }) => {
  test.setTimeout(90_000);
  await page.routeWebSocket(/\/parties\/cozy-room-server\//, () => {});
  await page.addInitScript((key) => {
    localStorage.setItem(key, "arcade");
    sessionStorage.setItem(key, "arcade");
  }, LAST_ROOM_STORAGE_KEY);

  await page.goto("/?room=basement", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { name: "Devin Cloud Basement" })).toBeVisible({ timeout: 15_000 });

  await page.evaluate(
    ({ lastKey, snapKey }) => {
      localStorage.setItem(lastKey, "arcade");
      sessionStorage.setItem(lastKey, "arcade");
      sessionStorage.setItem(
        snapKey,
        JSON.stringify({
          roomSlug: "town-square",
          position: [0, 0, 0],
          rotationY: 0,
          name: "Guest-123",
          color: "#387779",
          hatColor: "#97435a",
          heldItem: null,
          savedAt: Date.now(),
        }),
      );
    },
    { lastKey: LAST_ROOM_STORAGE_KEY, snapKey: RELOAD_SNAPSHOT_KEY },
  );

  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { name: "Snowy Town Square" })).toBeVisible({ timeout: 15_000 });
});

test("disabled or unknown saved rooms fall back to the default room", async ({ page }) => {
  await page.routeWebSocket(/\/parties\/cozy-room-server\//, () => {});
  await page.route("**/api/kill-switch", (route) =>
    route.fulfill({ json: { disabled: ["arcade"] } }),
  );
  await page.addInitScript((key) => {
    localStorage.setItem(key, "arcade");
    sessionStorage.setItem(key, "arcade");
  }, LAST_ROOM_STORAGE_KEY);

  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { name: "The Hearth & Mug Tavern" })).toBeVisible({ timeout: 15_000 });
  await expect
    .poll(() => page.evaluate((key) => localStorage.getItem(key), LAST_ROOM_STORAGE_KEY))
    .toBe("tavern");
});

test("each tab reloads its own last room while a reopened tab restores from localStorage", async ({ page, context }) => {
  test.setTimeout(90_000);
  await page.routeWebSocket(/\/parties\/cozy-room-server\//, () => {});
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { name: "The Hearth & Mug Tavern" })).toBeVisible({ timeout: 15_000 });
  await expect
    .poll(() => page.evaluate((key) => sessionStorage.getItem(key), LAST_ROOM_STORAGE_KEY), { timeout: 15_000 })
    .toBe("tavern");

  const secondTab = await context.newPage();
  await secondTab.routeWebSocket(/\/parties\/cozy-room-server\//, () => {});
  await secondTab.goto("/?room=arcade", { waitUntil: "domcontentloaded" });
  await expect(secondTab.getByRole("heading", { name: "Backroom Arcade" })).toBeVisible({ timeout: 15_000 });
  await expect
    .poll(() => secondTab.evaluate((key) => localStorage.getItem(key), LAST_ROOM_STORAGE_KEY), { timeout: 15_000 })
    .toBe("arcade");
  await secondTab.close();

  // First tab's sessionStorage still remembers Tavern on reload.
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { name: "The Hearth & Mug Tavern" })).toBeVisible({ timeout: 15_000 });

  // After switching Tab 1 to Arcade and closing, a fresh tab restores Arcade from localStorage.
  await switchRoom(page, "Backroom Arcade");
  await expect
    .poll(() => page.evaluate((key) => localStorage.getItem(key), LAST_ROOM_STORAGE_KEY))
    .toBe("arcade");

  const reopened = await context.newPage();
  await reopened.routeWebSocket(/\/parties\/cozy-room-server\//, () => {});
  await reopened.goto("/", { waitUntil: "domcontentloaded" });
  await expect(reopened.getByRole("heading", { name: "Backroom Arcade" })).toBeVisible({ timeout: 15_000 });
  await reopened.close();
});

test.describe("unnamed guest", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("does not persist last room before introduction, then restores it on reload", async ({ page }) => {
    await page.routeWebSocket(/\/parties\/cozy-room-server\//, () => {});
    await page.goto("/?room=arcade", { waitUntil: "domcontentloaded" });
    const dialog = page.getByRole("dialog", { name: /Welcome to Backroom Arcade/ });
    await expect(dialog).toBeVisible({ timeout: 15_000 });
    expect(await page.evaluate((key) => localStorage.getItem(key), LAST_ROOM_STORAGE_KEY)).toBeNull();
    expect(await page.evaluate((key) => sessionStorage.getItem(key), LAST_ROOM_STORAGE_KEY)).toBeNull();

    const input = dialog.getByRole("textbox");
    await input.fill("Maple");
    await input.press("Enter");
    await expect(dialog).toBeHidden();
    await expect
      .poll(() => page.evaluate((key) => localStorage.getItem(key), LAST_ROOM_STORAGE_KEY))
      .toBe("arcade");

    await page.goto("/", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "Backroom Arcade" })).toBeVisible({ timeout: 15_000 });
    await expect(dialog).toHaveCount(0);
  });
});

test.describe("touch", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  test("switching rooms via touch menu persists across reload", async ({ page }) => {
    test.setTimeout(90_000);
    await page.routeWebSocket(/\/parties\/cozy-room-server\//, () => {});
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "The Hearth & Mug Tavern" })).toBeVisible({ timeout: 15_000 });

    await page.getByRole("button", { name: "Menu", exact: true }).tap();
    await page.getByRole("navigation", { name: "Switch room" }).locator("summary").tap();
    await page
      .getByRole("navigation", { name: "Switch room" })
      .getByRole("button", { name: "Backroom Arcade", exact: true })
      .tap();
    await expect(page.getByRole("heading", { name: "Backroom Arcade" })).toBeVisible({ timeout: 15_000 });

    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "Backroom Arcade" })).toBeVisible({ timeout: 15_000 });
  });
});

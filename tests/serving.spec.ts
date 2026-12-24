import { expect, test } from "@playwright/test";
import { acceptOrders, openRooms } from "./world";
import { ROOM_JOIN_TIMEOUT_MS, type ClientMessage } from "../party/protocol";

// Compact 16:9 desktop viewport cuts SwiftShader CPU pixel work while staying at >=1024px desktop layout.
test.use({ viewport: { width: 1024, height: 576 } });

test("a guest can eat a pastry and carry a partly finished cup into the arcade", async ({ page }) => {
  test.setTimeout(90_000);
  const joins: ClientMessage[] = [];
  await page.routeWebSocket(/\/parties\/cozy-room-server\//, (socket) => acceptOrders(socket, joins));
  await page.route("**/api/state/bar-counter/stats", (route) => route.fulfill({ json: { value: null } }));

  // Working the counter puts the guest within reach of the tray.
  await page.goto("/?open=bar-counter", { waitUntil: "domcontentloaded" });
  const menu = page.getByRole("dialog", { name: "Winter menu" });
  await menu.getByRole("button", { name: "Work the counter" }).click();
  const openMenu = page.getByRole("button", { name: "0 orders", exact: true });
  await openMenu.press("Space");
  await menu.getByRole("button", { name: "Pastries" }).click();
  await menu.getByRole("button", { name: "Strawberry Shortcake" }).click();
  await page.getByRole("button", { name: /Pick up Strawberry Shortcake/ }).press("Space");

  const eat = page.getByRole("button", { name: /^Eat Strawberry Shortcake/ });
  await expect(eat).toHaveAccessibleName(/3 bites left/);
  await page.keyboard.press("f");
  await expect(eat).toHaveAccessibleName(/3 bites left/);
  await page.keyboard.press("f");
  await page.keyboard.press("c");
  await page.keyboard.press("c");
  await expect(eat).toBeEnabled();
  await expect(eat).toHaveAccessibleName(/2 bites left/);
  await eat.click();
  await expect(eat).toHaveAccessibleName(/1 bite left/);
  await eat.click();
  await expect(eat).toHaveCount(0);

  await openMenu.press("Space");
  await expect(menu.getByRole("button", { name: "Hot Cocoa" })).toHaveCount(0);
  await menu.getByRole("button", { name: "Use espresso machine" }).click();
  const machine = page.getByRole("dialog", { name: "Espresso machine" });
  await machine.getByRole("button", { name: "Hot Cocoa" }).click();
  await expect(page.getByRole("button", { name: "Brewing · Hot Cocoa" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Pick up Hot Cocoa/ })).toBeVisible({ timeout: 10_000 });
  await page.keyboard.press("c");
  await page.getByRole("button", { name: "Sip Hot Cocoa, 3 sips left" }).click();
  const remaining = page.getByRole("button", { name: "Sip Hot Cocoa, 2 sips left" });
  await expect(remaining).toBeEnabled();
  await openRooms(page);
  await page.getByRole("navigation", { name: "Switch room" })
    .getByRole("button", { name: "Backroom Arcade" }).click();
  await expect(page.getByRole("heading", { name: "Backroom Arcade" })).toBeVisible({ timeout: ROOM_JOIN_TIMEOUT_MS });
  await expect(page).toHaveURL(/\?room=arcade$/);
  await expect(remaining).toBeEnabled();
  // Sending the count later would look like another sip to the new room.
  await expect.poll(() => joins[1]).toMatchObject({
    heldItem: "Hot Cocoa", portionsLeft: 2, role: null,
  });
});

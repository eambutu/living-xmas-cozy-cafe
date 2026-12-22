import { expect, test } from "@playwright/test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { mapSlots } from "../src/core/features/room-menu/RoomMap";
import { RoomPreview } from "../src/core/features/room-menu/RoomPreview";
import { ALL_ROOMS } from "../src/generated-content";

test("rooms can replace the sky-colored fallback with their own artwork", () => {
  const room = { ...ALL_ROOMS[0], map: undefined, skyColor: "#72839a" };
  expect(renderToStaticMarkup(createElement(RoomPreview, { room }))).toContain(room.skyColor);
  const map = { x: 0.5, y: 0.4, Preview: () => createElement("span", null, "Carousel") };
  expect(renderToStaticMarkup(createElement(RoomPreview, { room: { ...room, map } }))).toBe("<span>Carousel</span>");
});

test("map positions reserve the nearest free spot ahead of automatic placements", () => {
  const rooms = ALL_ROOMS.slice(0, 5).map((room, i) => ({
    ...room, map: i < 2 ? undefined : { x: i === 2 ? 0 : 1, y: i === 2 ? 0 : 1 },
  }));
  for (const columns of [2, 3]) {
    const slots = mapSlots(rooms, columns);
    expect(slots[0]).toBe(rooms[2]);
    expect(slots.at(-1)).toBe(rooms[3]);
    expect(slots.filter(Boolean).map(room => room!.slug).sort()).toEqual(rooms.map(room => room.slug).sort());
  }
});

test("the café map lists available destinations, describes them and travels by click", async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto("/?style=2");
  const menu = page.getByRole("button", { name: "Menu", exact: true });
  const map = page.getByRole("region", { name: "Room map" });
  const open = async () => {
    await menu.click();
    await page.getByRole("button", { name: "Map", exact: true }).click();
    await expect(map).toBeVisible();
  };
  await open();
  const destinations = map.getByRole("navigation", { name: "Switch room" });
  await expect(destinations.getByRole("button")).toHaveCount(ALL_ROOMS.length);
  for (const room of ALL_ROOMS) {
    const card = destinations.getByRole("button", { name: room.title, exact: true });
    await expect(card).toBeVisible();
    await expect(card).toHaveAccessibleDescription(room.description);
  }
  const here = destinations.locator('[aria-current="location"]');
  await expect(here).toHaveAccessibleName("The Hearth & Mug Tavern");
  await expect(here).toContainText("You are here");
  await page.mouse.move(1, 1);
  await page.screenshot({ path: "smoke-screenshots/room-map.png" });
  const arcade = ALL_ROOMS.find(room => room.slug === "arcade")!;
  const target = destinations.getByRole("button", { name: arcade.title });
  await target.hover();
  await expect(map.locator("#map-description-arcade")).toBeInViewport({ ratio: 1 });
  await expect(map.locator("#map-description-arcade")).toBeVisible();
  await target.click();
  await expect(map).toBeHidden();
  await expect(page.getByTestId("world-canvas")).toHaveAttribute("data-room-slug", arcade.slug, { timeout: 15_000 });

  await open();
  await expect(here).toHaveAccessibleName(arcade.title);
  await page.keyboard.press("Escape");
  await expect(map).toBeHidden();
  await expect(menu).toBeFocused();
  await menu.press("Enter");
  await page.getByRole("button", { name: "Map", exact: true }).press("Enter");
  await expect(map.getByRole("button", { name: "Room list" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(destinations.getByRole("button").first()).toBeFocused();
  const tavern = destinations.getByRole("button", { name: "The Hearth & Mug Tavern" });
  await tavern.focus();
  await expect(map.locator("#map-description-tavern")).toBeVisible();
  await map.getByRole("button", { name: "Room list" }).click();
  await expect(page.getByRole("navigation", { name: "Switch room" }).getByRole("button", { name: arcade.title })).toBeFocused();
  await page.getByRole("button", { name: "Map", exact: true }).press("Enter");
  await tavern.press("Enter");
  await expect(map).toBeHidden();
  await expect(page.getByTestId("world-canvas")).toHaveAttribute("data-room-slug", "tavern", { timeout: 15_000 });
});

test("the accessible destination description includes its visible guest count", async ({ page }) => {
  await page.routeWebSocket("**/parties/cozy-room-server/**", socket => {
    socket.send(JSON.stringify({ type: "presence", roomSlug: "tavern", playerId: "me", token: "test" }));
  });
  await page.routeWebSocket("**/parties/world-server/**", socket => {
    socket.send(JSON.stringify({
      type: "directory", selfId: "mine",
      guests: [{ id: "peer", name: "Jun", playerId: "jun", roomSlug: "arcade", avatarId: "snow-fox", color: "#387779", hatColor: "#97435a" }],
    }));
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Menu", exact: true }).click();
  await page.getByRole("button", { name: "Map", exact: true }).click();
  const card = page.getByRole("region", { name: "Room map" }).getByRole("button", { name: "Backroom Arcade" });
  await expect(card).toContainText("1 guest");
  await expect(card).toHaveAccessibleDescription(/1 guest/);
});

test.describe("touch map", () => {
  test.use({ hasTouch: true, viewport: { width: 320, height: 740 }, reducedMotion: "reduce" });
  test("fits a narrow screen, closes and accepts taps", async ({ page }) => {
    await page.goto("/");
    const menu = page.getByRole("button", { name: "Menu", exact: true });
    const map = page.getByRole("region", { name: "Room map" });
    for (const label of ["Close", "Backroom Arcade"]) {
      await menu.tap();
      await page.getByRole("button", { name: "Map", exact: true }).tap();
      await expect(map).toBeInViewport({ ratio: 1 });
      await expect(map.locator('[aria-current="location"]')).toBeInViewport({ ratio: 0.95 });
      expect(await map.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
      if (label === "Close") await page.screenshot({ path: "smoke-screenshots/room-map-phone.png" });
      await map.getByRole("button", { name: label }).tap();
      await expect(map).toBeHidden();
    }
    await expect(page.getByTestId("world-canvas")).toHaveAttribute("data-room-slug", "arcade", { timeout: 15_000 });
  });
});

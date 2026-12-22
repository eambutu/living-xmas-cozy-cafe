import { expect, test, type Locator } from "@playwright/test";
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

test("artwork alone keeps the automatic portal layout", () => {
  const rooms = ALL_ROOMS.map(room => ({ ...room, map: undefined }));
  const illustrated = rooms.map(room => ({ ...room, map: { Preview: () => null } }));
  const positions = (layout: ReturnType<typeof mapSlots>) =>
    layout.destinations.map(({ room, x, y }) => [room.slug, x, y]);
  expect(positions(mapSlots(illustrated))).toEqual(positions(mapSlots(rooms)));
});

test("the hearth keeps the center and colliding preferences use free places around it", () => {
  const tavern = ALL_ROOMS.find(room => room.slug === "tavern")!;
  for (let size = 1; size <= 16; size++) {
    const rooms = Array.from({ length: size - 1 }, (_, i) => ({
      ...tavern, slug: `neighbor-${i}`, map: i < 2 ? undefined : { x: 0.5, y: 0 },
    }));
    const { destinations, height } = mapSlots([...rooms, { ...tavern, map: { x: 0, y: 1 } }]);
    expect(destinations[0]).toMatchObject({ room: { slug: "tavern" }, x: 6, y: height / 2 });
    if (size === 6) expect(destinations.find(p => p.y === 2)?.room).toBe(rooms[2]);
    expect(new Set(destinations.map(p => p.room.slug)).size).toBe(size);
    for (const [i, point] of destinations.entries()) {
      for (const other of destinations.slice(i + 1)) {
        expect(Math.max(Math.abs(point.x - other.x), Math.abs(point.y - other.y))).toBeGreaterThanOrEqual(4);
      }
    }
  }
});

test("Town Square sits between the rink and court so neither trail runs through the other destination", () => {
  const { destinations } = mapSlots(ALL_ROOMS);
  const row = (slug: string) => destinations.find(({ room }) => room.slug === slug)!.y;
  const rink = row("skating-rink");
  const court = row("tennis");
  const square = row("town-square");
  expect(square).toBeGreaterThan(Math.min(rink, court));
  expect(square).toBeLessThan(Math.max(rink, court));
});

test("the fallback hub ignores portals to unavailable rooms", () => {
  const rooms = ["arcade", "basement", "town-square", "skating-rink"].map(slug =>
    ALL_ROOMS.find(room => room.slug === slug)!);
  const { destinations } = mapSlots(rooms);
  expect(destinations[0].room.slug).toBe("town-square");
});

async function expectRoomEmblems(map: Locator) {
  const emblems = {
    arcade: "Arcade joystick",
    basement: "Cloud console",
    beach: "Volleyball",
    "skating-rink": "Ice skate",
    tavern: "Hot cocoa",
    "town-square": "Snowman",
  };
  for (const [slug, emblem] of Object.entries(emblems)) {
    const room = ALL_ROOMS.find(room => room.slug === slug)!;
    const card = map.getByRole("button", { name: room.title, exact: true });
    const art = card.locator('[aria-hidden="true"][inert] > svg');
    await expect(art).toBeVisible();
    await expect(art.locator("title")).toHaveText(emblem);
  }
}

async function expectCenteredMap(map: Locator) {
  const chart = map.getByRole("navigation", { name: "Switch room" }).locator(":scope > div");
  const hub = chart.getByRole("button", { name: "The Hearth & Mug Tavern" });
  await expect(hub).toHaveAttribute("data-hub", "true");
  const bounds = (await chart.boundingBox())!;
  const center = (await hub.boundingBox())!;
  expect(Math.abs(center.x + center.width / 2 - bounds.x - bounds.width / 2)).toBeLessThan(1);
  expect(Math.abs(center.y + center.height / 2 - bounds.y - bounds.height / 2)).toBeLessThan(1);
  const boxes = await chart.getByRole("button").evaluateAll(cards => cards.map(card => card.getBoundingClientRect().toJSON()));
  for (const [i, box] of boxes.entries()) {
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
    for (const other of boxes.slice(i + 1)) {
      // The menu's focus outline extends 4px outside the button.
      const gap = Math.max(other.left - box.right, box.left - other.right, other.top - box.bottom, box.top - other.bottom);
      expect(gap).toBeGreaterThanOrEqual(4);
    }
  }
}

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
  await expectRoomEmblems(map);
  await expectCenteredMap(map);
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
  await expectCenteredMap(map);
  await page.keyboard.press("Escape");
  await expect(map).toBeHidden();
  await expect(menu).toBeFocused();
  await menu.press("Space");
  await page.getByRole("button", { name: "Map", exact: true }).press("Space");
  await expect(map.getByRole("button", { name: "Room list" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(destinations.getByRole("button").first()).toBeFocused();
  const tavern = destinations.getByRole("button", { name: "The Hearth & Mug Tavern" });
  await tavern.focus();
  await expect(map.locator("#map-description-tavern")).toBeVisible();
  await map.getByRole("button", { name: "Room list" }).click();
  await expect(page.getByRole("navigation", { name: "Switch room" }).getByRole("button", { name: arcade.title })).toBeFocused();
  await page.getByRole("button", { name: "Map", exact: true }).press("Space");
  await tavern.press("Space");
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
      if (label === "Close") {
        await expectRoomEmblems(map);
        await expectCenteredMap(map);
        await expect(map.getByRole("button", { name: "Indoor Tennis Court" })).toBeInViewport({ ratio: 1 });
        await page.screenshot({ path: "smoke-screenshots/room-map-phone.png" });
      }
      await map.getByRole("button", { name: label }).tap();
      await expect(map).toBeHidden();
    }
    await expect(page.getByTestId("world-canvas")).toHaveAttribute("data-room-slug", "arcade", { timeout: 15_000 });
  });
});

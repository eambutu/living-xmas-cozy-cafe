import { expect, test, type Page, type WebSocketRoute } from "@playwright/test";
import type { ClientMessage, PlayerState, Vec3 } from "../party/protocol";
import { beginHandoff, initialSettings, leaveOrder, transfer, traySlots } from "../party/servings";
import { RELOAD_SNAPSHOT_KEY } from "../src/core/reloadSnapshot";
import { haloOpacity, observeWorld, project } from "./world";

async function visit(page: Page, position: Vec3, connect: (socket: WebSocketRoute) => void = () => {}) {
  await observeWorld(page);
  await page.routeWebSocket("**/parties/cozy-room-server/**", connect);
  await page.route("**/api/state/**", (route) => route.fulfill({ json: { value: null } }));
  await page.addInitScript(({ key, position }) => {
    sessionStorage.setItem(key, JSON.stringify({
      roomSlug: "tavern", position, rotationY: 0, name: "Maple",
      color: "#387779", hatColor: "#97435a", avatarId: "honey-bear",
      heldItem: null, savedAt: Date.now(),
    }));
  }, { key: RELOAD_SNAPSHOT_KEY, position });
  await page.goto("/?style=2", { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.cafeCamera);
  return page.getByTestId("world-canvas").locator("canvas");
}

test("the machine starts empty, brews on E and hands over a hot drink", async ({ page }) => {
  const canvas = await visit(page, [0.65, 0, -5.02]);
  const machine = page.getByRole("button", { name: "Make drink" });
  await expect(machine).toHaveAttribute("aria-keyshortcuts", "E");
  await expect.poll(() => haloOpacity(page, "espresso-machine")).toBe(1);
  const mug = () => page.evaluate(() => !!window.cafeScene.getObjectByName("brewing-mug"));
  expect(await mug()).toBe(false);
  // Also catch static, instanced cups (the old scenery used torus handles).
  const cups = await page.evaluate(() => {
    const machine = window.cafeScene.getObjectByName("espresso-machine")!;
    return machine.children.filter((part) => "geometry" in part &&
      ["LatheGeometry", "TorusGeometry"].includes((part as import("three").Mesh).geometry.type)).length;
  });
  expect(cups).toBe(0);
  await page.screenshot({ path: "smoke-screenshots/machine-empty.png" });
  await page.keyboard.press("e");
  const menu = page.getByRole("dialog", { name: "Espresso machine" });
  await expect(menu.getByRole("button", { name: "Pastries" })).toHaveCount(0);
  await menu.getByRole("button", { name: "Hot Cocoa" }).click();
  await expect.poll(mug).toBe(true);
  await page.waitForFunction(() => window.cafeCamera.position.z < 5.7);
  await page.screenshot({ path: "smoke-screenshots/machine-brewing.png" });
  await expect(page.getByRole("button", { name: /^Sip Hot Cocoa/ })).toBeVisible();
  await expect.poll(mug).toBe(false);
  // The handoff pans from the pickup tray back to the guest. Project
  // after the camera pulls back, or the click can land on the bar.
  await page.waitForFunction(() => window.cafeCamera.position.z > 6.65);
  await canvas.click({ position: await project(page, [1.86, 2.1, -5.72]) });
  await expect(menu).toBeVisible();
});

test("the glass case opens on click and swings out to hand over a pastry", async ({ page }) => {
  const canvas = await visit(page, [5.01, 0, -2.15]);
  await expect(page.getByRole("button", { name: "Take pastry" })).toHaveAttribute("aria-keyshortcuts", "E");
  await expect.poll(() => haloOpacity(page, "pastry-cupboard")).toBe(1);
  await canvas.click({ position: await project(page, [6, 1.78, -3.24]) });
  const menu = page.getByRole("dialog", { name: "Pastry cupboard" });
  await expect(menu.getByRole("button", { name: "Matcha Scone" })).toBeVisible();
  await expect(menu.getByRole("button", { name: "Chestnut Mont Blanc" })).toBeVisible();
  await page.screenshot({ path: "smoke-screenshots/cupboard-menu.png" });
  await menu.getByRole("button", { name: "Butter Croissant" }).click();
  await page.waitForFunction(() => window.cafeScene.getObjectByName("cupboard-door")!.rotation.x < -0.7);
  await page.screenshot({ path: "smoke-screenshots/cupboard-open.png" });
  await expect(page.getByRole("button", { name: /^Eat Butter Croissant/ })).toBeVisible();
  await page.waitForFunction(() => window.cafeScene.getObjectByName("cupboard-door")!.rotation.x === 0);
});

for (const { name, position, verb, portion } of [
  { name: "Butter Croissant", position: [2.94, 0, 1.21], verb: "Eat", portion: "bites" },
  { name: "Hot Cocoa", position: [1.42, 0, 1.84], verb: "Sip", portion: "sips" },
] as const) {
  test("pick up, taste and set down " + name, async ({ page }) => {
    await visit(page, [...position]);
    const pickup = page.getByRole("button", { name: "Pick up " + name });
    await expect(pickup).toHaveAttribute("aria-keyshortcuts", "E");
    await page.keyboard.press("e");
    const action = page.getByRole("button", { name: new RegExp("^" + verb + " " + name) });
    await expect(action).toBeEnabled();
    await page.keyboard.press("f");
    await expect(action).toHaveAccessibleName(new RegExp("2 " + portion + " left"));
    await page.getByRole("button", { name: "Set down " + name }).click();
    await expect(action).toBeHidden();
    await pickup.click();
    await expect(action).toHaveAccessibleName(new RegExp("2 " + portion + " left"));
  });
}

test("only one guest gets a serving and stale clicks cannot claim a replacement", () => {
  const player: PlayerState = {
    id: "pip", heldItem: null, role: null, position: [1.42, 0, 1.84], rotationY: 0,
    name: "Pip", avatarId: "honey-bear", color: "#333333", hatColor: "#333333", joinedAt: 0,
  };
  const settings = initialSettings();
  expect(transfer({ type: "set_down", slot: "east-front" }, settings,
    { ...player, heldItem: "Old souvenir" })).toBeUndefined();
  const take = { type: "take_dish", slot: "east-left", id: "cocoa" } as const;
  expect(transfer(take, settings, { ...player, position: [-4, 0, -2] })).toBeUndefined();
  const first = transfer(take, settings, player)!;
  expect(first.heldItem).toBe("Hot Cocoa");
  expect(transfer(take, first.settings, player)).toBeUndefined();
  const placed = transfer({ type: "set_down", slot: take.slot }, first.settings,
    { ...player, heldItem: first.heldItem, portionsLeft: 1 })!;
  expect(placed.settings[take.slot]?.portionsLeft).toBe(1);
  expect(transfer(take, placed.settings, player)).toBeUndefined();
  const owner: PlayerState = { ...player, id: "june", order: {
    id: "ticket", source: "bar-counter", item: "Cinnamon Roll", phase: "ready",
  } };
  const collect = { type: "take_order", owner: owner.id, id: "ticket" } as const;
  expect(transfer(collect, settings, player, owner)).toBeUndefined();
  player.position = [3, 0, -5];
  expect(transfer(collect, settings, player, owner)?.heldItem).toBe("Cinnamon Roll");
  expect(transfer(collect, settings, player, { ...owner, order: null })).toBeUndefined();
});

test("a full tray replenishes its next free spot with a departing guest's ticket", () => {
  let settings = initialSettings();
  for (const id of [...traySlots, "last"]) {
    settings = leaveOrder(settings, { id, item: "Espresso", source: "bar-counter", phase: "ready" });
  }
  const guest: PlayerState = {
    id: "pip", heldItem: null, role: null, position: [3, 0, -5], rotationY: 0,
    name: "Pip", color: "#333333", hatColor: "#333333", joinedAt: 0,
  };
  const result = transfer({ type: "take_dish", slot: "tray", id: "tray" }, settings, guest)!;
  expect(result.settings.tray?.id).toBe("last");
  expect(result.settings["tray-left"]?.id).toBe("tray-left");
});

test("a pickup survives losing the connection before its confirmation", async ({ page }) => {
  const settings = initialSettings();
  let takes = 0;
  let confirmed = false;
  await visit(page, [1.42, 0, 1.84], (socket) => {
    socket.onMessage((raw) => {
      const message = JSON.parse(String(raw)) as ClientMessage;
      if (message.type === "join") {
        socket.send(JSON.stringify({
          type: "welcome", selfId: "maple", players: {}, roomState: {}, recentChat: [], settings,
        }));
      }
      if (message.type === "take_dish") {
        takes++;
        settings[message.slot] = null;
        beginHandoff(settings, "maple", message.transferId, "Hot Cocoa", 2);
        void socket.close();
      }
      if (message.type === "confirm_serving") confirmed = true;
    });
  });
  await page.getByRole("button", { name: "Pick up Hot Cocoa" }).click();
  await expect(page.getByRole("button", { name: "Sip Hot Cocoa, 2 sips left" })).toBeEnabled({ timeout: 20_000 });
  await expect.poll(() => confirmed).toBe(true);
  expect(takes).toBe(1);
});

test("a guest can leave an unconfirmed treat behind and travel offline", async ({ page }) => {
  let disconnected = false;
  await visit(page, [1.42, 0, 1.84], (socket) => {
    socket.onMessage((raw) => {
      const message = JSON.parse(String(raw)) as ClientMessage;
      if (message.type === "join" && !disconnected) {
        socket.send(JSON.stringify({
          type: "welcome", selfId: "maple", players: {}, roomState: {}, recentChat: [], settings: initialSettings(),
        }));
      }
      if (message.type === "take_dish") {
        disconnected = true;
        void socket.close();
      }
    });
  });
  await page.getByRole("button", { name: "Pick up Hot Cocoa" }).click();
  await page.getByRole("button", { name: "Leave treat behind" }).click();
  await expect(page.getByRole("button", { name: "Pick up Hot Cocoa" })).toHaveCount(0);
  await page.getByRole("button", { name: "Menu", exact: true }).click();
  await page.getByRole("navigation", { name: "Switch room" })
    .getByRole("button", { name: "Backroom Arcade" }).click();
  await expect(page.getByRole("heading", { name: "Backroom Arcade" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Sip Hot Cocoa/ })).toHaveCount(0);
});

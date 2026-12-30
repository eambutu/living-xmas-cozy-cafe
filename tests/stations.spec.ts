import { expect, test, type Page, type WebSocketRoute } from "@playwright/test";
import { ROOM_JOIN_TIMEOUT_MS, type ClientMessage, type Order, type PlayerState, type Vec3 } from "../party/protocol";
import {
  COUNTER_CLOSED_CODE,
  COUNTER_CLOSED_KEY,
  COUNTER_CLOSED_MESSAGE,
  beginHandoff,
  initialSettings,
  leaveOrder,
  prepTime,
  sharedCounter,
  transfer,
  traySlots,
} from "../party/servings";
import { RELOAD_SNAPSHOT_KEY } from "../src/core/features/presence/reloadSnapshot";
import { clickPoint, haloOpacity, observeWorld, project, pauseBeforeWalking, openRooms } from "./world";

type Move = Extract<ClientMessage, { type: "move" }>;

function recordMoves(moves: Move[], orders?: Order[]) {
  return (socket: WebSocketRoute) => {
    let player: PlayerState;
    socket.onMessage((raw) => {
      const message = JSON.parse(String(raw)) as ClientMessage;
      if (message.type === "move") moves.push(message);
      if (message.type === "join") {
        player = { ...message, id: "maple", joinedAt: 0, heldItem: null, role: null,
          position: message.position ?? [0, 0, 0], rotationY: message.rotationY ?? 0 };
        socket.send(JSON.stringify({
          type: "welcome", selfId: player.id, players: {}, roomState: {}, recentChat: [], settings: initialSettings(),
        }));
      }
      if (message.type !== "update_profile" || !message.order) return;
      const { order } = message;
      orders?.push(order);
      socket.send(JSON.stringify({ type: "player_updated", player: { ...player, order } }));
      if (order.direct) {
        setTimeout(() => socket.send(JSON.stringify({
          type: "player_updated", player: { ...player, heldItem: order.item, order: null },
        })), prepTime(order.item));
      }
    });
  };
}

async function visit(page: Page, position: Vec3, connect: (socket: WebSocketRoute) => void = () => {}, seatId?: string) {
  await observeWorld(page);
  await page.routeWebSocket("**/parties/cozy-room-server/**", connect);
  await page.route("**/api/state/**", (route) => route.fulfill({ json: { value: null } }));
  await page.addInitScript(({ key, position, seatId }) => {
    sessionStorage.setItem(key, JSON.stringify({
      roomSlug: "tavern", position, seatId, rotationY: 0, name: "Maple",
      color: "#387779", hatColor: "#97435a", avatarId: "honey-bear",
      heldItem: null, savedAt: Date.now(),
    }));
  }, { key: RELOAD_SNAPSHOT_KEY, position, seatId });
  await page.goto("/?style=2", { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.cafeCamera);
  return page.getByTestId("world-canvas").locator("canvas");
}

const machinePoint: Vec3 = [2.01, 2.1, -5.72];
const cupboardPoint: Vec3 = [6, 1.78, -3.24];

for (const { station, point, x, z, yaw, item, action } of [
  { station: "Espresso machine", point: machinePoint, x: 2.182, z: -5.01, yaw: 0.13, item: "Hot Cocoa", action: "Sip" },
  { station: "Pastry cupboard", point: cupboardPoint, x: 5.456, z: -1.9, yaw: 0, item: "Butter Croissant", action: "Eat" },
]) {
  test("walk from spawn and face the " + station + " before ordering", async ({ page }) => {
    await page.setViewportSize({ width: 960, height: 540 });
    const moves: Move[] = [];
    const orders: Order[] = [];
    const canvas = await visit(page, [0, 0, 0.65], recordMoves(moves, orders));
    const menu = page.getByRole("dialog", { name: station });
    await canvas.click({ position: await project(page, point) });
    await page.waitForFunction(() => window.cafeScene.getObjectByName("local-player")!.position.z < 0);
    await expect(menu).toBeHidden();
    await expect(menu).toBeVisible({ timeout: 20_000 });
    await expect.poll(() => moves.at(-1)?.seatId).toBeNull();
    const final = moves.at(-1)!;
    expect(moves.length).toBeGreaterThan(2);
    expect(final.position[0]).toBeCloseTo(x, 2);
    expect(final.position[2]).toBeCloseTo(z, 2);
    expect(Math.cos(final.rotationY - yaw)).toBeCloseTo(-1);
    await page.waitForFunction(({ x, z, yaw }) => {
      const guest = window.cafeScene.getObjectByName("local-player")!;
      return Math.hypot(guest.position.x - x, guest.position.z - z) < 0.01 &&
        Math.cos(guest.rotation.y - yaw) < -0.99;
    }, { x, z, yaw });
    await menu.getByRole("button", { name: item }).click();
    await expect.poll(() => orders[0]).toMatchObject({
      item, direct: true, source: "bar-counter", stationId: station.toLowerCase().replace(" ", "-"),
    });
    await expect(page.getByRole("button", { name: new RegExp("^" + action + " " + item) })).toBeVisible({ timeout: 10_000 });
    expect(moves.at(-1)).toEqual(final);
  });
}

test("leave a bar stool before walking to the cupboard", async ({ page }) => {
  await page.setViewportSize({ width: 960, height: 540 });
  const moves: Move[] = [];
  const seat = "bar-counter.stool-1";
  const canvas = await visit(page, [2.6, 0, -1.4], recordMoves(moves), seat);
  const stand = page.getByRole("button", { name: /Stand up/ });
  await expect(stand).toBeVisible();
  await canvas.click({ position: await project(page, cupboardPoint) });
  await expect(stand).toBeHidden();
  await expect(page.getByRole("dialog", { name: "Pastry cupboard" })).toBeVisible({ timeout: 20_000 });
  expect(moves[0].seatId).toBe(seat);
  expect(moves[1]).toMatchObject({ seatId: null, position: [2.6, 0, -1.4] });
  expect(moves.length).toBeGreaterThan(3);
});

for (const key of ["w", "Escape"]) {
  test(key + " cancels a walk to the machine", async ({ page }) => {
    await page.setViewportSize({ width: 960, height: 540 });
    const moves: Move[] = [];
    const canvas = await visit(page, [0, 0, 0.65], recordMoves(moves));
    await canvas.click({ position: await project(page, machinePoint) });
    await page.waitForFunction(() => window.cafeScene.getObjectByName("local-player")!.position.z < 0);
    await page.keyboard.press(key);
    await expect.poll(() => moves.at(-1)?.seatId).toBeNull();
    const stopped = moves.at(-1)!;
    expect(stopped.position[2]).toBeGreaterThan(-4);
    await page.evaluate(async () => {
      for (let i = 0; i < 8; i++) await new Promise(requestAnimationFrame);
    });
    expect(moves.at(-1)).toEqual(stopped);
    await expect(page.getByRole("dialog", { name: "Espresso machine" })).toBeHidden();
  });
}

test("the machine starts empty, brews on E and hands over a hot drink", async ({ page }) => {
  const canvas = await visit(page, [0.65, 0, -5.02], recordMoves([]));
  const machine = page.getByRole("button", { name: "Make drink" });
  await expect(machine).toHaveAttribute("aria-keyshortcuts", "E");
  await expect.poll(() => haloOpacity(page, "bar-counter.espresso-machine")).toBe(1);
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
  // Let the camera return from the brewing view before projecting the click.
  await page.waitForFunction(() => Math.abs(window.cafeCamera.rotation.y) < 0.01);
  await canvas.click({ position: await project(page, machinePoint) });
  await expect(menu).toBeVisible();
});

test("the selected pastry leaves through the back and rounds the glass into the guest's paw", async ({ page }) => {
  test.setTimeout(75_000);
  await page.clock.install();
  await visit(page, [5.01, 0, -2.15], socket => socket.close());
  await expect(page.getByRole("button", { name: "Take pastry" })).toHaveAttribute("aria-keyshortcuts", "E");
  await expect.poll(() => haloOpacity(page, "bar-counter.pastry-cupboard")).toBe(1);
  await clickPoint(page, cupboardPoint);
  const menu = page.getByRole("dialog", { name: "Pastry cupboard" });
  await expect(menu.getByRole("button", { name: "Matcha Scone" })).toBeVisible();
  await expect(menu.getByRole("button", { name: "Chestnut Mont Blanc" })).toBeVisible();
  await page.screenshot({ path: "smoke-screenshots/cupboard-menu.png" });
  // Step the offline prep timer and rendered path together, even on slow WebGL.
  await pauseBeforeWalking(page);
  await menu.getByRole("button", { name: "Butter Croissant" }).click();
  await expect(page.getByRole("button", { name: "Taking · Butter Croissant" })).toBeAttached();
  await page.mouse.move(1, 1);
  await page.clock.fastForward(32);
  const plate = () => page.evaluate(() => window.cafeScene.getObjectByName("pastry-pickup")!.position.toArray());
  expect(await plate()).toEqual([-0.78, 0.117, 0.11]);
  await page.clock.fastForward(380);
  expect((await plate())[1]).toBeGreaterThan(0.13);
  await page.clock.fastForward(500);
  const door = await page.evaluate(() => {
    const rear = window.cafeScene.getObjectByName("cupboard-door")!;
    return { z: rear.position.z, height: rear.scale.y };
  });
  expect(door.z).toBeLessThan(0);
  expect(door.height).toBeLessThan(0.1);
  expect((await plate())[2]).toBeLessThan(door.z - 0.22);
  await page.clock.fastForward(560);
  expect((await plate())[0]).toBeLessThan(-1.45);
  await page.screenshot({ path: "smoke-screenshots/cupboard-open.png" });
  await page.clock.fastForward(330);
  expect((await plate())[2]).toBeGreaterThan(0.8);
  await page.screenshot({ path: "smoke-screenshots/cupboard-offer.png" });
  await page.clock.fastForward(400);
  const [x, y, z] = await plate();
  expect(x).toBeCloseTo(-0.325);
  expect(y).toBeLessThan(0);
  expect(z).toBeCloseTo(1.28);
  await page.clock.fastForward(400);
  await expect(page.getByRole("button", { name: /^Eat Butter Croissant/ })).toBeVisible();
  await page.clock.fastForward(600);
  expect(await page.evaluate(() => window.cafeScene.getObjectByName("cupboard-door")!.scale.y)).toBe(1);
  expect(await page.evaluate(() => ({
    moving: window.cafeScene.getObjectsByProperty("name", "pastry-pickup").length,
    held: window.cafeScene.getObjectByName("local-player")!.getObjectsByProperty("name", "saucer").length,
  }))).toEqual({ moving: 0, held: 1 });
});

test("the second guest pour resumes as soon as the barista lifts the cup", async ({ page }) => {
  await page.clock.install();
  const guests: PlayerState[] = ["pip", "jun", "kit"].map((id, i) => ({
    id, name: id, color: "#387779", hatColor: "#97435a", heldItem: null, rotationY: 0, joinedAt: i,
    role: i ? null : "bartender", position: i ? [i, 0, -2] : [2.182, 0, -5.01],
    order: i ? { id, source: "bar-counter", item: "Espresso", phase: "preparing", direct: true } : null,
  }));
  let room!: WebSocketRoute;
  await visit(page, [3.43, 0, -4.99], socket => {
    room = socket;
    socket.onMessage(raw => {
      if (JSON.parse(String(raw)).type !== "join") return;
      socket.send(JSON.stringify({
        type: "welcome", selfId: "maple", players: Object.fromEntries(guests.map(g => [g.id, g])),
        roomState: {}, recentChat: [], settings: initialSettings(),
      }));
    });
  });
  const pours = () => page.evaluate(() => window.cafeScene.getObjectsByProperty("name", "brewing-mug")
    .filter(mug => mug.visible).length);
  await expect.poll(pours, { timeout: 15_000 }).toBe(2);
  await pauseBeforeWalking(page);
  const handoff = { baristaId: "pip", startedAt: await page.evaluate(() => Date.now()) };
  room.send(JSON.stringify({ type: "player_updated", player: { ...guests[0],
    order: { id: "staff", source: "bar-counter", item: "Hot Cocoa", phase: "preparing", handoff },
  } }));
  await expect.poll(pours).toBe(1);
  await page.clock.fastForward(1600);
  expect(await pours()).toBe(2);
  expect(await page.evaluate(() => !!window.cafeScene.getObjectByName("barista-handoff"))).toBe(true);
});

test("a pastry waits in the case until a full counter has a serving spot", async ({ page }) => {
  const guests: PlayerState[] = Array.from({ length: 7 }, (_, i) => ({
    id: "guest" + i, name: "Guest " + i, color: "#387779", hatColor: "#97435a",
    role: null, heldItem: null, position: [i, 0, 0], rotationY: 0, joinedAt: i,
    order: { id: "ticket" + i, source: "bar-counter", item: i < 6 ? "Espresso" : "Butter Croissant",
      phase: i < 6 ? "ready" : "preparing" },
  }));
  let room: WebSocketRoute;
  await visit(page, [3.43, 0, -4.99], socket => {
    socket.onMessage(raw => {
      if (JSON.parse(String(raw)).type !== "join") return;
      room = socket;
      socket.send(JSON.stringify({
        type: "welcome", selfId: "maple", players: Object.fromEntries(guests.map(g => [g.id, g])),
        roomState: {}, recentChat: [], settings: initialSettings(),
      }));
    });
  });
  await page.waitForFunction(() => !!window.cafeScene.getObjectByName("pickup:guest5:ticket5"));
  const display = () => page.evaluate(() => ({
    shutter: window.cafeScene.getObjectByName("cupboard-door")!.scale.y,
    moving: window.cafeScene.getObjectsByProperty("name", "pastry-pickup").length,
  }));
  expect(await display()).toEqual({ shutter: 1, moving: 0 });
  room!.send(JSON.stringify({ type: "player_updated", player: { ...guests[0], order: null } }));
  await page.waitForFunction(() => !!window.cafeScene.getObjectByName("pickup:guest6:ticket6"));
  await expect.poll(display).toEqual({ shutter: 0, moving: 1 });
});

test("simultaneous croissants use both shelves before taking staff-side stock", async ({ page }) => {
  await page.clock.install();
  let room: WebSocketRoute;
  await visit(page, [5.01, 0, -2.15], socket => {
    room = socket;
    recordMoves([])(socket);
  });
  await page.waitForFunction(() => !!window.cafeScene.getObjectByName("cupboard-door"));
  await pauseBeforeWalking(page);
  for (const id of ["jun", "pip", "ivy"]) {
    const player: PlayerState = {
      id, name: id, color: "#387779", hatColor: "#97435a", role: null,
      position: [5, 0, -2], rotationY: Math.PI, heldItem: null, joinedAt: 0,
      order: { id, source: "bar-counter", phase: "preparing", item: "Butter Croissant", direct: id === "jun" },
    };
    room!.send(JSON.stringify({ type: "player_updated", player }));
  }
  await expect.poll(() => page.evaluate(() =>
    window.cafeScene.getObjectsByProperty("name", "pastry-pickup").length)).toBe(3);
  await page.clock.fastForward(32);
  const plates = await page.evaluate(() =>
    window.cafeScene.getObjectsByProperty("name", "pastry-pickup").map(dish => dish.position.toArray()));
  expect(plates).toContainEqual([-0.78, 0.117, 0.11]);
  expect(plates).toContainEqual([0.78, 0.599, 0.11]);
  expect(plates.filter(([, , z]) => z < -0.46)).toHaveLength(1);
  // Jun leaves during the lift. Pip must not jump to Jun's vacated shelf.
  room!.send(JSON.stringify({ type: "player_left", id: "jun" }));
  await expect.poll(() => page.evaluate(() =>
    window.cafeScene.getObjectsByProperty("name", "pastry-pickup").length)).toBe(2);
  await page.clock.fastForward(350);
  const remaining = await page.evaluate(() =>
    window.cafeScene.getObjectsByProperty("name", "pastry-pickup").map(dish => dish.position.toArray()));
  expect(remaining.find(([, , z]) => z > -0.46)?.[0]).toBeCloseTo(0.78);
  expect(remaining.filter(([, , z]) => z < -0.46)).toHaveLength(1);
});

test.describe("touch counter service", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });
  test("a barista brews a guest ticket at the machine and carries it to the tray", async ({ page }) => {
    test.setTimeout(90_000);
    await page.clock.install();
    const order: Order = { source: "bar-counter", item: "Hot Cocoa", id: "cocoa", phase: "queued" };
    const guest: PlayerState = {
      id: "jun", name: "Jun", color: "#387779", hatColor: "#97435a", role: null,
      position: [3, 0, -2], rotationY: Math.PI, heldItem: null, joinedAt: 0, order,
    };
    let room!: WebSocketRoute;
    const actions: ClientMessage[] = [];
    const moves: Move[] = [];
    await visit(page, [3.43, 0, -4.99], socket => {
      room = socket;
      socket.onMessage(raw => {
        const msg = JSON.parse(String(raw)) as ClientMessage;
        if (msg.type === "join") {
          socket.send(JSON.stringify({
            type: "welcome", selfId: "maple", players: { jun: guest }, roomState: {},
            recentChat: [], settings: initialSettings(),
          }));
        }
        if (msg.type === "move") moves.push(msg);
        if (msg.type === "take_order" || (msg.type === "ns_event" && msg.event === "order_served")) actions.push(msg);
      });
    });
    const counts: number[] = [];
    await page.route("**/api/state/bar-counter/stats", route => {
      if (route.request().method() === "PUT") counts.push(route.request().postDataJSON().value.totalServed);
      return route.fulfill({ json: { value: { totalServed: counts.at(-1) ?? 0 } } });
    });
    await page.getByRole("button", { name: "Order", exact: true }).tap();
    const menu = page.getByRole("dialog", { name: "Winter menu" });
    await menu.getByRole("button", { name: "Work the counter" }).tap();
    await page.getByRole("button", { name: "1 order", exact: true }).tap();
    await expect(menu.getByRole("button", { name: "Serve", exact: true })).toHaveCount(0);
    await menu.getByRole("button", { name: "Use espresso machine" }).tap();
    const machine = page.getByRole("dialog", { name: "Espresso machine" });
    await expect(machine).toBeVisible({ timeout: 20_000 });
    await expect(machine).toContainText("Hot Cocoa");
    await expect(machine.getByRole("button", { name: "Matcha Latte" })).toBeEnabled();
    expect(actions).toHaveLength(0);
    expect(moves.at(-1)?.position[0]).toBeCloseTo(2.182, 2);
    expect(moves.at(-1)?.position[2]).toBeCloseTo(-5.01, 2);
    await pauseBeforeWalking(page);
    await machine.getByRole("button", { name: "Brew", exact: true }).tap();
    await expect.poll(() => actions).toMatchObject([{
      payload: { guestId: guest.id, orderId: order.id, item: order.item, stationId: "espresso-machine" },
    }]);
    const update = (ticket: Order) => room.send(JSON.stringify({
      type: "player_updated", player: { ...guest, order: ticket },
    }));
    const handoff = { baristaId: "maple", startedAt: await page.evaluate(() => Date.now()) };
    room.send(JSON.stringify({
      type: "player_updated", player: { ...guest, id: "maple", role: "bartender", order: null, snowball: "held" },
    }));
    update({ ...order, phase: "preparing", stationId: "espresso-machine", handoff });
    await expect(page.getByRole("button", { name: "Brewing · Hot Cocoa" })).toBeAttached();
    expect(counts).toEqual([]);
    room.send(JSON.stringify({ ...actions[0], senderId: "maple", timestamp: handoff.startedAt }));
    await expect.poll(() => counts).toEqual([1]);
    const pose = () => page.evaluate(() => {
      const cup = window.cafeScene.getObjectByName("barista-handoff")!;
      const actor = window.cafeScene.getObjectByName("local-player")!;
      const paw = actor.getObjectByName("right-paw")!;
      const saucer = cup.getWorldPosition(cup.position.clone());
      return {
        position: saucer.toArray(), distance: saucer.distanceTo(paw.getWorldPosition(paw.position.clone())),
        snowballPaw: actor.getObjectByName("held-snowball")?.parent?.name,
        pouring: cup.getObjectByName("espresso-stream")!.visible, facing: Math.cos(actor.rotation.y),
      };
    });
    await page.clock.fastForward(400);
    const pour = await pose();
    expect(pour.pouring).toBe(true);
    expect(pour.position[0]).toBeCloseTo(1.68, 1);
    expect(pour.position[2]).toBeLessThan(-5.7);
    await page.clock.fastForward(900);
    await page.clock.fastForward(780);
    await page.clock.fastForward(32);
    const carry = await pose();
    expect(carry.pouring).toBe(false);
    expect(carry.distance).toBeLessThan(0.13);
    expect(carry.snowballPaw).toBe("left-paw");
    expect(carry.facing).toBeGreaterThan(0);
    await page.screenshot({ path: "smoke-screenshots/barista-carry.png" });
    await page.clock.fastForward(700);
    const tray = await pose();
    expect(tray.position[0]).toBeCloseTo(2.99);
    expect(tray.position[1]).toBeCloseTo(1.298);
    expect(tray.position[2]).toBeCloseTo(-3.585);
    expect(await haloOpacity(page, "pickup:jun:cocoa")).toBe(0);
    await page.screenshot({ path: "smoke-screenshots/barista-tray.png" });
    update({ ...order, phase: "ready", stationId: "espresso-machine", handoff });
    await expect(page.getByRole("button", { name: "Make drink" })).toBeAttached();
    await page.clock.fastForward(32);
    expect(await page.evaluate(() =>
      window.cafeScene.getObjectByName("local-player")!.getObjectByName("held-snowball")?.parent?.name,
    )).toBe("right-paw");
    expect(await page.evaluate(() => ({
      moving: !!window.cafeScene.getObjectByName("barista-handoff"),
      plates: window.cafeScene.getObjectByName("pickup:jun:cocoa")!.getObjectsByProperty("name", "saucer").length,
    }))).toEqual({ moving: false, plates: 1 });
    // The machine still owns the shortcut, but the cup itself is tappable.
    const point = await project(page, [2.99, 1.49, -3.585]);
    await page.touchscreen.tap(point.x, point.y);
    await expect.poll(() => actions[1]).toMatchObject({ type: "take_order", owner: guest.id, id: order.id });
  });

  test("the top-shelf cake travels to the tray before collection", async ({ page }) => {
    await page.clock.install();
    await visit(page, [3.43, 0, -4.99], recordMoves([]));
    await page.getByRole("button", { name: "Order", exact: true }).tap();
    const menu = page.getByRole("dialog", { name: "Winter menu" });
    await menu.getByRole("button", { name: "Pastries" }).tap();
    await pauseBeforeWalking(page);
    await menu.getByRole("button", { name: "Strawberry Shortcake" }).tap();
    await expect(page.getByRole("button", { name: "Plating · Strawberry Shortcake" })).toBeAttached();
    await page.clock.fastForward(32);
    await page.clock.fastForward(800);
    const cake = () => page.evaluate(() => {
      const plate = window.cafeScene.getObjectByName("pastry-pickup")!;
      return plate.getWorldPosition(plate.position.clone()).toArray();
    });
    const [x, y, z] = await cake();
    expect(x).toBeCloseTo(4.676);
    expect(y).toBeGreaterThan(1.8);
    expect(z).toBeLessThan(-4.16);
    await page.clock.fastForward(1400);
    const [tx, ty, tz] = await cake();
    expect(tx).toBeCloseTo(2.99);
    expect(ty).toBeCloseTo(1.298);
    expect(tz).toBeCloseTo(-3.585);
    await page.clock.fastForward(400);
    await expect(page.getByRole("button", { name: "Pick up Strawberry Shortcake" })).toBeEnabled();
    expect(await page.evaluate(() => {
      const tray = window.cafeScene.getObjectByName("pickup:bar-counter")!;
      return { moving: !!window.cafeScene.getObjectByName("pastry-pickup"), plates: tray.getObjectsByProperty("name", "saucer").length };
    })).toEqual({ moving: false, plates: 1 });
  });
});

for (const { name, position, verb, portion, slot } of [
  { name: "Butter Croissant", position: [2.94, 0, 1.21], verb: "Eat", portion: "bites", slot: "east-right" },
  { name: "Hot Cocoa", position: [1.42, 0, 1.84], verb: "Sip", portion: "sips", slot: "east-left" },
] as const) {
  test("pick up, taste and set down " + name, async ({ page }) => {
    await page.setViewportSize({ width: 960, height: 540 });
    await visit(page, [...position]);
    const saucers = () => page.evaluate((slot) => {
      const count = (id: string) => window.cafeScene.getObjectByName(id)?.getObjectsByProperty("name", "saucer").length ?? 0;
      return { surface: count("setting:" + slot), coaster: count("setting:east-back"), held: count("local-player") };
    }, slot);
    await expect.poll(saucers, { timeout: 15_000 }).toEqual({ surface: 1, coaster: 0, held: 0 });
    const pickup = page.getByRole("button", { name: "Pick up " + name });
    await expect(pickup).toHaveAttribute("aria-keyshortcuts", "E");
    await page.keyboard.press("e");
    const action = page.getByRole("button", { name: new RegExp("^" + verb + " " + name) });
    await expect(action).toBeEnabled();
    await expect.poll(saucers).toEqual({ surface: 0, coaster: 0, held: 1 });
    await page.screenshot({ path: `smoke-screenshots/held-${slot}.png` });
    await page.keyboard.press("c");
    await expect(action).toHaveAccessibleName(new RegExp("2 " + portion + " left"));
    // Both aisle approaches are closer to the back coaster than the vacated setting.
    const setDown = page.getByRole("button", { name: "Set down " + name });
    await expect(setDown).toHaveAttribute("data-target", "setting:east-back");
    // The projected button can fade during the sip. Keyboard activation stays available.
    await setDown.press("Space");
    await expect(action).toBeHidden();
    await expect.poll(saucers).toEqual({ surface: 0, coaster: 1, held: 0 });
    await pickup.press("Space");
    await expect(action).toHaveAccessibleName(new RegExp("2 " + portion + " left"));
    await action.click();
    await expect(action).toBeEnabled();
    await expect.poll(saucers).toEqual({ surface: 0, coaster: 0, held: 1 });
    await action.click();
    await expect(action).toBeHidden();
    await expect.poll(saucers).toEqual({ surface: 0, coaster: 0, held: 0 });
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

test("only the on-duty barista serves an accepted ticket while the counter stays closed", async ({ page, context }) => {
  test.setTimeout(90_000);
  const viewport = { width: 560, height: 440 };
  const order: Order = { id: "accepted", source: "bar-counter", item: "Hot Cocoa", phase: "queued" };
  const maple: PlayerState = {
    id: "maple", name: "Maple", color: "#387779", hatColor: "#97435a", role: null,
    position: [3.43, 0, -4.99], rotationY: 0, heldItem: null, joinedAt: 0, order,
  };
  const jun = { ...maple, id: "jun", name: "Jun", role: "bartender", order: null };
  const actions: ClientMessage[] = [];
  const serve = { name: "Serve Hot Cocoa for Maple" };

  // Run one WebGL client at a time so SwiftShader does not starve a second live scene.
  async function connectAndClose(client: Page, self: PlayerState) {
    let closed = false;
    let room!: WebSocketRoute;
    await client.setViewportSize(viewport);
    await client.route("**/api/kill-switch", route => route.fulfill({ json: { disabled: closed ? [order.source] : [] } }));
    await visit(client, self.position, socket => {
      room = socket;
      socket.onMessage(raw => {
        const message = JSON.parse(String(raw)) as ClientMessage;
        if (message.type === "join") {
          socket.send(JSON.stringify({
            type: "welcome", selfId: self.id, players: { maple, jun },
            roomState: { "bar-counter": { bartender: { playerId: jun.id, playerName: jun.name } } },
            recentChat: [], settings: initialSettings(),
          }));
        } else if (message.type === "take_order") {
          expect(self.id).toBe(maple.id);
          expect(message).toMatchObject({ owner: maple.id, id: order.id });
          socket.send(JSON.stringify({
            type: "serving_changed", guestId: maple.id, collected: { owner: maple.id, id: order.id },
            heldItem: order.item, portionsLeft: 1, settings: initialSettings(),
          }));
        } else if (message.type === "ns_event" || message.type === "update_profile" || message.type === "ns_state_set") {
          actions.push(message);
        }
      });
    });
    await client.waitForFunction(() => !!window.cafeScene.getObjectByName("espresso-machine"));
    closed = true;
    const refresh = client.waitForResponse("**/api/kill-switch");
    await client.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await refresh;
    await client.waitForFunction(() => !window.cafeScene.getObjectByName("espresso-machine"));
    await client.keyboard.press("b");
    await expect(client.getByRole("dialog", { name: "Winter menu" })).toBeHidden();
    return room;
  }

  const barista = await context.newPage();
  try {
    const baristaRoom = await connectAndClose(barista, jun);
    await barista.getByRole("button", serve).click();
    await expect.poll(() => actions).toContainEqual({
      type: "ns_event", namespace: order.source, event: "order_served",
      payload: { guestId: maple.id, orderId: order.id, item: order.item },
    });
    for (const phase of ["preparing", "ready"]) {
      baristaRoom.send(JSON.stringify({ type: "player_updated", player: { ...maple, order: { ...order, phase } } }));
      await expect(barista.getByRole("button", serve)).toHaveCount(0);
    }
  } finally {
    await barista.close();
  }

  const guestRoom = await connectAndClose(page, maple);
  await expect(page.getByRole("button", serve)).toHaveCount(0);
  for (const phase of ["preparing", "ready"]) {
    guestRoom.send(JSON.stringify({ type: "player_updated", player: { ...maple, order: { ...order, phase } } }));
  }
  await page.getByRole("button", { name: "Pick up Hot Cocoa" }).click();
  await page.getByRole("button", { name: /^Sip Hot Cocoa/ }).click();
  await expect.poll(() => actions).toContainEqual(expect.objectContaining({ heldItem: null }));
  expect(actions).not.toContainEqual(expect.objectContaining({ order: expect.anything() }));
  expect(actions).not.toContainEqual(expect.objectContaining({ type: "ns_state_set", key: "bartender" }));
});

for (const direct of [true, false]) {
  test(direct ? "direct drinks wait for confirmation and ignore older preparation during a sip"
    : "a closed counter still honors an accepted pickup", async ({ page }) => {
    const order: Order = { id: "accepted", source: "bar-counter", item: "Hot Cocoa", phase: direct ? "preparing" : "queued", direct };
    const maple: PlayerState = {
      id: "maple", name: "Maple", color: "#387779", hatColor: "#97435a", role: null,
      position: [3.43, 0, -4.99], rotationY: 0, heldItem: null, joinedAt: 0,
    };
    const jun = { ...maple, id: "jun", name: "Jun", role: "bartender" };
    let room!: WebSocketRoute;
    let closed = false;
    const profiles: ClientMessage[] = [];
    await page.route("**/api/kill-switch", route => route.fulfill({ json: { disabled: closed ? [order.source] : [] } }));
    await visit(page, maple.position, socket => {
      room = socket;
      socket.onMessage(raw => {
        const message = JSON.parse(String(raw)) as ClientMessage;
        if (message.type === "join") {
          socket.send(JSON.stringify({
            type: "welcome", selfId: maple.id, players: { maple: { ...maple, order }, jun },
            roomState: { "bar-counter": { bartender: { playerId: jun.id, playerName: jun.name } } },
            recentChat: [], settings: initialSettings(),
          }));
        } else if (message.type === "take_order" && message.id === order.id) {
          socket.send(JSON.stringify({
            type: "serving_changed", guestId: maple.id, collected: { owner: maple.id, id: order.id },
            heldItem: order.item, portionsLeft: 1, settings: initialSettings(),
          }));
        } else if (message.type === "update_profile" || message.type === "ns_state_set") {
          profiles.push(message);
        }
      });
    });
    const sip = page.getByRole("button", { name: /^Sip Hot Cocoa/ });
    if (direct) {
      // Hold the server response beyond the offline preparation timer.
      await page.waitForTimeout(prepTime(order.item) + 500);
      await expect(sip).toHaveCount(0);
    }
    closed = true;
    const refresh = page.waitForResponse("**/api/kill-switch");
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await refresh;
    await page.waitForFunction(() => !window.cafeScene.getObjectByName("espresso-machine"));
    await page.keyboard.press("b");
    await expect(page.getByRole("dialog", { name: "Winter menu" })).toBeHidden();
    const update = (patch: Partial<PlayerState>) => room.send(JSON.stringify({
      type: "player_updated", player: { ...maple, ...patch },
    }));
    if (direct) {
      update({ heldItem: order.item, portionsLeft: 1 });
    } else {
      expect(profiles).not.toContainEqual(expect.objectContaining({ order: expect.anything() }));
      room.send(JSON.stringify({ type: "player_left", id: jun.id }));
      await expect.poll(() => profiles).toContainEqual(expect.objectContaining({ order: { ...order, phase: "preparing" } }));
      update({ order: { ...order, phase: "ready" } });
      await page.getByRole("button", { name: "Pick up Hot Cocoa" }).click();
    }
    await sip.click();
    if (direct) update({ order });
    await expect.poll(() => profiles).toContainEqual(expect.objectContaining({ heldItem: null }));
    await expect(sip).toHaveCount(0);
    await page.keyboard.press("b");
    await expect(page.getByRole("dialog", { name: "Winter menu" })).toBeHidden();
    expect(profiles).not.toContainEqual(expect.objectContaining({ order: null }));
    expect(profiles).not.toContainEqual(expect.objectContaining({ type: "ns_state_set", key: "bartender" }));
  });
}

test("late sip echoes cannot block a fresh pickup of the same drink", async ({ page }) => {
  const settings = initialSettings();
  const drink = { heldItem: "Hot Cocoa", portionsLeft: 1 };
  await visit(page, [1.42, 0, 1.84], (socket) => {
    let maple: PlayerState;
    socket.onMessage((raw) => {
      const message = JSON.parse(String(raw)) as ClientMessage;
      if (message.type === "join") {
        maple = {
          ...message, ...drink, id: "maple", joinedAt: 0, role: null,
          position: [1.42, 0, 1.84], rotationY: 0,
        };
        socket.send(JSON.stringify({
          type: "welcome", selfId: maple.id, players: { maple }, roomState: {}, recentChat: [], settings: {},
        }));
      } else if (message.type === "update_profile" && message.heldItem === null) {
        // Reveal the next dish only after the delayed self updates have arrived.
        for (const portionsLeft of [2, 1, 0]) {
          socket.send(JSON.stringify({ type: "player_updated", player: { ...maple, portionsLeft } }));
        }
        socket.send(JSON.stringify({ type: "serving_changed", guestId: "jun", settings }));
      } else if (message.type === "take_dish") {
        settings[message.slot] = null;
        socket.send(JSON.stringify({ type: "serving_changed", guestId: maple.id, settings, ...drink, portionsLeft: 2 }));
      }
    });
  });
  await page.getByRole("button", { name: "Sip Hot Cocoa, 1 sip left" }).click();
  const pickup = page.getByRole("button", { name: "Pick up Hot Cocoa" });
  await expect(pickup).toBeEnabled();
  await expect(page.getByRole("button", { name: /^Sip Hot Cocoa/ })).toHaveCount(0);
  await pickup.click();
  await expect(page.getByRole("button", { name: "Sip Hot Cocoa, 2 sips left" })).toBeEnabled();
});

test("reconnecting to a closed counter adopts the room ticket without replaying an unaccepted order", async ({ page }) => {
  let closed = false;
  let room!: WebSocketRoute;
  const requests: Order[] = [];
  const accepted: Order = { id: "accepted", source: "bar-counter", item: "Espresso", phase: "ready" };
  await page.route("**/api/kill-switch", route => route.fulfill({ json: { disabled: closed ? [accepted.source] : [] } }));
  await visit(page, [3.43, 0, -4.99], socket => {
    room = socket;
    socket.onMessage(raw => {
      const message = JSON.parse(String(raw)) as ClientMessage;
      if (message.type === "join") {
        const maple = { ...message, id: "maple", joinedAt: 0, order: closed ? accepted : null };
        const jun = { ...maple, id: "jun", name: "Jun", role: "bartender", order: null };
        socket.send(JSON.stringify({
          type: "welcome", selfId: maple.id, players: { maple, jun },
          roomState: { "bar-counter": { bartender: { playerId: jun.id, playerName: jun.name } } },
          recentChat: [], settings: initialSettings(),
        }));
      } else if (message.type === "update_profile" && message.order) {
        requests.push(message.order);
      }
    });
  });
  await page.keyboard.press("b");
  await page.getByRole("dialog", { name: "Winter menu" }).getByRole("button", { name: "Hot Cocoa" }).click();
  await expect.poll(() => requests).toMatchObject([{ item: "Hot Cocoa", phase: "queued" }]);
  closed = true;
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await page.waitForFunction(() => !window.cafeScene.getObjectByName("espresso-machine"));
  await room.close();
  await expect(page.getByRole("button", { name: "Pick up Espresso" })).toBeVisible({ timeout: 20_000 });
  expect(requests).toHaveLength(1);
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
          type: "welcome", selfId: "maple", roomState: {}, recentChat: [], settings,
          // The handoff is newer than this empty-handed self snapshot.
          players: takes ? { maple: { ...message, id: "maple", heldItem: null, joinedAt: 0 } } : {},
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
  await page.getByRole("button", { name: "Pick up Hot Cocoa" }).press("Space");
  await expect(page.getByRole("button", { name: "Sip Hot Cocoa, 2 sips left" })).toBeEnabled({ timeout: 20_000 });
  await expect.poll(() => confirmed).toBe(true);
  expect(takes).toBe(1);
});

test("a refused cancel restores the ticket and a stale ready pickup adopts the server's item", async ({ page }) => {
  await page.setViewportSize({ width: 960, height: 540 });
  const maple: PlayerState = {
    id: "maple", name: "Maple", color: "#387779", hatColor: "#97435a",
    position: [3.43, 0, -4.99], rotationY: 0, heldItem: null, role: null, joinedAt: 0,
  };
  const jun = { ...maple, id: "jun", name: "Jun", role: "bartender" };
  const ticket: Order = { id: "t1", source: "bar-counter", item: "Espresso", phase: "queued" };
  let room!: WebSocketRoute;
  await visit(page, maple.position, socket => {
    room = socket;
    socket.onMessage(raw => {
      const message = JSON.parse(String(raw)) as ClientMessage;
      if (message.type === "join") {
        socket.send(JSON.stringify({
          type: "welcome", selfId: maple.id, players: { jun, maple: { ...maple, order: ticket } },
          roomState: { "bar-counter": { bartender: { playerId: jun.id, playerName: jun.name } } },
          recentChat: [], settings: initialSettings(),
        }));
      } else if (message.type === "update_profile" && message.order === null) {
        // The barista started the order just before Cancel arrived.
        socket.send(JSON.stringify({ type: "player_updated", player: { ...maple, order: { ...ticket, phase: "preparing" } } }));
      } else if (message.type === "take_order") {
        socket.send(JSON.stringify({ type: "serving_denied" }));
        socket.send(JSON.stringify({ type: "player_updated", player: { ...maple, heldItem: "Matcha Latte", portionsLeft: 2 } }));
      }
    });
  });
  const menu = page.getByRole("dialog", { name: "Winter menu" });
  await page.keyboard.press("b");
  await menu.getByRole("button", { name: "Cancel" }).click();
  await expect(menu).toContainText("Preparing…");
  room.send(JSON.stringify({ type: "player_updated", player: { ...maple, order: { ...ticket, phase: "ready" } } }));
  await menu.getByRole("button", { name: "Pick up" }).click();
  await expect(page.getByRole("button", { name: "Sip Matcha Latte, 2 sips left" })).toBeEnabled();
  await page.keyboard.press("b");
  await expect(menu).toContainText("Finish your Matcha Latte");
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
  await page.getByRole("button", { name: "Pick up Hot Cocoa" }).press("Space");
  await page.getByRole("button", { name: "Leave treat behind" }).click();
  await expect(page.getByRole("button", { name: "Pick up Hot Cocoa" })).toHaveCount(0);
  await openRooms(page);
  await page.getByRole("navigation", { name: "Switch room" })
    .getByRole("button", { name: "Backroom Arcade" }).click();
  await expect(page.getByRole("heading", { name: "Backroom Arcade" })).toBeVisible({ timeout: ROOM_JOIN_TIMEOUT_MS });
  await expect(page.getByRole("button", { name: /^Sip Hot Cocoa/ })).toHaveCount(0);
});

test("ordering from a stale menu when the room closed the counter shows closed instead of preparing", async ({ page }) => {
  await page.setViewportSize({ width: 960, height: 540 });
  const maple: PlayerState = {
    id: "maple", name: "Maple", color: "#387779", hatColor: "#97435a",
    position: [3.43, 0, -4.99], rotationY: 0, heldItem: null, role: null, joinedAt: 0,
  };
  await page.route("**/api/kill-switch", (route) => route.fulfill({ json: { disabled: [] } }));
  await visit(page, maple.position, (socket) => {
    socket.onMessage((raw) => {
      const message = JSON.parse(String(raw)) as ClientMessage;
      if (message.type === "join") {
        socket.send(JSON.stringify({
          type: "welcome",
          selfId: maple.id,
          players: { maple },
          roomState: { [sharedCounter]: { bartender: null, [COUNTER_CLOSED_KEY]: false } },
          recentChat: [],
          settings: initialSettings(),
        }));
      } else if (message.type === "update_profile" && message.order) {
        socket.send(JSON.stringify({
          type: "ns_state_updated",
          namespace: sharedCounter,
          key: COUNTER_CLOSED_KEY,
          value: true,
          senderId: "server",
        }));
        socket.send(JSON.stringify({
          type: "error",
          code: COUNTER_CLOSED_CODE,
          message: COUNTER_CLOSED_MESSAGE,
        }));
        socket.send(JSON.stringify({
          type: "player_updated",
          player: maple,
        }));
      }
    });
  });

  const menu = page.getByRole("dialog", { name: "Winter menu" });
  await page.keyboard.press("b");
  await menu.getByRole("button", { name: "Hot Cocoa" }).click();

  await expect(page.getByRole("status")).toContainText(COUNTER_CLOSED_MESSAGE);
  await page.keyboard.press("b");
  await expect(menu).not.toContainText("Preparing…");
  await expect(menu).not.toContainText("With the barista");
  await expect(page.getByRole("button", { name: /^Sip Hot Cocoa/ })).toHaveCount(0);
});

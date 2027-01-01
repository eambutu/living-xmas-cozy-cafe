import { expect, test, type Page } from "@playwright/test";
import { unstable_dev } from "wrangler";
import { ALL_ROOMS } from "../src/generated-content";
import { seats, servingSpots } from "../src/content/rooms/tavern/layout";
import { RELOAD_SNAPSHOT_KEY } from "../src/core/features/presence/reloadSnapshot";
import { connectToParty, observeWorld, project } from "./world";

const tavern = ALL_ROOMS.find((room) => room.slug === "tavern")!;
const table = seats.find((seat) => seat.id === "east-right")!.lookTarget!;
test.use({ viewport: { width: 960, height: 540 } });

async function visit(page: Page, seatId: string | null = null, roomSlug = "tavern", avatarId = "honey-bear") {
  await observeWorld(page);
  await page.route("**/api/state/**", (route) => route.fulfill({ json: { value: null } }));
  await page.addInitScript(({ key, seatId, roomSlug, avatarId }) => {
    const peer = seatId === "east-left";
    sessionStorage.setItem(key, JSON.stringify({
      roomSlug, position: peer ? [0, 0, 0.65] : [4.25, 0, 0.85],
      seatId, rotationY: 0, name: peer ? "Jun" : "Maple",
      color: "#387779", hatColor: "#b33732", avatarId: peer ? "snow-fox" : avatarId,
      heldItem: null, savedAt: Date.now(),
    }));
  }, { key: RELOAD_SNAPSHOT_KEY, seatId, roomSlug, avatarId });
  await page.goto("/?style=2", { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.cafeCamera);
}

// Measure the rendered projection, independent of camera distance or FOV.
async function observeZoom(page: Page) {
  return page.evaluateHandle(() => {
    const scene = window.cafeScene;
    const initial = window.cafeCamera.projectionMatrix.elements[5];
    const samples: number[] = [];
    const render = scene.onAfterRender;
    scene.onAfterRender = function (...args) {
      render.apply(this, args);
      samples.push(window.cafeCamera.projectionMatrix.elements[5] / initial);
    };
    return samples;
  });
}

for (const [slug, id] of [["tavern", "east-right"], ["arcade", "bistro-1"], ["beach", "coral-lounger"]]) {
  test(`${slug} wheel zoom stays on the seated target at both limits`, async ({ page }) => {
    await page.routeWebSocket("**/parties/cozy-room-server/**", () => {});
    await visit(page, id, slug);
    await expect(page.getByRole("button", { name: /Stand up/ })).toBeVisible();
    const room = ALL_ROOMS.find((r) => r.slug === slug)!;
    const target = room.seats!.find((s) => s.id === id)!.lookTarget!;
    const eye = await page.evaluate(() => window.cafeCamera.position.toArray());
    const samples = await observeZoom(page);
    await page.mouse.move(45, 115);
    for (const scale of [1.4, 0.6]) {
      await page.mouse.wheel(0, scale > 1 ? -1600 : 1600);
      await page.waitForFunction(({ samples, scale }) => Math.abs(samples.at(-1)! - scale) < 0.0001, { samples, scale });
      const frames = await samples.evaluate((values) => values.splice(0));
      expect(frames.some((value) => Math.abs(value - 1) > 0.01 && Math.abs(value - 1) < 0.39)).toBe(true);
      expect(frames.every((value) => value >= 0.5999 && value <= 1.4001)).toBe(true);
      const center = await project(page, target);
      expect(center.x).toBeCloseTo(480);
      expect(center.y).toBeCloseTo(270);
      // No dolly through a wall, pendant or seat.
      const current = await page.evaluate(() => window.cafeCamera.position.toArray());
      current.forEach((value, i) => expect(value).toBeCloseTo(eye[i], 5));
      expect(current[0]).toBeGreaterThanOrEqual(room.bounds.minX);
      expect(current[0]).toBeLessThanOrEqual(room.bounds.maxX);
    }
  });
}

for (const id of ["coral-lounger", "lagoon-lounger"]) {
  test(`Seaside ${id} keeps the score cards and rally strip clear of the net`, async ({ page }) => {
    await page.routeWebSocket("**/parties/cozy-room-server/**", () => {});
    await visit(page, id, "beach");
    await expect(page.getByRole("button", { name: /Stand up/ })).toBeVisible();
    const boardEdge = await project(page, [0.19, 0.75, -5]);
    const farPost = await project(page, [0.9, 2.18, -3.5]);
    const nearPost = await project(page, [0.9, 2.18, 3.5]);
    expect(boardEdge.x).toBeGreaterThan(0);
    expect(boardEdge.x).toBeLessThan(Math.min(farPost.x, nearPost.x));
  });
}

for (const avatar of ["honey-bear", "kero-frog"]) {
  test(`first person matches the third-person eyes of ${avatar} without idle bob`, async ({ page }) => {
    await page.routeWebSocket("**/parties/cozy-room-server/**", () => {});
    await visit(page, null, "tavern", avatar);
    const eyes = await page.evaluate(() => {
      const player = window.cafeScene.getObjectByName("local-player")!;
      const mesh = player.getObjectByName("eyes")!.children[0] as import("three").Mesh;
      mesh.geometry.computeBoundingBox();
      return mesh.localToWorld(mesh.geometry.boundingBox!.getCenter(mesh.position.clone())).y;
    });
    await page.keyboard.press("f");
    await page.waitForFunction(() => !window.cafeScene.getObjectByName("local-player")!.visible);
    const height = await page.evaluate(() => window.cafeCamera.position.y);
    // Allow for breathing and glances in the third-person frame only.
    expect(Math.abs(height - eyes)).toBeLessThan(0.035);
    await page.keyboard.press("ArrowUp");
    await page.waitForFunction(() => window.cafeCamera.rotation.x > -0.1);
    expect(await page.evaluate(() => window.cafeCamera.position.y)).toBe(height);
  });
}

test("F toggles first person once per press, hides only self and leaves chat alone", async ({ page }) => {
  await page.routeWebSocket("**/parties/cozy-room-server/**", (socket) => {
    const jun = {
      id: "jun", name: "Jun", color: "#123456", hatColor: "#654321",
      position: [4, 0, 4], rotationY: 0, role: null, heldItem: null, joinedAt: 1,
    };
    socket.send(JSON.stringify({ type: "welcome", selfId: "me", players: { jun }, recentChat: [], roomState: {} }));
  });
  await visit(page);
  await page.waitForFunction(() => !!window.cafeScene.getObjectByName("jun"));
  const view = () => page.evaluate(() => {
    const { cafeScene, cafeCamera } = window;
    return {
      self: cafeScene.getObjectByName("local-player")?.visible,
      peer: cafeScene.getObjectByName("jun")?.visible,
      height: cafeCamera.position.y,
      lens: cafeCamera.projectionMatrix.elements[5],
    };
  });
  const initial = await view();
  expect(initial.self).toBe(true);
  const chat = page.getByLabel("Spatial chat", { exact: true });
  await chat.press("f");
  await expect(chat).toHaveValue("f");
  await chat.press("Escape");
  await page.keyboard.press("Control+f");
  await page.keyboard.press("Shift+F");
  expect(await view()).toEqual(initial);

  await page.keyboard.down("f");
  await page.keyboard.down("f");
  await page.keyboard.up("f");
  await expect.poll(view).toMatchObject({ self: false, peer: true, height: expect.closeTo(1.549, 3) });
  expect((await view()).lens).toBeLessThan(initial.lens);
  await expect(page.locator("[data-avatar-id]")).toHaveCount(1);
  const start = await page.evaluate(() => window.cafeCamera.position.z);
  // Maple faces +Z. Backing up moves toward -Z without reversing the view.
  await page.keyboard.down("s");
  await page.waitForFunction((z) => window.cafeCamera.position.z < z - 0.1, start);
  await page.keyboard.up("s");
  expect(await page.evaluate(() => Math.cos(window.cafeCamera.rotation.y))).toBeCloseTo(-1);
  await drag(page, 370, 135, 100, 0);
  await page.waitForFunction(() => Math.cos(window.cafeCamera.rotation.y) > -0.95);
  await page.keyboard.press("f");
  await expect.poll(view).toEqual(initial);
  await expect(page.locator("[data-avatar-id]")).toHaveCount(2);
});

test("the first-person switch follows F and returns to third person with Space", async ({ page }) => {
  await page.routeWebSocket("**/parties/cozy-room-server/**", () => {});
  await visit(page);
  const menu = page.getByRole("button", { name: "Menu", exact: true });
  const toggle = page.getByRole("switch", { name: "First-person view", exact: true });
  await page.keyboard.press("f");
  await menu.click();
  await expect(toggle).toBeChecked();
  await expect(toggle.locator("kbd")).toBeVisible();
  await expect(toggle.locator("kbd")).toHaveText("F");
  await toggle.press("Space");
  await expect(menu).toBeFocused();
  await expect.poll(() => page.evaluate(() => window.cafeScene.getObjectByName("local-player")?.visible)).toBe(true);
  await menu.click();
  await expect(toggle).not.toBeChecked();
});

test("the winter sky surrounds the player only in first person", async ({ page }) => {
  await page.routeWebSocket("**/parties/cozy-room-server/**", () => {});
  await visit(page, null, "town-square");
  const sky = () => page.evaluate(() => {
    const mesh = window.cafeScene.getObjectByName("winter-sky") as import("three").Mesh;
    return mesh?.geometry.type;
  });
  await expect.poll(sky).toBe("PlaneGeometry");
  await page.keyboard.press("f");
  await expect.poll(sky).toBe("SphereGeometry");
  await page.keyboard.press("f");
  await expect.poll(sky).toBe("PlaneGeometry");
});

test("comma and period turn in place in first person without stealing chat input", async ({ page }) => {
  await page.routeWebSocket("**/parties/cozy-room-server/**", () => {});
  await visit(page);
  const yaw = () => page.evaluate(() => window.cafeCamera.rotation.y);
  const position = () => page.evaluate(() => window.cafeCamera.position.toArray());
  await page.keyboard.press(",");
  expect(await yaw()).toBe(0);
  await page.keyboard.press("f");
  await expect.poll(yaw).toBeCloseTo(Math.PI);
  const start = await position();
  const chat = page.getByLabel("Spatial chat", { exact: true });
  await chat.press(".");
  await expect(chat).toHaveValue(".");
  await chat.press("Escape");
  await page.keyboard.press(",");
  await expect.poll(yaw).toBeCloseTo(Math.PI + Math.PI / 6);
  await page.keyboard.press(".");
  await expect.poll(yaw).toBeCloseTo(Math.PI);
  expect(await position()).toEqual(start);
  await page.mouse.move(370, 135);
  await page.mouse.down();
  await page.mouse.move(470, 135);
  await expect.poll(yaw).toBeGreaterThan(Math.PI);
  const dragged = await yaw();
  // French keyboards require Shift to produce a period.
  await page.evaluate(() => window.dispatchEvent(new KeyboardEvent("keydown", { key: ".", shiftKey: true })));
  await expect.poll(yaw).toBeCloseTo(dragged - Math.PI / 6);
  await page.mouse.move(370, 135);
  await page.mouse.up();
  await expect.poll(yaw).toBeCloseTo(Math.PI - Math.PI / 6);
  await page.keyboard.press("f");
  await expect.poll(yaw).toBeCloseTo(0);
  await expect(page.getByRole("button", { name: /Turn head/ })).toHaveCount(0);
});

test("arrow keys steer first-person yaw and pitch without walking, while keeping WASD and third-person walking", async ({ page }) => {
  await page.routeWebSocket("**/parties/cozy-room-server/**", () => {});
  await visit(page);
  const rotation = () => page.evaluate(() => ({
    yaw: window.cafeCamera.rotation.y,
    pitch: window.cafeCamera.rotation.x,
  }));
  const playerPos = () => page.evaluate(() => window.cafeScene.getObjectByName("local-player")!.position.toArray());

  // In third person, arrow keys still walk.
  const thirdPersonStart = await playerPos();
  await page.keyboard.down("ArrowUp");
  await page.waitForFunction((z) => window.cafeScene.getObjectByName("local-player")!.position.z < z - 0.1, thirdPersonStart[2]);
  await page.keyboard.up("ArrowUp");
  await page.waitForTimeout(120);

  // Enter first person; arrow keys now steer camera angle without moving the player.
  await page.keyboard.press("f");
  await expect.poll(() => page.evaluate(() => window.cafeCamera.position.y)).toBeCloseTo(1.549, 3);
  const startPos = await playerPos();
  const initial = await rotation();

  // Quick taps nudge yaw left/right and pitch up/down without walking.
  await page.keyboard.press("ArrowLeft");
  await expect.poll(() => rotation().then((r) => r.yaw)).toBeGreaterThan(initial.yaw + 0.08);
  const afterLeftTap = (await rotation()).yaw;
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => rotation().then((r) => r.yaw)).toBeLessThan(afterLeftTap - 0.08);
  await page.keyboard.press("ArrowUp");
  await expect.poll(() => rotation().then((r) => r.pitch)).toBeGreaterThan(initial.pitch + 0.04);
  const afterUpTap = (await rotation()).pitch;
  await page.keyboard.press("ArrowDown");
  await expect.poll(() => rotation().then((r) => r.pitch)).toBeLessThan(afterUpTap - 0.04);
  expect(await playerPos()).toEqual(startPos);

  // Holding ArrowUp and ArrowDown smoothly pitches and clamps within first-person limits.
  await page.keyboard.down("ArrowUp");
  await expect.poll(() => rotation().then((r) => r.pitch), { timeout: 5_000 }).toBeGreaterThan(0.95);
  await page.keyboard.up("ArrowUp");
  expect((await rotation()).pitch).toBeLessThanOrEqual(1.02);

  await page.keyboard.down("ArrowDown");
  await expect.poll(() => rotation().then((r) => r.pitch), { timeout: 5_000 }).toBeLessThan(-1.2);
  await page.keyboard.up("ArrowDown");
  expect((await rotation()).pitch).toBeGreaterThanOrEqual(-1.3);
  expect(await playerPos()).toEqual(startPos);

  // Chat input and open menus keep arrow keys to themselves.
  const beforeChat = await rotation();
  const chat = page.getByLabel("Spatial chat", { exact: true });
  await chat.click();
  await chat.type("hi");
  await chat.press("ArrowLeft");
  await chat.press("ArrowRight");
  await chat.press("Escape");
  expect((await rotation()).yaw).toBeCloseTo(beforeChat.yaw, 4);

  await page.getByRole("button", { name: "Menu", exact: true }).click();
  await expect(page.getByRole("region", { name: "Cafe menu" })).toBeVisible();
  await page.keyboard.down("ArrowLeft");
  await page.waitForTimeout(120);
  await page.keyboard.up("ArrowLeft");
  expect((await rotation()).yaw).toBeCloseTo(beforeChat.yaw, 4);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("region", { name: "Cafe menu" })).toBeHidden();

  // Two-handed keyboard play: steer with ArrowLeft and walk forward with W along the new heading.
  await page.keyboard.down("ArrowLeft");
  await expect.poll(() => rotation().then((r) => r.yaw), { timeout: 5_000 }).toBeGreaterThan(beforeChat.yaw + 0.7);
  await page.keyboard.up("ArrowLeft");
  const turnedYaw = (await rotation()).yaw;
  const beforeWalk = await playerPos();
  await page.keyboard.down("w");
  await page.waitForFunction(
    ([x, , z]) => {
      const p = window.cafeScene.getObjectByName("local-player")!.position;
      return Math.hypot(p.x - x, p.z - z) > 0.25;
    },
    beforeWalk,
  );
  await page.keyboard.up("w");
  const afterWalk = await playerPos();
  const moveDx = afterWalk[0] - beforeWalk[0];
  const moveDz = afterWalk[2] - beforeWalk[2];
  // Forward in camera space points along (-sin(yaw), -cos(yaw)).
  const forwardDot = moveDx * -Math.sin(turnedYaw) + moveDz * -Math.cos(turnedYaw);
  expect(forwardDot).toBeGreaterThan(0.2);

  // Exiting first person restores third-person arrow-key walking.
  await page.keyboard.press("f");
  await expect.poll(() => rotation().then((r) => r.yaw)).toBeCloseTo(0);
  const afterExit = await playerPos();
  await page.keyboard.down("ArrowDown");
  await page.waitForFunction((z) => window.cafeScene.getObjectByName("local-player")!.position.z > z + 0.1, afterExit[2]);
  await page.keyboard.up("ArrowDown");
});

test("arrow keys look around while seated in first person without standing up", async ({ page }) => {
  await page.routeWebSocket("**/parties/cozy-room-server/**", () => {});
  await visit(page, "east-right");
  const stand = page.getByRole("button", { name: /Stand up/ });
  await expect(stand).toBeVisible();
  await page.keyboard.press("f");
  const rotation = () => page.evaluate(() => ({
    yaw: window.cafeCamera.rotation.y,
    pitch: window.cafeCamera.rotation.x,
  }));
  await expect.poll(() => rotation().then((r) => r.pitch)).toBeCloseTo(-0.36, 2);
  const initial = await rotation();

  await page.keyboard.down("ArrowLeft");
  await page.keyboard.down("ArrowUp");
  await expect.poll(() => rotation().then((r) => r.yaw)).toBeGreaterThan(initial.yaw + 0.2);
  await expect.poll(() => rotation().then((r) => r.pitch)).toBeGreaterThan(initial.pitch + 0.15);
  await page.keyboard.up("ArrowUp");
  await expect(stand).toBeVisible();

  // Standing up with W while still holding ArrowLeft keeps turning the camera.
  const yawBeforeStand = (await rotation()).yaw;
  await page.keyboard.press("w");
  await expect(stand).toBeHidden();
  await expect.poll(() => rotation().then((r) => r.yaw)).toBeGreaterThan(yawBeforeStand + 0.2);
  await page.keyboard.up("ArrowLeft");
});

test("a trackpad pinch and drag recenter together on empty scenery", async ({ page }) => {
  await page.routeWebSocket("**/parties/cozy-room-server/**", () => {});
  await visit(page, "bistro-1", "arcade");
  const samples = await observeZoom(page);
  const canvas = page.getByTestId("world-canvas").locator("canvas");
  const prevented = await canvas.evaluate((el) => !el.dispatchEvent(new WheelEvent("wheel", {
    deltaY: 12, ctrlKey: true, bubbles: true, cancelable: true,
  })));
  expect(prevented).toBe(true);
  await page.waitForFunction((values) => values.at(-1)! < 0.9, samples);
  await drag(page, 380, 400, 100, 0);
  await page.waitForFunction(() => window.cafeCamera.rotation.y > 0.08);
  await page.mouse.dblclick(440, 400);
  await page.waitForFunction((values) => values.at(-1) === 1 && Math.abs(window.cafeCamera.rotation.y) < 0.001, samples);
});

test("court zoom can widen the shot without cropping high sets", async ({ page }) => {
  await page.routeWebSocket("**/parties/cozy-room-server/**", () => {});
  await visit(page, null, "beach");
  const samples = await observeZoom(page);
  await page.keyboard.press("-");
  await page.waitForFunction((values) => values.at(-1)! < 0.9, samples);
  await page.mouse.move(45, 115);
  await page.mouse.wheel(0, -1600);
  await page.waitForFunction((values) => values.at(-1) === 1, samples);
  expect(await samples.evaluate((values) => Math.max(...values))).toBeLessThanOrEqual(1);
});

test("standing up eases zoom back to neutral and walking accepts clamped zoom", async ({ page }) => {
  test.setTimeout(90_000);
  await page.routeWebSocket("**/parties/cozy-room-server/**", () => {});
  await visit(page, "east-right");
  const samples = await observeZoom(page);
  // A projected action can move under the pointer as the lens changes.
  const [x, y, z] = servingSpots["east-right"];
  const pastry = await project(page, [x, y + 0.1, z]);
  await page.mouse.move(pastry.x, pastry.y);
  await page.getByRole("button", { name: /Pick up Butter Croissant/ }).hover();
  await page.mouse.wheel(0, -100);
  await page.waitForFunction((values) => values.at(-1)! > 1.119, samples);
  await page.keyboard.press("=");
  await page.waitForFunction((values) => values.at(-1)! > 1.25, samples);
  await samples.evaluate((values) => values.splice(0));
  const canvas = page.getByTestId("world-canvas").locator("canvas");
  const gesture = (type: string, scale: number) => canvas.evaluate((el, { type, scale }) =>
    !el.dispatchEvent(Object.assign(new Event(type, { bubbles: true, cancelable: true }), { scale })),
  { type, scale });
  expect(await gesture("gesturestart", 1)).toBe(true);
  await page.getByRole("button", { name: /Stand up/ }).click();
  await page.waitForFunction((values) => values.at(-1) === 1, samples);
  expect(await gesture("gesturechange", 1.2)).toBe(false);
  expect(await samples.evaluate((values) => values.splice(0).some((v) => v > 1.01 && v < 1.11))).toBe(true);
  await page.mouse.move(45, 115);
  await page.mouse.wheel(0, 600);
  await page.waitForFunction((values) => values.at(-1) === 0.6, samples);
  const prevented = await canvas.evaluate((el) => !el.dispatchEvent(new WheelEvent("wheel", {
    deltaY: -12, ctrlKey: true, bubbles: true, cancelable: true,
  })));
  expect(prevented).toBe(true);
  await page.waitForFunction((values) => Math.abs(values.at(-1)! - 0.672) < 0.001, samples);
  await page.keyboard.down("s");
  await page.mouse.wheel(0, -1600);
  await page.waitForFunction((values) => values.at(-1) === 1.4, samples);
  await page.keyboard.up("s");
  await page.keyboard.press("-");
  await page.waitForFunction((values) => Math.abs(values.at(-1)! - 1.25) < 0.001, samples);
  expect(await samples.evaluate((values) => values.every((v) => v >= 0.5999 && v <= 1.4001))).toBe(true);
});

test("scrolling the menu and chat or typing shortcuts leaves the seated camera alone", async ({ page }) => {
  await page.routeWebSocket("**/parties/cozy-room-server/**", (socket) => socket.onMessage((raw) => {
    if (JSON.parse(String(raw)).type !== "join") return;
    const recentChat = Array.from({ length: 12 }, (_, i) => ({
      id: String(i), senderId: "jun", senderName: "Jun", text: "Meet at the east table",
      position: table, timestamp: Date.now(),
    }));
    socket.send(JSON.stringify({ type: "welcome", selfId: "me", players: {}, recentChat, roomState: {} }));
  }));
  await visit(page, "east-right");
  const samples = await observeZoom(page);
  await page.getByRole("button", { name: "Menu", exact: true }).click();
  const menu = page.getByRole("region", { name: "Cafe menu" });
  await menu.locator("summary").filter({ hasText: "Help & controls" }).click();
  await menu.hover();
  await page.mouse.wheel(0, 350);
  await expect.poll(() => menu.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  await page.keyboard.press("=");
  await page.keyboard.press("Escape");
  const chat = page.getByLabel("Spatial chat", { exact: true });
  await chat.click();
  await chat.press("-");
  await expect(chat).toHaveValue("-");
  const history = page.getByRole("log", { name: "Nearby spatial chat" });
  await history.hover();
  const bottom = await history.evaluate((el) => el.scrollTop);
  await page.mouse.wheel(0, -350);
  await expect.poll(() => history.evaluate((el) => el.scrollTop)).toBeLessThan(bottom);
  expect(await samples.evaluate((values) => values.length > 0 && values.every((v) => v === 1))).toBe(true);
});

async function drag(page: Page, x: number, y: number, dx: number, dy: number, button: "left" | "right" = "left") {
  await page.mouse.move(x, y);
  await page.mouse.down({ button });
  await page.mouse.move(x + dx, y + dy);
  await page.mouse.up({ button });
}

test("sit and stand ease the table into and out of frame, and both guests see the same glance", async ({ page, context }) => {
  test.setTimeout(180_000);
  const worker = await unstable_dev("party/room.ts", {
    port: 0, persist: false, logLevel: "error",
    experimental: { disableExperimentalWarning: true, disableDevRegistry: true },
  });
  const errors: string[] = [];
  try {
    const peer = await context.newPage();
    await peer.setViewportSize({ width: 480, height: 270 });
    for (const guest of [peer, page]) {
      guest.on("pageerror", (error) => errors.push(error.message));
      guest.on("console", (msg) => { if (msg.type() === "error") errors.push(msg.text()); });
      await connectToParty(guest, worker.port);
      await visit(guest, guest === peer ? "east-left" : null);
    }
    await expect(page.getByTestId("guest-count")).toHaveText("2 guests");
    const walking = await page.evaluate(() => window.cafeCamera.position.toArray());
    const samples = await page.evaluateHandle((point) => {
      const frames: { error: number; yaw: number; pitch: number; eye: number }[] = [];
      const scene = window.cafeScene;
      const render = scene.onAfterRender;
      scene.onAfterRender = function (...args) {
        render.apply(this, args);
        const camera = window.cafeCamera;
        const head = scene.getObjectByName("local-player")!.getObjectByName("head")!;
        const projected = camera.position.clone().set(...point).project(camera);
        frames.push({
          error: Math.hypot(projected.x, projected.y), eye: camera.position.x,
          yaw: head.rotation.y, pitch: head.rotation.x,
        });
      };
      return frames;
    }, table);
    await page.locator('[data-target="seat:east-right"]').press("Space");
    await page.waitForFunction((frames) => (frames.at(-1)?.error ?? 1) < 0.003, samples);
    expect(await samples.evaluate((frames) => frames.splice(0).some((f) => f.error > 0.02 && f.error < 0.2))).toBe(true);
    await page.mouse.move(40, 160);
    await page.screenshot({ path: "smoke-screenshots/table-centered.png" });

    await drag(page, 675, 290, -176, 38);
    await page.waitForFunction((frames) => (frames.at(-1)?.yaw ?? 0) > 0.68, samples);
    await peer.waitForFunction(() => {
      const scene = window.cafeScene;
      const local = scene.getObjectByName("local-player")!.getObjectByName("head");
      return scene.getObjectsByProperty("name", "head").some((head) => head !== local && head.rotation.y > 0.68);
    });
    await page.screenshot({ path: "smoke-screenshots/table-glance.png" });
    await drag(page, 680, 390, -560, -340, "right");
    await page.waitForFunction((frames) => (frames.at(-1)?.pitch ?? 0) > 0.25, samples);
    const glance = await samples.evaluate((frames) => frames.splice(0));
    expect(glance.some((f) => f.yaw > 0.15 && f.yaw < 0.67)).toBe(true);
    expect(glance.every((f) => f.eye >= tavern.bounds.minX - 0.001 && f.eye <= tavern.bounds.maxX + 0.001 &&
      Math.abs(f.yaw) <= 40 * Math.PI / 180 &&
      Math.abs(f.pitch) <= Math.PI / 12)).toBe(true);
    await page.getByRole("button", { name: /Stand up/ }).click();
    await page.waitForFunction(([x, y, z]) => {
      const eye = window.cafeCamera.position;
      return Math.hypot(eye.x - x, eye.y - y, eye.z - z) < 0.02;
    }, walking);
    expect(await samples.evaluate((frames) => frames.some((f) => f.yaw > 0.05 && f.yaw < 0.6))).toBe(true);
    expect(errors).toEqual([]);
  } finally {
    await worker.stop();
  }
});

test("the reading sofa keeps chat above the seated guest in frame", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.routeWebSocket("**/parties/cozy-room-server/**", () => {});
  await visit(page, "reading-center");
  await expect(page.getByRole("button", { name: /Stand up/ })).toBeVisible();
  const nameplate = page.locator('[data-avatar-id="honey-bear"]');
  await expect(nameplate).toBeInViewport({ ratio: 1 });
  expect((await nameplate.boundingBox())!.y).toBeGreaterThan(65);
  const center = await project(page, seats.find((seat) => seat.id === "reading-center")!.lookTarget!);
  expect(center.x).toBeCloseTo(640);
  expect(center.y).toBeCloseTo(360);
});

test("a six-pixel excursion consumes the prop click, double click restores framing and a five-pixel click sits", async ({ page }) => {
  await page.routeWebSocket("**/parties/cozy-room-server/**", () => {});
  await visit(page);
  const stand = page.getByRole("button", { name: /Stand up/ });
  const label = page.locator('[data-target="seat:east-right"]');
  const { x, y } = await project(page, [4.33, 1.416, 1.65]);
  await page.mouse.move(x, y);
  await label.hover();
  const box = (await label.boundingBox())!;
  await drag(page, box.x + box.width / 2, box.y + box.height / 2, 8, 0);
  await expect(stand).toBeHidden();
  for (const dismissMenu of [true, false]) {
    if (dismissMenu) await page.getByRole("button", { name: "Menu", exact: true }).click();
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 6, y);
    await page.mouse.move(x, y);
    await page.mouse.up();
    await expect(page.locator("#cafe-menu")).toBeHidden();
    await expect(stand).toBeHidden();
  }
  await drag(page, x, y, 180, 0);
  await page.waitForFunction(() => window.cafeCamera.rotation.y > 0.13);
  await expect(stand).toBeHidden();
  // Open floor now walks; the back wall still recenters without moving.
  const wall = await project(page, [-4, 3, -6.6]);
  await page.mouse.dblclick(wall.x, wall.y);
  await page.waitForFunction(() => Math.abs(window.cafeCamera.rotation.y) < 0.001);
  await drag(page, x, y, 5, 0);
  await expect(stand).toBeVisible();
});

test.describe("touch", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });
  test("the cafe menu toggles first person at seated eye level and restores the table", async ({ page, context }) => {
    await page.routeWebSocket("**/parties/cozy-room-server/**", () => {});
    await visit(page, "east-right");
    const menu = page.getByRole("button", { name: "Menu", exact: true });
    const toggle = page.getByRole("switch", { name: "First-person view", exact: true });
    const eye = () => page.evaluate(() => window.cafeCamera.position.toArray());
    const initial = await eye();
    const seat = seats.find((s) => s.id === "east-right")!;
    await menu.tap();
    await expect(toggle).not.toBeChecked();
    await expect(toggle).toHaveAttribute("aria-keyshortcuts", "F");
    await expect(toggle.locator("kbd")).toBeHidden();
    expect((await toggle.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await toggle.tap();
    await expect(toggle).toBeHidden();
    await expect.poll(eye).toEqual([seat.x, expect.closeTo(seat.height + 1.221, 3), seat.z]);
    const yaw = () => page.evaluate(() => window.cafeCamera.rotation.y);
    const pitch = () => page.evaluate(() => window.cafeCamera.rotation.x);
    const facing = await yaw();
    const neutralPitch = await pitch();
    const right = page.getByRole("button", { name: "Turn head right" });
    expect((await right.boundingBox())!.width).toBeGreaterThanOrEqual(44);
    await right.tap();
    await expect.poll(yaw).toBeCloseTo(facing - Math.PI / 6);
    // One-finger touch drag steers pitch up/down alongside the side-arrow buttons.
    const session = await context.newCDPSession(page);
    await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 195, y: 420 }] });
    await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: 195, y: 540 }] });
    await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await expect.poll(pitch).toBeGreaterThan(neutralPitch + 0.15);
    await page.setViewportSize({ width: 720, height: 320 });
    await page.getByRole("button", { name: "Turn head left" }).tap();
    await expect.poll(yaw).toBeCloseTo(facing);
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await eye()).toEqual([seat.x, expect.closeTo(seat.height + 1.221, 3), seat.z]);
    await expect(page.getByRole("button", { name: /Stand up/ })).toBeVisible();
    await menu.tap();
    await expect(toggle).toBeChecked();
    await toggle.tap();
    await expect.poll(eye).toEqual(initial);
  });

  test("two canvas touches zoom at the table without turning or using the walk stick", async ({ page, context }) => {
    test.setTimeout(90_000);
    await page.routeWebSocket("**/parties/cozy-room-server/**", () => {});
    await visit(page, "east-right");
    const samples = await observeZoom(page);
    const session = await context.newCDPSession(page);
    const surface = page.getByTestId("world-canvas").locator(":scope > div").first();
    await expect(surface).toHaveCSS("touch-action", "none");
    const pair = (radius: number) => [{ x: 195 - radius, y: 510 }, { x: 195 + radius, y: 510 }];
    await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: pair(90) });
    await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: pair(117) });
    await page.waitForFunction((values) => Math.abs(values.at(-1)! - 1.3) < 0.002, samples);
    await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: pair(63) });
    await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await page.waitForFunction((values) => Math.abs(values.at(-1)! - 0.7) < 0.002, samples);
    const center = await project(page, table);
    expect(center.x).toBeCloseTo(195);
    expect(center.y).toBeCloseTo(422);
    await expect(page.getByRole("button", { name: /Stand up/ })).toBeVisible();

    // Move the first finger before adding the second. A 10% spread from
    // the new positions must not include the earlier one-finger travel.
    await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [pair(30)[0]] });
    await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [pair(100)[0]] });
    await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: pair(100) });
    await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: pair(110) });
    await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await page.waitForFunction((values) => Math.abs(values.at(-1)! - 0.77) < 0.001, samples);

    const stick = (await page.getByRole("group", { name: "Drag to walk" }).boundingBox())!;
    const steer = { x: stick.x + stick.width / 2, y: stick.y + stick.height / 2 };
    const dragged = { x: steer.x - 36, y: steer.y };
    await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [steer] });
    await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [dragged] });
    await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [dragged, pair(90)[1]] });
    await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [dragged, pair(90)[0]] });
    await expect(page.getByRole("button", { name: /Stand up/ })).toBeHidden();
    await expect(surface).toHaveCSS("touch-action", "none");
    await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await page.waitForFunction((values) => values.at(-1) === 1, samples);
    await samples.evaluate((values) => values.splice(0));
    await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: pair(90) });
    await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: pair(140) });
    await page.waitForFunction((values) => values.at(-1) === 1.4, samples);
    await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: pair(30) });
    await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await page.waitForFunction((values) => values.at(-1) === 0.6, samples);
    expect(await samples.evaluate((values) => values.every((v) => v >= 0.5999 && v <= 1.4001))).toBe(true);
    await expect(page.getByRole("button", { name: /Stand up/ })).toBeHidden();
  });

  test("only empty scenery pans, and walking with the stick recenters", async ({ page, context }) => {
    await page.routeWebSocket("**/parties/cozy-room-server/**", () => {});
    await visit(page);
    const session = await context.newCDPSession(page);
    async function swipe(x: number, y: number, dx: number, dy: number) {
      await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
      await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x + dx, y: y + dy }] });
      await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    }
    const chair = await project(page, [4.33, 1.416, 1.65]);
    await swipe(chair.x, chair.y, -120, 0);
    await page.getByRole("button", { name: "Menu", exact: true }).tap();
    const menu = page.getByRole("region", { name: "Cafe menu" });
    await expect(menu).toBeVisible();
    const box = (await menu.boundingBox())!;
    await swipe(box.x + box.width - 40, box.y + box.height / 2, -150, 0);
    expect(await page.evaluate(() => window.cafeCamera.rotation.y)).toBe(0);
    await page.keyboard.press("Escape");
    await swipe(310, 660, -150, 0);
    await page.waitForFunction(() => window.cafeCamera.rotation.y < -0.3);
    const stick = (await page.getByRole("group", { name: "Drag to walk" }).boundingBox())!;
    const center = { x: stick.x + stick.width / 2, y: stick.y + stick.height / 2 };
    await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [center] });
    await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: center.x - 36, y: center.y }] });
    await page.waitForFunction(() => Math.abs(window.cafeCamera.rotation.y) < 0.01);
    await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  });
});

import { expect, test, type Page } from "@playwright/test";
import { once } from "node:events";
import { Vector2 } from "three";
import { unstable_dev } from "wrangler";
import { MAX_STRIDE, newStride, stride } from "../party/movement";
import type { ClientMessage, ServerMessage } from "../party/protocol";
import { RELOAD_SNAPSHOT_KEY } from "../src/core/features/presence/reloadSnapshot";
import { buildFloor, MOVE_SPEED, SPRINT_SPEED } from "../src/core/floor";
import { advanceStride } from "../src/core/stride";
import { ALL_INTERACTABLES, ALL_ROOMS } from "../src/generated-content";
import type { Vec3 } from "../src/sdk/types";
import { observeWorld, pauseBeforeWalking } from "./world";

const tavern = ALL_ROOMS.find((room) => room.slug === "tavern")!;
const tavernFloor = buildFloor(
  tavern,
  ALL_INTERACTABLES.filter((item) => item.roomSlug === tavern.slug),
);

test("advanceStride reaches sprint speed when sprinting and slows back to walk speed when released", () => {
  const velocity = new Vector2();
  let pos: Vec3 = [0, 0, -1.6];
  for (let i = 0; i < 20; i++) {
    pos = advanceStride(pos, velocity, { x: 0, z: 1 }, 0.05, "walk", tavernFloor, true);
  }
  expect(velocity.length()).toBeGreaterThan(0.95 * SPRINT_SPEED);
  expect(velocity.length()).toBeLessThanOrEqual(SPRINT_SPEED + 1e-6);

  for (let i = 0; i < 12; i++) {
    pos = advanceStride(pos, velocity, { x: 0, z: 1 }, 0.05, "walk", tavernFloor, false);
  }
  expect(velocity.length()).toBeGreaterThan(0.95 * MOVE_SPEED);
  expect(velocity.length()).toBeLessThan(MOVE_SPEED + 0.1);
});

test("server stride allows steady sprinting while still capping teleports", () => {
  const state = newStride(0);
  let z = 0;
  const step = SPRINT_SPEED * 0.05;
  for (let t = 50; t <= 5000; t += 50) {
    const next = stride([0, 0, z], [0, 0, z + step], state, t, true);
    expect(next.waitMs).toBe(0);
    z += step;
  }
  const jump = stride([0, 0, z], [0, 0, z + 100], state, 5050, true);
  expect(jump.position[2]).toBeLessThanOrEqual(z + MAX_STRIDE + 0.01);
  expect(jump.waitMs).toBeGreaterThan(5_000);
});

async function visit(
  page: Page,
  position: Vec3 = [0, 0, -1.6],
  options: { seatId?: string; sentMoves?: Extract<ClientMessage, { type: "move" }>[] } = {},
) {
  await page.clock.install();
  await observeWorld(page);
  await page.routeWebSocket("**/parties/cozy-room-server/**", (socket) => {
    socket.send(JSON.stringify({
      type: "welcome",
      selfId: "me",
      players: {},
      recentChat: [],
      roomState: {},
    }));
    socket.onMessage((raw) => {
      const msg: ClientMessage = JSON.parse(String(raw));
      if (msg.type === "move") options.sentMoves?.push(msg);
    });
  });
  await page.route("**/api/state/**", (route) => route.fulfill({ json: { value: null } }));
  await page.addInitScript(({ key, position, seatId }) => {
    sessionStorage.setItem(key, JSON.stringify({
      name: "Maple",
      avatarId: "honey-bear",
      roomSlug: "tavern",
      position,
      seatId: seatId ?? null,
      rotationY: 0,
      color: "#387779",
      hatColor: "#97435a",
      savedAt: Date.now(),
    }));
  }, { key: RELOAD_SNAPSHOT_KEY, position, seatId: options.seatId });
  await page.goto("/?style=2", { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.cafeCamera && !!window.cafeScene?.getObjectByName("local-player"));
  await pauseBeforeWalking(page);
}

test("holding Shift sprints, syncs sprinting state over WebSocket, and clears on release or blur", async ({ page }) => {
  const sentMoves: Extract<ClientMessage, { type: "move" }>[] = [];
  await visit(page, [0, 0, -1.6], { sentMoves });
  const z = () => page.evaluate(() => window.cafeScene.getObjectByName("local-player")!.position.z);

  // Baseline 0.5s walk without Shift.
  const walkStart = await z();
  await page.keyboard.down("s");
  for (let i = 0; i < 10; i++) await page.clock.fastForward(50);
  await page.keyboard.up("s");
  for (let i = 0; i < 4; i++) await page.clock.fastForward(50);
  const walkDist = (await z()) - walkStart;
  expect(walkDist).toBeGreaterThan(1.9);
  expect(walkDist).toBeLessThan(2.5);
  expect(sentMoves.some((m) => m.sprinting)).toBe(false);

  // 0.5s sprint with Shift held along -Z back into open aisle.
  sentMoves.length = 0;
  const sprintStart = await z();
  await page.keyboard.down("Shift");
  await page.keyboard.down("w");
  for (let i = 0; i < 10; i++) await page.clock.fastForward(50);
  await page.keyboard.up("w");
  await page.keyboard.up("Shift");
  for (let i = 0; i < 4; i++) await page.clock.fastForward(50);
  const sprintDist = sprintStart - (await z());
  expect(sprintDist).toBeGreaterThan(walkDist * 1.45);
  expect(sprintDist).toBeLessThan(walkDist * 1.75);
  expect(sentMoves.some((m) => m.walking && m.sprinting === true)).toBe(true);
  expect(sentMoves.at(-1)?.sprinting).toBeUndefined();

  // Window blur while holding Shift clears sprint so subsequent plain walking is not stuck sprinting.
  await page.keyboard.down("Shift");
  await page.keyboard.down("s");
  await page.clock.fastForward(50);
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await page.keyboard.up("s");
  await page.keyboard.up("Shift");
  await page.clock.fastForward(100);
  sentMoves.length = 0;
  const afterBlurStart = await z();
  await page.keyboard.down("s");
  for (let i = 0; i < 10; i++) await page.clock.fastForward(50);
  await page.keyboard.up("s");
  for (let i = 0; i < 4; i++) await page.clock.fastForward(50);
  const afterBlurDist = (await z()) - afterBlurStart;
  expect(afterBlurDist).toBeGreaterThan(1.9);
  expect(afterBlurDist).toBeLessThan(2.5);
  expect(sentMoves.some((m) => m.sprinting)).toBe(false);
});

test("Shift does not break text inputs, Shift+Enter, Shift+F, or seated posture", async ({ page }) => {
  await visit(page, [0, 0, -1.6]);
  const pos = () => page.evaluate(() => window.cafeScene.getObjectByName("local-player")!.position.toArray() as Vec3);

  // Shift+Enter does not focus chat; Shift+F does not enter first person.
  const chat = page.getByRole("textbox", { name: "Spatial chat" });
  await page.keyboard.down("Shift");
  await page.keyboard.press("Enter");
  await expect(chat).not.toBeFocused();
  await page.keyboard.press("F");
  await expect(page.getByRole("button", { name: "Turn head left" })).toHaveCount(0);
  await page.keyboard.up("Shift");

  // Typing Shift+WASD in chat types uppercase letters without moving the avatar.
  const beforeTyping = await pos();
  await chat.click();
  await page.keyboard.down("Shift");
  await page.keyboard.press("KeyW");
  await page.keyboard.press("KeyS");
  await page.keyboard.press("KeyA");
  await page.keyboard.press("KeyD");
  await page.keyboard.up("Shift");
  await page.clock.fastForward(200);
  await expect(chat).toHaveValue("WSAD");
  expect(await pos()).toEqual(beforeTyping);
});

test("holding Shift alone while seated does not stand the guest up", async ({ page }) => {
  await visit(page, [4.25, 0, 0.85], { seatId: "east-right" });
  await expect(page.getByRole("button", { name: /Stand up/ })).toBeVisible();
  await page.keyboard.down("Shift");
  await page.clock.fastForward(200);
  await page.keyboard.up("Shift");
  await expect(page.getByRole("button", { name: /Stand up/ })).toBeVisible();
});

test("PartyServer syncs sprinting to peers and late joiners and clears it when stopped or seated", async () => {
  const worker = await unstable_dev("party/room.ts", {
    port: 0,
    persist: false,
    logLevel: "error",
    experimental: { disableExperimentalWarning: true, disableDevRegistry: true },
  });
  const sockets: WebSocket[] = [];
  async function connect(join: Record<string, unknown> = {}) {
    const socket = new WebSocket(`ws://127.0.0.1:${worker.port}/parties/cozy-room-server/tavern`);
    const frames: ServerMessage[] = [];
    socket.addEventListener("message", (event) => frames.push(JSON.parse(event.data)));
    await once(socket, "open");
    socket.send(JSON.stringify({ type: "join", name: "Guest", color: "#333333", hatColor: "#333333", ...join }));
    await expect.poll(() => frames.some((frame) => frame.type === "welcome")).toBe(true);
    const welcome = frames.find((frame) => frame.type === "welcome") as Extract<ServerMessage, { type: "welcome" }>;
    sockets.push(socket);
    return {
      socket,
      frames,
      id: welcome.selfId,
      welcome,
      send: (msg: Record<string, unknown>) => socket.send(JSON.stringify(msg)),
    };
  }
  const latest = (frames: ServerMessage[], id: string) =>
    frames.findLast((f): f is Extract<ServerMessage, { type: "player_updated" }> =>
      f.type === "player_updated" && f.player.id === id,
    )?.player;

  try {
    const observer = await connect();
    const runner = await connect({ position: [0, 0, -2] });
    const current = () => latest(observer.frames, runner.id);

    runner.send({ type: "move", position: [0, 0, 0], rotationY: 0, walking: true, sprinting: true });
    await expect.poll(current).toMatchObject({ walking: true, sprinting: true, position: [0, 0, 0] });

    const late = await connect();
    expect(late.welcome.players[runner.id]).toMatchObject({ walking: true, sprinting: true });

    // Stopping or releasing sprint clears sprinting for peers.
    runner.send({ type: "move", position: [0, 0, 0.2], rotationY: 0, seatId: null, walking: true });
    await expect.poll(() => current()?.sprinting).toBeUndefined();

    // Non-boolean or seated sprint flags are ignored.
    runner.send({ type: "move", position: [0, 0, 0.4], rotationY: 0, walking: true, sprinting: "yes" });
    await expect.poll(() => current()?.position[2]).toBeCloseTo(0.4, 2);
    expect(current()?.sprinting).toBeUndefined();

    runner.send({ type: "move", position: [4.25, 0, 0.85], rotationY: 0, seatId: "east-right", walking: true, sprinting: true });
    await expect.poll(() => current()?.seatId).toBe("east-right");
    expect(current()?.sprinting).toBeUndefined();

    // Entering away clears any stale sprinting flag for peers and late joiners.
    runner.send({ type: "move", position: [0, 0, -1], rotationY: 0, seatId: null, walking: false });
    runner.send({ type: "move", position: [0, 0, -0.5], rotationY: 0, walking: true, sprinting: true });
    await expect.poll(() => current()?.sprinting).toBe(true);
    runner.send({ type: "away", away: true });
    await expect.poll(() => current()?.away).toBe(true);
    expect(current()?.sprinting).toBeUndefined();
    const afterAway = await connect();
    expect(afterAway.welcome.players[runner.id]?.sprinting).toBeUndefined();
  } finally {
    for (const socket of sockets) socket.close();
    await worker.stop();
  }
});

test.describe("touch sprint parity", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  test("tapping Sprint toggles touch sprinting on the joystick and syncs to peers", async ({ page, context }) => {
    const sentMoves: Extract<ClientMessage, { type: "move" }>[] = [];
    await visit(page, [0, 0, 0.65], { sentMoves });

    const sprintButton = page.getByRole("button", { name: "Sprint" });
    await expect(sprintButton).toBeVisible();
    await expect(sprintButton).toHaveAttribute("aria-pressed", "false");
    const btnBox = (await sprintButton.boundingBox())!;
    expect(btnBox.width).toBeGreaterThanOrEqual(44);
    expect(btnBox.height).toBeGreaterThanOrEqual(44);

    const stick = page.getByRole("group", { name: "Drag to walk" });
    const stickBox = (await stick.boundingBox())!;
    const cx = stickBox.x + stickBox.width / 2;
    const cy = stickBox.y + stickBox.height / 2;
    const session = await context.newCDPSession(page);

    async function dragStick(dx: number) {
      const startX = await page.evaluate(() => window.cafeScene.getObjectByName("local-player")!.position.x);
      await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: cx, y: cy }] });
      await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: cx + dx, y: cy }] });
      for (let i = 0; i < 8; i++) await page.clock.fastForward(50);
      await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      for (let i = 0; i < 4; i++) await page.clock.fastForward(50);
      const endX = await page.evaluate(() => window.cafeScene.getObjectByName("local-player")!.position.x);
      return Math.abs(endX - startX);
    }

    const walkDist = await dragStick(42);
    expect(walkDist).toBeGreaterThan(1.4);
    expect(sentMoves.some((m) => m.sprinting)).toBe(false);

    // Toggle Sprint on via tap.
    await sprintButton.tap();
    await expect(sprintButton).toHaveAttribute("aria-pressed", "true");
    sentMoves.length = 0;
    const sprintDist = await dragStick(-42);
    expect(sprintDist).toBeGreaterThan(walkDist * 1.4);
    expect(sentMoves.some((m) => m.walking && m.sprinting === true)).toBe(true);

    // Toggle Sprint back off.
    await sprintButton.tap();
    await expect(sprintButton).toHaveAttribute("aria-pressed", "false");
  });
});

test("Sprint toggle stays clear of the beach volleyball dock on compact 390x320 touch screens", async ({ browser }) => {
  const context = await browser.newContext({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 320 },
  });
  const page = await context.newPage();
  try {
    await page.routeWebSocket("**/parties/cozy-room-server/**", (socket) => {
      socket.send(JSON.stringify({
        type: "welcome",
        selfId: "me",
        players: {},
        recentChat: [],
        roomState: {},
      }));
    });
    await page.route("**/api/state/**", (route) => route.fulfill({ json: { value: null } }));
    await page.addInitScript(({ key }) => {
      sessionStorage.setItem(key, JSON.stringify({
        name: "Maple",
        avatarId: "honey-bear",
        roomSlug: "beach",
        position: [0, 0, 2],
        seatId: null,
        rotationY: 0,
        color: "#387779",
        hatColor: "#97435a",
        savedAt: Date.now(),
      }));
    }, { key: RELOAD_SNAPSHOT_KEY });
    await page.goto("/?style=2", { waitUntil: "domcontentloaded" });
    const sprint = page.getByRole("button", { name: "Sprint" });
    const dock = page.locator("[data-court-dock]");
    const chat = page.getByRole("textbox", { name: "Spatial chat" });
    await expect(sprint).toBeVisible();
    await expect(dock).toBeVisible();
    await expect(chat).toBeVisible();
    const sprintBox = (await sprint.boundingBox())!;
    const dockBox = (await dock.boundingBox())!;
    const chatBox = (await chat.boundingBox())!;
    const boxesOverlap = (a: typeof sprintBox, b: typeof sprintBox) =>
      a.x < b.x + b.width &&
      a.x + a.width > b.x &&
      a.y < b.y + b.height &&
      a.y + a.height > b.y;
    expect(boxesOverlap(sprintBox, dockBox)).toBe(false);
    expect(boxesOverlap(sprintBox, chatBox)).toBe(false);

    // Focusing court chat hides the Sprint toggle on narrow screens; clear touchSprint so it cannot get stuck on.
    const sprintToggle = page.locator("[data-sprint-toggle]");
    await sprint.click();
    await expect(sprintToggle).toHaveAttribute("aria-pressed", "true");
    await chat.click();
    await expect(sprintToggle).toBeHidden();
    await expect(sprintToggle).toHaveAttribute("aria-pressed", "false");
  } finally {
    await context.close();
  }
});

test("widening a fine-pointer window clears the hidden touch Sprint toggle", async ({ page }) => {
  await page.setViewportSize({ width: 500, height: 700 });
  const sentMoves: Extract<ClientMessage, { type: "move" }>[] = [];
  await visit(page, [0, 0, -1.6], { sentMoves });
  const sprintButton = page.getByRole("button", { name: "Sprint" });
  await expect(sprintButton).toBeVisible();
  await sprintButton.click();
  await expect(sprintButton).toHaveAttribute("aria-pressed", "true");

  // Widen to desktop breakpoint where WalkStick hides.
  await page.setViewportSize({ width: 1024, height: 768 });
  await expect(sprintButton).toBeHidden();
  await page.clock.fastForward(100);

  sentMoves.length = 0;
  const startZ = await page.evaluate(() => window.cafeScene.getObjectByName("local-player")!.position.z);
  await page.keyboard.down("s");
  for (let i = 0; i < 10; i++) await page.clock.fastForward(50);
  await page.keyboard.up("s");
  for (let i = 0; i < 4; i++) await page.clock.fastForward(50);
  const endZ = await page.evaluate(() => window.cafeScene.getObjectByName("local-player")!.position.z);
  expect(endZ - startZ).toBeGreaterThan(1.9);
  expect(endZ - startZ).toBeLessThan(2.5);
  expect(sentMoves.some((m) => m.sprinting)).toBe(false);
});

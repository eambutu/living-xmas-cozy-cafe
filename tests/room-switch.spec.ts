import { expect, test } from "@playwright/test";
import { openRooms } from "./world";
import type { Scene } from "three";
import type { ClientMessage, Vec3 } from "../party/protocol";
import { ALL_ROOMS } from "../src/generated-content";
import { RELOAD_SNAPSHOT_KEY } from "../src/core/features/presence/reloadSnapshot";
import type { RoomDefinition } from "../src/sdk/types";

interface Frame {
  room: string;
  guests: number;
  position: Vec3;
  facing: number;
  lift: number;
  camera: Vec3;
  yaw: number;
  pitch: number;
  veil: number;
  shaderDiagnostics: boolean;
}

declare global {
  interface Window {
    roomFrames: Frame[];
    roomStop?: (frame: Frame) => boolean;
    stoolState?: string;
  }
}

// At this aspect the follow camera uses its unscaled height and distance.
test.use({ viewport: { width: 890, height: 500 } });

const tavern = ALL_ROOMS.find((room) => room.slug === "tavern")!;
const arcade = ALL_ROOMS.find((room) => room.slug === "arcade")!;
const tavernMat: Vec3 = [7.6 - 0.9, 0, -1.75];
const arcadeMat: Vec3 = [-7.6 + 0.9, 0, -1.75];

test.beforeEach(async ({ page }) => {
  // Read the transforms Three actually rendered. A settled screenshot or
  // socket position alone misses a one-frame ghost, glide or seated pose.
  await page.addInitScript(() => {
    const observer = new EventTarget();
    Object.assign(window, { __THREE_DEVTOOLS__: observer, roomFrames: [] });
    observer.addEventListener("observe", (event) => {
      const scene = (event as CustomEvent<Scene>).detail;
      if (!scene.isScene) return;
      scene.onAfterRender = (renderer, _scene, camera) => {
        const players = scene.children.find((child) => child.name.startsWith("players:"));
        const bear = players?.getObjectByName("local-player");
        if (!players || !bear) return;
        const frame: Frame = {
          shaderDiagnostics: renderer.debug.checkShaderErrors,
          room: players.name.slice("players:".length),
          guests: players.children.length,
          position: bear.position.toArray(),
          facing: bear.rotation.y,
          lift: bear.getObjectByName("pose")!.position.y,
          camera: camera.position.toArray(),
          yaw: camera.rotation.y,
          pitch: camera.rotation.x,
          veil: Number(getComputedStyle(document.querySelector('[data-testid="room-veil"]')!).opacity),
        };
        window.roomFrames.push(frame);
        if (window.roomStop?.(frame)) window.roomStop = undefined;
      };
    });
  });
});

test("a deep link uses spawn and menu switches from a corner or seat land on the paired mat", async ({ page }, testInfo) => {
  // Travel to both far walls of the expanded tavern on software WebGL.
  test.setTimeout(180_000);
  // Populate the first tavern visit, then withhold welcome in both rooms.
  // Leaving must clear remote players without help from the next socket.
  const joins: Vec3[] = [];
  await page.routeWebSocket(/\/parties\/cozy-room-server\//, (socket) => {
    socket.onMessage((data) => {
      const message = JSON.parse(String(data)) as ClientMessage;
      if (message.type !== "join") return;
      joins.push(message.position!);
      if (joins.length === 2) {
        const guest = { ...message, id: "visitor", name: "Jun", position: [2, 0, 0], joinedAt: 1 };
        socket.send(JSON.stringify({
          type: "welcome", selfId: "me", players: { visitor: guest }, recentChat: [], roomState: {},
        }));
      }
    });
  });

  async function checkSpawn(room: RoomDefinition, position: Vec3, withVisitor = false) {
    await page.waitForFunction((slug) => window.roomFrames.at(-3)?.room === slug, room.slug);
    const frames = await page.evaluate(() => window.roomFrames.splice(0));
    if (joins.length === 1) expect(frames[0].room).toBe(arcade.slug);
    const [x, y, z] = position;
    const zoom = room === tavern ? 1.14 : 1;
    for (const frame of frames.filter((frame) => frame.room === room.slug)) {
      expect(frame.position).toEqual(position);
      expect(frame.facing).toBeCloseTo(-Math.sign(x) * Math.PI / 2);
      expect(frame.lift).toBe(0);
      expect(frame.camera[0]).toBeCloseTo(x - Math.sign(x) * 1.78 * zoom, 6);
      expect(frame.camera[1]).toBeCloseTo(y + 1.45 + (8.4 - 1.45) * zoom, 6);
      expect(frame.camera[2]).toBeCloseTo(z + 14.65 * zoom, 6);
      expect(frame.yaw).toBe(0);
      expect(frame.pitch).toBeCloseTo(room === tavern ? -0.416 : -0.395);
      if (!withVisitor) expect(frame.guests).toBe(1);
    }
    await expect(page.getByTestId("guest-count")).toHaveText(withVisitor ? "2 guests" : "1 guest");
    await expect(page.getByRole("button", { name: /Stand/ })).toHaveCount(0);
  }

  async function switchTo(room: RoomDefinition) {
    await openRooms(page);
    await page.getByRole("navigation", { name: "Switch room" })
      .getByRole("button", { name: room.title, exact: true }).click();
    await expect(page.getByRole("heading", { name: room.title })).toBeVisible({ timeout: 15_000 });
  }

  async function waitForRest() {
    await page.waitForFunction(() => {
      const a = window.roomFrames.at(-1)?.position[0];
      const b = window.roomFrames.at(-2)?.position[0];
      return a !== undefined && b !== undefined && a === b;
    }, undefined, { timeout: 15_000 });
  }

  // Wait for rest so stepManualWalk caps the first stride to MAX_STEP (<= 0.345m),
  // then release synchronously on the first rendered frame that moves.
  async function stepX(key: "a" | "d", stopAt?: number) {
    if (stopAt === undefined) await waitForRest();
    const startX = await page.evaluate(() => window.roomFrames.at(-1)?.position[0]);
    if (startX === undefined) return undefined;
    await page.evaluate(({ key, prev, stopAt }) => {
      window.roomStop = (frame) => {
        const cur = frame.position[0];
        const done = stopAt !== undefined
          ? (key === "a" ? cur <= stopAt : cur >= stopAt)
          : cur !== prev;
        if (!done) return false;
        window.dispatchEvent(new KeyboardEvent("keyup", { key }));
        return true;
      };
    }, { key, prev: startX, stopAt });
    await page.keyboard.down(key);
    try {
      await page.waitForFunction(() => !window.roomStop, undefined, { timeout: 15_000 });
    } finally {
      await page.evaluate(() => { window.roomStop = undefined; });
      await page.keyboard.up(key);
    }
    return await page.evaluate(() => window.roomFrames.at(-1)?.position[0]);
  }

  async function walkToX(minX: number, maxX: number) {
    await expect.poll(async () => {
      const x = await page.evaluate(() => window.roomFrames.at(-1)?.position[0]);
      if (x === undefined) return false;
      if (x >= minX && x <= maxX) return true;
      const key = x > maxX ? "a" : "d";
      const distance = x > maxX ? x - maxX : minX - x;
      const next = await stepX(key, distance > 2.5 ? (key === "a" ? maxX + 1.5 : minX - 1.5) : undefined);
      return next !== undefined && next >= minX && next <= maxX;
    }, { timeout: 45_000, intervals: [50] }).toBe(true);
  }

  await page.goto("/?room=arcade&style=1", { waitUntil: "domcontentloaded" });
  await checkSpawn(arcade, arcade.spawnPosition);
  await switchTo(tavern);
  await checkSpawn(tavern, tavernMat, true);
  // Cross into the clear north-south aisle (-0.95..0.53) so walking south
  // clears both the east-wall sofa/tables and the communal oak table.
  await walkToX(-0.7, 0.4);
  await page.keyboard.down("s");
  try {
    await page.waitForFunction((z) => window.roomFrames.at(-1)?.position[2] === z, tavern.bounds.maxZ);
  } finally {
    await page.keyboard.up("s");
  }
  await page.keyboard.down("d");
  await page.waitForFunction((x) => window.roomFrames.at(-1)?.position[0] === x, tavern.bounds.maxX);
  expect(await page.evaluate(() => window.roomFrames.at(-1)?.position))
    .toEqual([tavern.bounds.maxX, 0, tavern.bounds.maxZ]);
  // Switch with a direction held to catch input leaking into the next room.
  await switchTo(arcade);
  await checkSpawn(arcade, arcadeMat);
  await page.keyboard.up("d");

  await page.keyboard.down("s");
  await page.waitForFunction((z) => (window.roomFrames.at(-1)?.position[2] ?? z) > z, arcadeMat[2]);
  await page.keyboard.up("s");
  const firstStep = await page.evaluate((z) =>
    window.roomFrames.find((frame) => frame.position[2] !== z)!.position, arcadeMat[2]);
  expect(firstStep[0]).toBe(arcadeMat[0]);
  expect(firstStep[2] - arcadeMat[2]).toBeGreaterThan(0);
  expect(firstStep[2] - arcadeMat[2]).toBeLessThan(0.35);
  await switchTo(tavern);
  await checkSpawn(tavern, tavernMat);

  // The stools are directly west of the arcade door. Park the pointer off the
  // floor so it cannot promote a distant stool while walking west.
  await page.mouse.move(1, 1);
  // Stop just outside stool reach, then step in bounded increments (<= 0.345m
  // per step via synchronous onAfterRender keyup) so slow frames cannot
  // overshoot both stools before the quiet-in-motion prompt is observed.
  await walkToX(4.6, 5.2);
  const approaching = page.locator('button[data-target^="seat:bar-counter."][aria-keyshortcuts="E"]');
  await expect.poll(async () => {
    await waitForRest();
    const x = await page.evaluate(() => window.roomFrames.at(-1)?.position[0]);
    if (x === undefined) return "waiting";
    const key = x < 1.2 ? "d" : "a";
    await page.evaluate(({ key, prev }) => {
      window.stoolState = undefined;
      window.roomStop = (frame) => {
        if (frame.position[0] === prev) return false;
        const selector = 'button[data-target^="seat:bar-counter."][aria-keyshortcuts="E"]';
        const readAndRelease = () => {
          const button = document.querySelector<HTMLElement>(selector);
          window.stoolState = !button
            ? "stepped"
            : getComputedStyle(button).opacity === "0" ? "quiet" : "visible";
          window.dispatchEvent(new KeyboardEvent("keyup", { key }));
        };
        const button = document.querySelector<HTMLElement>(selector);
        if (!button || getComputedStyle(button).opacity === "0") readAndRelease();
        else setTimeout(readAndRelease, 0);
        return true;
      };
    }, { key, prev: x });
    await page.keyboard.down(key);
    try {
      await page.waitForFunction(() => window.stoolState !== undefined, undefined, { timeout: 15_000 });
    } finally {
      await page.evaluate(() => { window.roomStop = undefined; });
      await page.keyboard.up(key);
    }
    return await page.evaluate(() => window.stoolState);
  }, { timeout: 30_000, intervals: [50] }).toBe("quiet");
  // The pointer can also promote a distant window stool as the camera moves.
  const sit = page.getByRole("button", { name: "Sit", exact: true }).and(approaching);
  await expect(sit).toBeVisible({ timeout: 15_000 });
  await expect(sit).toHaveAttribute("aria-keyshortcuts", "E");
  await expect(sit).toHaveCSS("opacity", "1", { timeout: 15_000 });
  await page.keyboard.press("e");
  await page.waitForFunction(() => (window.roomFrames.at(-1)?.lift ?? 0) > 0.4);
  await openRooms(page);
  await page.getByRole("navigation", { name: "Switch room" })
    .getByRole("button", { name: arcade.title, exact: true }).evaluate((button) => {
      button.click();
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
  await expect(page.getByRole("navigation", { name: "Switch room" })).toBeHidden();
  await expect(page.getByRole("button", { name: /Stand/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: tavern.title })).toBeVisible();
  await switchTo(arcade);
  // Check the rendered destination, not just the title committed before its first draw.
  await page.waitForFunction(() => {
    const frame = window.roomFrames.at(-1);
    return frame?.room === "arcade" && frame.veil === 0;
  }, undefined, { timeout: 15_000 });
  const command = testInfo.config.webServer?.command;
  // External deployments are production unless explicitly run with SMOKE_MODE=dev.
  const development = command ? command.includes("next dev") : process.env.SMOKE_MODE?.toLowerCase() === "dev";
  expect(await page.evaluate(() => window.roomFrames.at(-1)?.shaderDiagnostics)).toBe(development);
  await checkSpawn(arcade, arcadeMat);
  await expect.poll(() => joins).toEqual([arcade.spawnPosition, tavernMat, arcadeMat, tavernMat, arcadeMat]);
});

test("the bakery-side tennis door and court exit take guests to each other's mats", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.routeWebSocket(/\/parties\/cozy-room-server\//, () => {});
  await page.addInitScript((key) => {
    sessionStorage.setItem(key, JSON.stringify({
      roomSlug: "town-square", position: [4.4, 0, -3.6], rotationY: Math.PI, name: "Maple",
      color: "#387779", hatColor: "#97435a", avatarId: "honey-bear", heldItem: null, savedAt: Date.now(),
    }));
  }, RELOAD_SNAPSHOT_KEY);
  await page.goto("/?room=town-square");
  const court = page.getByRole("button", { name: "Enter Indoor Tennis Court" });
  const square = page.getByRole("button", { name: "Enter Snowy Town Square" });
  await expect(court).toHaveAttribute("aria-keyshortcuts", "E", { timeout: 15_000 });
  await page.screenshot({ path: "smoke-screenshots/town-square-tennis-door.png" });

  async function checkArrival(room: string, x: number, z: number, yaw: number) {
    await page.waitForFunction(slug => {
      const frame = window.roomFrames.at(-1);
      return frame?.room === slug && frame.veil === 0;
    }, room, { timeout: 15_000 });
    const arrival = await page.evaluate(slug => window.roomFrames.find(frame => frame.room === slug), room);
    expect(arrival?.position).toEqual([expect.closeTo(x), 0, expect.closeTo(z)]);
    expect(arrival?.facing).toBeCloseTo(yaw);
  }

  await court.click();
  await checkArrival("tennis", -7.15, 2.5, Math.PI / 2);
  await expect(square).toHaveAttribute("aria-keyshortcuts", "E");
  await page.screenshot({ path: "smoke-screenshots/tennis-town-square-door.png" });
  await page.evaluate(() => window.roomFrames.length = 0);
  await page.keyboard.press("e");
  await checkArrival("town-square", 4.4, -6.29, 0);
  await expect(court).toBeVisible();
});

test("walk through both doors, joining on the return mat and stepping into each room", async ({ page }) => {
  const errors: string[] = [];
  const messages: ClientMessage[][] = [];
  page.on("console", (msg) => { if (msg.type() === "error") errors.push(msg.text()); });
  page.on("pageerror", (error) => errors.push(error.message));
  await page.routeWebSocket(/\/parties\/cozy-room-server\//, (socket) => {
    const visit: ClientMessage[] = [];
    messages.push(visit);
    socket.onMessage((raw) => visit.push(JSON.parse(String(raw))));
  });
  await page.route("**/api/state/**", (route) => route.fulfill({ json: { value: null } }));
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.addInitScript((key) => {
    sessionStorage.setItem(key, JSON.stringify({
      roomSlug: "tavern", position: [5.95, 0, -1.75], rotationY: 0, name: "Maple",
      color: "#387779", hatColor: "#97435a", avatarId: "honey-bear", heldItem: null, savedAt: Date.now(),
    }));
  }, RELOAD_SNAPSHOT_KEY);
  await page.goto("/?style=2", { waitUntil: "domcontentloaded" });
  const enter = page.getByRole("button", { name: "Enter Backroom Arcade" });
  await expect(enter).toHaveAttribute("aria-keyshortcuts", "E", { timeout: 15_000 });
  // The menu stops Escape from bubbling to window. Dispatch both keys
  // together so a slow GPU cannot finish the walk between calls.
  await page.getByRole("button", { name: "Menu", exact: true }).click();
  const menu = page.getByRole("region", { name: "Cafe menu" });
  await expect(menu).toBeVisible();
  await page.evaluate(() => {
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "e", bubbles: true }));
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  });
  await expect(menu).toBeHidden();
  await expect(page.getByTestId("room-veil")).toHaveCSS("transition-delay", "0s");
  await expect(page.getByTestId("room-veil")).toHaveCSS("opacity", "0");
  await expect(enter).toBeVisible();

  // Hide between the doorway keypress and the next paint. Neither the
  // compositor nor the watchdog should take us through the door.
  await page.evaluate(() => {
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "e", bubbles: true }));
    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await page.waitForTimeout(800);
  await page.evaluate(() => {
    Reflect.deleteProperty(document, "hidden");
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect(enter).toBeVisible();
  expect(messages).toHaveLength(1);

  async function checkArrival(room: RoomDefinition, mat: Vec3, visit: number) {
    await expect(page.getByRole("heading", { name: room.title })).toBeVisible({ timeout: 15_000 });
    await page.waitForFunction((slug) => {
      const last = window.roomFrames.at(-1);
      return last?.room === slug && last.veil === 0 && Math.abs(last.position[0]) < 5.75;
    }, room.slug, { timeout: 15_000 });
    const frames = await page.evaluate(() => window.roomFrames.splice(0));
    const departure = visit === 1 ? tavern.bounds.maxX : arcade.bounds.minX;
    expect(messages[visit - 1].at(-1)).toMatchObject({
      type: "move", position: [expect.closeTo(departure), 0, expect.closeTo(mat[2])],
    });
    const arrival = frames.filter((frame) => frame.room === room.slug);
    expect(arrival[0].veil).toBe(1);
    expect(arrival[0].position).toEqual(mat);
    const rotationY = -Math.sign(mat[0]) * Math.PI / 2;
    for (const frame of arrival) {
      expect(frame.facing).toBeCloseTo(rotationY);
      expect(frame.position[2]).toBeCloseTo(mat[2]);
      expect(frame.position[0] * Math.sign(mat[0])).toBeGreaterThan(5.7);
    }
    expect(messages[visit][0]).toMatchObject({ type: "join", position: mat, rotationY });
    await expect.poll(() => messages[visit].at(-1)).toMatchObject({
      type: "move", rotationY, position: [expect.closeTo(Math.sign(mat[0]) * 5.74), 0, expect.closeTo(mat[2])],
    });
    await page.screenshot({ path: `smoke-screenshots/arrival-${room.slug}.png` });
  }

  await page.keyboard.press("e");
  await checkArrival(arcade, arcadeMat, 1);
  await page.getByRole("button", { name: "Enter Back to Tavern" }).press("Space");
  await checkArrival(tavern, tavernMat, 2);
  expect(errors).toEqual([]);
});

import { expect, test, type Page } from "@playwright/test";
import type { Camera, Scene } from "three";
import type { Vec3 } from "../party/protocol";
import { ALL_ROOMS } from "../src/generated-content";
import { RELOAD_SNAPSHOT_KEY } from "../src/core/features/presence/reloadSnapshot";

const tavern = ALL_ROOMS.find((room) => room.slug === "tavern")!;
const arcade = ALL_ROOMS.find((room) => room.slug === "arcade")!;

declare global {
  interface Window {
    fpDoorState: {
      room: string;
      cameraY: number;
      arcadeDoor?: number;
      yaw: number;
      position: Vec3;
    } | null;
  }
}

async function installSceneProbe(page: Page) {
  await page.addInitScript(() => {
    const observer = new EventTarget();
    Object.assign(window, { __THREE_DEVTOOLS__: observer, fpDoorState: null });
    observer.addEventListener("observe", (event) => {
      const scene = (event as CustomEvent<Scene>).detail;
      if (!scene.isScene) return;
      scene.onAfterRender = (_renderer, _scene, camera: Camera) => {
        const players = scene.children.find((child) => child.name.startsWith("players:"));
        const bear = players?.getObjectByName("local-player");
        if (!players || !bear) return;
        window.fpDoorState = {
          room: players.name.slice("players:".length),
          cameraY: camera.position.y,
          arcadeDoor: scene.getObjectByName("hinge:to-arcade")?.rotation.y,
          yaw: camera.rotation.y,
          position: bear.position.toArray() as Vec3,
        };
      };
    });
  });
}

async function startNearArcadeDoor(page: Page, x = 5.95) {
  await page.routeWebSocket(/\/parties\/cozy-room-server\//, () => {});
  await page.route("**/api/state/**", (route) => route.fulfill({ json: { value: null } }));
  await page.addInitScript(({ key, x }) => {
    sessionStorage.setItem(key, JSON.stringify({
      roomSlug: "tavern",
      position: [x, 0, -1.75],
      rotationY: Math.PI / 2,
      name: "Maple",
      color: "#387779",
      hatColor: "#97435a",
      avatarId: "honey-bear",
      heldItem: null,
      savedAt: Date.now(),
    }));
  }, { key: RELOAD_SNAPSHOT_KEY, x });
  await page.goto("/?style=2", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { name: tavern.title })).toBeVisible({ timeout: 15_000 });
}

test.describe("desktop first-person door interaction", () => {
  test.use({ viewport: { width: 1280, height: 720 } });

  test("an unavailable room stays closed even when walking into its door", async ({ page }) => {
    await page.route("**/api/kill-switch", route => route.fulfill({ json: { disabled: ["arcade"] } }));
    await installSceneProbe(page);
    await startNearArcadeDoor(page);
    const explore = page.getByRole("button", { name: "Explore Backroom Arcade" });
    await expect(explore).toBeVisible({ timeout: 15_000 });
    await page.keyboard.down("d");
    await page.waitForFunction(x => window.fpDoorState?.position[0] === x, tavern.bounds.maxX);
    await page.keyboard.up("d");
    await expect(explore).toBeVisible();
    await expect.poll(() => page.evaluate(() => window.fpDoorState?.arcadeDoor)).toBe(0);
    await expect(page.getByTestId("room-veil")).toHaveCSS("opacity", "0");
  });

  test("the door opens nearby, closes on retreat and lets a guest walk through without E", async ({ page }) => {
    await installSceneProbe(page);
    await startNearArcadeDoor(page, 5.25);
    const swing = () => page.evaluate(() => window.fpDoorState?.arcadeDoor);
    await expect.poll(swing, { timeout: 15_000 }).toBeGreaterThan(1.5);
    await page.keyboard.press("f");
    await expect.poll(() => page.evaluate(() => window.fpDoorState?.cameraY), { timeout: 15_000 }).toBeCloseTo(1.549, 3);
    await page.screenshot({ path: "smoke-screenshots/automatic-door.png" });
    await page.keyboard.down("s");
    await page.waitForFunction(() => (window.fpDoorState?.position[0] ?? Infinity) < 5);
    await page.keyboard.up("s");
    await expect.poll(swing).toBeLessThan(0.05);
    await page.keyboard.down("w");
    await page.waitForFunction(() => window.fpDoorState?.room === "arcade");
    await page.keyboard.up("w");
    await page.waitForFunction(() => (window.fpDoorState?.position[0] ?? -Infinity) > -5.8);
    await expect(page.getByRole("heading", { name: arcade.title })).toBeVisible();
  });

  test("players can enter another room and return through doors in first person", async ({ page }) => {
    const errors: string[] = [];
    page.on("console", (msg) => { if (msg.type() === "error") errors.push(msg.text()); });
    page.on("pageerror", (error) => errors.push(error.message));

    await installSceneProbe(page);
    await startNearArcadeDoor(page);

    const enterArcade = page.getByRole("button", { name: "Enter Backroom Arcade" });
    await expect(enterArcade).toBeVisible({ timeout: 15_000 });

    // Switch to first-person view while facing the Backroom Arcade door.
    await page.keyboard.press("f");
    await expect(page.getByRole("button", { name: "Turn head left" })).toBeVisible({ timeout: 10_000 });
    await expect.poll(async () => page.evaluate(() => window.fpDoorState?.cameraY ?? 99), { timeout: 15_000 }).toBeCloseTo(1.549, 3);

    // Door prompt stays visible and actionable via E in first person.
    await expect(enterArcade).toBeVisible({ timeout: 10_000 });
    await expect(enterArcade).toHaveCSS("visibility", "visible");
    await expect(enterArcade).toHaveAttribute("aria-keyshortcuts", "E");
    const box = await enterArcade.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.y).toBeGreaterThanOrEqual(0);
    expect(box!.y + box!.height).toBeLessThanOrEqual(720);

    await page.keyboard.press("e");
    await expect(page.getByRole("heading", { name: arcade.title })).toBeVisible({ timeout: 15_000 });
    await expect.poll(async () => page.evaluate(() => window.fpDoorState?.room), { timeout: 15_000 }).toBe("arcade");
    await expect(page.getByTestId("room-veil")).toHaveCSS("opacity", "0", { timeout: 15_000 });
    await expect.poll(async () => page.evaluate(() => window.fpDoorState?.cameraY ?? 99), { timeout: 15_000 }).toBeCloseTo(1.549, 3);

    // Turn around 180° in first person to face the return door and click it to go back to the Tavern.
    const turnRight = page.getByRole("button", { name: "Turn head right" });
    for (let i = 0; i < 6; i++) {
      await turnRight.click();
    }
    const returnTavern = page.getByRole("button", { name: "Enter Back to Tavern" });
    await expect(returnTavern).toBeVisible({ timeout: 10_000 });
    await expect(returnTavern).toHaveCSS("visibility", "visible");
    await returnTavern.click();
    await expect(page.getByRole("heading", { name: tavern.title })).toBeVisible({ timeout: 15_000 });
    await expect.poll(async () => page.evaluate(() => window.fpDoorState?.room), { timeout: 15_000 }).toBe("tavern");
    await expect.poll(async () => page.evaluate(() => window.fpDoorState?.cameraY ?? 99), { timeout: 15_000 }).toBeCloseTo(1.549, 3);

    expect(errors).toEqual([]);
  });
});

test.describe("touch first-person door interaction", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  test("a joystick walk enters the Arcade without tapping a prompt, including with reduced motion", async ({ page, context }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await installSceneProbe(page);
    await startNearArcadeDoor(page);
    await page.waitForFunction(() => (window.fpDoorState?.arcadeDoor ?? 0) > 1.5);
    const stick = page.getByRole("group", { name: "Drag to walk" });
    const box = (await stick.boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    const session = await context.newCDPSession(page);
    await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x + 42, y }] });
    await page.waitForFunction(() => window.fpDoorState?.room === "arcade");
    await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await expect(page.getByTestId("room-veil")).toHaveCSS("opacity", "0");
    expect(await page.evaluate(() => window.fpDoorState?.position)).toEqual([-7.6 + 0.9, 0, -1.75]);
  });

  test("touch players can tap a door prompt in first person to enter another room", async ({ page }) => {
    const errors: string[] = [];
    page.on("console", (msg) => { if (msg.type() === "error") errors.push(msg.text()); });
    page.on("pageerror", (error) => errors.push(error.message));

    await installSceneProbe(page);
    await startNearArcadeDoor(page);

    await page.getByRole("button", { name: "Menu", exact: true }).tap();
    await page.getByRole("switch", { name: "First-person view", exact: true }).tap();
    await expect.poll(async () => page.evaluate(() => window.fpDoorState?.cameraY ?? 99)).toBeCloseTo(1.549, 3);

    const enterArcade = page.getByRole("button", { name: "Enter Backroom Arcade" });
    await expect(enterArcade).toBeVisible({ timeout: 10_000 });
    await expect(enterArcade).toHaveCSS("visibility", "visible");
    const box = await enterArcade.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.height).toBeGreaterThanOrEqual(44);
    expect(box!.y).toBeGreaterThanOrEqual(0);
    expect(box!.y + box!.height).toBeLessThanOrEqual(844);

    await enterArcade.tap();
    await expect(page.getByRole("heading", { name: arcade.title })).toBeVisible({ timeout: 15_000 });
    await expect.poll(async () => page.evaluate(() => window.fpDoorState?.room)).toBe("arcade");
    await expect.poll(async () => page.evaluate(() => window.fpDoorState?.cameraY ?? 99)).toBeCloseTo(1.549, 3);

    expect(errors).toEqual([]);
  });
});

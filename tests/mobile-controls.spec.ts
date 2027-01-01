import { expect, test, type Page } from "@playwright/test";
import type { Mesh, MeshBasicMaterial } from "three";
import { RELOAD_SNAPSHOT_KEY } from "../src/core/features/presence/reloadSnapshot";
import type { Vec3 } from "../src/sdk/types";
import { sampleFeed } from "../src/sdk/worldFeed";
import { installPausedClock, openRooms, pauseBeforeWalking, observeWorld, project } from "./world";

async function visit(page: Page, position: Vec3 = [0, 0, 0.65], feed = sampleFeed) {
  await observeWorld(page);
  await page.routeWebSocket("**/parties/cozy-room-server/**", () => {});
  await page.route("**/api/state/**", (route) => route.fulfill({ json: { value: null } }));
  await page.route(/\/api\/github\/feed(?:\?pulse=1)?$/, (route) => route.fulfill({ json: feed }));
  await page.addInitScript(({ key, position }) => {
    sessionStorage.setItem(key, JSON.stringify({
      roomSlug: "tavern", position, rotationY: 0, name: "Maple",
      color: "#387779", hatColor: "#b33732", avatarId: "honey-bear",
      heldItem: null, savedAt: Date.now(),
    }));
  }, { key: RELOAD_SNAPSHOT_KEY, position });
  await page.goto("/?style=2", { waitUntil: "domcontentloaded" });
  await waitForPlayer(page);
}

async function waitForPlayer(page: Page) {
  await page.waitForFunction(() => !!window.cafeCamera && !!window.cafeScene?.getObjectByName("local-player") && window.cafeCamera.position.y > 2);
}

function playerPosition(page: Page) {
  return page.evaluate(() => window.cafeScene.getObjectByName("local-player")!.position.toArray() as Vec3);
}

function markerState(page: Page) {
  return page.evaluate(() => {
    const mesh = window.cafeScene?.getObjectByName("walk-destination") as Mesh | undefined;
    if (!mesh) return { visible: false, opacity: 0 };
    return { visible: mesh.visible, opacity: (mesh.material as MeshBasicMaterial).opacity };
  });
}

test.describe("touch controls", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  test("tapping open floor walks there with a destination marker while drag still looks", async ({ page, context }) => {
    await page.clock.install();
    await visit(page, [0, 0, 0.65]);
    await pauseBeforeWalking(page);
    const session = await context.newCDPSession(page);

    async function tap(x: number, y: number) {
      await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
      await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    }

    // 1. Tap an open floor spot in the aisle: player walks there and destination marker appears then fades out.
    const dest: Vec3 = [1.2, 0, 0.65];
    const destScreen = await project(page, dest);
    await tap(destScreen.x, destScreen.y);
    await page.clock.fastForward(120);

    await expect(page.getByRole("tooltip")).toHaveCount(0);
    expect((await markerState(page)).visible).toBe(true);
    for (let frame = 0; frame < 4; frame++) await page.clock.fastForward(350);
    const [x, , z] = await playerPosition(page);
    expect(Math.hypot(x - dest[0], z - dest[2])).toBeLessThan(0.15);
    expect((await markerState(page)).visible).toBe(false);

    // 2. Dragging on empty floor still pans the camera without starting a walk.
    const beforeDrag = await playerPosition(page);
    await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 260, y: 260 }] });
    await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: 120, y: 260 }] });
    await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    for (let frame = 0; frame < 3; frame++) await page.clock.fastForward(100);
    expect(await page.evaluate(() => window.cafeCamera.rotation.y)).toBeLessThan(-0.15);
    const afterDrag = await playerPosition(page);
    expect(Math.hypot(afterDrag[0] - beforeDrag[0], afterDrag[2] - beforeDrag[2])).toBeLessThan(0.05);
    expect((await markerState(page)).visible).toBe(false);
  });

  test("tapping a projected target button still interacts instead of walking to the floor behind it", async ({ page, context }) => {
    const nearSeat: Vec3 = [4.25, 0, 0.85];
    await visit(page, nearSeat);
    const session = await context.newCDPSession(page);

    async function tap(x: number, y: number) {
      await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
      await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    }

    const sitButton = page.locator('[data-target="seat:east-right"]');
    await expect(sitButton).toBeVisible();

    // A short joystick nudge wakes the prompt even if it faded during startup.
    const stick = page.getByRole("group", { name: "Drag to walk" });
    const box = (await stick.boundingBox())!;
    const x = box.x + box.width / 2, y = box.y + box.height / 2;
    await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    try {
      await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x + 12, y }] });
      await expect(sitButton).toHaveAttribute("aria-hidden", "true");
    } finally {
      await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    }
    await expect(sitButton).not.toHaveAttribute("aria-hidden", "true", { timeout: 15_000 });
    await expect(sitButton).toHaveCSS("opacity", "1", { timeout: 15_000 });
    await expect(sitButton).toHaveCSS("pointer-events", "auto");
    await expect(sitButton).toBeEnabled();

    // A canvas tap can also seat the player. Check who actually received the touch.
    const point = await sitButton.evaluate(button => {
      const rect = button.getBoundingClientRect();
      const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
      const target = document.elementFromPoint(x, y);
      document.addEventListener("pointerdown", event => {
        const hit = event.target as Element;
        const id = hit.closest("[data-target]")?.getAttribute("data-target") ?? hit.tagName;
        Object.assign(window, { seatHit: [event.pointerType, id] });
      }, { capture: true, once: true });
      return { x, y, onSeat: button.contains(target) };
    });
    expect(point.onSeat).toBe(true);
    await tap(point.x, point.y);
    const seatHit = await page.evaluate(() => (window as Window & { seatHit?: string[] }).seatHit);
    expect(seatHit).toEqual(["touch", "seat:east-right"]);
    await expect(page.getByRole("button", { name: /Stand up/ })).toBeVisible();
  });

  test("a late floor tap only walks for the part of the frame after input", async ({ page }) => {
    await page.clock.install();
    await visit(page);
    const destination = await project(page, [1.2, 0, 0.65]);
    await pauseBeforeWalking(page);
    // Skip a render to place the tap 450 ms into a 500 ms frame.
    await page.evaluate(() => {
      const raf = window.requestAnimationFrame;
      window.requestAnimationFrame = callback => raf(() => {
        window.requestAnimationFrame = raf;
        raf(callback);
      });
    });
    await page.clock.fastForward(75);
    const start = await playerPosition(page);
    await page.clock.fastForward(450);
    await page.touchscreen.tap(destination.x, destination.y);
    await page.clock.fastForward(50);
    const distance = (await playerPosition(page))[0] - start[0];
    expect(distance).toBeGreaterThan(0.05);
    expect(distance).toBeLessThan(0.24);
    await page.clock.fastForward(500);
    expect((await playerPosition(page))[0]).toBeCloseTo(1.2, 1);
  });

  test("a late joystick drag only walks for the part of the frame after input", async ({ page, context }) => {
    await page.clock.install();
    await visit(page);
    const stick = page.getByRole("group", { name: "Drag to walk" });
    const box = (await stick.boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    const session = await context.newCDPSession(page);
    await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    await pauseBeforeWalking(page);
    // Skip a render to place the drag 450 ms into a 500 ms frame.
    await page.evaluate(() => {
      const raf = window.requestAnimationFrame;
      window.requestAnimationFrame = callback => raf(() => {
        window.requestAnimationFrame = raf;
        raf(callback);
      });
    });
    await page.clock.fastForward(75);
    const start = await playerPosition(page);
    await page.clock.fastForward(450);
    await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x + 42, y }] });
    await page.clock.fastForward(50);
    const distance = (await playerPosition(page))[0] - start[0];
    expect(distance).toBeGreaterThan(0.05);
    expect(distance).toBeLessThan(0.24);
    await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  });

  test("a sustained joystick turn only redirects the remaining part of a slow frame", async ({ page }) => {
    await page.clock.install();
    await visit(page, [-1.5, 0, 0.65]);
    const stick = page.getByRole("group", { name: "Drag to walk" });
    const box = (await stick.boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await pauseBeforeWalking(page);
    await page.mouse.move(x + 42, y);
    await page.clock.fastForward(75);
    // Skip a render to place the turn 450 ms into a 500 ms frame.
    await page.evaluate(() => {
      const raf = window.requestAnimationFrame;
      window.requestAnimationFrame = callback => raf(() => {
        window.requestAnimationFrame = raf;
        raf(callback);
      });
    });
    await page.clock.fastForward(75);
    const start = await playerPosition(page);
    await page.clock.fastForward(475);
    expect(await playerPosition(page)).toEqual(start);
    // Native timestamps don't follow the fake clock. Model 25 ms of input queueing.
    await page.evaluate(() => {
      window.addEventListener("pointermove", event => {
        Object.defineProperty(event, "timeStamp", { value: performance.now() - 25 });
      }, { capture: true, once: true });
    });
    await page.mouse.move(x, y + 42);
    await page.clock.fastForward(25);
    const end = await playerPosition(page);
    expect(end[0] - start[0]).toBeGreaterThan(2);
    expect(end[0] - start[0]).toBeLessThan(2.31);
    expect(end[2] - start[2]).toBeGreaterThan(0.05);
    expect(end[2] - start[2]).toBeLessThan(0.24);
    await page.mouse.up();
  });

  test("floating analog joystick centers on thumb landing, respects dead zone, and scales speed", async ({ page, context }) => {
    await page.clock.install();
    await visit(page, [0, 0, 0.65]);
    const stick = page.getByRole("group", { name: "Drag to walk" });
    const restBox = (await stick.boundingBox())!;
    expect(restBox.width).toBeGreaterThanOrEqual(96);
    expect(restBox.width).toBeLessThanOrEqual(120);
    expect(restBox.height).toBeCloseTo(restBox.width, 0);

    const session = await context.newCDPSession(page);
    // Land off-center inside the bottom-left walk zone (up-right of resting center).
    const landing = {
      x: restBox.x + restBox.width / 2 + 28,
      y: restBox.y + restBox.height / 2 - 24,
    };
    const startPos = await playerPosition(page);
    await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [landing] });

    // Ring floats to center on where the thumb landed.
    const activeBox = (await stick.boundingBox())!;
    expect(activeBox.x + activeBox.width / 2).toBeCloseTo(landing.x, 0);
    expect(activeBox.y + activeBox.height / 2).toBeCloseTo(landing.y, 0);

    // Movement within the 8px dead zone does not walk or displace the knob.
    await session.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ x: landing.x + 5, y: landing.y }],
    });
    await page.waitForTimeout(160);
    const afterDeadZone = await playerPosition(page);
    expect(Math.hypot(afterDeadZone[0] - startPos[0], afterDeadZone[2] - startPos[2])).toBeLessThan(0.02);
    await expect(stick.locator("span")).toHaveCSS("transform", "none");

    // Ten real frames can take seconds on software WebGL and hit furniture.
    // Give both deflections ten 40 ms frames in the open aisle instead.
    await pauseBeforeWalking(page);
    const sample = async () => {
      for (let i = 0; i < 10; i++) await page.clock.fastForward(40);
      return playerPosition(page);
    };

    // Partial deflection moves slower than full deflection (analog speed).
    const beforeSlow = await playerPosition(page);
    await session.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ x: landing.x + 18, y: landing.y }],
    });
    const afterSlow = await sample();
    const slowDist = afterSlow[0] - beforeSlow[0];
    expect(slowDist).toBeGreaterThan(0.05);

    const beforeFast = afterSlow;
    await session.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ x: landing.x + 42, y: landing.y }],
    });
    const afterFast = await sample();
    const fastDist = afterFast[0] - beforeFast[0];
    expect(fastDist).toBeGreaterThan(slowDist * 1.3);

    // Release returns both ring and knob to rest.
    await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await expect(stick).toHaveCSS("transform", "none");
    await expect(stick.locator("span")).toHaveCSS("transform", "none");
  });
});

test.describe("desktop mouse double-click-to-walk", () => {
  test.use({ viewport: { width: 960, height: 540 } });

  test("hovering an idea orb or HUD control clears visible and pending walk hints", async ({ page }) => {
    await page.clock.install();
    await visit(page, undefined, {
      ...sampleFeed, sampleIssues: false,
      issues: [{
        ...sampleFeed.issues[0], labels: ["intake"], createdAt: new Date().toISOString(),
        title: "Visitor idea (cozy) — Hang a bell by the hearth",
      }],
    });
    const orb = page.getByRole("button", { name: /Inspect idea #/ });
    await expect(orb).toBeVisible();
    await pauseBeforeWalking(page);
    const floor = await project(page, [2.55, 0, -0.7]);
    const hint = page.getByRole("tooltip", { name: "Double-click to walk here" });
    await page.mouse.click(floor.x, floor.y);
    await page.clock.fastForward(400);
    await expect(hint).toBeVisible();

    await orb.hover();
    await expect(orb.getByRole("tooltip")).toContainText("Hang a bell");
    await expect(hint).toHaveCount(0);

    await page.mouse.click(floor.x, floor.y);
    await page.getByRole("button", { name: "Menu", exact: true }).hover();
    await page.clock.fastForward(400);
    await expect(hint).toHaveCount(0);

    await page.mouse.click(floor.x, floor.y);
    await page.clock.fastForward(400);
    await expect(hint).toBeVisible();
  });

  test("one click hints, a double-click walks to the marker, and tabletops block walks", async ({ page }) => {
    await page.clock.install();
    await visit(page);
    await pauseBeforeWalking(page);
    const start = await playerPosition(page);
    const dest: Vec3 = [2.55, 0, -0.7];
    const destScreen = await project(page, dest);
    const hint = page.getByRole("tooltip");
    await page.getByRole("button", { name: "Menu", exact: true }).click();
    await page.mouse.dblclick(destScreen.x, destScreen.y);
    await page.clock.fastForward(400);
    await expect(page.locator("#cafe-menu")).toBeHidden();
    expect(await playerPosition(page)).toEqual(start);
    expect((await markerState(page)).visible).toBe(false);

    await page.mouse.click(destScreen.x, destScreen.y);
    await page.clock.fastForward(400);
    await expect(hint).toHaveText("Double-click to walk here");
    await expect(hint).toBeInViewport();
    const box = (await hint.boundingBox())!;
    expect(Math.abs(box.x + box.width / 2 - destScreen.x)).toBeLessThan(5);
    expect(await playerPosition(page)).toEqual(start);
    expect((await markerState(page)).visible).toBe(false);
    await page.screenshot({ path: "smoke-screenshots/desktop-walk-hint.png" });

    await page.mouse.dblclick(destScreen.x, destScreen.y);
    await page.clock.fastForward(120);
    await expect(hint).toHaveCount(0);
    expect((await markerState(page)).visible).toBe(true);
    const marker = await page.evaluate(() => window.cafeScene.getObjectByName("walk-destination")!.position.toArray());
    expect(Math.hypot(marker[0] - dest[0], marker[2] - dest[2])).toBeLessThan(0.1);
    await page.screenshot({ path: "smoke-screenshots/desktop-walk-marker.png" });

    // Once learned, single clicks neither hint nor redirect the trip.
    const other: Vec3 = [-1.2, 0, 0.65];
    const otherScreen = await project(page, other);
    await page.mouse.click(otherScreen.x, otherScreen.y);
    await page.clock.fastForward(150);
    await page.clock.fastForward(150);
    await page.clock.fastForward(100);
    await expect(hint).toHaveCount(0);

    // Allow the trip to finish, clear, then fade over separate frames.
    for (let frame = 0; frame < 4; frame++) await page.clock.fastForward(500);
    const [x, , z] = await playerPosition(page);
    expect(Math.hypot(x - dest[0], z - dest[2])).toBeLessThan(0.15);
    expect((await markerState(page)).visible).toBe(false);

    // Clicking the bare east bistro tabletop (y ≈ 1.0m) must not walk behind the table.
    const beforeTable = await playerPosition(page);
    const tabletop = await project(page, [2.85, 1.02, 1.85]);
    await page.mouse.dblclick(tabletop.x, tabletop.y);
    await page.clock.fastForward(400);
    const afterTable = await playerPosition(page);
    expect(Math.hypot(afterTable[0] - beforeTable[0], afterTable[2] - beforeTable[2])).toBeLessThan(0.05);
    expect((await markerState(page)).visible).toBe(false);
  });

  test("a successful double-click silences hints across reloads without disabling walks", async ({ page }) => {
    await page.clock.install();
    await visit(page);
    await pauseBeforeWalking(page);
    const destination = await project(page, [1.8, 0, 0.65]);
    await page.mouse.dblclick(destination.x, destination.y);
    await page.clock.fastForward(100);
    expect((await markerState(page)).visible).toBe(true);

    await page.clock.resume();
    await page.reload({ waitUntil: "domcontentloaded" });
    await waitForPlayer(page);
    await pauseBeforeWalking(page);
    const floor = await project(page, [1.8, 0, 0.65]);
    await page.mouse.click(floor.x, floor.y);
    await page.clock.fastForward(400);
    await expect(page.getByRole("tooltip")).toHaveCount(0);
    expect((await markerState(page)).visible).toBe(false);
    await page.mouse.dblclick(floor.x, floor.y);
    await page.clock.fastForward(100);
    expect((await markerState(page)).visible).toBe(true);

    // Losing the saved preference mid-visit shouldn't undo this visit's walk.
    await page.evaluate(() => localStorage.removeItem("cozy-cafe:double-click-walk:v1"));
    const other = await project(page, [-1.2, 0, 0.65]);
    await page.mouse.click(other.x, other.y);
    await page.clock.fastForward(400);
    await expect(page.getByRole("tooltip")).toHaveCount(0);
  });

  test("the hint stays dismissed across room changes when browser storage is full", async ({ page }) => {
    await visit(page);
    await expect(page.getByTestId("room-veil")).toHaveCSS("opacity", "0", { timeout: 20_000 });
    await page.evaluate(() => {
      const write = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (this === localStorage) throw new DOMException("Storage full", "QuotaExceededError");
        write.call(this, key, value);
      };
    });
    const destination = await project(page, [1.8, 0, 0.65]);
    await page.mouse.dblclick(destination.x, destination.y);
    await expect.poll(async () => (await playerPosition(page))[0], { timeout: 15_000 }).toBeGreaterThan(0.5);

    await openRooms(page);
    await page.getByRole("navigation", { name: "Switch room" })
      .getByRole("button", { name: "Backroom Arcade", exact: true }).click();
    await page.waitForFunction(() => !!window.cafeScene.getObjectByName("room:arcade"));
    await expect(page.getByTestId("room-veil")).toHaveCSS("opacity", "0", { timeout: 20_000 });
    await installPausedClock(page);
    const [x, , z] = await playerPosition(page);
    const floor = await project(page, [x + 1.8, 0, z]);
    await page.mouse.click(floor.x, floor.y);
    await page.clock.fastForward(400);
    await expect(page.getByRole("tooltip")).toHaveCount(0);
    await page.mouse.dblclick(floor.x, floor.y);
    await page.clock.fastForward(100);
    expect((await markerState(page)).visible).toBe(true);
  });

  test("steering with the keyboard cancels a mouse destination", async ({ page }) => {
    await page.clock.install();
    await visit(page);
    await pauseBeforeWalking(page);
    const destination = await project(page, [1.8, 0, 0.65]);
    await page.mouse.dblclick(destination.x, destination.y);
    await page.clock.fastForward(100);
    expect((await markerState(page)).visible).toBe(true);
    const before = await playerPosition(page);
    await page.keyboard.down("ArrowLeft");
    await page.clock.fastForward(100);
    await page.clock.fastForward(400);
    await page.keyboard.up("ArrowLeft");
    expect((await playerPosition(page))[0]).toBeLessThan(before[0]);
    expect((await markerState(page)).visible).toBe(false);
  });
});

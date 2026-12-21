import { expect, test } from "@playwright/test";
import { createGameInputController, type GameDirection, type GameDirectionMode } from "../src/sdk/gameInput";

test.describe("createGameInputController", () => {
  test("unifies keyboard and multi-touch pointer sources with last-input-wins rollover", () => {
    const directions: GameDirection[] = [];
    const actions: string[] = [];
    let notifications = 0;

    const input = createGameInputController(() => ({
      directions: "four-way",
      onDirection: (dir) => directions.push(dir),
      onAction: (id) => actions.push(id),
    }));
    const unsubscribe = input.subscribe(() => {
      notifications += 1;
    });

    // Initial state is neutral
    expect(input.current).toMatchObject({
      left: false,
      right: false,
      up: false,
      down: false,
      x: 0,
      y: 0,
      actions: {},
    });

    // Finger 1 holds left
    input.pressDirection("ptr:1", "left");
    expect(input.current).toMatchObject({ left: true, right: false, x: -1, y: 0 });
    expect(directions).toEqual(["left"]);

    // Finger 2 rolls onto right while finger 1 is still down (SOCD last-input wins)
    input.pressDirection("ptr:2", "right");
    expect(input.current).toMatchObject({ left: true, right: true, x: 1, y: 0 });
    expect(directions).toEqual(["left", "right"]);

    // Finger 2 lifts -> cleanly falls back to finger 1 (left)
    input.releaseDirection("ptr:2");
    expect(input.current).toMatchObject({ left: true, right: false, x: -1, y: 0 });

    // Multi-touch: keyboard up + finger 3 action simultaneously with finger 1 left
    input.pressDirection("key:w", "up");
    input.pressAction("ptr:3", "jump");
    expect(input.current).toMatchObject({
      left: true,
      up: true,
      x: -1,
      y: -1,
      actions: { jump: true },
    });
    expect(actions).toEqual(["jump"]);

    // Releasing action does not affect held directions
    input.releaseAction("ptr:3");
    expect(input.current).toMatchObject({ left: true, up: true, x: -1, y: -1, actions: {} });

    // Releasing unknown source does not notify
    const countBeforeNoop = notifications;
    input.releaseDirection("ptr:999");
    input.releaseAction("ptr:999");
    expect(notifications).toBe(countBeforeNoop);

    // clear() resets all held sources and notifies once
    input.clear();
    expect(input.current).toMatchObject({
      left: false,
      right: false,
      up: false,
      down: false,
      x: 0,
      y: 0,
      actions: {},
    });
    const countAfterClear = notifications;
    input.clear();
    expect(notifications).toBe(countAfterClear);

    unsubscribe();
  });

  test("respects direction mode and enabled flag", () => {
    let mode: GameDirectionMode = "horizontal";
    let enabled = true;
    const seen: string[] = [];

    const input = createGameInputController(() => ({
      directions: mode,
      enabled,
      onDirection: (dir) => seen.push("dir:" + dir),
      onAction: (id) => seen.push("act:" + id),
    }));

    input.pressDirection("key:w", "up");
    input.pressDirection("key:s", "down");
    expect(input.current).toMatchObject({ up: false, down: false, y: 0 });

    input.pressDirection("key:d", "right");
    expect(input.current).toMatchObject({ right: true, x: 1 });

    mode = "none";
    input.clear();
    input.pressDirection("ptr:1", "left");
    input.pressAction("ptr:2", "fire");
    expect(input.current).toMatchObject({ left: false, x: 0, actions: { fire: true } });

    enabled = false;
    input.clear();
    input.pressAction("ptr:3", "fire");
    input.triggerAction("fire");
    expect(input.current.actions).toEqual({});
    expect(seen).toEqual(["dir:right", "act:fire"]);
  });
});

test.describe("mobile touch Backroom Arcade controls", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("Snowball Breakout steers via TouchPad multi-touch and unifies keyboard state", async ({ page }) => {
    await page.goto("/?open=arcade-breakout", { waitUntil: "domcontentloaded" });

    const dialog = page.getByRole("dialog", { name: "Snowball Breakout" });
    await expect(dialog).toBeVisible({ timeout: 15_000 });

    const pad = dialog.getByRole("group", { name: "Game controls" });
    const left = pad.getByRole("button", { name: "Left" });
    const right = pad.getByRole("button", { name: "Right" });

    await expect(left).toBeVisible();
    await expect(right).toBeVisible();
    await expect(pad.getByRole("button", { name: "Up" })).toHaveCount(0);
    await expect(pad.getByRole("button", { name: "Down" })).toHaveCount(0);

    // Cabinets open in spectator mode with directions disabled until joining P1
    await expect(left).toBeDisabled();
    await expect(right).toBeDisabled();
    const join = pad.getByRole("button", { name: "Join" });
    await expect(join).toBeVisible();
    await join.tap();

    const start = pad.getByRole("button", { name: "Start" });
    await expect(start).toBeVisible();
    await expect(left).toBeEnabled();
    await expect(right).toBeEnabled();

    // Touch targets meet >= 44px mobile ergonomics and fit within 390px viewport
    for (const button of [left, right, start]) {
      const box = await button.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.height).toBeGreaterThanOrEqual(44);
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(390);
    }

    // Start via tap and wait for the first playing frame to replace the attract screen
    await start.tap();
    const startSolo = pad.getByRole("button", { name: "Start Solo" });
    if (await startSolo.isVisible().catch(() => false)) {
      await startSolo.tap();
    }
    const pause = pad.getByRole("button", { name: "Pause" });
    await expect(pause).toBeVisible();
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

    const paddleCentroidX = () =>
      dialog.locator("canvas").evaluate((el: HTMLCanvasElement) => {
        const ctx = el.getContext("2d")!;
        // Paddle sits around logical y=250 (scaled 3x -> 750) and is warm golden/orange (#d58943 / #ffdb8d)
        const { data, width } = ctx.getImageData(0, 748, el.width, 6);
        let sum = 0;
        let count = 0;
        for (let y = 0; y < 6; y++) {
          for (let x = 0; x < width; x++) {
            const idx = (y * width + x) * 4;
            const r = data[idx];
            const g = data[idx + 1];
            const b = data[idx + 2];
            if (r > 180 && g > 110 && b < 160) {
              sum += x;
              count++;
            }
          }
        }
        return count > 0 ? sum / count : -1;
      });

    const initialX = await paddleCentroidX();
    expect(initialX).toBeGreaterThan(300);

    // Hold Right via touch pointerdown and verify paddle moves right
    await right.dispatchEvent("pointerdown", { pointerId: 1, pointerType: "touch", isPrimary: true });
    await expect(right).toHaveAttribute("data-pressed", "true");
    await page.waitForTimeout(260);
    const movedRightX = await paddleCentroidX();
    expect(movedRightX).toBeGreaterThan(initialX + 60);

    // Multi-touch rollover: press Left with a second finger while Right stays held
    await left.dispatchEvent("pointerdown", { pointerId: 2, pointerType: "touch", isPrimary: false });
    await expect(left).toHaveAttribute("data-pressed", "true");
    await expect(right).toHaveAttribute("data-pressed", "true");

    // Lift finger 2 -> Left clears, Right stays held
    await left.dispatchEvent("pointerup", { pointerId: 2, pointerType: "touch", isPrimary: false });
    await expect(left).not.toHaveAttribute("data-pressed", "true");
    await expect(right).toHaveAttribute("data-pressed", "true");

    // Lift finger 1 -> Right clears
    await right.dispatchEvent("pointerup", { pointerId: 1, pointerType: "touch", isPrimary: true });
    await expect(right).not.toHaveAttribute("data-pressed", "true");

    // Keyboard input mirrors into the same TouchPad pressed state
    await page.keyboard.down("ArrowLeft");
    await expect(left).toHaveAttribute("data-pressed", "true");
    await page.keyboard.up("ArrowLeft");
    await expect(left).not.toHaveAttribute("data-pressed", "true");

    // Space toggles pause via unified action key
    await page.keyboard.press("Space");
    await expect(dialog.getByRole("status")).toContainText("Paused");
    await expect(pad.getByRole("button", { name: "Resume" })).toBeVisible();
  });

  test("Lantern Trail renders a 4-way Kissaten D-pad usable on mobile touch", async ({ page }) => {
    await page.goto("/?open=arcade-lantern", { waitUntil: "domcontentloaded" });

    const dialog = page.getByRole("dialog", { name: "Lantern Trail" });
    await expect(dialog).toBeVisible({ timeout: 15_000 });

    const pad = dialog.getByRole("group", { name: "Game controls" });
    const up = pad.getByRole("button", { name: "Up" });
    const left = pad.getByRole("button", { name: "Left" });
    const down = pad.getByRole("button", { name: "Down" });
    const right = pad.getByRole("button", { name: "Right" });

    // Join P1 from spectator mode before starting
    await expect(up).toBeDisabled();
    const join = pad.getByRole("button", { name: "Join" });
    await expect(join).toBeVisible();
    await join.tap();

    const start = pad.getByRole("button", { name: "Start" });
    await expect(start).toBeVisible();
    await expect(up).toBeEnabled();

    const [upBox, leftBox, downBox, rightBox, startBox] = await Promise.all([
      up.boundingBox(),
      left.boundingBox(),
      down.boundingBox(),
      right.boundingBox(),
      start.boundingBox(),
    ]);

    for (const box of [upBox, leftBox, downBox, rightBox, startBox]) {
      expect(box).not.toBeNull();
      expect(box!.height).toBeGreaterThanOrEqual(44);
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(390);
    }

    // Inverted-T D-pad geometry: Up above Down, Left left of Down, Right right of Down
    expect(upBox!.y).toBeLessThan(downBox!.y);
    expect(leftBox!.x).toBeLessThan(downBox!.x);
    expect(rightBox!.x).toBeGreaterThan(downBox!.x);

    await start.tap();
    // 2P cabinets enter a brief "Waiting for Player 2" state with a "Start Solo" button.
    const startSolo = pad.getByRole("button", { name: "Start Solo" });
    if (await startSolo.isVisible().catch(() => false)) {
      await startSolo.tap();
    }
    const pause = pad.getByRole("button", { name: "Pause" });
    await expect(pause).toBeVisible();

    await up.dispatchEvent("pointerdown", { pointerId: 11, pointerType: "touch", isPrimary: true });
    await expect(up).toHaveAttribute("data-pressed", "true");
    await up.dispatchEvent("pointerup", { pointerId: 11, pointerType: "touch", isPrimary: true });
    await expect(up).not.toHaveAttribute("data-pressed", "true");

    await pause.tap();
    await expect(dialog.getByRole("status")).toContainText("Paused");
  });
});

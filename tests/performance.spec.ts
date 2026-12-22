import { expect, test } from "@playwright/test";
import {
  createSharedShapeGeometry,
  disposeSharedShapeGeometry,
  getSharedShapeGeometry,
  hasAnimatedScenery,
  type Shape,
} from "../src/sdk/model";

const ALL_SHAPES: Shape[] = [
  "box",
  "cushion",
  "ball",
  "drum",
  "pot",
  "mug",
  "drift",
  "bough",
  "cone",
  "ring",
  "bulb",
  "flame",
  "glow",
  "haze",
  "steam",
  "shade",
];

function triangleCount(shape: Shape) {
  const geometry = getSharedShapeGeometry(shape);
  const index = geometry.getIndex();
  if (index) return index.count / 3;
  return geometry.getAttribute("position").count / 3;
}

test("Scenery reuses cached unit BufferAttributes with unique VAO geometry IDs and low-poly budgets", () => {
  for (const shape of ALL_SHAPES) {
    const first = getSharedShapeGeometry(shape);
    const second = getSharedShapeGeometry(shape);
    expect(second).toBe(first);

    const a = createSharedShapeGeometry(shape);
    const b = createSharedShapeGeometry(shape);
    expect(a.id).not.toBe(b.id);
    expect(a.getAttribute("position")).toBe(first.getAttribute("position"));
    expect(b.getAttribute("position")).toBe(first.getAttribute("position"));
    expect(a.getIndex()).toBe(first.getIndex());

    // Disposing one wrapper detaches its attributes without affecting the shared cache or siblings.
    disposeSharedShapeGeometry(a);
    expect(b.getAttribute("position")).toBe(first.getAttribute("position"));
    expect(first.getAttribute("position").count).toBeGreaterThan(0);
    disposeSharedShapeGeometry(b);
  }
  expect(triangleCount("ball")).toBeLessThanOrEqual(80);
  expect(triangleCount("bulb")).toBeLessThanOrEqual(36);
  expect(triangleCount("ring")).toBeLessThanOrEqual(160);
  expect(triangleCount("mug")).toBeLessThanOrEqual(280);
  expect(triangleCount("flame")).toBeLessThanOrEqual(70);
});

test("hasAnimatedScenery skips per-frame updates for static furniture batches", () => {
  expect(hasAnimatedScenery(["box", "cushion", "drum", "shade"], "holiday", false, false)).toBe(false);
  expect(hasAnimatedScenery(["box", "haze"], "morning", false, false)).toBe(false);
  expect(hasAnimatedScenery(["box", "haze"], "evening", false, false)).toBe(false);

  expect(hasAnimatedScenery(["box", "haze"], "holiday", false, false)).toBe(true);
  expect(hasAnimatedScenery(["box", "flame"], "morning", false, false)).toBe(true);
  expect(hasAnimatedScenery(["box", "steam"], "evening", false, false)).toBe(true);
  expect(hasAnimatedScenery(["box"], "morning", true, false)).toBe(true);
  expect(hasAnimatedScenery(["box"], "morning", false, true)).toBe(true);
});

test("compact mobile viewports cap canvas DPR to 1 and preserve shared geometries across room switches", async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    storageState: {
      cookies: [],
      origins: [
        {
          origin: "http://127.0.0.1:3000",
          localStorage: [
            {
              name: "cozy-cafe:guest-profile:v1",
              value: JSON.stringify({ name: "PerfGuest" }),
            },
          ],
        },
      ],
    },
  });
  const page = await context.newPage();
  const pageErrors: string[] = [];
  page.on("pageerror", (err) => pageErrors.push(err.message));

  await page.goto("/?style=2", { waitUntil: "domcontentloaded" });
  const canvas = page.getByTestId("world-canvas").locator("canvas");
  await expect(canvas).toBeVisible({ timeout: 30_000 });

  const dimensions = await canvas.evaluate((el) => ({
    width: (el as HTMLCanvasElement).width,
    height: (el as HTMLCanvasElement).height,
    clientWidth: el.clientWidth,
    clientHeight: el.clientHeight,
  }));
  // DPR is capped to 1 on compact/mobile viewports even when deviceScaleFactor is 2.
  expect(dimensions.width).toBe(dimensions.clientWidth);
  expect(dimensions.height).toBe(dimensions.clientHeight);

  // Switch rooms and back to verify shared geometries remain intact after unmount/remount.
  await page.getByRole("button", { name: "Menu", exact: true }).click();
  await page.getByRole("button", { name: "Map", exact: true }).click();
  await page.getByRole("button", { name: /Backroom Arcade/ }).click();
  await expect(page.getByTestId("world-canvas")).toHaveAttribute("data-room-slug", "arcade", { timeout: 20_000 });

  await page.getByRole("button", { name: "Menu", exact: true }).click();
  await page.getByRole("button", { name: "Map", exact: true }).click();
  await page.getByRole("button", { name: /The Hearth & Mug Tavern/ }).click();
  await expect(page.getByTestId("world-canvas")).toHaveAttribute("data-room-slug", "tavern", { timeout: 20_000 });

  expect(pageErrors).toEqual([]);
  await context.close();
});

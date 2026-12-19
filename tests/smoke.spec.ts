import { expect, test } from "@playwright/test";
import type { Camera, Scene } from "three";
import fs from "node:fs";
import path from "node:path";

test("cafe styles switch in place and keep the chat draft and URL", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/?style=1&visit=winter#cafe", { waitUntil: "domcontentloaded" });

  const world = page.getByRole("main");
  const menu = page.getByRole("button", { name: "Menu", exact: true });
  const style = page.getByRole("combobox", { name: "Cafe style" });
  await expect(world).toHaveAttribute("data-cafe-style", "morning", { timeout: 20_000 });
  await expect(page.getByTestId("world-canvas").locator("canvas")).toBeVisible();
  await expect(style).toBeHidden();

  const draft = page.getByLabel("Spatial chat");
  await draft.fill("A table by the window");
  await menu.click();
  await expect(style).toHaveValue("1");
  await expect(style.locator("option:checked")).toHaveText("Sunlit Botanical Cafe, Morning");
  await style.selectOption("2");
  await expect(world).toHaveAttribute("data-cafe-style", "holiday");
  await expect(style.locator("option:checked")).toHaveText("Festive Hearth & Bakery, Twilight");
  await expect(page).toHaveURL(/\?style=2&visit=winter#cafe$/);
  await style.selectOption("0");
  await expect(world).toHaveAttribute("data-cafe-style", "evening");
  await expect(style.locator("option:checked")).toHaveText("Lantern Kissaten, Evening");
  await expect(page).toHaveURL(/\?style=0&visit=winter#cafe$/);
  await style.selectOption("auto");
  await expect(page).toHaveURL(/\?visit=winter#cafe$/);
  await expect(draft).toHaveValue("A table by the window");
  expect(errors).toEqual([]);
});

test("tavern 3D world boots cleanly with spatial chat and bar interaction", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];

  page.on("pageerror", (err) => {
    pageErrors.push(err.message);
  });
  page.on("console", (msg) => {
    if (msg.type() === "error") {
      const text = msg.text();
      // Ignore PartyKit WebSocket reconnect logs when smoke-testing Next.js standalone
      if (!text.includes("1999") && !text.includes("WebSocket")) {
        consoleErrors.push(text);
      }
    }
  });

  // Project a point on each mesh with the actual camera so hover checks
  // follow the room across viewport and camera changes.
  await page.addInitScript(() => {
    const observer = new EventTarget();
    Object.assign(window, { __THREE_DEVTOOLS__: observer });
    observer.addEventListener("observe", (event) => {
      const scene = (event as CustomEvent<Scene>).detail;
      if (!scene.isScene) return;
      scene.onAfterRender = (_renderer, _scene, camera) => {
        if (scene.getObjectByName("local-player")) Object.assign(window, { cafeCamera: camera });
      };
    });
  });
  await page.goto("/?style=2", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { name: "The Hearth & Mug Tavern" })).toBeVisible({ timeout: 20_000 });
  const canvas = page.getByTestId("world-canvas").locator("canvas");
  await expect(canvas).toBeVisible({ timeout: 20_000 });
  await page.waitForFunction(() => "cafeCamera" in window);
  const hover = async (point: [number, number, number]) => {
    const position = await page.evaluate((p) => {
      const camera = (window as Window & { cafeCamera: Camera }).cafeCamera;
      const { x, y } = camera.position.clone().set(...p).project(camera);
      return { x: (1 + x) * innerWidth / 2, y: (1 - y) * innerHeight / 2 };
    }, point);
    await canvas.hover({ position });
  };
  const bar = page.getByRole("button", { name: "Tavern Bar" });
  const arcade = page.getByRole("button", { name: "Backroom Arcade" });
  await expect(bar).toBeHidden();
  await expect(arcade).toBeHidden();
  const outDir = path.join(process.cwd(), "smoke-screenshots");
  fs.mkdirSync(outDir, { recursive: true });
  await page.screenshot({ path: path.join(outDir, "tavern-hud.png") });
  await hover([7.5, 1.2, -1.75]);
  await expect(arcade).toBeVisible();
  await expect(arcade).toHaveCSS("opacity", "1");
  await page.screenshot({ path: path.join(outDir, "arcade-hover.png") });
  await hover([3.94, 1, -3.2]);
  await expect(arcade).toBeHidden();
  await expect(bar).toBeVisible();
  await expect(bar).toHaveCSS("opacity", "1");
  await page.screenshot({ path: path.join(outDir, "bar-hover.png") });

  // Send a spatial chat message
  const chatInput = page.getByLabel("Spatial chat");
  await chatInput.fill("Happy holidays from CI!");
  await chatInput.press("Enter");
  const chatLog = page.getByRole("log", { name: "Nearby spatial chat" });
  await expect(chatLog).toBeVisible();
  await expect(chatLog.getByText("Happy holidays from CI!")).toBeVisible();

  // Wait for WebGL to paint a couple frames before screenshot
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );

  // Capture screenshot artifact for PR review
  await page.screenshot({ path: path.join(outDir, "tavern-smoke.png") });

  // Verify interactable overlay opens and closes cleanly
  await hover([3.94, 1, -3.2]);
  await bar.click();
  await expect(
    page.getByRole("heading", { name: "The Hearth & Mug Bar" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Close" }).first().click();
  await expect(
    page.getByRole("heading", { name: "The Hearth & Mug Bar" }),
  ).toBeHidden();

  // Verify Supabase / fallback state API responds cleanly
  const stateRes = await page.request.put("/api/state/smoke-test/ping", {
    data: { value: { ok: true } },
  });
  expect(stateRes.ok()).toBeTruthy();

  expect(pageErrors, `Uncaught page errors: ${pageErrors.join("; ")}`).toEqual(
    [],
  );
  expect(
    consoleErrors,
    `Console errors: ${consoleErrors.join("; ")}`,
  ).toEqual([]);
});

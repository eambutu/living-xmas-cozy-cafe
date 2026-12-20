import { expect, test } from "@playwright/test";
import { observeWorld, project } from "./world";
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

  const draft = page.getByRole("textbox", { name: "Spatial chat" });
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

  await observeWorld(page);
  await page.goto("/?style=2", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { name: "The Hearth & Mug Tavern" })).toBeVisible({ timeout: 20_000 });
  const canvas = page.getByTestId("world-canvas").locator("canvas");
  await expect(canvas).toBeVisible({ timeout: 20_000 });
  const hover = async (point: [number, number, number]) => {
    await canvas.hover({ position: await project(page, point) });
  };
  const bar = page.getByRole("button", { name: "Order", exact: true });
  const arcade = page.getByRole("button", { name: "Enter Backroom Arcade" });
  await expect(bar).toBeHidden();
  await expect(arcade).toBeHidden();
  const outDir = path.join(process.cwd(), "smoke-screenshots");
  fs.mkdirSync(outDir, { recursive: true });
  await page.screenshot({ path: path.join(outDir, "tavern-hud.png") });
  await hover([7.5, 1.2, -1.75]);
  await expect(arcade).toBeVisible();
  await expect(arcade).toHaveCSS("opacity", "1", { timeout: 15_000 });
  await page.screenshot({ path: path.join(outDir, "arcade-hover.png") });
  await hover([3.94, 1, -3.2]);
  await expect(arcade).toBeHidden();
  await expect(bar).toBeVisible();
  await expect(bar).toHaveCSS("opacity", "1", { timeout: 15_000 });
  await page.screenshot({ path: path.join(outDir, "bar-hover.png") });

  // Send a spatial chat message
  const chatInput = page.getByRole("textbox", { name: "Spatial chat" });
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
  const { version } = await (await page.request.get("/api/state/tavern/smoke-ping")).json();
  const stateRes = await page.request.put("/api/state/tavern/smoke-ping", {
    data: { version, value: { ok: true } },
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

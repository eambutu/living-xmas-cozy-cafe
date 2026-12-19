import { expect, test } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

test("cafe styles switch in place and keep the chat draft and URL", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/?style=1&visit=winter#cafe", { waitUntil: "domcontentloaded" });

  const slider = page.getByRole("slider", { name: "Cafe style" });
  await expect(slider).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('[data-testid="world-canvas"] canvas')).toBeVisible({
    timeout: 20_000,
  });
  await expect(slider).toHaveAttribute("aria-valuetext", "Sunlit Botanical Cafe, Morning");

  const draft = page.getByLabel("Spatial chat");
  await draft.fill("A table by the window");
  await slider.press("ArrowRight");
  await expect(slider).toHaveAttribute("aria-valuetext", "Festive Hearth & Bakery, Twilight");
  await expect(page).toHaveURL(/\?style=2&visit=winter#cafe$/);
  await page.getByRole("button", { name: "Lantern" }).click();
  await expect(slider).toHaveAttribute("aria-valuetext", "Lantern Kissaten, Evening");
  await expect(page).toHaveURL(/\?style=0&visit=winter#cafe$/);
  await expect(draft).toHaveValue("A table by the window");
  expect(errors).toEqual([]);
});

test("tavern 3D world boots cleanly with spatial chat and bar interaction", async ({
  page,
}) => {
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

  await page.goto("/", { waitUntil: "domcontentloaded" });

  // Verify HUD, 3D canvas, and room/interactable controls render with semantic selectors
  await expect(
    page.getByRole("heading", { name: "The Hearth & Mug Tavern" }),
  ).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('[data-testid="world-canvas"] canvas')).toBeVisible({
    timeout: 20_000,
  });
  await expect(
    page.getByRole("button", { name: /Tavern Bar/ }).first(),
  ).toBeVisible({
    timeout: 20_000,
  });
  await expect(
    page.getByRole("button", { name: "Backroom Arcade" }).first(),
  ).toBeVisible({
    timeout: 20_000,
  });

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
  const outDir = path.join(process.cwd(), "smoke-screenshots");
  fs.mkdirSync(outDir, { recursive: true });
  await page.screenshot({ path: path.join(outDir, "tavern-smoke.png") });

  // Verify interactable overlay opens and closes cleanly
  await page.getByRole("button", { name: /Tavern Bar/ }).first().click();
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

import { expect, test } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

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

  // Verify HUD, 3D canvas, and 3D scene labels render (strict-mode safe with multi-room HUD switcher)
  await expect(
    page.getByRole("heading", { name: "The Hearth & Mug Tavern" }),
  ).toBeVisible();
  await expect(page.locator('[data-testid="world-canvas"] canvas')).toBeVisible({
    timeout: 15_000,
  });
  await expect(page.getByText("Tavern Bar").first()).toBeVisible({
    timeout: 15_000,
  });
  await expect(page.getByText("Backroom Arcade").first()).toBeVisible();

  // Send a spatial chat message
  const chatInput = page.getByPlaceholder("Say something cozy...");
  await chatInput.fill("Happy holidays from CI!");
  await chatInput.press("Enter");
  await expect(page.getByText("Happy holidays from CI!").first()).toBeVisible();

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

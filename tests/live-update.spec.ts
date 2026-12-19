import { expect, test } from "@playwright/test";

// Compact 16:9 desktop viewport cuts SwiftShader CPU pixel work while staying at >=1024px desktop layout.
test.use({ viewport: { width: 1024, height: 576 } });

test("version endpoint returns no-store JSON payload", async ({ request }) => {
  const res = await request.get("/api/version");
  expect(res.ok()).toBeTruthy();
  expect(res.headers()["cache-control"]).toContain("no-store");

  const body = (await res.json()) as {
    version: string;
    commitMessage: string;
  };
  expect(typeof body.version).toBe("string");
  expect(body.version.length).toBeGreaterThan(0);
  expect(typeof body.commitMessage).toBe("string");
});

test("live update notice collapses rapid deploys and reloads player in place", async ({
  page,
}) => {
  test.setTimeout(90_000);
  let versionCallCount = 0;

  await page.route("**/api/version", async (route) => {
    versionCallCount += 1;
    if (versionCallCount === 1) {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        headers: { "Cache-Control": "no-store" },
        body: JSON.stringify({
          version: "sha-111",
          commitMessage: "Initial deploy",
        }),
      });
      return;
    }
    if (versionCallCount === 2) {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        headers: { "Cache-Control": "no-store" },
        body: JSON.stringify({
          version: "sha-222",
          commitMessage: "Add snowy lantern patio",
        }),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { "Cache-Control": "no-store" },
      body: JSON.stringify({
        version: "sha-333",
        commitMessage: "Warm up cocoa steam",
      }),
    });
  });

  await page.clock.install();
  await page.goto("/", { waitUntil: "domcontentloaded" });

  await expect(
    page.getByRole("heading", { name: "The Hearth & Mug Tavern" }),
  ).toBeVisible();
  await expect
    .poll(() => versionCallCount, { timeout: 10_000 })
    .toBeGreaterThanOrEqual(1);

  // Rename player so we can verify profile restoration across reload
  await page.getByRole("button", { name: /^Rename / }).click();
  const nameInput = page.getByLabel("Display name");
  await nameInput.fill("Mochi");
  await page.getByRole("button", { name: "Yuzu Capybara" }).click();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("button", { name: "Rename Mochi" })).toBeVisible();

  // Trigger first live update poll (30s)
  await page.clock.fastForward(30_000);
  const status = page.getByRole("status");
  await expect(status).toBeVisible();
  await expect(status.getByText("New in the cafe")).toBeVisible();
  await expect(status.getByText("Add snowy lantern patio")).toBeVisible();

  // Trigger a second rapid deploy poll (30s) and verify it collapses cleanly
  await page.clock.fastForward(30_000);
  await expect(status.getByText("Warm up cocoa steam")).toBeVisible();
  await expect(status.getByText("Add snowy lantern patio")).toHaveCount(0);
  await expect(
    status.getByRole("button", { name: "Reload in place" }),
  ).toHaveCount(1);

  // Resume real timers before reloading so Next.js hydration and navigation complete cleanly
  await page.clock.resume();

  // Isolate snapshot restoration from the ordinary localStorage preference.
  await page.evaluate(() => {
    localStorage.setItem("cozy-cafe:avatar", "snow-fox");
    localStorage.removeItem("cozy-cafe:guest-profile:v1");
  });

  // Click "Reload in place" and verify profile is restored & sessionStorage cleared
  await Promise.all([
    page.waitForEvent("domcontentloaded"),
    status.getByRole("button", { name: "Reload in place" }).click(),
  ]);

  const profile = page.getByRole("button", { name: "Rename Mochi" });
  await expect(profile).toBeVisible();
  await profile.click();
  await expect(page.getByRole("button", { name: "Yuzu Capybara" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  const leftoverSnapshot = await page.evaluate(() =>
    window.sessionStorage.getItem("cozy-cafe:reload-snapshot:v1"),
  );
  expect(leftoverSnapshot).toBeNull();
});

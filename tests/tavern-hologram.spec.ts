import { expect, test } from "@playwright/test";
import { parseIssue } from "../src/app/api/github/feed/parse";
import { emptyMessage, reels } from "../src/content/interactables/tavern-hologram/reels";
import { sampleFeed, type WorldFeed } from "../src/sdk/worldFeed";
import { visit } from "./basement-helpers";
import { project } from "./world";

function projectionFeed(): WorldFeed {
  const issues = ["status:in-progress", "status:ready", "status:triage"].flatMap((label, index) =>
    parseIssue({ number: 80 + index, title: ["Cocoa bar", "Lantern path", "Frosted window"][index],
      state: "open", updated_at: "2026-12-20T04:50:00Z", labels: ["roadmap", label] }));
  const draft = { ...sampleFeed.pulls[0], number: 88, title: "Fireside games", state: "open" as const,
    merged: false, mergedAt: undefined, draft: true, updatedAt: "2026-12-20T04:55:00Z" };
  return { issues, pulls: [draft, ...sampleFeed.pulls.slice(0, 2)], sampleIssues: false, samplePulls: false };
}

test("hologram reels show recent work first, skipping triage, unmerged closures and fictional issues", () => {
  const feed = projectionFeed();
  feed.issues.push({ ...feed.issues[0], number: 93, state: "closed", status: "Shipped" });
  feed.pulls.push({ ...feed.pulls[0], number: 94, state: "closed" });
  expect(reels(feed).map(items => items.map(item => item.number))).toEqual([[93, 40, 42], [88, 80], [81]]);
  feed.pulls[0].linkedIssues = [80, 93];
  expect(reels(feed).map(items => items.map(item => item.number))).toEqual([[40, 42], [88], [81]]);
  expect(reels(sampleFeed)).toEqual([sampleFeed.pulls, [], []]);
  expect(emptyMessage(sampleFeed, "Building")).toBe("Live data unavailable");
  expect(emptyMessage(sampleFeed, "Queued")).toBe("Live data unavailable");
  expect(emptyMessage({ ...feed, samplePulls: true }, "Queued")).toBe("No recent work");
  expect(reels({ ...feed, issues: [], pulls: [] })).toEqual([[], [], []]);
});

test.describe("house hologram on a phone", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });
  test("the focused stage button clears the tutorial in landscape", async ({ page }) => {
    await page.setViewportSize({ width: 844, height: 390 });
    await page.addInitScript(() => localStorage.setItem("cozy-cafe:tutorial:v1", "idea"));
    // Beside the switch but outside the house's interaction radius.
    await visit(page, "basement", [2.2, 0, -1.9]);
    await expect(page.locator('[data-target="tavern-hologram"]')).toHaveCount(0);
    const guide = page.getByRole("complementary", { name: "Tavern tutorial" });
    await expect(guide).toBeVisible();
    const stage = page.getByRole("button", { name: /Change stage:/ });
    await stage.focus();
    await expect(stage).toBeInViewport({ ratio: 1 });
    const tip = (await guide.boundingBox())!;
    expect((await stage.boundingBox())!.y).toBeGreaterThan(tip.y + tip.height);
    await page.keyboard.press("Space");
    await expect(stage).toHaveAccessibleName("Change stage: Building");
  });

  test("keyboard focus stays visible even when the physical switch is offscreen", async ({ page }) => {
    await visit(page, "basement", [-1.95, 0, 1.25]);
    await expect(page.getByTestId("room-veil")).toHaveCSS("opacity", "0", { timeout: 30_000 });
    const point = await project(page, [2.06, 1.22, -0.34]);
    expect(point.x).toBeGreaterThan(390);
    const stage = page.getByRole("button", { name: /Change stage:/ });
    await stage.focus();
    await expect(stage).toBeInViewport({ ratio: 1 });
    await page.keyboard.press("Space");
    await expect(stage).toHaveAccessibleName("Change stage: Building");
  });

  test("tap the switch to choose a reel and the house to cycle it", async ({ page }) => {
    test.setTimeout(100_000);
    await page.route("**/api/github/feed", route => route.fulfill({ json: projectionFeed() }));
    await visit(page, "basement", [1.05, 0, 5.1]);
    await expect(page.getByTestId("room-veil")).toHaveCSS("opacity", "0", { timeout: 30_000 });
    const tap = async (target: "switch" | "house", expected: number) => {
      const point = await project(page, target === "switch" ? [2.06, 1.22, -0.34] : [0, 1.65, -0.2]);
      await page.touchscreen.tap(point.x, point.y);
      await page.waitForFunction(n => !!window.cafeScene.getObjectByName("projection:" + n), expected);
    };
    await tap("house", 42);
    await tap("house", 40);
    await tap("switch", 88);
    await tap("house", 80);
    await page.screenshot({ path: "smoke-screenshots/hologram-phone.png" });
    await tap("switch", 81);
    await tap("switch", 40);
  });
});

test("the inspection shortcut cycles a nearby hologram", async ({ page }) => {
  await page.route("**/api/github/feed", route => route.fulfill({ json: projectionFeed() }));
  await visit(page, "basement", [2.18, 0, 0.81]);
  const inspect = page.locator('[data-target="tavern-hologram"]');
  await expect(inspect).toHaveAttribute("aria-keyshortcuts", "E");
  await expect(page.getByTestId("room-veil")).toHaveCSS("opacity", "0", { timeout: 30_000 });
  await page.screenshot({ path: "smoke-screenshots/basement-diorama.png" });
  await page.keyboard.press("e");
  await page.waitForFunction(() => !!window.cafeScene.getObjectByName("projection:42"));
  const house = await project(page, [0, 1.65, -0.2]);
  await page.mouse.click(house.x, house.y);
  await page.waitForFunction(() => !!window.cafeScene.getObjectByName("projection:40"));
  const stage = page.getByRole("button", { name: /Change stage:/ });
  await stage.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("textbox", { name: "Spatial chat" })).toBeFocused();
  await expect(stage).toHaveAccessibleName("Change stage: Shipped");
  await stage.focus();
  await page.keyboard.press("Space");
  await expect(stage).toHaveAccessibleName("Change stage: Building");
  await page.keyboard.press("Space");
  await expect(stage).toHaveAccessibleName("Change stage: Queued");
});

import { expect, test } from "@playwright/test";
import { formatUpdatedAgo } from "../src/content/interactables/world-feed/FeedControls";
import { sampleFeed, type FactoryNetwork, type WorldFeed } from "../src/sdk/worldFeed";

function makeFeed(title: string, number: number): WorldFeed {
  return {
    sampleIssues: false,
    samplePulls: false,
    issues: [{
      ...sampleFeed.issues[0],
      number,
      title,
      area: "Factory",
      status: "Queued",
      dependsOn: [],
      updatedAt: "2026-12-30T12:00:00Z",
    }],
    pulls: [],
  };
}

function makeNetwork(title: string, number: number): FactoryNetwork {
  return {
    humans: [{ id: "name:maple", name: "Maple", count: 1 }],
    nodes: [{
      number,
      kind: "issue",
      title,
      area: "Factory",
      stage: "Queued",
      author: "Maple",
      human: "name:maple",
      weight: 1,
    }],
    edges: [{ kind: "human", from: "name:maple", to: number }],
    totals: { nodes: 1, human: 1, agent: 0, infra: 0 },
    generatedAt: "2026-12-30T12:00:00Z",
  };
}

test("formatUpdatedAgo formats relative refresh timestamps", () => {
  const now = 1_780_000_000_000;
  expect(formatUpdatedAgo(null, now)).toBe("");
  expect(formatUpdatedAgo(now - 2_000, now)).toBe("Updated just now");
  expect(formatUpdatedAgo(now - 18_000, now)).toBe("Updated 18s ago");
  expect(formatUpdatedAgo(now - 125_000, now)).toBe("Updated 2m ago");
  expect(formatUpdatedAgo(now - 7_200_000, now)).toBe("Updated 2h ago");
});

test("World Feed manual Refresh button updates feed, throttles rapid clicks, and refreshes active Agent Network", async ({ page }) => {
  let feedCalls = 0;
  let networkCalls = 0;

  await page.route("**/api/github/feed*", async route => {
    const url = new URL(route.request().url());
    if (url.searchParams.get("network") === "1") {
      networkCalls++;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(makeNetwork(`Network v${networkCalls}`, 900 + networkCalls)),
      });
      return;
    }
    if (url.searchParams.get("prompters") === "1") {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify([]) });
      return;
    }
    feedCalls++;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(makeFeed(feedCalls === 1 ? "Initial factory item" : `Refreshed factory item ${feedCalls}`, 800 + feedCalls)),
    });
  });

  await page.goto("/?room=basement&open=world-feed", { waitUntil: "domcontentloaded" });
  const dialog = page.getByRole("dialog", { name: "Devin World Feed" });
  await expect(dialog).toBeVisible({ timeout: 20_000 });
  await expect(dialog.getByRole("link", { name: /Initial factory item/ })).toBeVisible({ timeout: 15_000 });
  await expect(dialog.getByTestId("world-feed-updated")).toContainText("Updated");

  const callsBeforeClick = feedCalls;
  const refreshBtn = dialog.getByTestId("world-feed-refresh");
  await expect(refreshBtn).toBeVisible();
  await refreshBtn.click();

  await expect(dialog.getByRole("link", { name: /Refreshed factory item/ })).toBeVisible({ timeout: 10_000 });
  expect(feedCalls).toBe(callsBeforeClick + 1);

  // Clicking again immediately is throttled client-side (5s cooldown)
  const callsAfterFirstManual = feedCalls;
  await refreshBtn.click();
  await page.waitForTimeout(250);
  expect(feedCalls).toBe(callsAfterFirstManual);

  // Switch to Agent Network view; after cooldown expires, Refresh refreshes both feed and network
  await dialog.getByLabel("View").selectOption("Agent network");
  await expect.poll(() => networkCalls, { timeout: 10_000 }).toBeGreaterThanOrEqual(1);
  const netBefore = networkCalls;
  const feedBefore = feedCalls;
  await page.waitForTimeout(5_100);
  await refreshBtn.click();
  await expect.poll(() => networkCalls, { timeout: 10_000 }).toBe(netBefore + 1);
  expect(feedCalls).toBe(feedBefore + 1);
});

test("World Feed pauses polling when hidden and refreshes once when tab regains visibility", async ({ page }) => {
  let feedCalls = 0;

  await page.addInitScript(() => {
    let state: DocumentVisibilityState = "visible";
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => state,
    });
    (window as unknown as { __setVisibility: (next: DocumentVisibilityState) => void }).__setVisibility = next => {
      state = next;
      document.dispatchEvent(new Event("visibilitychange"));
    };
  });

  await page.route("**/api/github/feed*", async route => {
    const url = new URL(route.request().url());
    if (url.searchParams.has("prompters") || url.searchParams.has("network")) {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify([]) });
      return;
    }
    feedCalls++;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(makeFeed(feedCalls === 1 ? "Before tab switch" : `After tab return ${feedCalls}`, 850 + feedCalls)),
    });
  });

  await page.goto("/?room=basement&open=world-feed", { waitUntil: "domcontentloaded" });
  const dialog = page.getByRole("dialog", { name: "Devin World Feed" });
  await expect(dialog.getByRole("link", { name: /Before tab switch/ })).toBeVisible({ timeout: 20_000 });

  const callsBeforeHide = feedCalls;
  // Rapid hidden -> visible -> hidden -> visible collapses into a single debounced refresh
  await page.evaluate(() => {
    const setVis = (window as unknown as { __setVisibility: (next: DocumentVisibilityState) => void }).__setVisibility;
    setVis("hidden");
    setVis("visible");
    setVis("hidden");
    setVis("visible");
  });

  await expect(dialog.getByRole("link", { name: /After tab return/ })).toBeVisible({ timeout: 10_000 });
  await page.waitForTimeout(500);
  expect(feedCalls).toBe(callsBeforeHide + 1);
});

test("World Feed Refresh button meets mobile touch target size and works without horizontal overflow", async ({ page }) => {
  let feedCalls = 0;
  await page.setViewportSize({ width: 390, height: 844 });

  await page.route("**/api/github/feed*", async route => {
    const url = new URL(route.request().url());
    if (url.searchParams.has("prompters") || url.searchParams.has("network")) {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify([]) });
      return;
    }
    feedCalls++;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(makeFeed(feedCalls === 1 ? "Mobile initial item" : "Mobile refreshed item", 880 + feedCalls)),
    });
  });

  await page.goto("/?room=basement&open=world-feed", { waitUntil: "domcontentloaded" });
  const dialog = page.getByRole("dialog", { name: "Devin World Feed" });
  await expect(dialog.getByRole("link", { name: /Mobile initial item/ })).toBeVisible({ timeout: 20_000 });

  const refreshBtn = dialog.getByTestId("world-feed-refresh");
  await expect(refreshBtn).toBeVisible();
  const box = await refreshBtn.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.height).toBeGreaterThanOrEqual(44);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);

  await refreshBtn.click();
  await expect(dialog.getByRole("link", { name: /Mobile refreshed item/ })).toBeVisible({ timeout: 10_000 });
});

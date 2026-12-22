import { expect, test } from "@playwright/test";
import { parseHealth, parseRecentCi } from "../src/app/api/github/feed/parse";
import { factoryHealth } from "../src/content/interactables/world-feed/health";
import { repoUrl, type Change, type WorldFeed } from "../src/sdk/worldFeed";

const NOW = Date.parse("2026-12-21T18:00:00Z");

function pr(number: number, overrides: Partial<Change> = {}): Change {
  return {
    number,
    title: `Factory PR #${number}`,
    state: "open",
    merged: false,
    author: "devin-ai-integration[bot]",
    url: `${repoUrl}/pull/${number}`,
    updatedAt: new Date(NOW - 5 * 60_000).toISOString(),
    labels: [],
    ...overrides,
  };
}

function baseFeed(overrides: Partial<WorldFeed> = {}): WorldFeed {
  return {
    pulls: [],
    issues: [],
    samplePulls: false,
    sampleIssues: false,
    ...overrides,
  };
}

function healthIssueRow(generatedAt: string, overrides: {
  mergesPerHour?: number;
  mergeBuckets?: number[];
  queueMinutes?: number | null;
  redMinutes?: number | null;
} = {}) {
  return {
    number: 242,
    title: "Factory health",
    state: "open",
    updated_at: generatedAt,
    user: { login: "github-actions[bot]" },
    body: [
      "<!-- factory-health:start -->",
      "```json",
      JSON.stringify({
        generatedAt,
        main: { redMinutes: overrides.redMinutes ?? 0 },
        windows: {
          "2h": {
            queueMinutes: { p50: overrides.queueMinutes === undefined ? 1.5 : overrides.queueMinutes },
            mergesPerHour: overrides.mergesPerHour ?? 6,
            ...(overrides.mergeBuckets ? { mergeBuckets: overrides.mergeBuckets } : {}),
          },
        },
      }),
      "```",
      "<!-- factory-health:end -->",
    ].join("\n"),
  };
}

test("recentCi takes precedence over open-PR checks and falls back cleanly when absent", () => {
  const openPrs = [
    pr(1, { checks: "failed" }),
    pr(2, { checks: "running" }),
    pr(3, { checks: "passed" }),
  ];

  // recentCi takes precedence over open-PR completed checks
  const withRecent = factoryHealth(
    baseFeed({ pulls: openPrs, recentCi: { passed: 17, completed: 20 } }),
    NOW,
  );
  expect(withRecent.ci).toBe("85%");
  expect(withRecent.ciDetail).toBe("17 of 20 recent runs");
  // Open failure still drives condition status
  expect(withRecent.status).toBe("Needs Attention");

  // Without recentCi, falls back to completed open-PR checks (1 passed of 2 completed)
  const withoutRecent = factoryHealth(baseFeed({ pulls: openPrs }), NOW);
  expect(withoutRecent.ci).toBe("50%");
  expect(withoutRecent.ciDetail).toBe("1 of 2 open PRs");

  // Running open PRs with no recentCi report "Checks in progress"
  const pendingOnly = factoryHealth(baseFeed({ pulls: [pr(4, { checks: "running" })] }), NOW);
  expect(pendingOnly.ci).toBe("—");
  expect(pendingOnly.ciDetail).toBe("Checks in progress");
  expect(pendingOnly.status).toBe("Busy");

  // parseRecentCi ignores runs older than 24h and incomplete runs
  const parsed = parseRecentCi({
    workflow_runs: [
      { status: "completed", conclusion: "success", updated_at: new Date(NOW - 30 * 60_000).toISOString() },
      { status: "completed", conclusion: "failure", updated_at: new Date(NOW - 60 * 60_000).toISOString() },
      { status: "completed", conclusion: "timed_out", updated_at: new Date(NOW - 2 * 60 * 60_000).toISOString() },
      { status: "in_progress", conclusion: null, updated_at: new Date(NOW - 60_000).toISOString() },
      { status: "completed", conclusion: "success", updated_at: new Date(NOW - 25 * 60 * 60_000).toISOString() },
    ],
  }, NOW);
  expect(parsed).toEqual({ passed: 1, completed: 3 });
});

test("2h throughput buckets stay accurate under high open-PR counts and prefer mergedAt", () => {
  // 30 open PRs fill the board (0 visible merged PRs in pulls[])
  const thirtyOpen = Array.from({ length: 30 }, (_, i) => pr(100 + i, { checks: "running" }));

  // With #242 report mergeBuckets, throughput chart and rate stay accurate
  const withBuckets = factoryHealth(
    baseFeed({
      pulls: thirtyOpen,
      health: {
        mergesPerHour: 9,
        mergeBuckets: [1, 3, 2, 4, 5, 3],
        queueMinutes: 2.4,
        redMinutes: 0,
        generatedAt: new Date(NOW - 10 * 60_000).toISOString(),
      },
    }),
    NOW,
  );
  expect(withBuckets.hasMergeData).toBe(true);
  expect(withBuckets.reportBuckets).toBe(true);
  expect(withBuckets.buckets).toEqual([1, 3, 2, 4, 5, 3]);
  expect(withBuckets.peak).toBe(5);
  expect(withBuckets.rate).toBe("9.0");

  // Without report mergeBuckets, 30 open PRs cannot fabricate merge history
  const withoutBuckets = factoryHealth(baseFeed({ pulls: thirtyOpen }), NOW);
  expect(withoutBuckets.hasMergeData).toBe(false);
  expect(withoutBuckets.rate).toBe("—");
  expect(withoutBuckets.buckets).toEqual([0, 0, 0, 0, 0, 0]);

  // Direct merged PR bucketing prefers mergedAt over updatedAt and excludes stale/future timestamps
  const mergedPulls: Change[] = [
    // Bucket 5 (0-19m ago)
    pr(201, { state: "closed", merged: true, mergedAt: new Date(NOW - 5 * 60_000).toISOString() }),
    // Bucket 4 (20-39m ago)
    pr(202, { state: "closed", merged: true, mergedAt: new Date(NOW - 25 * 60_000).toISOString() }),
    // Bucket 0 (100-119m ago)
    pr(203, { state: "closed", merged: true, mergedAt: new Date(NOW - 115 * 60_000).toISOString() }),
    // Merged 4h ago but commented 2m ago -> must NOT enter 2h buckets
    pr(204, {
      state: "closed",
      merged: true,
      mergedAt: new Date(NOW - 4 * 60 * 60_000).toISOString(),
      updatedAt: new Date(NOW - 2 * 60_000).toISOString(),
    }),
    // Future timestamp -> excluded
    pr(205, { state: "closed", merged: true, mergedAt: new Date(NOW + 10 * 60_000).toISOString() }),
  ];
  const estimated = factoryHealth(baseFeed({ pulls: mergedPulls }), NOW);
  expect(estimated.hasMergeData).toBe(true);
  expect(estimated.hasMergeTimes).toBe(true);
  expect(estimated.buckets).toEqual([1, 0, 0, 0, 1, 1]);
  expect(estimated.rate).toBe("≈1.5");
});

test("#242 stale-age indicator distinguishes fresh snapshots from 1h+ aged snapshots", () => {
  const freshIso = new Date(NOW - 45 * 60_000).toISOString();
  const oneHourIso = new Date(NOW - 65 * 60_000).toISOString();
  const expiredIso = new Date(NOW - 25 * 60 * 60_000).toISOString();

  const freshParsed = parseHealth(healthIssueRow(freshIso, { mergesPerHour: 6, mergeBuckets: [2, 2, 2, 2, 2, 2] }), NOW);
  expect(freshParsed).toBeDefined();
  const fresh = factoryHealth(baseFeed({ health: freshParsed }), NOW);
  expect(fresh.reportAge).toBeNull();
  expect(fresh.rateDetail).toBe("Last 2 hours");
  expect(fresh.queueDetail).toBe("Last 2 hours");
  expect(fresh.redDetail).toBe("Current duration");

  const staleParsed = parseHealth(healthIssueRow(oneHourIso, { mergesPerHour: 6, mergeBuckets: [2, 2, 2, 2, 2, 2] }), NOW);
  expect(staleParsed).toBeDefined();
  const stale = factoryHealth(baseFeed({ health: staleParsed }), NOW);
  expect(stale.reportAge).toBe("1h ago");
  expect(stale.rateDetail).toBe("Last 2h · 1h ago");
  expect(stale.queueDetail).toBe("Last 2h · 1h ago");
  expect(stale.redDetail).toBe("Snapshot · 1h ago");

  // Snapshots older than 24h are rejected by parseHealth
  expect(parseHealth(healthIssueRow(expiredIso), NOW)).toBeUndefined();
});

test("Main red, Needs Attention, Busy, Healthy, and Unavailable state transitions", () => {
  const greenHealth = { mergesPerHour: 4, queueMinutes: 2, redMinutes: 0 };

  // Main red takes highest precedence
  const mainRed = factoryHealth(
    baseFeed({
      health: { ...greenHealth, redMinutes: 14 },
      pulls: [pr(1, { checks: "passed" })],
      recentCi: { passed: 10, completed: 10 },
    }),
    NOW,
  );
  expect(mainRed.status).toBe("Needs Attention");
  expect(mainRed.reason).toBe("Main is red");
  expect(mainRed.red).toBe("14m");

  // Failed open PR check -> Needs Attention even when main is green
  const failedPr = factoryHealth(
    baseFeed({ health: greenHealth, pulls: [pr(2, { checks: "failed" })] }),
    NOW,
  );
  expect(failedPr.status).toBe("Needs Attention");
  expect(failedPr.reason).toBe("Failed checks or merge conflicts");

  // Merge conflict -> Needs Attention
  const conflictPr = factoryHealth(
    baseFeed({ health: greenHealth, pulls: [pr(3, { checks: "passed", conflicts: true })] }),
    NOW,
  );
  expect(conflictPr.status).toBe("Needs Attention");
  expect(conflictPr.reason).toBe("Failed checks or merge conflicts");

  // Median queue > 10m -> Busy
  const queued = factoryHealth(
    baseFeed({ health: { ...greenHealth, queueMinutes: 12.5 } }),
    NOW,
  );
  expect(queued.status).toBe("Busy");
  expect(queued.reason).toBe("Median queue over 10 min");

  // Checks in progress -> Busy
  const running = factoryHealth(
    baseFeed({ health: greenHealth, pulls: [pr(4, { checks: "pending" })] }),
    NOW,
  );
  expect(running.status).toBe("Busy");
  expect(running.reason).toBe("Checks in progress");

  // Clean main + no failures/pending -> Healthy
  const healthy = factoryHealth(
    baseFeed({ health: greenHealth, pulls: [pr(5, { checks: "passed" })] }),
    NOW,
  );
  expect(healthy.status).toBe("Healthy");
  expect(healthy.reason).toBe("No reported failures");

  // Cancelled open PR is not cleared to Healthy by recentCi
  const cancelled = factoryHealth(
    baseFeed({ pulls: [pr(6, { checks: "cancelled" })], recentCi: { passed: 5, completed: 5 } }),
    NOW,
  );
  expect(cancelled.status).toBe("Unavailable");

  // Sample archive with no live data -> Unavailable
  const unavailable = factoryHealth(
    { pulls: [], issues: [], samplePulls: true, sampleIssues: true },
    NOW,
  );
  expect(unavailable.status).toBe("Unavailable");
});

for (const mobile of [false, true]) {
  const device = mobile ? "mobile" : "desktop";
  test.describe("Factory Health UI on " + device, () => {
    test.use({
      hasTouch: mobile,
      isMobile: mobile,
      viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 800 },
    });

    test("renders recentCi precedence, 2h throughput buckets, stale age, and Needs Attention state", async ({ page }) => {
      const staleAt = new Date(Date.now() - 90 * 60_000).toISOString();
      const feed: WorldFeed = {
        samplePulls: false,
        sampleIssues: false,
        issues: [],
        pulls: Array.from({ length: 30 }, (_, i) => pr(300 + i, {
          checks: i === 0 ? "failed" : "running", labels: i < 6 ? ["area:factory"] : [],
        })),
        recentCi: { passed: 19, completed: 20 },
        health: {
          mergesPerHour: 12,
          mergeBuckets: [2, 4, 5, 3, 6, 4],
          queueMinutes: 1.5,
          redMinutes: 7,
          generatedAt: staleAt,
        },
      };

      await page.route("**/api/github/feed", route => route.fulfill({ json: feed }));
      await page.goto("/?open=factory-health");
      const sheet = page.getByRole("dialog", { name: "Factory Health" });

      const panel = sheet.getByRole("region", { name: "Factory health" });
      await expect(panel).toContainText("Needs Attention");
      await expect(panel).toContainText("Main is red");
      await expect(panel).toContainText("30 open PRs");
      await expect(panel).toContainText("95%");
      await expect(panel).toContainText("19 of 20 recent runs");
      await expect(panel).toContainText("Last 2h · 1h ago");
      await expect(panel).toContainText("Snapshot · 1h ago");
      await expect(
        panel.getByRole("img", { name: /Merged PRs per 20 minutes, oldest first: 2, 4, 5, 3, 6, 4/ }),
      ).toBeVisible();

      if (mobile) await page.setViewportSize({ width: 320, height: 640 });
      await expect(panel.getByRole("heading", { name: "Recent Factory optimizations · 6" })).toBeVisible();
      await expect(panel.getByRole("article")).toHaveCount(5);
      const more = panel.locator("summary").filter({ hasText: "Show 1 more" });
      if (mobile) await more.tap();
      else await more.click();
      await expect(panel.getByRole("article")).toHaveCount(6);
      await expect(panel.getByRole("link", { name: /^PR #305/ })).toHaveAttribute("href", feed.pulls[5].url);
      expect(await sheet.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    });
  });
}

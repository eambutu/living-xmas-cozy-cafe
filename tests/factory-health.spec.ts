import { expect, test } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { feedCache } from "../src/app/api/github/feed/cache";
import { summarizeIntake } from "../src/app/api/github/feed/intakeSafety";
import { GET } from "../src/app/api/github/feed/route";
import {
  clearMemoryAuditEvents, MAX_SUMMARY_ROWS, readSafetyRows, seedMemoryAuditEvent,
} from "../src/app/api/github/intake/audit";
import { parseHealth, parseRecentCi } from "../src/app/api/github/feed/parse";
import { factoryHealth } from "../src/content/interactables/world-feed/health";
import { repoUrl, type Change, type WorldFeed } from "../src/sdk/worldFeed";

const NOW = Date.parse("2026-12-21T18:00:00Z");
const privateText = "private blocked submission";

test("intake windows include the cutoff, count only block reasons and cap the top three", () => {
  const row = (hours: number, reason_code: string, verdict: "block" | "review" | "allow" = "block") => ({
    verdict, reason_code, created_at: new Date(NOW - hours * 3600000).toISOString(),
  });
  const summary = summarizeIntake([
    row(0, "spam"), row(24, "spam"), row(24, "link"), row(23, "prompt-injection"),
    row(2, "spam", "review"), row(25, "benign", "allow"), row(168, "griefing"),
    row(169, "spam"), row(-1, "spam"),
  ], NOW);
  expect(summary["24h"]).toEqual({
    allow: 0, review: 1, block: 4, topBlockReasons: [
      { reasonCode: "spam", count: 2 }, { reasonCode: "link", count: 1 },
      { reasonCode: "prompt-injection", count: 1 },
    ],
  });
  expect(summary["7d"]).toEqual({
    allow: 1, review: 1, block: 5, topBlockReasons: [
      { reasonCode: "spam", count: 2 }, { reasonCode: "griefing", count: 1 },
      { reasonCode: "link", count: 1 },
    ],
  });
});

test("safety reads project only metrics, page through server caps and reject incomplete counts", async () => {
  const queries: URL[] = [];
  let total = 2;
  const client = createClient("https://storage.test", "test-only", {
    global: { fetch: async input => {
      const url = new URL(String(input));
      queries.push(url);
      if (!total) return Response.json({ message: privateText }, { status: 403 });
      const offset = url.searchParams.get("offset");
      return Response.json([{ verdict: "block", reason_code: "spam", created_at: new Date(NOW).toISOString() }], {
        headers: { "Content-Range": `${offset}-${offset}/${total}` },
      });
    } },
  });
  expect(await readSafetyRows(NOW, client)).toHaveLength(2);
  expect(queries.map(url => url.searchParams.get("offset"))).toEqual(["0", "1"]);
  for (const url of queries) {
    expect(url.pathname).toBe("/rest/v1/intake_audit_events");
    expect(url.searchParams.get("select")).toBe("created_at,verdict,reason_code");
    expect(url.searchParams.getAll("created_at")).toEqual(["gte.2026-12-14T18:00:00.000Z", "lte.2026-12-21T18:00:00.000Z"]);
  }
  total = MAX_SUMMARY_ROWS + 1;
  expect(await readSafetyRows(NOW, client)).toBeNull();
  total = 0;
  expect(await readSafetyRows(NOW, client)).toBeNull();
});

test("public feed caches only aggregate counts and never publishes audit fields or arbitrary codes", async () => {
  const originalFetch = globalThis.fetch;
  const env = process.env;
  const cached = { until: feedCache.until, result: feedCache.result };
  const read = async () => (await GET(new Request("http://localhost/api/github/feed"))).json();
  try {
    process.env = { ...env, NODE_ENV: "test", SUPABASE_URL: "", SUPABASE_SERVICE_ROLE_KEY: "" };
    globalThis.fetch = async () => Response.json([]);
    clearMemoryAuditEvents();
    feedCache.until = 0;
    expect((await read()).intakeSafety).toBeNull();
    const sensitive = { snippet: privateText, github_user: "private-guest", ip_hash: "a".repeat(64), signals: ["private-signal"] };
    seedMemoryAuditEvent({ ...sensitive, verdict: "block", reason_code: "private-guest" });
    seedMemoryAuditEvent({ ...sensitive, verdict: "allow", reason_code: "benign" });
    seedMemoryAuditEvent({ ...sensitive, verdict: "review", reason_code: "borderline-risk" });
    feedCache.until = 0;
    const feed = await read();
    const counts = { allow: 1, review: 1, block: 1, topBlockReasons: [{ reasonCode: "other", count: 1 }] };
    expect(feed.intakeSafety).toEqual({ "24h": counts, "7d": counts });
    for (const value of Object.values(sensitive).flat()) expect(JSON.stringify(feed)).not.toContain(value);
    clearMemoryAuditEvents();
    expect((await read()).intakeSafety).toEqual(feed.intakeSafety);

    // A feed read before configuration must not permanently disable storage.
    process.env.SUPABASE_URL = "https://storage.test";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "test-only";
    let available = true;
    globalThis.fetch = async input => {
      if (!String(input).includes("/rest/v1/intake_audit_events")) return Response.json([]);
      if (!available) return Response.json({ message: privateText }, { status: 403 });
      return Response.json([{
        ...sensitive, created_at: new Date(Date.now() - 60000).toISOString(), verdict: "block", reason_code: "spam",
      }], { headers: { "Content-Range": "0-0/1" } });
    };
    feedCache.until = 0;
    const live = await read();
    expect(live.intakeSafety["24h"]).toEqual({
      allow: 0, review: 0, block: 1, topBlockReasons: [{ reasonCode: "spam", count: 1 }],
    });
    expect(JSON.stringify(live)).not.toContain(privateText);
    available = false;
    feedCache.until = 0;
    const offline = await read();
    expect(offline.intakeSafety).toBeNull();
    expect(JSON.stringify(offline)).not.toContain(privateText);
  } finally {
    globalThis.fetch = originalFetch;
    process.env = env;
    Object.assign(feedCache, cached);
    clearMemoryAuditEvents();
  }
});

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

test("Factory Health shows an unavailable state without an audit link for signed-out guests", async ({ page }) => {
  await page.route("**/api/auth/github/session", route => route.fulfill({ json: { configured: true, signedIn: false } }));
  await page.route("**/api/github/feed", route => route.fulfill({ json: baseFeed({ intakeSafety: null }) }));
  await page.goto("/?open=factory-health");
  const safety = page.getByRole("region", { name: "Intake safety" });
  await expect(safety).toContainText("Intake metrics unavailable.");
  await expect(safety.getByRole("link")).toHaveCount(0);
});

for (const mobile of [false, true]) {
  const device = mobile ? "mobile" : "desktop";
  test.describe("Factory Health UI on " + device, () => {
    test.use({
      hasTouch: mobile,
      isMobile: mobile,
      viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 800 },
    });

    test("renders intake safety, recentCi precedence, 2h throughput buckets, stale age, and Needs Attention state", async ({ page }) => {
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

      const day = {
        allow: 32, review: 6, block: 8,
        snippet: privateText, // Even if a private field sneaks in, never render it.
        topBlockReasons: [
          { reasonCode: "prompt-injection", count: 4 }, { reasonCode: "spam", count: 3 },
          { reasonCode: "locked-path-bypass", count: 1 },
        ],
      };
      feed.intakeSafety = { "24h": day, "7d": { ...day, allow: 170 } };
      await page.route("**/api/auth/github/session", route => route.fulfill({ json: {
        configured: true, signedIn: true, user: { login: mobile ? "EAMbutu" : "guest" },
      } }));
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
      const safety = panel.getByRole("region", { name: "Intake safety" });
      await expect(safety.getByRole("heading", { name: "Intake Safety (24h)" })).toBeVisible();
      await expect(safety).toContainText("Logged decisions only. During bursts, some blocks go unrecorded.");
      await expect(safety).toContainText(/Auto-through\s*32\s*Needs review\s*6\s*Blocked\s*8/);
      await expect(safety.getByRole("listitem")).toHaveText(["prompt-injection 4", "spam 3", "locked-path-bypass 1"]);
      await expect(sheet).not.toContainText(privateText);
      const auditLink = safety.getByRole("link", { name: /View intake audit/ });
      if (mobile) {
        await expect(auditLink).toHaveAttribute("href", "/admin/intake");
        const [audit] = await Promise.all([page.waitForEvent("popup"), auditLink.tap()]);
        await expect(audit).toHaveURL(/\/admin\/intake$/);
        await audit.close();
      } else {
        await expect(auditLink).toHaveCount(0);
      }
      await expect(panel).toContainText("Snapshot · 1h ago");
      await expect(
        panel.getByRole("img", { name: /Merged PRs per 20 minutes, oldest first: 2, 4, 5, 3, 6, 4/ }),
      ).toBeVisible();

      if (mobile) await page.setViewportSize({ width: 320, height: 640 });
      expect(await safety.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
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

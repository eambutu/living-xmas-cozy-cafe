import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_STALE_MAIN_CI_MINUTES,
  DEFAULT_WORKFLOW_RUN_THROTTLE_MS,
  HOTSPOT_ISSUE_LABELS,
  HOTSPOT_ISSUE_MARKER,
  HOTSPOT_ISSUE_TITLE,
  collect,
  detectHotspots,
  health,
  isIgnoredHotspotFile,
  isOpenRefactorIssueForFile,
  parseReportGeneratedAt,
  publish,
  render,
  renderHotspotIssue,
  shouldThrottleRun,
  sweepIssues,
  syncHotspotIssue,
} from "./factory-health.mjs";

const now = Date.parse("2026-01-15T12:00:00Z");
const hoursAgo = (h) => new Date(now - h * 3600000).toISOString();
const daysAgo = (d) => new Date(now - d * 24 * 3600000).toISOString();

function mergedPr(number, files, mergedAt = hoursAgo(number)) {
  return {
    number,
    state: "closed",
    created_at: hoursAgo(number + 1),
    updated_at: mergedAt,
    merged_at: mergedAt,
    files,
  };
}

test("enforces minimum sample size guard (< 10 merged PRs never flags hotspots)", () => {
  const pulls = Array.from({ length: 9 }, (_, i) =>
    mergedPr(i + 1, ["src/core/HudOverlay.tsx", "src/core/WorldProvider.tsx"]),
  );
  const result = detectHotspots({ now, pulls });
  assert.equal(result.totalPrs, 9);
  assert.equal(result.sampleSufficient, false);
  assert.deepEqual(result.flagged, []);
  assert.equal(result.topFiles[0].file, "src/core/HudOverlay.tsx");
  assert.equal(result.topFiles[0].touches, 9);

  const report = health({ now, runs: [], pulls });
  assert.equal(
    report.alerts.some((a) => a.includes("hotspot")),
    false,
  );
});

test("flags files strictly above 30% threshold, ignores lockfiles/generated registries, and tracks co-edits", () => {
  const pulls = Array.from({ length: 10 }, (_, i) => {
    const files = [
      "pnpm-lock.yaml",
      "src/generated-content.ts",
      "src/generated-content-loaders.ts",
      "src/generated-slugs.ts",
    ];
    // Touched in 4/10 PRs (40% > 30%) -> flagged
    if (i < 4) {
      files.push("src/core/HudOverlay.tsx", "src/core/HudOverlay.tsx"); // duplicate entry in same PR
      files.push("src/core/WorldProvider.tsx");
    }
    // Touched in 3/10 PRs (30% == threshold) -> NOT flagged
    if (i >= 4 && i < 7) {
      files.push("party/room.ts");
    }
    // Co-edited with HudOverlay in 2 of its 4 PRs
    if (i < 2) {
      files.push("src/core/PlayerActions.tsx");
    }
    files.push(`src/content/rooms/room-${i}/index.tsx`);
    return mergedPr(i + 1, files);
  });

  const result = detectHotspots({ now, pulls });
  assert.equal(result.totalPrs, 10);
  assert.equal(result.sampleSufficient, true);
  assert.deepEqual(
    result.flagged.map((f) => f.file),
    ["src/core/HudOverlay.tsx", "src/core/WorldProvider.tsx"],
  );
  assert.equal(result.flagged[0].touches, 4);
  assert.equal(result.flagged[0].rate, 0.4);
  assert.deepEqual(result.flagged[0].coEdited.slice(0, 2), [
    { file: "src/core/WorldProvider.tsx", count: 4 },
    { file: "src/core/PlayerActions.tsx", count: 2 },
  ]);
  assert.equal(
    result.topFiles.some((f) => isIgnoredHotspotFile(f.file)),
    false,
  );
});

test("respects rolling windowDays and maxMergedPrs cap", () => {
  // 10 recent PRs (within 7d) where HudOverlay is in 4/10 (40%)
  const recent = Array.from({ length: 10 }, (_, i) =>
    mergedPr(100 + i, i < 4 ? ["src/core/HudOverlay.tsx"] : [`src/other-${i}.ts`], hoursAgo(i + 1)),
  );
  // 20 older PRs beyond 7d that should be excluded by windowDays
  const expired = Array.from({ length: 20 }, (_, i) =>
    mergedPr(10 + i, ["party/room.ts"], daysAgo(9 + i)),
  );
  const byDays = detectHotspots({ now, pulls: [...recent, ...expired] });
  assert.equal(byDays.totalPrs, 10);
  assert.deepEqual(
    byDays.flagged.map((f) => f.file),
    ["src/core/HudOverlay.tsx"],
  );

  // 35 PRs within 7d: newest 30 have 0 touches on legacy.ts, oldest 5 touch legacy.ts
  const newest30 = Array.from({ length: 30 }, (_, i) =>
    mergedPr(200 + i, [`src/feature-${i}.ts`], hoursAgo(i + 1)),
  );
  const older5 = Array.from({ length: 5 }, (_, i) =>
    mergedPr(150 + i, ["src/legacy.ts"], hoursAgo(40 + i)),
  );
  const byCap = detectHotspots({ now, pulls: [...older5, ...newest30] });
  assert.equal(byCap.totalPrs, 30);
  assert.deepEqual(byCap.flagged, []);
  assert.equal(
    byCap.topFiles.some((f) => f.file === "src/legacy.ts"),
    false,
  );

  // Bulk churn caps flagged list at maxReportedFiles so GitHub issue bodies never overflow 65,536 chars
  const bulkFiles = Array.from({ length: 25 }, (_, i) => `src/bulk/file-${String(i).padStart(2, "0")}.ts`);
  const bulkPulls = Array.from({ length: 10 }, (_, i) => mergedPr(300 + i, bulkFiles, hoursAgo(i + 1)));
  const bulkReport = health({ now, runs: [], pulls: bulkPulls });
  assert.equal(bulkReport.hotspots.flaggedTotal, 25);
  assert.equal(bulkReport.hotspots.flagged.length, 10);
  assert.ok(bulkReport.alerts.includes("25 file hotspots > 30% PRs"));
  assert.ok(render(bulkReport).length < 65536);
  assert.ok(renderHotspotIssue(bulkReport).length < 65536);
  assert.match(renderHotspotIssue(bulkReport), /\*\*25\*\* files.*showing top 10/);
});

test("renders hotspot table and JSON metrics in Factory health report and sanitizes filenames", () => {
  const pulls = Array.from({ length: 10 }, (_, i) =>
    mergedPr(
      i + 1,
      i < 4 ? ["src/core/HudOverlay.tsx", "weird/@team`file|.ts"] : [`src/other-${i}.ts`],
    ),
  );
  const report = health({ now, runs: [], pulls });
  assert.ok(report.alerts.includes("2 file hotspots > 30% PRs"));
  const body = render(report);
  assert.match(body, /\| File hotspot \(>30% of last 10 merged PRs \/ 7d\) \| PRs touched \| Touch rate \|/);
  assert.match(body, /\| `src\/core\/HudOverlay\.tsx` \| 4 \/ 10 \| 40\.0% \|/);
  assert.equal(body.includes("@team"), false);

  const parsed = JSON.parse(body.split("```json\n")[1].split("```")[0]);
  assert.deepEqual(parsed.hotspots, report.hotspots);

  // Insufficient sample size renders concise status without table
  const smallReport = health({ now, runs: [], pulls: pulls.slice(0, 3) });
  assert.match(render(smallReport), /PR file hotspots \(3\/10 min merged PRs in last 7d, cap 30\): insufficient sample size\./);

  // Sufficient sample with zero hotspots renders "none"
  const cleanPulls = Array.from({ length: 10 }, (_, i) => mergedPr(i + 1, [`src/unique-${i}.ts`]));
  const cleanReport = health({ now, runs: [], pulls: cleanPulls });
  assert.match(render(cleanReport), /PR file hotspots \(last 10 merged PRs \/ 7d, threshold >30%\): none\./);

  // Partial sample (some merged PRs missing file data) discloses omitted merges in report and issue body
  const partialPulls = [
    { number: 99, state: "closed", created_at: hoursAgo(1), updated_at: hoursAgo(0.5), merged_at: hoursAgo(0.5) },
    ...pulls,
  ];
  const partialReport = health({ now, runs: [], pulls: partialPulls });
  assert.equal(partialReport.hotspots.missingPrFiles, 1);
  assert.match(render(partialReport), /10\/11 merged PRs \(1 missing file data\)/);
  assert.match(renderHotspotIssue(partialReport), /10\/11 merged PRs \(1 missing file data\)/);

  // Non-integer thresholds (e.g. 29.9%) preserve precision instead of rounding to 30%
  const fractionalPulls = Array.from({ length: 10 }, (_, i) =>
    mergedPr(i + 1, i < 3 ? ["src/core/HudOverlay.tsx"] : [`src/other-${i}.ts`]),
  );
  const fractionalReport = health({ now, runs: [], pulls: fractionalPulls, hotspotConfig: { threshold: 0.299 } });
  assert.ok(fractionalReport.alerts.includes("1 file hotspot > 29.9% PRs"));
  assert.match(render(fractionalReport), /File hotspot \(>29\.9% of last 10 merged PRs \/ 7d\)/);
  assert.match(renderHotspotIssue(fractionalReport), /\*\*>29\.9%\*\*/);
});

test("collect fetches and caches merged PR file lists across runs", async () => {
  const closedPulls = Array.from({ length: 10 }, (_, i) => ({
    number: i + 1,
    state: "closed",
    created_at: hoursAgo(i + 2),
    updated_at: hoursAgo(i + 1),
    merged_at: hoursAgo(i + 1),
  }));
  let fileFetches = 0;
  const api = async (path) => {
    if (path.startsWith("pulls?state=open")) return [];
    if (path.startsWith("pulls?state=closed")) return closedPulls;
    if (/^pulls\/\d+\/files/.test(path)) {
      fileFetches++;
      const num = Number(path.split("/")[1]);
      return num <= 4
        ? [{ filename: "src/core/HudOverlay.tsx" }, { filename: "pnpm-lock.yaml" }]
        : [{ filename: `src/feature-${num}.ts` }];
    }
    if (path.startsWith("actions/workflows")) return { workflow_runs: [] };
    if (path.startsWith("actions/artifacts")) return { artifacts: [] };
    return [];
  };

  const { report, next } = await collect(api, now, {}, 50);
  assert.equal(fileFetches, 10);
  assert.equal(report.hotspots.totalPrs, 10);
  assert.deepEqual(
    report.hotspots.flagged.map((h) => h.file),
    ["src/core/HudOverlay.tsx"],
  );

  // Second run reuses cached immutable PR files without refetching
  const second = await collect(api, now, next, 50);
  assert.equal(fileFetches, 10);
  assert.deepEqual(second.report.hotspots, report.hotspots);
});

test("collect prioritizes hotspot PR file lists before exhausting budget on older CI runs", async () => {
  const closedPulls = Array.from({ length: 10 }, (_, i) => ({
    number: i + 1,
    state: "closed",
    created_at: hoursAgo(i + 2),
    updated_at: hoursAgo(i + 1),
    merged_at: hoursAgo(i + 1),
  }));
  const ciRuns = Array.from({ length: 20 }, (_, i) => ({
    id: 500 + i,
    run_attempt: 1,
    event: "pull_request",
    status: "completed",
    conclusion: "success",
    created_at: hoursAgo(1),
    updated_at: hoursAgo(1),
  }));
  const api = async (path) => {
    if (path.startsWith("pulls?state=open")) return [];
    if (path.startsWith("pulls?state=closed")) return closedPulls;
    if (/^pulls\/\d+\/files/.test(path)) {
      const num = Number(path.split("/")[1]);
      return [{ filename: num <= 4 ? "party/handlers/namespace.ts" : `src/item-${num}.ts` }];
    }
    if (path.startsWith("actions/workflows")) return { workflow_runs: ciRuns };
    if (path.startsWith("actions/artifacts")) return { artifacts: [] };
    if (/^actions\/runs\/\d+\/jobs/.test(path)) return { jobs: [] };
    return [];
  };

  // Budget of 15 would be exhausted by 20 uncached CI runs if runs ran first.
  const { report } = await collect(api, now, {}, 15);
  assert.equal(report.hotspots.totalPrs, 10);
  assert.equal(report.hotspots.missingPrFiles, 0);
  assert.deepEqual(
    report.hotspots.flagged.map((h) => h.file),
    ["party/handlers/namespace.ts"],
  );
});

test("collect paginates closed PRs through full hotspot window even when older PRs were updated recently", async () => {
  // Page 1 has 100 closed PRs updated within 48h (older merges commented on recently);
  // Page 2 has newer merges that were updated 30h ago (past 24h cutoff but within 7d window).
  const page1 = Array.from({ length: 100 }, (_, i) => ({
    number: 1000 + i,
    state: "closed",
    created_at: daysAgo(6),
    updated_at: hoursAgo(25),
    merged_at: daysAgo(5),
  }));
  const page2 = Array.from({ length: 10 }, (_, i) => ({
    number: 2000 + i,
    state: "closed",
    created_at: hoursAgo(32),
    updated_at: hoursAgo(30),
    merged_at: hoursAgo(30 - i * 0.1),
  }));
  let closedPages = 0;
  const api = async (path) => {
    if (path.startsWith("pulls?state=open")) return [];
    if (path.startsWith("pulls?state=closed")) {
      closedPages++;
      return path.endsWith("&page=1") ? page1 : page2;
    }
    if (/^pulls\/\d+\/files/.test(path)) {
      const num = Number(path.split("/")[1]);
      return num >= 2000 && num < 2005
        ? [{ filename: "src/core/WorldCanvas.tsx" }]
        : [{ filename: `src/other-${num}.ts` }];
    }
    if (path.startsWith("actions/workflows")) return { workflow_runs: [] };
    if (path.startsWith("actions/artifacts")) return { artifacts: [] };
    return [];
  };

  const { report } = await collect(api, now, {}, 50, { maxMergedPrs: 10, minMergedPrs: 10 });
  assert.equal(closedPages, 2);
  assert.deepEqual(
    report.hotspots.flagged.map((h) => h.file),
    ["src/core/WorldCanvas.tsx"],
  );
});

test("syncHotspotIssue creates a single deduplicated issue, then updates it on repeat runs", async () => {
  const pulls = Array.from({ length: 10 }, (_, i) =>
    mergedPr(
      i + 1,
      i < 5
        ? ["src/core/WorldCanvas.tsx", "src/core/WorldProvider.tsx"]
        : [`src/feature-${i}.ts`],
    ),
  );
  const report = health({ now, runs: [], pulls });
  const openIssues = [];
  const closedIssues = [];
  const calls = [];
  const api = async (path, method = "GET", body) => {
    calls.push({ path, method, body });
    if (path.startsWith("issues?state=open")) return [...openIssues];
    if (path.startsWith("issues?state=closed")) return [...closedIssues];
    if (path === "issues" && method === "POST") {
      const created = {
        number: 401 + closedIssues.length,
        title: body.title,
        body: body.body,
        labels: body.labels.map((name) => ({ name })),
        user: { login: "github-actions[bot]" },
      };
      openIssues.push(created);
      return created;
    }
    if (path === "issues/401" && method === "PATCH") {
      openIssues[0].body = body.body;
      return openIssues[0];
    }
    throw new Error(`Unexpected API call: ${method} ${path}`);
  };

  // First run creates one issue with required labels, marker, co-edits, and scoping-refactor doc link
  const first = await syncHotspotIssue(api, "eambutu/living-xmas-cozy-cafe", report);
  assert.deepEqual(first, { action: "created", number: 401 });
  assert.equal(openIssues.length, 1);
  assert.equal(openIssues[0].title, HOTSPOT_ISSUE_TITLE);
  assert.deepEqual(
    openIssues[0].labels.map((l) => l.name),
    HOTSPOT_ISSUE_LABELS,
  );
  assert.ok(openIssues[0].body.includes(HOTSPOT_ISSUE_MARKER));
  assert.ok(openIssues[0].body.includes("docs/architecture/scoping-refactor.md"));
  assert.ok(openIssues[0].body.includes("`src/core/WorldCanvas.tsx`"));
  assert.ok(openIssues[0].body.includes("`src/core/WorldProvider.tsx` (5)"));

  // Second run updates the existing issue in place without creating a duplicate
  const second = await syncHotspotIssue(api, "eambutu/living-xmas-cozy-cafe", report);
  assert.deepEqual(second, { action: "updated", number: 401 });
  assert.equal(openIssues.length, 1);
  assert.equal(calls.filter((c) => c.method === "POST").length, 1);
  assert.equal(calls.filter((c) => c.method === "PATCH").length, 1);

  // Closing the tracker suppresses re-filing for the same hotspot files within the rolling window
  closedIssues.push({ ...openIssues.pop(), state: "closed", closed_at: hoursAgo(1), updated_at: hoursAgo(1) });
  const afterClose = await syncHotspotIssue(api, "eambutu/living-xmas-cozy-cafe", report);
  assert.deepEqual(afterClose, { action: "skipped", reason: "recently-closed", number: 401 });
  assert.equal(openIssues.length, 0);

  // Comma-containing hotspot paths also respect tracker cooldown via JSON marker encoding
  const commaPulls = Array.from({ length: 10 }, (_, i) =>
    mergedPr(i + 1, i < 5 ? ["src/core/foo,bar.tsx"] : [`src/feature-${i}.ts`]),
  );
  const commaReport = health({ now, runs: [], pulls: commaPulls });
  closedIssues.push({
    number: 499,
    state: "closed",
    title: HOTSPOT_ISSUE_TITLE,
    body: renderHotspotIssue(commaReport, "eambutu/living-xmas-cozy-cafe"),
    closed_at: hoursAgo(1),
    updated_at: hoursAgo(1),
    user: { login: "github-actions[bot]" },
  });
  const afterCommaClose = await syncHotspotIssue(api, "eambutu/living-xmas-cozy-cafe", commaReport);
  assert.deepEqual(afterCommaClose, { action: "skipped", reason: "recently-closed", number: 499 });

  // A new uncovered hotspot file still triggers a fresh issue even after closure
  const newPulls = Array.from({ length: 10 }, (_, i) =>
    mergedPr(i + 1, i < 5 ? ["src/core/WorldCanvas.tsx", "party/room.ts"] : [`src/feature-${i}.ts`]),
  );
  const newReport = health({ now, runs: [], pulls: newPulls });
  const afterNewHotspot = await syncHotspotIssue(api, "eambutu/living-xmas-cozy-cafe", newReport);
  assert.deepEqual(afterNewHotspot, { action: "created", number: 403 });
  assert.equal(openIssues.length, 1);
});

test("respects already-open refactor issues and skips filing duplicates", async () => {
  const pulls = Array.from({ length: 10 }, (_, i) =>
    mergedPr(i + 1, i < 4 ? ["src/core/HudOverlay.tsx"] : [`src/feature-${i}.ts`]),
  );
  const report = health({ now, runs: [], pulls });
  const existingRefactor = {
    number: 297,
    state: "open",
    title: "Scoping Refactor Phase 1: HUD Slot Registry (HudOverlay.tsx -> src/core/hud/)",
    body: "Extract src/core/HudOverlay.tsx into slots.",
    labels: [{ name: "roadmap" }, { name: "area:factory" }],
    user: { login: "devin-ai-integration" },
  };
  const publicSubmission = {
    number: 410,
    state: "open",
    title: "Refactor src/core/HudOverlay.tsx",
    body: "Unlabeled public submission claiming src/core/HudOverlay.tsx",
    labels: [],
    user: { login: "random-external-user" },
  };
  const sameBasenameOtherDir = {
    number: 411,
    state: "open",
    title: "Refactor beach Lighting.tsx",
    body: "Extract src/content/rooms/beach/Lighting.tsx",
    labels: [{ name: "roadmap" }, { name: "area:factory" }],
    user: { login: "devin-ai-integration" },
  };
  const linkedAndPunctuated = {
    number: 412,
    state: "open",
    title: "Refactor WorldCanvas",
    body: "See https://github.com/eambutu/living-xmas-cozy-cafe/blob/main/src/core/WorldCanvas.tsx and src/core/WorldTargets.tsx.",
    labels: [{ name: "roadmap" }, { name: "area:factory" }],
    user: { login: "devin-ai-integration" },
  };
  assert.equal(isOpenRefactorIssueForFile(existingRefactor, "src/core/HudOverlay.tsx"), true);
  assert.equal(isOpenRefactorIssueForFile(existingRefactor, "party/room.ts"), false);
  assert.equal(isOpenRefactorIssueForFile(publicSubmission, "src/core/HudOverlay.tsx"), false);
  assert.equal(
    isOpenRefactorIssueForFile(sameBasenameOtherDir, "src/content/rooms/tavern/Lighting.tsx"),
    false,
  );
  assert.equal(
    isOpenRefactorIssueForFile(sameBasenameOtherDir, "src/content/rooms/beach/Lighting.tsx"),
    true,
  );
  assert.equal(isOpenRefactorIssueForFile(linkedAndPunctuated, "src/core/WorldCanvas.tsx"), true);
  assert.equal(isOpenRefactorIssueForFile(linkedAndPunctuated, "src/core/WorldTargets.tsx"), true);

  let mutations = 0;
  const api = async (path, method = "GET") => {
    if (method !== "GET") mutations++;
    if (path.startsWith("issues?state=open")) return [existingRefactor];
    throw new Error(`Unexpected API call: ${method} ${path}`);
  };

  const result = await syncHotspotIssue(api, "eambutu/living-xmas-cozy-cafe", report);
  assert.equal(result.action, "skipped");
  assert.equal(result.reason, "already-covered");
  assert.deepEqual(result.coveredBy, { "src/core/HudOverlay.tsx": [297] });
  assert.equal(mutations, 0);

  // If another uncovered hotspot appears alongside HudOverlay.tsx, file one issue noting #297
  const mixedPulls = Array.from({ length: 10 }, (_, i) =>
    mergedPr(
      i + 1,
      i < 4 ? ["src/core/HudOverlay.tsx", "src/core/WorldCanvas.tsx"] : [`src/feature-${i}.ts`],
    ),
  );
  const mixedReport = health({ now, runs: [], pulls: mixedPulls });
  const body = renderHotspotIssue(
    mixedReport,
    "eambutu/living-xmas-cozy-cafe",
    new Map([["src/core/HudOverlay.tsx", [297]]]),
  );
  assert.match(body, /\| `src\/core\/HudOverlay\.tsx` \| 4 \/ 10 \| 40\.0% \| #297 \|/);
  assert.match(body, /\| `src\/core\/WorldCanvas\.tsx` \| 4 \/ 10 \| 40\.0% \| — \|/);
});

test("publish triggers hotspot issue filing when hotspots are flagged", async () => {
  const pulls = Array.from({ length: 10 }, (_, i) =>
    mergedPr(i + 1, i < 4 ? ["src/core/WorldCanvas.tsx"] : [`src/feature-${i}.ts`]),
  );
  const report = health({ now, runs: [], pulls });
  const postedIssues = [];
  const api = async (path, method = "GET", body) => {
    if (path === "graphql") {
      return {
        data: {
          repository: {
            label: { id: "lbl" },
            pinnedIssues: {
              nodes: [{ issue: { number: 242, title: "Factory health", author: { login: "github-actions" } } }],
            },
          },
        },
      };
    }
    if (path === "issues/242" && method === "PATCH") {
      return { number: 242, node_id: "n242", labels: [{ name: "factory:alert" }] };
    }
    if (path.startsWith("issues?state=open")) return [];
    if (path === "issues" && method === "POST") {
      postedIssues.push(body);
      return { number: 500 };
    }
    return [];
  };

  await publish(api, "eambutu/living-xmas-cozy-cafe", report);
  assert.equal(postedIssues.length, 1);
  assert.equal(postedIssues[0].title, HOTSPOT_ISSUE_TITLE);
  assert.deepEqual(postedIssues[0].labels, HOTSPOT_ISSUE_LABELS);
});

test("sweepIssues closes missed-close merged issues and requeues orphaned status:in-progress issues", async () => {
  const openIssues = [
    // 1. Should auto-close: trusted merged PR #401 has "Closes #101" and issue wasn't updated after merge
    { number: 101, title: "Shipped feature", body: "", labels: [{ name: "roadmap" }, { name: "status:in-progress" }], updated_at: hoursAgo(2) },
    // 2. Should NOT close: merged PR #402 only says "Part of #102", and it has a trusted open PR #405 via full URL
    { number: 102, title: "Multi-PR epic", body: "", labels: [{ name: "roadmap" }, { name: "status:in-progress" }], updated_at: hoursAgo(5) },
    // 3. Should requeue: status:in-progress, only mentioned by untriaged fork PR #406, idle 3h
    { number: 103, title: "Orphaned task", body: "", labels: [{ name: "roadmap" }, { name: "status:in-progress" }], updated_at: hoursAgo(3) },
    // 4. Should NOT requeue: active builder (updated 30m ago)
    { number: 104, title: "Fresh task", body: "", labels: [{ name: "roadmap" }, { name: "status:in-progress" }], updated_at: hoursAgo(0.5) },
    // 5. Should NOT requeue: blocked by open Depends on #103
    { number: 105, title: "Dependent task", body: "Depends on #103", labels: [{ name: "roadmap" }, { name: "status:in-progress" }], updated_at: hoursAgo(4) },
    // 6. Should NOT close: reopened/updated AFTER PR #407 merged
    { number: 106, title: "Reopened task", body: "", labels: [{ name: "roadmap" }, { name: "status:in-progress" }], updated_at: hoursAgo(0.5) },
    // 7. Should NOT close: only mentioned inside inline code or merged external fork PR #408
    { number: 107, title: "Example & fork target", body: "", labels: [{ name: "roadmap" }, { name: "status:ready" }], updated_at: hoursAgo(4) },
    // 8. Should NOT touch: factory:alert dashboard
    { number: 242, title: "Factory health", body: "", labels: [{ name: "factory:alert" }, { name: "roadmap" }, { name: "status:in-progress" }], updated_at: hoursAgo(10) },
  ];
  const sameHead = { repo: { full_name: "eambutu/living-xmas-cozy-cafe" } };
  const forkHead = { repo: { full_name: "stranger/living-xmas-cozy-cafe" } };
  const pulls = [
    { number: 401, state: "closed", merged_at: hoursAgo(1), base: { ref: "main" }, head: sameHead, body: "Closes #101\nCloses other/repo#103\nExample: `Closes #107`" },
    { number: 402, state: "closed", merged_at: hoursAgo(1), base: { ref: "main" }, head: sameHead, body: "Part of #102" },
    { number: 405, state: "open", head: sameHead, title: "Work on epic", body: "See https://github.com/eambutu/living-xmas-cozy-cafe/issues/102" },
    { number: 406, state: "open", head: forkHead, author_association: "NONE", labels: [], title: "Untriaged fork", body: "Fixes #103" },
    { number: 407, state: "closed", merged_at: hoursAgo(2), base: { ref: "main" }, head: sameHead, body: "Closes #106" },
    { number: 408, state: "closed", merged_at: hoursAgo(1), base: { ref: "main" }, head: forkHead, author_association: "NONE", body: "Closes #107" },
  ];

  const calls = [];
  const api = async (path, method = "GET", body) => {
    if (path.startsWith("issues?state=open")) return openIssues;
    calls.push({ path, method, body });
    return {};
  };

  const result = await sweepIssues(api, "eambutu/living-xmas-cozy-cafe", pulls, now);
  assert.deepEqual(result.closed, [{ issue: 101, pr: 401 }]);
  assert.deepEqual(result.requeued, [103]);
  assert.equal(calls.some((c) => c.path === "issues/101" && c.method === "PATCH" && c.body.state === "closed"), true);
  assert.equal(calls.some((c) => c.path === "issues/103/labels/status%3Ain-progress" && c.method === "DELETE"), true);
  assert.equal(calls.some((c) => c.path === "issues/103/labels" && c.method === "POST" && c.body.labels[0] === "status:ready"), true);
});

test("parseReportGeneratedAt extracts generatedAt from rendered report and rejects malformed bodies", () => {
  const report = health({ now, runs: [], pulls: [] });
  const body = render(report);
  assert.equal(parseReportGeneratedAt(body), now);
  assert.equal(parseReportGeneratedAt(""), null);
  assert.equal(parseReportGeneratedAt("no markers here"), null);
  assert.equal(
    parseReportGeneratedAt("<!-- factory-health:start -->\n```json\n{bad json}\n```\n<!-- factory-health:end -->"),
    null,
  );
  assert.equal(
    parseReportGeneratedAt('<!-- factory-health:start -->\n```json\n{"generatedAt":"not-a-date"}\n```\n<!-- factory-health:end -->'),
    null,
  );
});

test("shouldThrottleRun throttles workflow_run within 3 minutes and bypasses workflow_dispatch/schedule/dry-run", async () => {
  const makeApi = (generatedAtIso, authorLogin = "github-actions") => {
    let calls = 0;
    const body = generatedAtIso
      ? render(health({ now: Date.parse(generatedAtIso), runs: [], pulls: [] }))
      : "No json block";
    const api = async (path, method) => {
      calls++;
      assert.equal(path, "graphql");
      assert.equal(method, "POST");
      return {
        data: {
          repository: {
            pinnedIssues: {
              nodes: [
                {
                  issue: {
                    number: 242,
                    title: "Factory health",
                    body,
                    author: { login: authorLogin },
                  },
                },
              ],
            },
          },
        },
      };
    };
    return { api, getCalls: () => calls };
  };

  assert.equal(DEFAULT_WORKFLOW_RUN_THROTTLE_MS, 180_000);

  // Fresh report (2m ago) on workflow_run -> throttled
  const fresh = makeApi(new Date(now - 2 * 60_000).toISOString());
  const freshResult = await shouldThrottleRun({
    api: fresh.api,
    repo: "eambutu/living-xmas-cozy-cafe",
    eventName: "workflow_run",
    now,
  });
  assert.equal(freshResult.throttled, true);
  assert.equal(freshResult.reason, "fresh");
  assert.equal(freshResult.issueNumber, 242);
  assert.equal(fresh.getCalls(), 1);

  // Boundary: exactly 3m ago (180,000ms) on workflow_run -> NOT throttled
  const boundary = makeApi(new Date(now - DEFAULT_WORKFLOW_RUN_THROTTLE_MS).toISOString());
  const boundaryResult = await shouldThrottleRun({
    api: boundary.api,
    repo: "eambutu/living-xmas-cozy-cafe",
    eventName: "workflow_run",
    now,
  });
  assert.equal(boundaryResult.throttled, false);
  assert.equal(boundaryResult.reason, "stale");
  assert.equal(boundary.getCalls(), 1);

  // Older report (4m ago) on workflow_run -> NOT throttled under 3m window
  const fourMinAgo = makeApi(new Date(now - 4 * 60_000).toISOString());
  const fourMinResult = await shouldThrottleRun({
    api: fourMinAgo.api,
    repo: "eambutu/living-xmas-cozy-cafe",
    eventName: "workflow_run",
    now,
  });
  assert.equal(fourMinResult.throttled, false);
  assert.equal(fourMinResult.reason, "stale");
  assert.equal(fourMinAgo.getCalls(), 1);

  // Bypass: workflow_dispatch, schedule, and dry-run never throttle and make 0 API calls
  for (const opts of [
    { eventName: "workflow_dispatch", dry: false },
    { eventName: "schedule", dry: false },
    { eventName: "workflow_run", dry: true },
  ]) {
    const mock = makeApi(new Date(now - 60_000).toISOString());
    const res = await shouldThrottleRun({
      api: mock.api,
      repo: "eambutu/living-xmas-cozy-cafe",
      now,
      ...opts,
    });
    assert.equal(res.throttled, false);
    assert.equal(res.reason, "bypass");
    assert.equal(mock.getCalls(), 0);
  }

  // Non-bot pinned issue or unparseable body -> does not throttle
  const humanPinned = makeApi(new Date(now - 60_000).toISOString(), "someone-else");
  assert.equal(
    (
      await shouldThrottleRun({
        api: humanPinned.api,
        repo: "eambutu/living-xmas-cozy-cafe",
        eventName: "workflow_run",
        now,
      })
    ).throttled,
    false,
  );
  const malformed = makeApi(null);
  assert.equal(
    (
      await shouldThrottleRun({
        api: malformed.api,
        repo: "eambutu/living-xmas-cozy-cafe",
        eventName: "workflow_run",
        now,
      })
    ).throttled,
    false,
  );
});

test("Main red marks stale main CI as unknown when merges landed >60m ago without a subsequent main run", () => {
  const oldGreenRelease = {
    id: 10,
    status: "completed",
    event: "schedule",
    head_branch: "main",
    head_sha: "old-green",
    conclusion: "success",
    created_at: hoursAgo(9),
    updated_at: hoursAgo(8.9),
    jobs: [
      { name: "build", status: "completed", conclusion: "success", completed_at: hoursAgo(8.95) },
      { name: "promote", status: "completed", conclusion: "success", completed_at: hoursAgo(8.9) },
    ],
  };

  // Quiet period: 9h old green release train with NO merges since -> still verified green (0)
  const quiet = health({ now, runs: [], releaseRuns: [oldGreenRelease], pulls: [] });
  assert.equal(quiet.main.redMinutes, 0);
  assert.equal(quiet.main.stale, undefined);

  // Recent merge (< 60m ago) awaiting release train -> still green (0)
  const recentMerge = health({
    now,
    runs: [],
    releaseRuns: [oldGreenRelease],
    pulls: [{ number: 501, state: "closed", created_at: hoursAgo(1), merged_at: hoursAgo(0.5), base: { ref: "main" } }],
  });
  assert.equal(recentMerge.main.redMinutes, 0);
  assert.equal(recentMerge.main.stale, undefined);

  // Merges landed > 60m ago with no release train verification since -> Main red becomes null + stale note
  assert.equal(DEFAULT_STALE_MAIN_CI_MINUTES, 60);
  const stale = health({
    now,
    runs: [],
    releaseRuns: [oldGreenRelease],
    pulls: [
      { number: 502, state: "closed", created_at: hoursAgo(3), merged_at: hoursAgo(2), base: { ref: "main" } },
      { number: 503, state: "closed", created_at: hoursAgo(1), merged_at: hoursAgo(0.25), base: { ref: "main" } },
    ],
  });
  assert.equal(stale.main.redMinutes, null);
  assert.equal(stale.main.stale, true);
  assert.equal(stale.main.unverifiedMerges, 2);
  assert.match(render(stale), /Main red \(min\): — \(stale: 2 merges since last main CI\)/);
  assert.deepEqual(JSON.parse(render(stale).split("```json\n")[1].split("```")[0]).main, {
    redMinutes: null,
    lastGreenAt: stale.main.lastGreenAt,
    stale: true,
    unverifiedMerges: 2,
  });

  // A newer workflow_dispatch green release train run on main clears the stale state
  const freshDispatch = {
    ...oldGreenRelease,
    id: 11,
    event: "workflow_dispatch",
    head_sha: "fresh-green",
    created_at: hoursAgo(0.2),
    updated_at: hoursAgo(0.1),
    jobs: [
      { name: "build", status: "completed", conclusion: "success", completed_at: hoursAgo(0.15) },
      { name: "promote", status: "completed", conclusion: "success", completed_at: hoursAgo(0.1) },
    ],
  };
  const verified = health({
    now,
    runs: [],
    releaseRuns: [oldGreenRelease, freshDispatch],
    pulls: [
      { number: 502, state: "closed", created_at: hoursAgo(3), merged_at: hoursAgo(2), base: { ref: "main" } },
      { number: 503, state: "closed", created_at: hoursAgo(1), merged_at: hoursAgo(0.25), base: { ref: "main" } },
    ],
  });
  assert.equal(verified.main.redMinutes, 0);
  assert.equal(verified.main.stale, undefined);
});

test("Factory health reads main status exclusively from release train runs, ignores skipped no-ops, and credits flake-recovered promote", async () => {
  const ciGuardrailsMainFailure = {
    id: 901,
    status: "completed",
    event: "push",
    head_branch: "main",
    head_sha: "ci-bad",
    conclusion: "failure",
    created_at: hoursAgo(1),
    updated_at: hoursAgo(0.9),
    jobs: [{ name: "build-and-smoke", status: "completed", conclusion: "failure", completed_at: hoursAgo(0.9) }],
  };
  const greenRelease = {
    id: 201,
    status: "completed",
    event: "schedule",
    head_branch: "main",
    head_sha: "rel-good",
    conclusion: "success",
    created_at: hoursAgo(1.5),
    updated_at: hoursAgo(1.3),
    jobs: [
      { name: "build", status: "completed", conclusion: "success", completed_at: hoursAgo(1.45) },
      { name: "promote", status: "completed", conclusion: "success", completed_at: hoursAgo(1.3) },
    ],
  };
  const failedRelease = {
    id: 202,
    status: "completed",
    event: "workflow_dispatch",
    head_branch: "main",
    head_sha: "rel-bad",
    conclusion: "failure",
    created_at: hoursAgo(0.6),
    updated_at: hoursAgo(0.4),
    jobs: [
      { name: "build", status: "completed", conclusion: "success", completed_at: hoursAgo(0.55) },
      { name: "promote", status: "completed", conclusion: "failure", completed_at: hoursAgo(0.4) },
    ],
  };
  const skippedNoopRelease = {
    id: 203,
    status: "completed",
    event: "schedule",
    head_branch: "main",
    head_sha: "rel-bad",
    conclusion: "success",
    created_at: hoursAgo(0.2),
    updated_at: hoursAgo(0.18),
    jobs: [
      { name: "check", status: "completed", conclusion: "success", completed_at: hoursAgo(0.19) },
      { name: "build", status: "completed", conclusion: "skipped", completed_at: hoursAgo(0.19) },
      { name: "promote", status: "completed", conclusion: "success", completed_at: hoursAgo(0.18) },
    ],
  };

  // CI Guardrails failure on main does not make main red when release train is green
  const greenOnly = health({ now, runs: [ciGuardrailsMainFailure], releaseRuns: [greenRelease], pulls: [] });
  assert.equal(greenOnly.main.redMinutes, 0);
  assert.equal(greenOnly.main.lastGreenAt, hoursAgo(1.3));
  assert.equal(greenOnly.main.firstBadSha, undefined);

  // Skipped no-op release train run does NOT mask a preceding failed release train run
  const stillRed = health({
    now,
    runs: [],
    releaseRuns: [skippedNoopRelease, failedRelease, greenRelease],
    pulls: [],
  });
  assert.equal(stillRed.main.lastGreenAt, hoursAgo(1.3));
  assert.equal(stillRed.main.firstBadSha, "rel-bad");
  assert.ok(stillRed.main.redMinutes > 20);
  assert.ok(stillRed.alerts.includes("main red > 20m"));

  // A no-op or skip_tests run that fails during PartyServer handling (build=skipped, check=success)
  // does NOT mark main red, and an uncached run without jobs is never credited as green
  const failedNoopPartykit = {
    ...skippedNoopRelease,
    id: 205,
    conclusion: "failure",
    jobs: [
      { name: "check", status: "completed", conclusion: "success", completed_at: hoursAgo(0.19) },
      { name: "build", status: "completed", conclusion: "skipped", completed_at: hoursAgo(0.19) },
      { name: "promote", status: "completed", conclusion: "failure", completed_at: hoursAgo(0.18) },
    ],
  };
  const greenDespiteFailedNoop = health({
    now,
    runs: [],
    releaseRuns: [failedNoopPartykit, greenRelease],
    pulls: [],
  });
  assert.equal(greenDespiteFailedNoop.main.redMinutes, 0);
  assert.equal(greenDespiteFailedNoop.main.firstBadSha, undefined);

  const uncachedNoop = { ...skippedNoopRelease, id: 206, jobs: undefined };
  assert.equal(health({ now, runs: [], releaseRuns: [uncachedNoop], pulls: [] }).main.lastGreenAt, undefined);

  // Flake-recovered release train (overall conclusion=failure, promote=success) counts as green
  const recoveredRelease = {
    id: 204,
    status: "completed",
    event: "workflow_dispatch",
    head_branch: "main",
    head_sha: "rel-recovered",
    conclusion: "failure",
    created_at: hoursAgo(0.15),
    updated_at: hoursAgo(0.05),
    jobs: [
      { name: "build", status: "completed", conclusion: "success", completed_at: hoursAgo(0.12) },
      { name: "full-suite (1)", status: "completed", conclusion: "failure", completed_at: hoursAgo(0.09) },
      { name: "recover", status: "completed", conclusion: "success", completed_at: hoursAgo(0.06) },
      { name: "promote", status: "completed", conclusion: "success", completed_at: hoursAgo(0.05) },
    ],
  };
  const recovered = health({
    now,
    runs: [],
    releaseRuns: [recoveredRelease, failedRelease, greenRelease],
    pulls: [],
  });
  assert.equal(recovered.main.redMinutes, 0);
  assert.equal(recovered.main.lastGreenAt, hoursAgo(0.05));
  assert.equal(recovered.main.firstBadSha, undefined);
  assert.ok(!recovered.alerts.includes("main red > 20m"));

  // collect() reads release-train.yml runs for main status, skips no-op runs, and caches jobs
  const seenPaths = [];
  const api = async (path) => {
    seenPaths.push(path);
    if (path.startsWith("pulls")) return [];
    if (path.startsWith("actions/workflows/ci-guardrails.yml/runs")) return { workflow_runs: [] };
    if (path.startsWith("actions/workflows/release-train.yml/runs")) {
      return {
        workflow_runs: [
          { ...skippedNoopRelease, run_attempt: 1, jobs: undefined },
          { ...failedRelease, run_attempt: 1, jobs: undefined },
          { ...greenRelease, run_attempt: 1, jobs: undefined },
        ],
      };
    }
    if (path.startsWith("actions/runs/203/jobs")) return { jobs: skippedNoopRelease.jobs };
    if (path.startsWith("actions/runs/202/jobs")) return { jobs: failedRelease.jobs };
    if (path.startsWith("actions/runs/201/jobs")) return { jobs: greenRelease.jobs };
    if (path.startsWith("actions/artifacts")) return { artifacts: [] };
    throw new Error(`Unexpected API path: ${path}`);
  };
  const { report, next } = await collect(api, now, {}, 20);
  assert.equal(report.main.lastGreenAt, hoursAgo(1.3));
  assert.equal(report.main.firstBadSha, "rel-bad");
  assert.ok(report.alerts.includes("main red > 20m"));
  assert.ok(!seenPaths.some((p) => p.includes("ci-guardrails.yml/runs?branch=main")));
  assert.ok(next.jobs["201-1"]);
  assert.ok(next.jobs["202-1"]);
  assert.ok(next.jobs["203-1"]);
});

test("factory-health.yml triggers on Merge Train and Production Release Train completions and passes GITHUB_EVENT_NAME", () => {
  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const workflowText = readFileSync(join(repoRoot, ".github", "workflows", "factory-health.yml"), "utf8");
  const mergeTrainText = readFileSync(join(repoRoot, ".github", "workflows", "merge-train.yml"), "utf8");
  const releaseTrainText = readFileSync(join(repoRoot, ".github", "workflows", "release-train.yml"), "utf8");

  const mergeTrainName = mergeTrainText.match(/^name:\s*(.+)$/m)?.[1]?.trim();
  const releaseTrainName = releaseTrainText.match(/^name:\s*(.+)$/m)?.[1]?.trim();
  assert.equal(mergeTrainName, "Merge Train");
  assert.equal(releaseTrainName, "Production Release Train");
  assert.match(workflowText, /workflows:\s*\["CI Guardrails",\s*"Merge Train",\s*"Production Release Train"\]/);
  assert.match(workflowText, /github\.event\.workflow_run\.name == 'Merge Train'/);
  assert.match(workflowText, /github\.event\.workflow_run\.name == 'Production Release Train'/);
  assert.match(workflowText, /github\.event\.workflow_run\.conclusion == 'success'/);
  assert.match(workflowText, /github\.event\.workflow_run\.repository\.full_name == github\.repository/);
  assert.match(workflowText, /cron:\s*'\*\/5 \* \* \* \*'/);
  assert.match(workflowText, /GITHUB_EVENT_NAME:\s*\$\{\{\s*github\.event_name\s*\}\}/);
});

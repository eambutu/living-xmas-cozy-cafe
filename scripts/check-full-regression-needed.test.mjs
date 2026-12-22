import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_FRESHNESS_HOURS,
  evaluateFullRegressionNeeded,
  isVerifiedReleaseTrainRun,
} from "./check-full-regression-needed.mjs";

const NOW = Date.parse("2026-12-22T18:00:00Z");
const hoursAgo = (h) => new Date(NOW - h * 60 * 60 * 1000).toISOString();

function makeReleaseRun(overrides = {}) {
  return {
    id: 500,
    status: "completed",
    conclusion: "success",
    event: "schedule",
    head_branch: "main",
    head_sha: "abc1234deadbeef",
    created_at: hoursAgo(1.2),
    updated_at: hoursAgo(1),
    jobs: [
      { name: "check", conclusion: "success", completed_at: hoursAgo(1.19) },
      { name: "build", conclusion: "success", completed_at: hoursAgo(1.15) },
      { name: "promote", conclusion: "success", completed_at: hoursAgo(1) },
    ],
    ...overrides,
  };
}

test("manual workflow_dispatch always runs without querying release train runs", async () => {
  let called = false;
  const result = await evaluateFullRegressionNeeded({
    eventName: "workflow_dispatch",
    mainSha: "abc1234deadbeef",
    now: NOW,
    fetchRuns: async () => {
      called = true;
      return [];
    },
    fetchJobs: async () => [],
  });
  assert.equal(result.shouldRun, true);
  assert.equal(called, false);
});

test("scheduled run skips when release train verified current main commit within 6 hours", async () => {
  assert.equal(DEFAULT_FRESHNESS_HOURS, 6);
  const run = makeReleaseRun({ id: 501, updated_at: hoursAgo(2), jobs: undefined });
  const result = await evaluateFullRegressionNeeded({
    eventName: "schedule",
    mainSha: "abc1234deadbeef",
    now: NOW,
    fetchRuns: async () => [run],
    fetchJobs: async (id) => {
      assert.equal(id, 501);
      return [
        { name: "build", conclusion: "success", completed_at: hoursAgo(2.1) },
        { name: "promote", conclusion: "success", completed_at: hoursAgo(2) },
      ];
    },
  });
  assert.equal(result.shouldRun, false);
  assert.equal(result.verifiedByRunId, 501);
  assert.equal(result.verifiedAt, hoursAgo(2));
});

test("scheduled run also skips for flake-recovered release train (overall failure, build+promote success)", async () => {
  const recovered = makeReleaseRun({
    id: 502,
    conclusion: "failure",
    event: "workflow_dispatch",
    updated_at: hoursAgo(0.5),
    jobs: [
      { name: "build", conclusion: "success", completed_at: hoursAgo(0.8) },
      { name: "full-suite (1)", conclusion: "failure", completed_at: hoursAgo(0.7) },
      { name: "recover", conclusion: "success", completed_at: hoursAgo(0.55) },
      { name: "promote", conclusion: "success", completed_at: hoursAgo(0.5) },
    ],
  });
  const result = await evaluateFullRegressionNeeded({
    eventName: "schedule",
    mainSha: "abc1234deadbeef",
    now: NOW,
    fetchRuns: async () => [recovered],
    fetchJobs: async () => recovered.jobs,
  });
  assert.equal(result.shouldRun, false);
  assert.equal(result.verifiedByRunId, 502);
});

test("scheduled run executes when only skipped no-op, failed, stale (>6h), or other-SHA runs exist", async () => {
  const noopRun = makeReleaseRun({
    id: 601,
    updated_at: hoursAgo(0.25),
    jobs: [
      { name: "check", conclusion: "success", completed_at: hoursAgo(0.26) },
      { name: "build", conclusion: "skipped", completed_at: hoursAgo(0.26) },
      { name: "promote", conclusion: "success", completed_at: hoursAgo(0.25) },
    ],
  });
  const failedRun = makeReleaseRun({
    id: 602,
    conclusion: "failure",
    updated_at: hoursAgo(1),
    jobs: [
      { name: "build", conclusion: "success", completed_at: hoursAgo(1.1) },
      { name: "promote", conclusion: "failure", completed_at: hoursAgo(1) },
    ],
  });
  const staleRun = makeReleaseRun({
    id: 603,
    created_at: hoursAgo(6.5),
    updated_at: hoursAgo(6.1),
    jobs: [
      { name: "build", conclusion: "success", completed_at: hoursAgo(6.3) },
      { name: "promote", conclusion: "success", completed_at: hoursAgo(6.1) },
    ],
  });
  const otherShaRun = makeReleaseRun({
    id: 604,
    head_sha: "different000000",
    updated_at: hoursAgo(0.5),
  });

  const result = await evaluateFullRegressionNeeded({
    eventName: "schedule",
    mainSha: "abc1234deadbeef",
    now: NOW,
    fetchRuns: async () => [noopRun, failedRun, staleRun, otherShaRun],
    fetchJobs: async () => [],
  });
  assert.equal(result.shouldRun, true);
  assert.equal(isVerifiedReleaseTrainRun(noopRun, { mainSha: "abc1234deadbeef", now: NOW }).verified, false);
  assert.equal(isVerifiedReleaseTrainRun(staleRun, { mainSha: "abc1234deadbeef", now: NOW }).verified, false);
});

test("full-regression.yml gates build and regression jobs on check-full-regression-needed.mjs", () => {
  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const workflowText = readFileSync(join(repoRoot, ".github", "workflows", "full-regression.yml"), "utf8");

  assert.match(workflowText, /^\s*actions:\s*read\b/m);
  assert.match(workflowText, /node scripts\/check-full-regression-needed\.mjs\b/);
  assert.match(workflowText, /if:\s*needs\.check\.outputs\.should_run == 'true'/);
  assert.match(workflowText, /ref:\s*\$\{\{\s*needs\.check\.outputs\.sha\s*\}\}/);
  assert.doesNotMatch(workflowText, /^\s*ref:\s*main\b/m);
});

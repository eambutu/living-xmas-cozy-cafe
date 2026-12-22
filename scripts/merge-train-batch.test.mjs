import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const {
  MAX_BATCH_SIZE,
  RELEASE_TRAIN_WORKFLOW_ID,
  RELEASE_TRAIN_MIN_INTERVAL_MS,
  failureMarkerForSha,
  parseBatchPrInput,
  selectBatch,
  splitBatchForBisection,
  extractPlaywrightFailures,
  formatEjectionComment,
  isStackedAsyncMergeError,
  squashMergePr,
  evaluateReleaseTrainDispatch,
  maybeDispatchReleaseTrain,
} = require("./merge-train-batch.cjs");

test("parseBatchPrInput parses, trims, deduplicates, and ignores invalid tokens", () => {
  assert.deepEqual(parseBatchPrInput(""), []);
  assert.deepEqual(parseBatchPrInput(null), []);
  assert.deepEqual(parseBatchPrInput(" 12, 34,12, abc, -5, 0, 56 "), [12, 34, 56]);
});

test("selectBatch caps default batch at MAX_BATCH_SIZE and tracks remaining candidates", () => {
  const eligible = Array.from({ length: 8 }, (_, i) => ({
    number: 100 + i,
    headRefOid: `sha${i}`,
    docsOnly: false,
  }));

  const res = selectBatch(eligible);
  assert.equal(res.batch.length, MAX_BATCH_SIZE);
  assert.deepEqual(
    res.batch.map((p) => p.number),
    [100, 101, 102, 103, 104, 105],
  );
  assert.equal(res.remainingCount, 2);
  assert.equal(res.skipFullSuite, false);
});

test("selectBatch honors explicit batchPrs order for binary-split bisection", () => {
  const eligible = [
    { number: 10, headRefOid: "a", docsOnly: false },
    { number: 11, headRefOid: "b", docsOnly: false },
    { number: 12, headRefOid: "c", docsOnly: false },
    { number: 13, headRefOid: "d", docsOnly: false },
  ];

  const res = selectBatch(eligible, { batchPrs: [12, 10, 999] });
  assert.deepEqual(
    res.batch.map((p) => p.number),
    [12, 10],
  );
  assert.equal(res.remainingCount, 2);
});

test("selectBatch skips full browser suite only when every PR in batch is docs-only", () => {
  const allDocs = [
    { number: 1, headRefOid: "a", docsOnly: true },
    { number: 2, headRefOid: "b", docsOnly: true },
  ];
  assert.equal(selectBatch(allDocs).skipFullSuite, true);

  const mixed = [
    { number: 1, headRefOid: "a", docsOnly: true },
    { number: 2, headRefOid: "b", docsOnly: false },
  ];
  assert.equal(selectBatch(mixed).skipFullSuite, false);
});

test("splitBatchForBisection splits batches >= 2 and returns null for <= 1", () => {
  assert.equal(splitBatchForBisection([]), null);
  assert.equal(splitBatchForBisection([{ number: 1 }]), null);

  const even = splitBatchForBisection([1, 2, 3, 4].map((number) => ({ number })));
  assert.deepEqual(
    even.left.map((p) => p.number),
    [1, 2],
  );
  assert.deepEqual(
    even.right.map((p) => p.number),
    [3, 4],
  );

  const odd = splitBatchForBisection([1, 2, 3, 4, 5].map((number) => ({ number })));
  assert.deepEqual(
    odd.left.map((p) => p.number),
    [1, 2, 3],
  );
  assert.deepEqual(
    odd.right.map((p) => p.number),
    [4, 5],
  );
});

test("extractPlaywrightFailures extracts failed and timed-out tests with clean error lines", () => {
  const report = {
    suites: [
      {
        title: "tests/hibernate.spec.ts",
        file: "tests/hibernate.spec.ts",
        suites: [
          {
            title: "hibernation",
            specs: [
              {
                title: "restores presence after sleep",
                tests: [
                  {
                    results: [
                      {
                        status: "failed",
                        error: {
                          message: "\u001b[31mError: Timeout 5000ms exceeded\u001b[39m\n  at line 42",
                        },
                      },
                    ],
                  },
                ],
              },
              {
                title: "passes after retry",
                tests: [
                  {
                    results: [{ status: "failed" }, { status: "passed" }],
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  };

  const failures = extractPlaywrightFailures([report]);
  assert.equal(failures.length, 1);
  assert.deepEqual(failures[0], {
    file: "tests/hibernate.spec.ts",
    title: "hibernation › restores presence after sleep",
    error: "Error: Timeout 5000ms exceeded",
  });

  const collectionReport = {
    errors: [
      {
        message: "SyntaxError: Unexpected token",
        location: { file: "tests/broken.spec.ts" },
      },
    ],
    suites: [],
  };
  assert.deepEqual(extractPlaywrightFailures([collectionReport]), [
    {
      file: "tests/broken.spec.ts",
      title: "Test collection / setup error",
      error: "SyntaxError: Unexpected token",
    },
  ]);
});

test("formatEjectionComment includes marker, failing tests, run link, and re-entry guidance", () => {
  const comment = formatEjectionComment({
    prNumber: 42,
    headSha: "abcdef1234567890",
    buildResult: "success",
    verifyResult: "failure",
    runUrl: "https://github.com/eambutu/living-xmas-cozy-cafe/actions/runs/999",
    failures: [
      {
        file: "tests/hibernate.spec.ts",
        title: "restores presence",
        error: "Error: Timeout 5000ms exceeded",
      },
    ],
  });

  assert.ok(comment.startsWith(failureMarkerForSha("abcdef1234567890")));
  assert.match(comment, /PR #42 ejected at `abcdef1`/);
  assert.match(comment, /full 8-shard Playwright suite/);
  assert.match(comment, /tests\/hibernate\.spec\.ts/);
  assert.match(comment, /Timeout 5000ms exceeded/);
  assert.match(comment, /actions\/runs\/999/);
  assert.match(comment, /push a new commit/i);
});

test("merge-train.yml loads trusted batch helper from main and isolates untrusted build/verify permissions", () => {
  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const workflow = readFileSync(
    resolve(repoRoot, ".github", "workflows", "merge-train.yml"),
    "utf8",
  );

  assert.match(workflow, /batch_prs:/);
  assert.match(workflow, /\/scripts\/merge-train-batch\.cjs/);
  assert.match(workflow, /require\("\.\/scripts\/merge-train-batch\.cjs"\)/);
  assert.match(workflow, /splitBatchForBisection/);
  assert.match(workflow, /formatEjectionComment/);
  assert.match(workflow, /extractPlaywrightFailures/);
  assert.match(workflow, /squashMergePr/);
  assert.match(workflow, /maybeDispatchReleaseTrain/);
  assert.match(workflow, /shard:\s*\[1,\s*2,\s*3,\s*4,\s*5,\s*6,\s*7,\s*8\]/);
  assert.match(workflow, /--subset=full --shard=\$\{\{\s*matrix\.shard\s*\}\}\/8/);
});

test("evaluateReleaseTrainDispatch dispatches when no runs exist or >=15 minutes elapsed", () => {
  const nowMs = Date.parse("2026-12-22T06:30:00Z");

  assert.equal(RELEASE_TRAIN_WORKFLOW_ID, "release-train.yml");
  assert.equal(RELEASE_TRAIN_MIN_INTERVAL_MS, 15 * 60 * 1000);

  const empty = evaluateReleaseTrainDispatch([], { nowMs });
  assert.equal(empty.shouldDispatch, true);
  assert.equal(empty.reason, "no_recent_runs");

  const exactBoundary = evaluateReleaseTrainDispatch(
    [
      {
        id: 101,
        status: "completed",
        created_at: "2026-12-22T06:15:00Z",
        run_started_at: "2026-12-22T06:15:00Z",
      },
    ],
    { nowMs },
  );
  assert.equal(exactBoundary.shouldDispatch, true);
  assert.equal(exactBoundary.reason, "interval_elapsed");
  assert.equal(exactBoundary.elapsedMs, RELEASE_TRAIN_MIN_INTERVAL_MS);
  assert.equal(exactBoundary.remainingMs, 0);
});

test("evaluateReleaseTrainDispatch skips when a release-train run is active or within 15-minute throttle", () => {
  const nowMs = Date.parse("2026-12-22T06:30:00Z");

  for (const status of ["queued", "in_progress", "requested", "waiting", "pending"]) {
    const res = evaluateReleaseTrainDispatch(
      [
        {
          id: 200,
          status: "completed",
          created_at: "2026-12-22T05:00:00Z",
        },
        {
          id: 201,
          status,
          created_at: "2026-12-22T05:30:00Z",
        },
      ],
      { nowMs },
    );
    assert.equal(res.shouldDispatch, false);
    assert.equal(res.reason, "active_run");
    assert.equal(res.activeRunId, 201);
    assert.equal(res.activeStatus, status);
  }

  const throttled = evaluateReleaseTrainDispatch(
    [
      {
        id: 301,
        status: "completed",
        created_at: "2026-12-22T05:00:00Z",
      },
      {
        id: 302,
        status: "completed",
        created_at: "2026-12-22T06:15:01Z",
      },
    ],
    { nowMs },
  );
  assert.equal(throttled.shouldDispatch, false);
  assert.equal(throttled.reason, "throttled");
  assert.equal(throttled.latestRunId, 302);
  assert.equal(throttled.remainingMs, 1000);

  const rerunThrottled = evaluateReleaseTrainDispatch(
    [
      {
        id: 303,
        status: "completed",
        created_at: "2026-12-22T05:00:00Z",
        run_started_at: "2026-12-22T06:25:00Z",
      },
    ],
    { nowMs },
  );
  assert.equal(rerunThrottled.shouldDispatch, false);
  assert.equal(rerunThrottled.reason, "throttled");
  assert.equal(rerunThrottled.remainingMs, 10 * 60 * 1000);
});

test("maybeDispatchReleaseTrain lists runs and dispatches release-train.yml on main only when due", async () => {
  const nowMs = Date.parse("2026-12-22T06:30:00Z");
  const listCalls = [];
  const dispatchCalls = [];

  const makeGithub = (workflowRuns) => ({
    rest: {
      actions: {
        listWorkflowRuns: async (params) => {
          listCalls.push(params);
          return { data: { workflow_runs: workflowRuns } };
        },
        createWorkflowDispatch: async (params) => {
          dispatchCalls.push(params);
        },
      },
    },
  });

  const due = await maybeDispatchReleaseTrain(
    makeGithub([
      {
        id: 401,
        status: "completed",
        created_at: "2026-12-22T06:10:00Z",
      },
    ]),
    { owner: "eambutu", repo: "living-xmas-cozy-cafe", nowMs },
  );
  assert.equal(due.dispatched, true);
  assert.equal(due.reason, "interval_elapsed");
  assert.equal(listCalls.length, 1);
  assert.equal(listCalls[0].workflow_id, "release-train.yml");
  assert.equal(dispatchCalls.length, 1);
  assert.deepEqual(dispatchCalls[0], {
    owner: "eambutu",
    repo: "living-xmas-cozy-cafe",
    workflow_id: "release-train.yml",
    ref: "main",
  });

  const active = await maybeDispatchReleaseTrain(
    makeGithub([
      {
        id: 402,
        status: "in_progress",
        created_at: "2026-12-22T06:00:00Z",
      },
    ]),
    { owner: "eambutu", repo: "living-xmas-cozy-cafe", nowMs },
  );
  assert.equal(active.dispatched, false);
  assert.equal(active.reason, "active_run");
  assert.equal(dispatchCalls.length, 1);

  const recent = await maybeDispatchReleaseTrain(
    makeGithub([
      {
        id: 403,
        status: "completed",
        created_at: "2026-12-22T06:20:00Z",
      },
    ]),
    { owner: "eambutu", repo: "living-xmas-cozy-cafe", nowMs },
  );
  assert.equal(recent.dispatched, false);
  assert.equal(recent.reason, "throttled");
  assert.equal(dispatchCalls.length, 1);
});

test("isStackedAsyncMergeError matches only 403 stacked/async merge rejections", () => {
  assert.equal(
    isStackedAsyncMergeError({
      status: 403,
      message:
        "Merging stacked PRs via this endpoint is not supported. Use the asynchronous merge endpoint instead.",
    }),
    true,
  );
  assert.equal(
    isStackedAsyncMergeError({ status: 403, message: "Resource not accessible by integration" }),
    false,
  );
  assert.equal(
    isStackedAsyncMergeError({ status: 405, message: "Pull Request is not mergeable" }),
    false,
  );
});

test("squashMergePr uses sync pulls.merge when supported", async () => {
  const calls = [];
  const github = {
    rest: {
      pulls: {
        merge: async (args) => {
          calls.push(args);
        },
        get: async () => {
          throw new Error("should not poll");
        },
      },
    },
    request: async () => {
      throw new Error("should not call merge-async");
    },
  };

  const result = await squashMergePr(github, {
    owner: "eambutu",
    repo: "living-xmas-cozy-cafe",
    pullNumber: 546,
    sha: "abc123",
  });
  assert.deepEqual(result, { method: "sync" });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].merge_method, "squash");
});

test("squashMergePr falls back to merge-async and polls until merged on stacked PR 403", async () => {
  const requests = [];
  let pollCount = 0;
  const github = {
    rest: {
      pulls: {
        merge: async () => {
          const err = new Error(
            "Merging stacked PRs via this endpoint is not supported. Use the asynchronous merge endpoint instead.",
          );
          err.status = 403;
          throw err;
        },
        get: async () => {
          pollCount += 1;
          return { data: { state: pollCount >= 2 ? "closed" : "open", merged: pollCount >= 2 } };
        },
      },
    },
    request: async (route, params) => {
      requests.push({ route, params });
      return { data: { status: "pending" } };
    },
  };

  const result = await squashMergePr(github, {
    owner: "eambutu",
    repo: "living-xmas-cozy-cafe",
    pullNumber: 441,
    sha: "39a1b6c",
    pollIntervalMs: 0,
    maxPollAttempts: 3,
  });
  assert.deepEqual(result, { method: "async" });
  assert.equal(requests.length, 1);
  assert.equal(requests[0].route, "PUT /repos/{owner}/{repo}/pulls/{pull_number}/merge-async");
  assert.equal(requests[0].params.merge_method, "squash");
  assert.equal(requests[0].params.merge_action, "direct_merge");
  assert.equal(requests[0].params.headers["X-GitHub-Api-Version"], "2026-03-10");
  assert.equal(pollCount, 2);
});

test("squashMergePr tags timeout error with asyncPending=true so merge-train requeues", async () => {
  const github = {
    rest: {
      pulls: {
        merge: async () => {
          const err = new Error(
            "Merging stacked PRs via this endpoint is not supported. Use the asynchronous merge endpoint instead.",
          );
          err.status = 403;
          throw err;
        },
        get: async () => ({ data: { state: "open", merged: false } }),
      },
    },
    request: async () => ({ data: { status: "pending" } }),
  };

  await assert.rejects(
    () =>
      squashMergePr(github, {
        owner: "eambutu",
        repo: "living-xmas-cozy-cafe",
        pullNumber: 473,
        sha: "bbc8182",
        pollIntervalMs: 0,
        maxPollAttempts: 2,
      }),
    (err) => err instanceof Error && err.asyncPending === true,
  );
});

import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const {
  GATE_PATH_RE,
  findReusableVerification,
  BLOCKED_MERGE_COOLDOWN_MS,
  MAX_BATCH_SIZE,
  blockedMergeMarkerForSha,
  isBlockedMergeCooldownActive,
  failureMarkerForSha,
  parseBatchPrInput,
  selectBatch,
  splitBatchForBisection,
  extractPlaywrightFailures,
  formatBlockedMergeComment,
  formatEjectionComment,
  isStackedAsyncMergeError,
  squashMergePr,
  shouldDispatchReleaseTrain,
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

test("selectBatch orders priority:high before area:factory before other PRs while preserving FIFO within each tier", () => {
  const eligible = [
    { number: 10, headRefOid: "s10", docsOnly: false, labels: ["area:room"] },
    { number: 11, headRefOid: "s11", docsOnly: false, labels: ["area:factory"] },
    { number: 12, headRefOid: "s12", docsOnly: false, labels: ["area:core"] },
    { number: 13, headRefOid: "s13", docsOnly: false, labels: ["priority:high"] },
    { number: 14, headRefOid: "s14", docsOnly: false, labels: ["area:factory"] },
    { number: 15, headRefOid: "s15", docsOnly: false, labels: ["priority:high", "area:factory"] },
    { number: 16, headRefOid: "s16", docsOnly: false, labels: ["Priority:High"] },
    { number: 17, headRefOid: "s17", docsOnly: false, labels: ["AREA:FACTORY"] },
  ];

  const res = selectBatch(eligible);
  assert.deepEqual(
    res.batch.map((p) => p.number),
    [13, 15, 16, 11, 14, 17],
  );
  assert.equal(res.remainingCount, 2);
  // Original eligible order is not mutated.
  assert.deepEqual(
    eligible.map((p) => p.number),
    [10, 11, 12, 13, 14, 15, 16, 17],
  );
});

test("selectBatch prioritizes manual priorityPr ahead of priority:high and area:factory PRs", () => {
  const eligible = [
    { number: 20, headRefOid: "s20", docsOnly: false, labels: ["priority:high"] },
    { number: 21, headRefOid: "s21", docsOnly: false, labels: ["area:factory"] },
    { number: 22, headRefOid: "s22", docsOnly: false, labels: ["area:room"] },
    { number: 23, headRefOid: "s23", docsOnly: false, labels: ["area:room"] },
  ];

  const res = selectBatch(eligible, { priorityPr: 23, maxBatchSize: 3 });
  assert.deepEqual(
    res.batch.map((p) => p.number),
    [23, 20, 21],
  );
  assert.equal(res.remainingCount, 1);

  // Supports boolean flags and ignores non-matching or invalid priorityPr values.
  const flagEligible = [
    { number: 30, headRefOid: "s30", docsOnly: false },
    { number: 31, headRefOid: "s31", docsOnly: false, areaFactory: true },
    { number: 32, headRefOid: "s32", docsOnly: false, priorityHigh: true },
  ];
  assert.deepEqual(
    selectBatch(flagEligible, { priorityPr: 999 }).batch.map((p) => p.number),
    [32, 31, 30],
  );
  assert.deepEqual(
    selectBatch(flagEligible, { priorityPr: "abc" }).batch.map((p) => p.number),
    [32, 31, 30],
  );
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
  assert.match(comment, /batch Playwright smoke suite/);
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
  assert.match(workflow, /select-smoke-specs\.mjs/);
  assert.match(workflow, /SELECTIVE_SPECS:/);
  assert.match(workflow, /--subset=fast --shard=1\/1/);
  assert.match(workflow, /schedule:\s*\n\s*-\s*cron:\s*"\*\/15 \* \* \* \*"/);
  assert.match(workflow, /types:\s*\[labeled,\s*unlabeled,\s*ready_for_review\]/);
  assert.match(workflow, /github\.event_name == 'schedule'/);
  assert.match(workflow, /isBlockedInRepoGreen/);
  assert.match(workflow, /pr\.mergeStateStatus !== "UNKNOWN"/);
  assert.match(workflow, /isBlockedMergeCooldownActive/);
  assert.match(workflow, /blockedMergeMarkerForSha/);
  assert.match(workflow, /formatBlockedMergeComment/);
  assert.match(workflow, /recordedBlockedRejection/);
  assert.match(workflow, /labels:\s*\[\.\.\.labels\]/);
  assert.match(workflow, /selectBatch\(eligible,\s*\{\s*batchPrs:\s*requestedBatchPrs,\s*priorityPr,?\s*\}\)/);
  assert.match(workflow, /selectBatch\(eligible,\s*\{\s*priorityPr\s*\}\)/);
});

test("formatBlockedMergeComment and isBlockedMergeCooldownActive honor 60m cooldown", () => {
  const sha = "abcdef1234567890";
  const body = formatBlockedMergeComment({
    prNumber: 569,
    headSha: sha,
    status: 405,
    message: "Required status check is expected",
    runUrl: "https://github.com/eambutu/living-xmas-cozy-cafe/actions/runs/999",
  });
  assert.ok(body.includes(blockedMergeMarkerForSha(sha)));
  assert.match(body, /PR #569 at `abcdef1`/);
  assert.match(body, /HTTP 405/);
  assert.match(body, /Required status check is expected/);
  assert.match(body, /pause for 60 minutes/);

  const nowMs = Date.parse("2026-12-22T12:00:00Z");
  const botComment = {
    user: { login: "github-actions[bot]", type: "Bot" },
    body,
    updated_at: new Date(nowMs - 30 * 60 * 1000).toISOString(),
  };
  assert.equal(isBlockedMergeCooldownActive([botComment], sha, { nowMs }), true);
  assert.equal(
    isBlockedMergeCooldownActive(
      [{ ...botComment, updated_at: new Date(nowMs - BLOCKED_MERGE_COOLDOWN_MS - 1000).toISOString() }],
      sha,
      { nowMs },
    ),
    false,
  );
  assert.equal(
    isBlockedMergeCooldownActive(
      [{ ...botComment, user: { login: "random-user", type: "User" } }],
      sha,
      { nowMs },
    ),
    false,
  );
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

test("shouldDispatchReleaseTrain throttles to >=15m, skips active runs, and ignores cancelled/skipped runs", () => {
  const now = Date.parse("2026-12-22T06:00:00Z");

  assert.deepEqual(shouldDispatchReleaseTrain([], { nowMs: now }), {
    shouldDispatch: true,
    reason: "due",
  });

  assert.deepEqual(
    shouldDispatchReleaseTrain(
      [{ status: "in_progress", created_at: "2026-12-22T05:30:00Z" }],
      { nowMs: now },
    ),
    { shouldDispatch: false, reason: "active" },
  );

  const throttled = shouldDispatchReleaseTrain(
    [
      {
        status: "completed",
        conclusion: "success",
        created_at: "2026-12-22T05:30:00Z",
        run_started_at: "2026-12-22T05:50:00Z",
      },
    ],
    { nowMs: now },
  );
  assert.equal(throttled.shouldDispatch, false);
  assert.equal(throttled.reason, "throttled");
  assert.equal(throttled.elapsedMs, 10 * 60 * 1000);

  assert.deepEqual(
    shouldDispatchReleaseTrain(
      [
        { status: "completed", conclusion: "cancelled", created_at: "2026-12-22T05:58:00Z" },
        { status: "completed", conclusion: "success", created_at: "2026-12-22T05:40:00Z" },
      ],
      { nowMs: now },
    ),
    { shouldDispatch: true, reason: "due" },
  );
});

const MAIN = "a".repeat(40);
const HEAD = "b".repeat(40);
const MERGE = "c".repeat(40);

function reuseCase({ pr = {}, run = {}, runs, artifacts, parents = [MAIN, HEAD], ...options } = {}) {
  const github = {
    rest: {
      actions: {
        listWorkflowRuns: async () => ({
          data: {
            workflow_runs: runs ?? [
              { id: 7, head_sha: HEAD, status: "completed", conclusion: "success", ...run },
            ],
          },
        }),
        listWorkflowRunArtifacts: async ({ run_id }) => {
          assert.equal(run_id, 7);
          return { data: { artifacts: artifacts ?? [{ name: "next-build" }, { name: `tested-merge-${MERGE}` }] } };
        },
      },
      git: {
        getCommit: async ({ commit_sha }) => {
          assert.equal(commit_sha, MERGE);
          return { data: { parents: parents.map((sha) => ({ sha })) } };
        },
      },
    },
  };
  const item = { number: 1, headRefOid: HEAD, isInRepo: true, contentOnly: false, touchesGate: false, ...pr };
  return findReusableVerification(github, { owner: "o", repo: "r", baseSha: MAIN, batch: [item], ...options });
}

test("findReusableVerification reuses CI only for the exact main + head merge", async () => {
  assert.deepEqual(await reuseCase(), { reusable: true, reason: "same-merge", mergeSha: MERGE, runId: 7 });
  const old = "d".repeat(40);
  assert.equal((await reuseCase({ parents: [old, HEAD] })).reason, "main-moved");
  assert.equal((await reuseCase({ parents: [MAIN, old] })).reason, "unexpected-merge-parents");
  assert.equal((await reuseCase({ parents: [HEAD] })).reason, "unexpected-merge-parents");
});

test("findReusableVerification falls back to full verification when anything is unproven", async () => {
  const green = { head_sha: HEAD, status: "completed", conclusion: "success" };
  const cases = [
    [{ isRetry: true }, "bisection-retry"],
    [{ batch: [{}, {}] }, "not-a-single-pr"],
    [{ pr: { isInRepo: false } }, "fork-pr"],
    [{ pr: { contentOnly: true } }, "content-only"],
    [{ pr: { touchesGate: true } }, "touches-gate"],
    [{ pr: { touchesGate: undefined } }, "touches-gate"],
    [{ runs: [] }, "no-ci-run"],
    [{ run: { conclusion: "failure" } }, "latest-ci-run-not-green"],
    [{ runs: [{ id: 7, ...green }, { id: 9, ...green, status: "in_progress", conclusion: null }] }, "latest-ci-run-not-green"],
    [{ artifacts: [] }, "no-tested-merge-record"],
    [{ artifacts: [{ name: `tested-merge-${MERGE}`, expired: true }] }, "no-tested-merge-record"],
  ];
  for (const [input, reason] of cases) {
    assert.deepEqual(await reuseCase(input), { reusable: false, reason });
  }
  const failed = await findReusableVerification(
    { rest: {} },
    { owner: "o", repo: "r", baseSha: MAIN, batch: [{ headRefOid: HEAD, isInRepo: true, contentOnly: false, touchesGate: false }] },
  );
  assert.equal(failed.reusable, false);
  assert.match(failed.reason, /^lookup-failed/);
});

test("GATE_PATH_RE covers workflows and scripts only", () => {
  assert.ok(GATE_PATH_RE.test(".github/workflows/merge-train.yml"));
  assert.ok(GATE_PATH_RE.test("scripts/run-smoke-shard.mjs"));
  assert.ok(!GATE_PATH_RE.test("src/core/PlayerAvatar.tsx"));
});

test("merge-train batch jobs restore caches without saving into trusted scopes", () => {
  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const workflow = readFileSync(resolve(repoRoot, ".github", "workflows", "merge-train.yml"), "utf8");
  for (const name of ["build-batch", "verify-batch"]) {
    const start = workflow.indexOf(`\n  ${name}:\n`);
    const rest = workflow.slice(start + 1);
    const job = rest.slice(0, rest.search(/\n  [a-z-]+:\n/));
    assert.equal(/uses: actions\/cache@/.test(job), false, `${name} must not save caches`);
    assert.equal(/cache: pnpm/.test(job), false, `${name} must not let setup-node save the pnpm cache`);
    const keys = [...job.matchAll(/^\s+key: (\S+)/gm)].map((m) => m[1]);
    assert.ok(keys.length > 0);
    for (const key of keys) assert.match(key, /^merge-train-/);
  }
});

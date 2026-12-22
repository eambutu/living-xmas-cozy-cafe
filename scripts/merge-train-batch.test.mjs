import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const {
  MAX_BATCH_SIZE,
  failureMarkerForSha,
  parseBatchPrInput,
  selectBatch,
  splitBatchForBisection,
  extractPlaywrightFailures,
  formatEjectionComment,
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
  assert.match(workflow, /shard:\s*\[1,\s*2,\s*3,\s*4,\s*5,\s*6,\s*7,\s*8\]/);
  assert.match(workflow, /--subset=full --shard=\$\{\{\s*matrix\.shard\s*\}\}\/8/);
});

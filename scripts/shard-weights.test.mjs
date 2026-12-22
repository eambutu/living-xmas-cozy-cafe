import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import {
  buildShardWeights,
  computeMedianWeight,
  extractSpecDurations,
} from "./generate-shard-weights.mjs";
import {
  assignShards,
  discoverSpecFiles,
  loadSpecWeights,
} from "./run-smoke-shard.mjs";

test("extractSpecDurations sums Playwright test durations per spec file in whole seconds", () => {
  const reports = [
    {
      suites: [
        {
          file: "alpha.spec.ts",
          specs: [
            {
              title: "t1",
              tests: [{ results: [{ duration: 12_400 }] }],
            },
            {
              title: "t2",
              tests: [{ results: [{ duration: 3_100 }, { duration: 4_600 }] }],
            },
          ],
        },
        {
          file: "fast.spec.ts",
          specs: [{ title: "t3", tests: [{ results: [{ duration: 200 }] }] }],
        },
      ],
    },
  ];

  assert.deepEqual(extractSpecDurations(reports), {
    "alpha.spec.ts": 20,
    "fast.spec.ts": 1,
  });
});

test("computeMedianWeight returns the median of recorded weights and falls back when empty", () => {
  assert.equal(computeMedianWeight({ a: 10, b: 25, c: 90 }), 25);
  assert.equal(computeMedianWeight({ a: 10, b: 20, c: 40, d: 100 }), 30);
  assert.equal(computeMedianWeight({}, 60), 60);
});

test("buildShardWeights merges, prunes removed specs, and records the median", () => {
  const report = {
    suites: [
      {
        file: "b.spec.ts",
        specs: [{ title: "t", tests: [{ results: [{ duration: 40_000 }] }] }],
      },
    ],
  };

  const built = buildShardWeights({
    reports: [report],
    existingWeights: { "a.spec.ts": 10, "removed.spec.ts": 999 },
    merge: true,
    validSpecs: ["a.spec.ts", "b.spec.ts"],
  });

  assert.deepEqual(built.weights, {
    "b.spec.ts": 40,
    "a.spec.ts": 10,
  });
  assert.equal(built.median, 25);
});

test("assignShards gives a new spec without recorded data the current median weight", () => {
  const weights = {
    "a.spec.ts": 10,
    "b.spec.ts": 24,
    "c.spec.ts": 80,
  };
  const buckets = assignShards(["a.spec.ts", "b.spec.ts", "c.spec.ts", "new.spec.ts"], 2, weights);
  const totalWeight = buckets.reduce((sum, b) => sum + b.weight, 0);
  // Median of [10, 24, 80] is 24, so total = 10 + 24 + 80 + 24 = 138 (not 10+24+80+60 = 174).
  assert.equal(totalWeight, 138);
});

test("release-train 16-shard packing keeps slowest shard within 1.3x the median shard", () => {
  const { weights } = loadSpecWeights();
  const specs = discoverSpecFiles(path.join(process.cwd(), "tests"));
  assert.ok(Object.keys(weights).length >= 50, "recorded shard weights should be populated from Playwright runs");

  const buckets = assignShards(specs, 16, weights);
  const shardWeights = buckets.map((b) => b.weight).sort((a, b) => a - b);
  const medianShard = (shardWeights[7] + shardWeights[8]) / 2;
  const maxShard = shardWeights[15];
  const ratio = maxShard / medianShard;

  assert.ok(
    ratio <= 1.3,
    `Slowest release shard (${maxShard}s) exceeds 1.3x median shard (${medianShard}s): ratio=${ratio.toFixed(3)}`,
  );

  // Adding new unrecorded specs must keep balancing cleanly via median fallback without touching shard-weights.json.
  const withAddedSpecs = assignShards([...specs, "new-feature-a.spec.ts", "new-feature-b.spec.ts", "new-feature-c.spec.ts"], 16, weights);
  const addedWeights = withAddedSpecs.map((b) => b.weight).sort((a, b) => a - b);
  const addedMedian = (addedWeights[7] + addedWeights[8]) / 2;
  assert.ok(addedWeights[15] / addedMedian <= 1.3);
});

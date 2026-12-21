import type { Feed } from "./factory";
import { computeFactoryHealth } from "./health";

function check(ok: boolean, reason: string) {
  if (!ok) throw new Error(reason);
}

const baseFeed: Feed = {
  samplePulls: true,
  sampleIssues: true,
  pulls: [
    {
      number: 40,
      title: "Center seated guests on their table",
      state: "closed",
      merged: true,
      author: "devin-ai-integration[bot]",
      updatedAt: "2026-12-20T04:21:22Z",
      url: "https://github.com/eambutu/living-xmas-cozy-cafe/pull/40",
      labels: [],
    },
    {
      number: 41,
      title: "Give Winter Kissaten menus a printed cafe type palette",
      state: "closed",
      merged: true,
      author: "devin-ai-integration[bot]",
      updatedAt: "2026-12-20T03:19:39Z",
      url: "https://github.com/eambutu/living-xmas-cozy-cafe/pull/41",
      labels: [],
    },
  ],
  issues: [
    {
      number: 12,
      title: "Open the rooftop observatory",
      area: "Rooms",
      status: "In Progress",
      dependsOn: [],
      state: "open",
      merged: false,
      updatedAt: "",
      author: "sample",
      labels: [],
      url: "https://github.com/eambutu/living-xmas-cozy-cafe/issues/12",
    },
    {
      number: 9,
      title: "Synchronize the night sky",
      area: "Infra & Security",
      status: "Shipped",
      dependsOn: [],
      state: "closed",
      merged: false,
      updatedAt: "",
      author: "sample",
      labels: [],
      url: "https://github.com/eambutu/living-xmas-cozy-cafe/issues/9",
    },
  ],
};

// 1. Sample feed produces a Healthy summary with 6 throughput buckets and optimization share
const sample = computeFactoryHealth(baseFeed);
check(sample.status === "Healthy", "Healthy feed should report Healthy");
check(sample.shippedCount === 2, "Shipped count matches merged pulls");
check(sample.throughputBuckets.length === 6, "Throughput chart always has 6 buckets");
check(sample.ciPassRate === 100, "No failing PRs means 100% CI pass rate");
check(sample.optimizationShare === 50, "1 of 2 sample issues is Infra & Security (50%)");

// 2. Red main or failing PRs degrades status to Needs Attention and lowers CI pass rate
const degradedFeed: Feed = {
  ...baseFeed,
  samplePulls: false,
  sampleIssues: false,
  health: { queueMinutes: 22, mergesPerHour: 3.5, redMinutes: 14 },
  pulls: [
    {
      number: 301,
      title: "Factory: selective PR browser tests",
      state: "open",
      merged: false,
      author: "devin",
      updatedAt: "2026-12-21T12:00:00Z",
      url: "https://github.com/eambutu/living-xmas-cozy-cafe/pull/301",
      labels: ["area:factory"],
      checks: "failed",
    },
    {
      number: 302,
      title: "Cozy lantern prop",
      state: "open",
      merged: false,
      author: "maple",
      updatedAt: "2026-12-21T12:05:00Z",
      url: "https://github.com/eambutu/living-xmas-cozy-cafe/pull/302",
      labels: ["area:rooms"],
      checks: "passed",
    },
  ],
};
const degraded = computeFactoryHealth(degradedFeed);
check(degraded.status === "Needs Attention", "Red main triggers Needs Attention status");
check(degraded.ciPassRate === 50, "1 of 2 evaluated open PRs passing equals 50%");
check(degraded.mergesPerHour === 3.5, "Uses live feed.health.mergesPerHour");
check(degraded.queueMinutes === 22 && degraded.redMinutes === 14, "Preserves live queue and red minutes");
check(degraded.optimizations.some((item) => item.number === 301), "Includes Factory PR in optimizations");

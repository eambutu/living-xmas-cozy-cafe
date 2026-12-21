import type { Change, RoadmapItem } from "@sdk";
import { factory, type Feed } from "./factory";

export type HealthStatus = "Healthy" | "Busy" | "Needs Attention";

export interface ThroughputBucket {
  label: string;
  count: number;
}

export interface FactoryHealth {
  status: HealthStatus;
  mergesPerHour: number;
  queueMinutes: number | null;
  redMinutes: number | null;
  shippedCount: number;
  openPrCount: number;
  needsFixCount: number;
  wipCount: number;
  queuedCount: number;
  ciPassRate: number;
  throughputBuckets: ThroughputBucket[];
  optimizations: (RoadmapItem | Change)[];
  optimizationShare: number;
}

const BUCKET_COUNT = 6;

function isOptimization(item: RoadmapItem | Change): boolean {
  if ("area" in item) {
    return item.area === "Factory" || item.area === "Infra & Security";
  }
  const lower = item.title.toLowerCase();
  if (lower.startsWith("factory:") || lower.includes("ci ") || lower.includes("merge train")) {
    return true;
  }
  return item.labels.some((l) => l === "area:factory" || l === "area:ci" || l === "area:infra-security");
}

function buildThroughputBuckets(mergedPulls: Change[]): ThroughputBucket[] {
  const times = mergedPulls
    .map((p) => Date.parse(p.updatedAt))
    .filter((t) => Number.isFinite(t))
    .sort((a, b) => a - b);

  const counts = new Array<number>(BUCKET_COUNT).fill(0);
  if (times.length === 0) {
    return counts.map((count, i) => ({
      label: i === BUCKET_COUNT - 1 ? "Now" : `−${BUCKET_COUNT - 1 - i}h`,
      count,
    }));
  }

  const latest = times[times.length - 1];
  const earliest = times[0];
  const spanMs = Math.max(BUCKET_COUNT * 60 * 60 * 1000, latest - earliest);
  const bucketMs = spanMs / BUCKET_COUNT;
  const start = latest - spanMs;

  for (const t of times) {
    const idx = Math.min(BUCKET_COUNT - 1, Math.max(0, Math.floor((t - start) / bucketMs)));
    counts[idx]++;
  }

  const bucketHours = Math.max(1, Math.round(bucketMs / (60 * 60 * 1000)));
  return counts.map((count, i) => ({
    label: i === BUCKET_COUNT - 1 ? "Now" : `−${(BUCKET_COUNT - 1 - i) * bucketHours}h`,
    count,
  }));
}

export function computeFactoryHealth(feed: Feed): FactoryHealth {
  const { lanes } = factory(feed, "All");
  const mergedPulls = feed.pulls.filter((p) => p.merged);
  const openPulls = feed.pulls.filter((p) => p.state === "open" && !p.merged);

  const shippedCount = mergedPulls.length;
  const openPrCount = openPulls.length;
  const needsFixCount = lanes["Needs Fix"].length;
  const wipCount =
    lanes.Building.length +
    lanes["Open PR"].length +
    lanes["Checks pending"].length +
    lanes["Ready / In Review"].length +
    needsFixCount;
  const queuedCount = lanes.Intake.length + lanes.Queued.length + lanes.Blocked.length;

  // Compute CI health across open PRs with known check or conflict status.
  const evaluated = openPulls.filter(
    (p) => p.conflicts || (p.checks && p.checks !== "unknown" && p.checks !== "not-found"),
  );
  const failing = evaluated.filter((p) => p.conflicts || p.checks === "failed").length;
  const ciPassRate =
    evaluated.length === 0
      ? needsFixCount === 0 ? 100 : 75
      : Math.round(((evaluated.length - failing) / evaluated.length) * 100);

  // Throughput: prefer live server metric, else derive from merged pull timestamps.
  let mergesPerHour = feed.health?.mergesPerHour ?? 0;
  if (feed.health?.mergesPerHour === undefined && mergedPulls.length > 0) {
    const times = mergedPulls.map((p) => Date.parse(p.updatedAt)).filter(Number.isFinite);
    if (times.length >= 2) {
      const hours = Math.max(1, (Math.max(...times) - Math.min(...times)) / (60 * 60 * 1000));
      mergesPerHour = Math.round((mergedPulls.length / hours) * 10) / 10;
    } else {
      mergesPerHour = mergedPulls.length;
    }
  }

  const queueMinutes = feed.health?.queueMinutes ?? null;
  const redMinutes = feed.health?.redMinutes ?? null;

  let status: HealthStatus = "Healthy";
  if ((redMinutes !== null && redMinutes > 0) || needsFixCount >= 3 || ciPassRate < 60) {
    status = "Needs Attention";
  } else if (needsFixCount > 0 || (queueMinutes !== null && queueMinutes > 15) || wipCount >= 8) {
    status = "Busy";
  }

  const optIssues = feed.issues.filter(isOptimization);
  const optPulls = feed.pulls.filter(isOptimization);
  const seen = new Set<number>();
  const optimizations: (RoadmapItem | Change)[] = [];
  for (const item of [...optIssues, ...optPulls]) {
    if (seen.has(item.number)) continue;
    seen.add(item.number);
    optimizations.push(item);
    if (optimizations.length >= 6) break;
  }

  const optimizationShare =
    feed.issues.length > 0
      ? Math.round((optIssues.length / feed.issues.length) * 100)
      : 0;

  return {
    status,
    mergesPerHour,
    queueMinutes,
    redMinutes,
    shippedCount,
    openPrCount,
    needsFixCount,
    wipCount,
    queuedCount,
    ciPassRate,
    throughputBuckets: buildThroughputBuckets(mergedPulls),
    optimizations,
    optimizationShare,
  };
}

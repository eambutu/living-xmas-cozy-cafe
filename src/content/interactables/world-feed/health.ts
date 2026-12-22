import type { Change } from "@sdk";
import { factory, stages, type Feed } from "./factory";

function percent(count: number, total: number) {
  return total ? Math.round(count / total * 100) + "%" : "—";
}

function minutes(value: number | null | undefined) {
  return value == null ? "—" : value === 0 ? "0m" : value < 0.1 ? "<0.1m" : +value.toFixed(1) + "m";
}

function snapshotAge(generatedAt: string | undefined, now: number) {
  if (!generatedAt) return null;
  const ageMs = now - Date.parse(generatedAt);
  if (!Number.isFinite(ageMs) || ageMs < 60 * 60_000) return null;
  return Math.floor(ageMs / (60 * 60_000)) + "h ago";
}

function factoryLabel(item: Change) {
  return item.labels.some(label => /^area:(factory|ci)$/i.test(label));
}

function condition(health: Feed["health"], open: Change[], passed: number, checked: number, recentCi?: Feed["recentCi"]) {
  if (health?.redMinutes) return { status: "Needs Attention", reason: "Main is red" };
  if (open.some(pr => pr.conflicts || pr.checks === "failed")) {
    return { status: "Needs Attention", reason: "Failed checks or merge conflicts" };
  }
  if ((health?.queueMinutes ?? 0) > 10) return { status: "Busy", reason: "Median queue over 10 min" };
  if (open.some(pr => pr.checks === "pending" || pr.checks === "running")) {
    return { status: "Busy", reason: "Checks in progress" };
  }
  if (health?.redMinutes === 0 || passed) return { status: "Healthy", reason: "No reported failures" };
  if (!checked && recentCi && recentCi.passed > 0) return { status: "Healthy", reason: "No open failures" };
  return { status: "Unavailable", reason: "Waiting for main or CI results" };
}

export function factoryHealth(feed: Feed, now = Date.now()) {
  const { health } = feed;
  const issues = feed.sampleIssues ? [] : feed.issues;
  const pulls = feed.samplePulls ? [] : feed.pulls;
  const { recentCi } = feed;
  const open = pulls.filter(pr => pr.state === "open");
  // Mergeability can be unknown even when the current CI run passed.
  const passed = open.filter(pr => pr.checks === "passed" || pr.checks === "merge-unconfirmed").length;
  const checked = passed + open.filter(pr => pr.checks === "failed" || pr.checks === "cancelled").length;
  const running = open.filter(pr => pr.checks === "pending" || pr.checks === "running").length;

  // The report covers closed PRs independently of the live board's size limit.
  const buckets = health?.mergeBuckets ?? [0, 0, 0, 0, 0, 0];
  let hasMergeTimes = !!health?.mergeBuckets;
  for (const pr of health?.mergeBuckets ? [] : pulls) {
    if (!pr.merged) continue;
    if (pr.mergedAt) hasMergeTimes = true;
    const age = now - Date.parse(pr.mergedAt ?? pr.updatedAt);
    const index = 5 - Math.floor(age / (20 * 60_000));
    if (index >= 0 && index < buckets.length) buckets[index]++;
  }
  const recent = buckets.reduce((sum, count) => sum + count, 0);
  const visibleMerges = pulls.some(pr => pr.merged);
  const hasMergeData = !!health?.mergeBuckets || visibleMerges;
  const reportAge = snapshotAge(health?.generatedAt, now);
  const rate = health ? health.mergesPerHour.toFixed(1) : hasMergeData ? "≈" + (recent / 2).toFixed(1) : "—";
  const rateDetail = health
    ? (reportAge ? "Last 2h · " + reportAge : "Last 2 hours")
    : hasMergeData ? "Estimated · last 2h" : "No merge data";
  // Green PRs auto-merge; the remaining open PRs are not a representative sample.
  const ci = recentCi?.completed ? percent(recentCi.passed, recentCi.completed) : percent(passed, checked);
  const ciDetail = recentCi?.completed
    ? `${recentCi.passed} of ${recentCi.completed} recent runs`
    : checked ? `${passed} of ${checked} open PRs`
    : running ? "Checks in progress" : "No completed runs";
  const queueDetail = health?.queueMinutes != null
    ? (reportAge ? "Last 2h · " + reportAge : "Last 2 hours")
    : health ? "No queue samples" : "Report unavailable";
  const redDetail = health?.redMinutes != null
    ? (reportAge ? "Snapshot · " + reportAge : "Current duration")
    : health ? "No main runs yet" : "Report unavailable";

  const factoryIssues = issues.filter(issue => issue.area === "Factory" || factoryLabel(issue));
  const tasks = factoryIssues.filter(issue => issue.status !== "Declined");
  const ids = new Set(factoryIssues.map(issue => issue.number));
  const improvements = pulls.filter(pr => factoryLabel(pr) || pr.linkedIssues?.some(id => ids.has(id)));
  const optimizations = [...tasks, ...improvements].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const total = issues.length + pulls.length;
  const issueIds = new Set(issues.map(issue => issue.number));
  const missingLinks = pulls.some(pr => !improvements.includes(pr) && pr.linkedIssues?.some(id => !issueIds.has(id)));
  const share = missingLinks
    ? optimizations.length ? "≥" + Math.floor(optimizations.length / total * 100) + "%" : "—"
    : percent(optimizations.length, total);
  const { lanes } = factory({ ...feed, issues, pulls });
  // Building can represent either a draft PR or an in-progress issue.
  const pipeline = stages.filter(stage => {
    if (stage === "Shipped") return lanes.Shipped.length > 0;
    if (stage === "Building") return !feed.sampleIssues || !feed.samplePulls;
    if (stage === "Intake" || stage === "Blocked" || stage === "Queued" || stage === "Declined") return !feed.sampleIssues;
    return !feed.samplePulls;
  }).map(stage => ({ stage, count: lanes[stage].length }));
  const pipelineTitle = feed.sampleIssues === feed.samplePulls ? "Task pipeline" : feed.sampleIssues ? "PR pipeline" : "Issue pipeline";
  return {
    ...condition(health, open, passed, checked, recentCi),
    reportAge, rate, rateDetail, hasMergeData, hasMergeTimes, reportBuckets: !!health?.mergeBuckets, buckets, peak: Math.max(1, ...buckets),
    queue: minutes(health?.queueMinutes), queueDetail,
    merge: minutes(health?.mergeMinutes),
    mergeDetail: health?.mergeMinutes != null ? rateDetail : health ? "No merge samples" : "Report unavailable",
    red: minutes(health?.redMinutes), redDetail,
    passed, checked, ci, ciDetail, open: open.length,
    pipelineTitle, pipeline, busiest: Math.max(1, ...pipeline.map(lane => lane.count)),
    optimizations, total, share, missingLinks,
    emptyWork: missingLinks ? "Linked issues unavailable" : total ? "No Factory work in this feed" : "No live items",
  };
}

export type Health = ReturnType<typeof factoryHealth>;

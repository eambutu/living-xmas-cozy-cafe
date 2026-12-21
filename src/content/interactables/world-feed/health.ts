import type { Change } from "@sdk";
import { factory, stages, type Feed } from "./factory";

function percent(count: number, total: number) {
  return total ? Math.round(count / total * 100) + "%" : "—";
}

function minutes(value: number | null | undefined) {
  return value == null ? "—" : value === 0 ? "0m" : value < 0.1 ? "<0.1m" : +value.toFixed(1) + "m";
}

function factoryLabel(item: Change) {
  return item.labels.some(label => /^area:(factory|ci)$/i.test(label));
}

function condition(health: Feed["health"], open: Change[], passed: number) {
  if (health?.redMinutes) return { status: "Needs Attention", reason: "Main is red" };
  if (open.some(pr => pr.conflicts || pr.checks === "failed")) {
    return { status: "Needs Attention", reason: "Failed checks or merge conflicts" };
  }
  if ((health?.queueMinutes ?? 0) > 10) return { status: "Busy", reason: "Median queue over 10 min" };
  if (open.some(pr => pr.checks === "pending" || pr.checks === "running")) {
    return { status: "Busy", reason: "Checks in progress" };
  }
  if (health?.redMinutes === 0 || passed) return { status: "Healthy", reason: "No reported failures" };
  return { status: "Unavailable", reason: "Waiting for main or CI results" };
}

export function factoryHealth(feed: Feed, now = Date.now()) {
  const { health } = feed;
  const issues = feed.sampleIssues ? [] : feed.issues;
  const pulls = feed.samplePulls ? [] : feed.pulls;
  const open = pulls.filter(pr => pr.state === "open");
  // Mergeability can be unknown even when the current CI run passed.
  const passed = open.filter(pr => pr.checks === "passed" || pr.checks === "merge-unconfirmed").length;
  const checked = passed + open.filter(pr => pr.checks === "failed" || pr.checks === "cancelled").length;

  // The feed exposes update times, not merge times. Keep this estimate
  // separate from the bot's measured two-hour rate.
  const buckets = [0, 0, 0, 0, 0, 0];
  for (const pr of pulls) {
    if (!pr.merged) continue;
    const age = now - Date.parse(pr.updatedAt);
    const index = 5 - Math.floor(age / (20 * 60_000));
    if (index >= 0 && index < buckets.length) buckets[index]++;
  }
  const recent = buckets.reduce((sum, count) => sum + count, 0);
  // Open PRs can fill the entire feed window and leave no merge history.
  const hasMergeData = pulls.some(pr => pr.merged);
  const rate = health ? health.mergesPerHour.toFixed(1) : hasMergeData ? "≈" + (recent / 2).toFixed(1) : "—";

  const tasks = issues.filter(issue => issue.area === "Factory" || factoryLabel(issue));
  const ids = new Set(tasks.map(task => task.number));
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
    if (stage === "Shipped") return hasMergeData;
    if (stage === "Building") return !feed.sampleIssues || !feed.samplePulls;
    if (stage === "Intake" || stage === "Blocked" || stage === "Queued") return !feed.sampleIssues;
    return !feed.samplePulls;
  }).map(stage => ({ stage, count: lanes[stage].length }));
  const pipelineTitle = feed.sampleIssues === feed.samplePulls ? "Pipeline" : feed.sampleIssues ? "PR pipeline" : "Issue pipeline";
  return {
    ...condition(health, open, passed),
    rate, hasMergeData, buckets, peak: Math.max(1, ...buckets),
    queue: minutes(health?.queueMinutes), red: minutes(health?.redMinutes),
    passed, checked, ci: percent(passed, checked), open: open.length,
    pipelineTitle, pipeline, busiest: Math.max(1, ...pipeline.map(lane => lane.count)),
    optimizations, total, share, missingLinks,
    emptyWork: missingLinks ? "Linked issues unavailable" : total ? "No Factory work in this feed" : "No live items",
  };
}

export type Health = ReturnType<typeof factoryHealth>;

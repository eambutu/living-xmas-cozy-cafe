import type { Change, RoadmapItem } from "@sdk";
import type { Feed } from "./factory";
import { factoryHealth } from "./health";

// pnpm exec tsc --noCheck --module commonjs --target es2022 --outDir /tmp/feed src/content/interactables/world-feed/health.test.ts
// node --test /tmp/feed/health.test.js
function check(ok: boolean, message: string) {
  if (!ok) throw new Error(message);
}

const now = Date.parse("2026-12-21T10:00:00Z");
const base: Feed = { pulls: [], issues: [], samplePulls: false, sampleIssues: false };
const health = { mergesPerHour: 4.5, queueMinutes: 1.25, redMinutes: 0 };
function pull(number: number, checks?: Change["checks"]): Change {
  return {
    number, checks, title: "Shorten the queue", state: "open", merged: false,
    author: "Maple", url: "", updatedAt: new Date(now).toISOString(), labels: [],
  };
}
const quiet = factoryHealth({ ...base, health }, now);
check(quiet.status === "Healthy" && quiet.rate === "4.5" && quiet.red === "0m", "Use measured rate and green main");
check(quiet.ci === "—" && quiet.share === "—", "Empty denominators are unknown, not 0%");
const full = { ...base, pulls: Array.from({ length: 30 }, (_, i) => pull(i + 1)) };
const truncated = factoryHealth(full, now);
check(!truncated.hasMergeData && truncated.rate === "—", "A window full of open PRs cannot estimate merge activity");
check(!truncated.pipeline.some(lane => lane.stage === "Shipped"), "Do not report missing shipments as zero");
const measured = factoryHealth({ ...full, health }, now);
check(!measured.hasMergeData && measured.rate === "4.5", "A measured rate does not imply chart data");
check(factoryHealth({ ...base, health: { ...health, queueMinutes: 11 } }).status === "Busy", "Queue pressure");
check(factoryHealth({ ...base, health: { ...health, redMinutes: 1 } }).status === "Needs Attention", "Red main");
check(factoryHealth({ ...base, pulls: [pull(2, "running")] }).status === "Busy", "Pending CI");
check(factoryHealth({ ...base, pulls: [{ ...pull(3, "passed"), conflicts: true }] }).status === "Needs Attention", "Merge conflict");

const merges: Change[] = [0, 19, 20, 61, 119, 120, -1].map((age, i) => ({
  ...pull(20 + i, "passed"), state: "closed", merged: true, updatedAt: new Date(now - age * 60_000).toISOString(),
}));
const active = [pull(1, "passed"), pull(2, "merge-unconfirmed"), pull(3, "failed"), pull(4, "pending"), pull(5)];
const busy = factoryHealth({ ...base, pulls: [...merges, ...active] }, now);
check(busy.buckets.join() === "1,0,1,0,1,2" && busy.rate === "≈2.5", "Six oldest-first 20m intervals; exclude future and stale updates");
check(busy.ci === "67%" && busy.checked === 3 && busy.open === 5, "Only completed CI outcomes on open PRs");
check(busy.status === "Needs Attention", "Failures take precedence over pending checks");
const cancelled = pull(12, "cancelled");
check(factoryHealth({ ...base, pulls: [pull(11, "passed"), cancelled] }).ci === "50%", "Cancellations are completed runs");
check(factoryHealth({ ...base, pulls: [cancelled] }).status !== "Healthy", "Cancellation alone is not a green result");
check(
  factoryHealth({ ...base, pulls: [cancelled], recentCi: { passed: 5, completed: 5 } }).status !== "Healthy",
  "Recent runs do not clear a cancelled open PR",
);

const issue: RoadmapItem = { ...pull(6), area: "Factory", status: "Queued", dependsOn: [], updatedAt: merges[2].updatedAt };
const completed: RoadmapItem = { ...issue, state: "closed", status: "Shipped" };
const completedOnly = factoryHealth({ ...base, issues: [completed] }, now);
check(!completedOnly.hasMergeData && completedOnly.pipeline.some(lane => lane.stage === "Shipped" && lane.count === 1),
  "Completed issues count as shipped tasks without implying any merge data");
const linkedMerges = factoryHealth({ ...base, issues: [completed], pulls: merges.map(pr => ({ ...pr, linkedIssues: [6] })) }, now);
check(linkedMerges.pipelineTitle === "Task pipeline" && linkedMerges.pipeline.find(lane => lane.stage === "Shipped")?.count === 1,
  "Multiple merges for one issue ship one task");
const mixed = { ...base, issues: [issue], pulls: [
  { ...pull(7), linkedIssues: [6] }, { ...pull(8), labels: ["area:factory"] }, pull(9),
] };
const live = factoryHealth(mixed, now);
check(live.share === "75%" && live.optimizations.map(item => item.number).join() === "7,8,6", "Recent linked and labeled Factory work");
check(live.pipeline.find(lane => lane.stage === "Open PR")?.count === 3, "Linked work appears once in the pipeline");
const prsOnly = factoryHealth({ ...mixed, sampleIssues: true });
check(prsOnly.share === "≥33%" && prsOnly.optimizations.length === 1, "Only labeled PRs are confirmed without the roadmap");
const linkedOnly = factoryHealth({ ...mixed, sampleIssues: true, pulls: [mixed.pulls[0]] });
check(linkedOnly.share === "—" && linkedOnly.emptyWork === "Linked issues unavailable", "A missing roadmap cannot rule out Factory work");
check(factoryHealth({ ...mixed, issues: [] }).share === "≥33%", "An incomplete live roadmap only gives a lower bound");
check(factoryHealth({ ...mixed, issues: [{ ...issue, area: "Rooms" }] }).share === "25%", "Known non-Factory links allow an exact share");
check(prsOnly.pipelineTitle === "PR pipeline" && !prsOnly.pipeline.some(lane => lane.stage === "Queued"), "Missing roadmap is not an empty queue");
const issuesOnly = factoryHealth({ ...mixed, samplePulls: true });
check(issuesOnly.pipelineTitle === "Issue pipeline" && !issuesOnly.pipeline.some(lane => lane.stage === "Shipped"), "Missing PRs are not zero shipments");
check(issuesOnly.pipeline.some(lane => lane.stage === "Queued" && lane.count === 1), "Retain live roadmap stages");
const ciOnly = factoryHealth({ ...base, pulls: [{ ...pull(10), labels: ["area:ci"] }] });
check(ciOnly.share === "100%" && ciOnly.optimizations[0].number === 10, "Standalone CI work belongs to Factory");
const archive = factoryHealth({ ...mixed, samplePulls: true, sampleIssues: true });
check(archive.status === "Unavailable" && archive.rate === "—" && !archive.total, "Archive is not telemetry");
check(archive.red === "—" && archive.queue === "—", "Missing times are not zero");
check(archive.queueDetail === "Report unavailable" && archive.redDetail === "Report unavailable", "Clear empty state when health report is missing");

const recentCiOnly = factoryHealth({
  ...base,
  pulls: [pull(30, "running")],
  recentCi: { passed: 8, completed: 10 },
}, now);
check(recentCiOnly.ci === "80%" && recentCiOnly.ciDetail === "8 of 10 recent runs", "Use recent runs when open checks are pending");
check(recentCiOnly.status === "Busy", "Running open PR checks still report Busy");

const recentCiIdle = factoryHealth({
  ...base,
  samplePulls: true,
  recentCi: { passed: 4, completed: 5 },
}, now);
check(recentCiIdle.ci === "80%" && recentCiIdle.status === "Healthy", "Recent CI runs populate status even when PRs fall back to sample");

const runningNoRecent = factoryHealth({ ...base, pulls: [pull(31, "running")] }, now);
check(runningNoRecent.ci === "—" && runningNoRecent.ciDetail === "Checks in progress", "Clear empty state while checks are running");

const agedReport = factoryHealth({
  ...base,
  health: {
    mergesPerHour: 15.5,
    queueMinutes: 0.12,
    redMinutes: 0,
    generatedAt: new Date(now - 3 * 60 * 60_000).toISOString(),
  },
}, now);
check(agedReport.rateDetail === "Last 2h · 3h ago" && agedReport.queueDetail === "Last 2h · 3h ago", "Show report age when snapshot is over an hour old");
check(agedReport.redDetail === "Snapshot · 3h ago", "Show snapshot age on Main red when over an hour old");

const nullSamples = factoryHealth({
  ...base,
  health: { mergesPerHour: 0, queueMinutes: null, redMinutes: null },
}, now);
check(nullSamples.queueDetail === "No queue samples" && nullSamples.redDetail === "No main runs yet", "Distinguish missing samples from missing report");

const commentedOldMerge: Change = {
  ...pull(40, "passed"),
  state: "closed",
  merged: true,
  mergedAt: new Date(now - 5 * 60 * 60_000).toISOString(),
  updatedAt: new Date(now - 5 * 60_000).toISOString(),
};
const withMergeTime = factoryHealth({ ...base, pulls: [commentedOldMerge] }, now);
check(withMergeTime.hasMergeTimes && withMergeTime.buckets.join() === "0,0,0,0,0,0", "Prefer mergedAt over updatedAt for throughput buckets");

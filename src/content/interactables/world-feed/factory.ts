import type { Change, RoadmapItem, useWorldFeed } from "@sdk";

export type Feed = ReturnType<typeof useWorldFeed>;
export const stages = ["Intake", "Blocked", "Queued", "In Progress", "In Review", "Shipped"] as const;
export type Stage = typeof stages[number];

export function feedSource(feed: Feed) {
  if (feed.sampleIssues && feed.samplePulls) return "Sample archive";
  if (feed.sampleIssues) return "Live PRs · Sample roadmap";
  if (feed.samplePulls) return "Live roadmap · Archived PRs";
  return "GitHub live";
}

export function factory(feed: Feed) {
  const lanes: Record<Stage, (RoadmapItem | Change)[]> = {
    Intake: [], Blocked: [], Queued: [], "In Progress": [], "In Review": [], Shipped: [],
  };
  // A missing issue may be outside the SDK's recent window. Keep it distinct
  // from a confirmed open prerequisite and never match sample IDs to live PRs.
  const dependencies = new Map<number, "waiting" | "done">();
  for (const issue of feed.issues) {
    dependencies.set(issue.number, issue.state === "closed" ? "done" : "waiting");
  }
  const linkedPulls = new Map<number, Change[]>();
  for (const pull of feed.pulls) {
    if (pull.merged) lanes.Shipped.push(pull);
    else if (pull.state === "open") lanes["In Review"].push(pull);
    // Archived PRs are real merges. Only the sample roadmap uses fictional IDs.
    if (!feed.sampleIssues) {
      dependencies.set(pull.number, pull.merged ? "done" : "waiting");
      if (!feed.samplePulls) {
        for (const issueNumber of pull.linkedIssues ?? []) {
          const list = linkedPulls.get(issueNumber);
          if (list) list.push(pull);
          else linkedPulls.set(issueNumber, [pull]);
        }
      }
    }
  }
  for (const issue of feed.issues) {
    if (issue.state === "closed") continue;
    const blocked = issue.dependsOn.some(id => dependencies.get(id) !== "done");
    if (issue.status === "intake") lanes.Intake.push(issue);
    else if (blocked) lanes.Blocked.push(issue);
    else if (issue.status === "In Progress") lanes["In Progress"].push(issue);
    else lanes.Queued.push(issue);
  }
  return { lanes, dependencies, linkedPulls };
}

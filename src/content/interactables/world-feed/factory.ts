import type { Change, RoadmapItem, useWorldFeed } from "@sdk";

export type Feed = ReturnType<typeof useWorldFeed>;
const active = ["Needs Fix", "Checks pending", "Open PR", "Building", "Ready / In Review"] as const;
export const stages = ["Intake", "Blocked", "Queued", "Building", "Open PR", "Checks pending", "Needs Fix", "Ready / In Review", "Shipped", "Declined"] as const;
export type Stage = typeof stages[number];

export function feedSource(feed: Feed) {
  if (feed.sampleIssues && feed.samplePulls) return "Sample archive";
  if (feed.sampleIssues) return "Live PRs · Sample roadmap";
  if (feed.samplePulls) return "Live roadmap · Archived PRs";
  return "GitHub live";
}

export function pullStage(pull: Change): typeof active[number] {
  if (pull.draft) return "Building";
  if (pull.conflicts || pull.checks === "failed") return "Needs Fix";
  if (pull.checks === "pending" || pull.checks === "running") return "Checks pending";
  if (pull.checks === "passed") return "Ready / In Review";
  return "Open PR";
}

const checkLabels: Record<NonNullable<Change["checks"]>, string> = {
  pending: "Checks pending",
  running: "Checks running",
  failed: "Checks failed",
  passed: "Checks passed",
  cancelled: "Checks canceled",
  stale: "Checks over a day old",
  "not-found": "No recent checks found",
  "merge-unconfirmed": "CI passed · mergeability unconfirmed",
  unknown: "Checks unavailable here",
};

export function pullLabel(pull: Change) {
  if (pull.merged) return "Shipped";
  if (pull.draft) return "Draft";
  if (pull.conflicts) return "Merge conflict";
  return checkLabels[pull.checks ?? "unknown"];
}

export function factory(
  feed: Feed,
  tab: "All" | "Roadmap" | "PRs" | "My Tasks" = "All",
  saved: number[] = [],
  resolved: RoadmapItem[] = [],
) {
  const mine = tab === "My Tasks";
  const missing = new Set(saved);
  let activeCount = 0;
  const lanes: Record<Stage, (RoadmapItem | Change)[]> = {
    Intake: [], Blocked: [], Queued: [], Building: [], "Open PR": [], "Checks pending": [],
    "Needs Fix": [], "Ready / In Review": [], Shipped: [], Declined: [],
  };
  // A missing issue may be outside the SDK's recent window. Keep it distinct
  // from a confirmed open prerequisite and never match sample IDs to live PRs.
  const dependencies = new Map<number, "waiting" | "done">();
  for (const issue of feed.issues) {
    if (issue.status !== "Declined") dependencies.set(issue.number, issue.state === "closed" ? "done" : "waiting");
  }
  if (mine && !feed.sampleIssues) {
    for (const issue of resolved) {
      if (issue.status !== "Declined" && !dependencies.has(issue.number)) {
        dependencies.set(issue.number, issue.state === "closed" ? "done" : "waiting");
      }
    }
  }
  const linkedPulls = new Map<number, Change[]>();
  for (const pull of feed.pulls) {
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
  let hasHolds = false;
  const represented = new Set<number>();
  function placeIssue(issue: RoadmapItem) {
    if (issue.state === "closed") {
      if (issue.status === "Declined") lanes.Declined.push(issue);
      else if (mine) lanes.Shipped.push(issue);
      return;
    }
    const blocked = issue.dependsOn.some(id => dependencies.get(id) !== "done");
    if (blocked) hasHolds = true;
    const open = linkedPulls.get(issue.number)?.filter(pr => pr.state === "open") ?? [];
    // A linked PR does not clear triage.
    open.forEach(pr => represented.add(pr.number));
    if (open.length && !issue.labels.some(label => label.toLowerCase() === "status:triage")) {
      // One roadmap card per task. Surface failures before ongoing or ready work.
      const states = open.map(pullStage);
      const stage = active.find(name => states.includes(name))!;
      lanes[stage].push(issue);
      return;
    }
    if (issue.status === "intake") lanes.Intake.push(issue);
    else if (blocked) lanes.Blocked.push(issue);
    else if (issue.status === "In Progress") lanes.Building.push(issue);
    else lanes.Queued.push(issue);
  }
  for (const issue of feed.issues) {
    const bookmarked = !feed.sampleIssues && missing.delete(issue.number);
    if (bookmarked && issue.state === "open") activeCount++;
    if (tab !== "PRs" && (!mine || bookmarked)) placeIssue(issue);
  }
  if (!feed.sampleIssues) {
    for (const issue of resolved) {
      if (!missing.delete(issue.number)) continue;
      if (issue.state === "open") activeCount++;
      if (mine) placeIssue(issue);
    }
  }
  if (!mine && tab !== "Roadmap") {
    for (const pull of feed.pulls) {
      if (pull.merged) lanes.Shipped.push(pull);
      else if (pull.state === "open" && !represented.has(pull.number)) lanes[pullStage(pull)].push(pull);
    }
  }
  return { lanes, dependencies, linkedPulls, hasHolds, activeCount, missing: [...missing] };
}

export function searchTokens(query: string): string[] {
  const trimmed = query.trim().toLowerCase();
  return trimmed ? trimmed.split(/\s+/) : [];
}

export function matchesSearch(
  item: Change | RoadmapItem,
  query: string,
  linkedPulls?: Map<number, Change[]>,
): boolean {
  const tokens = searchTokens(query);
  if (!tokens.length) return true;
  const parts: string[] = [
    item.title,
    `#${item.number}`,
    `@${item.author}`,
    ...item.labels,
  ];
  if ("area" in item) {
    parts.push(item.area);
    for (const pr of linkedPulls?.get(item.number) ?? []) {
      parts.push(`#${pr.number}`, pr.title, `@${pr.author}`, ...pr.labels);
    }
  } else {
    parts.push("pull request");
    for (const id of item.linkedIssues ?? []) {
      parts.push(`#${id}`);
    }
  }
  const haystack = parts.join(" ").toLowerCase();
  return tokens.every(token => haystack.includes(token));
}

export function matchesMissingIssue(id: number, query: string): boolean {
  const tokens = searchTokens(query);
  if (!tokens.length) return true;
  const haystack = `issue #${id}`;
  return tokens.every(token => haystack.includes(token));
}

export function filterLanes(
  lanes: Record<Stage, (RoadmapItem | Change)[]>,
  options: { query?: string; area?: RoadmapItem["area"]; linkedPulls?: Map<number, Change[]>; receiptNumber?: number } = {},
): Record<Stage, (RoadmapItem | Change)[]> {
  const { query = "", area, linkedPulls } = options;
  const filtered = {} as Record<Stage, (RoadmapItem | Change)[]>;
  for (const stage of stages) {
    filtered[stage] = lanes[stage].filter(item =>
      (!area || ("area" in item && item.area === area))
      && (options.receiptNumber ? item.number === options.receiptNumber : matchesSearch(item, query, linkedPulls)),
    );
  }
  return filtered;
}

import { prompterKey, prompterName, type Change, type FactoryNetwork, type RoadmapItem, type useWorldFeed } from "@sdk";

export type Feed = ReturnType<typeof useWorldFeed>;
const active = ["Needs Fix", "Checks pending", "Open PR", "Building", "Ready / In Review"] as const;
export const stages = ["Intake", "Declined", "Blocked", "Queued", "Building", "Open PR", "Checks pending", "Needs Fix", "Ready / In Review", "Shipped"] as const;
export type Stage = typeof stages[number];
export const readyNote = "Ready ideas may wait if builders are busy, another task affects the same area, or health checks pause the queue.";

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

export function contributorName(item: Change | RoadmapItem) {
  return prompterName("area" in item ? item.requester : undefined, item.hideAuthor ? undefined : item.author);
}

function matchesTask(item: Change | RoadmapItem, linkedPulls: Map<number, Change[]> | undefined,
  matches: (change: Change | RoadmapItem) => boolean) {
  return matches(item) || ("area" in item && !!linkedPulls?.get(item.number)?.some(matches));
}

export function contributors(feed: Feed, network?: FactoryNetwork | null) {
  const unique = new Map<string, string>();
  for (const item of [...(feed.sampleIssues ? [] : feed.issues), ...feed.pulls]) {
    const name = contributorName(item);
    if (!name) continue;
    const key = prompterKey(name);
    if (!unique.has(key)) unique.set(key, name);
  }
  for (const { id, name } of network?.humans ?? []) {
    if (id !== "visitor:guest" && !unique.has(id)) unique.set(id, name);
  }
  return [...unique].sort(([, a], [, b]) => a.localeCompare(b, "en"));
}

export function factory(
  feed: Feed,
  // The Factory floor uses the issue-only Roadmap listing for its parcels.
  view: "Board" | "My Tasks" | "PRs" | "Roadmap" = "Board",
  saved: number[] = [],
  resolved: RoadmapItem[] = [],
  login?: string,
) {
  const mine = view === "My Tasks";
  // Mine follows actual GitHub authorship, never a self-reported display name.
  const user = login?.toLowerCase();
  const authored = (item: Change) => user !== "ghost" && item.author.toLowerCase() === user;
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
  const countedPulls = new Set<number>();
  function countTask(issue: RoadmapItem) {
    if (issue.state !== "open") return;
    activeCount++;
    for (const pr of linkedPulls.get(issue.number) ?? []) countedPulls.add(pr.number);
  }
  function placeIssue(issue: RoadmapItem) {
    const pulls = linkedPulls.get(issue.number) ?? [];
    // The issue card owns all its PRs, including merges for partial work.
    pulls.forEach(pr => represented.add(pr.number));
    if (issue.state === "closed") {
      if (issue.status === "Declined") lanes.Declined.push(issue);
      else lanes.Shipped.push(issue);
      return;
    }
    const open = pulls.filter(pr => pr.state === "open");
    const blocked = issue.dependsOn.some(id => dependencies.get(id) !== "done");
    if (blocked) hasHolds = true;
    // A linked PR does not clear triage.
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
    const personal = bookmarked || (!feed.sampleIssues && user && matchesTask(issue, linkedPulls, authored));
    if (personal) countTask(issue);
    if (view === "PRs" || (view === "Roadmap" && issue.state === "closed")) continue;
    if (!mine || personal) placeIssue(issue);
  }
  if (!feed.sampleIssues) {
    for (const issue of resolved) {
      if (!missing.delete(issue.number)) continue;
      countTask(issue);
      if (mine) placeIssue(issue);
    }
  }
  if (view === "Board" || view === "PRs" || mine) {
    for (const pull of feed.pulls) {
      const personal = !feed.samplePulls && user && authored(pull);
      // A closed card still displays its follow-up PRs but doesn't count as active.
      if (personal && pull.state === "open" && !countedPulls.has(pull.number)) activeCount++;
      if (represented.has(pull.number) || (mine && !personal)) continue;
      if (pull.merged) lanes.Shipped.push(pull);
      else if (pull.state === "open") lanes[pullStage(pull)].push(pull);
    }
  }
  return { lanes, dependencies, linkedPulls, hasHolds, activeCount, missing: [...missing] };
}

export function dispatchSummary(item: RoadmapItem): {
  kind: "sequenced" | "skipped" | "paused";
  short: string;
  summary: string;
  behindIssue?: number;
} | undefined {
  if (item.state !== "open" || item.status !== "Queued") return undefined;
  const status = item.dispatchStatus;
  if (status) {
    if (status.kind === "building") return undefined;
    const short =
      status.kind === "sequenced"
        ? (status.behindIssue ? `Sequenced behind #${status.behindIssue}` : "Sequenced")
        : status.kind === "skipped"
          ? "Skipped"
          : "Dispatch paused";
    return {
      kind: status.kind,
      short,
      summary: status.summary,
      ...(status.behindIssue !== undefined ? { behindIssue: status.behindIssue } : {}),
    };
  }
  const labels = item.labels.map(label => label.toLowerCase());
  if (labels.includes("queue:sequenced")) {
    return { kind: "sequenced", short: "Sequenced", summary: "Sequenced behind active work on the same area" };
  }
  if (labels.includes("duplicate")) {
    return { kind: "skipped", short: "Skipped (duplicate)", summary: "Skipped — carries duplicate label" };
  }
  return undefined;
}

function latestUpdate(item: Change, linkedPulls?: Map<number, Change[]>) {
  const pulls = "area" in item ? linkedPulls?.get(item.number) : undefined;
  let latest = Date.parse(item.updatedAt) || 0;
  for (const pull of pulls ?? []) latest = Math.max(latest, Date.parse(pull.updatedAt) || 0);
  return latest;
}

export function recentActivity(
  lanes: ReturnType<typeof factory>["lanes"],
  linkedPulls: Map<number, Change[]>,
  shown: readonly Stage[] = stages,
) {
  return shown.flatMap(stage => lanes[stage].map(item => ({
    stage, item, updatedAt: latestUpdate(item, linkedPulls),
  }))).sort((a, b) => b.updatedAt - a.updatedAt || b.item.number - a.item.number);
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
    if (item.requester) parts.push(item.requester);
    for (const pr of linkedPulls?.get(item.number) ?? []) {
      parts.push("pull request", `#${pr.number}`, pr.title, `@${pr.author}`, ...pr.labels);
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
  options: {
    query?: string; linkedPulls?: Map<number, Change[]>; hours?: number;
    receiptNumber?: number; contributor?: string; sampleIssues?: boolean;
  } = {},
  now = Date.now(),
): Record<Stage, (RoadmapItem | Change)[]> {
  const { query = "", linkedPulls } = options;
  const since = options.hours ? now - options.hours * 3_600_000 : undefined;
  const filtered = {} as Record<Stage, (RoadmapItem | Change)[]>;
  for (const stage of stages) {
    filtered[stage] = lanes[stage].filter(item => {
      if (since !== undefined) {
        const updatedAt = latestUpdate(item, linkedPulls);
        if (updatedAt < since || updatedAt > now) return false;
      }
      return (!options.contributor || (
        !(options.sampleIssues && "area" in item) && matchesTask(item, linkedPulls, change => {
          const name = contributorName(change);
          return !!name && prompterKey(name) === options.contributor;
        })
      ))
        && (options.receiptNumber ? item.number === options.receiptNumber : matchesSearch(item, query, linkedPulls));
    });
  }
  return filtered;
}

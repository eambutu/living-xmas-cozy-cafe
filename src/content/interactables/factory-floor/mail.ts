import type { Change, RoadmapItem, Vec3 } from "@sdk";
import { factory, pullLabel, readyNote, type Feed, type Stage } from "../world-feed/factory";

export const stops = [
  { id: "intake", name: "Intake", prop: "Orb collector", note: "New ideas drift into a brass capsule for triage. Approved ideas go to the builders; declined ideas go to the return bay." },
  { id: "triage", name: "Triage", prop: "Canister scan", note: "The sorter checks for blockers, then sends ideas to the blueprint press or the return bay." },
  { id: "ready", name: "Ready", prop: "Blueprint press", note: `The press turns ideas into blueprints. ${readyNote}` },
  { id: "building", name: "Building", prop: "Assembly line", note: "Eight arms turn plans into holograms, including draft PRs." },
  { id: "review", name: "PR / Review", prop: "Inspection bays", note: "The inspector scans each open PR before shipping." },
  { id: "merged", name: "Merged", prop: "Shipped archive", note: "Each drawer holds a merged PR or completed idea. The rocket delivers new merges from PR / Review." },
  { id: "declined", name: "Declined", prop: "Return bay", note: "The return bot files plans set aside or flagged as duplicates." },
] as const;

export type Stop = typeof stops[number]["id"];
export const origin: Vec3 = [21.1, 0, -3.46];

// The angled intake and return kiosks face each other across the fork.
function bay(x: number, width: number, yaw = 0) {
  return { x: x - origin[0], z: yaw ? 6.3 : 0, width, depth: 2.9, yaw, scale: yaw ? 0.85 : 1 };
}
export const bays: Record<Stop, ReturnType<typeof bay>> = {
  intake: bay(9.5, 3, 0.74),
  triage: bay(9.6, 3.3),
  ready: bay(14.75, 4.1),
  building: bay(21.1, 5.5),
  review: bay(28.55, 6.4),
  // The parked rocket must clear the low Review tickets even from the far corner.
  merged: { ...bay(30.85, 4.8), z: 7.2, scale: 0.58 },
  declined: bay(14.75, 3, -0.74),
};

export type Ticket = { key: string; item: Change | RoadmapItem; kind: "Idea" | "PR"; detail: string };
type Line = Record<Stop, Ticket[]>;

function issueStop(issue: RoadmapItem, stage: Stage): Stop {
  if (stage === "Intake") {
    return issue.labels.some(label => label.toLowerCase() === "status:triage") ? "triage" : "intake";
  }
  if (stage === "Blocked") return "triage";
  if (stage === "Queued") {
    return issue.labels.some(label => label.toLowerCase() === "status:ready") ? "ready" : "triage";
  }
  if (stage === "Building") return "building";
  return "review";
}

export function sortMail(feed: Feed): Line {
  const line: Line = { intake: [], triage: [], ready: [], building: [], review: [], merged: [], declined: [] };
  const { lanes } = factory(feed, "Roadmap");
  function post(issue: RoadmapItem, stop: Stop, detail: string) {
    line[stop].push({ key: (feed.sampleIssues ? "sample-" : "") + "idea-" + issue.number, kind: "Idea", item: issue, detail });
  }
  // Factory's Roadmap view omits completed ideas. Keep their numbers on
  // the line after closing, separately from the PRs that shipped them.
  for (const issue of feed.issues) {
    if (issue.state === "closed") post(issue, issue.status === "Shipped" ? "merged" : "declined", issue.status);
  }
  for (const stage of Object.keys(lanes) as Stage[]) {
    for (const item of lanes[stage]) {
      if ("area" in item && item.state === "open") {
        const stop = issueStop(item, stage);
        post(item, stop, stop === "triage" && stage === "Intake" ? "In triage" : stage);
      }
    }
  }
  for (const item of feed.pulls) {
    if (!item.merged && item.state !== "open") continue;
    const stop = item.merged ? "merged" : item.draft ? "building" : "review";
    line[stop].push({ key: (feed.samplePulls ? "archive-" : "") + "pr-" + item.number, kind: "PR", item, detail: pullLabel(item) });
  }
  return line;
}

type Transfer = { ticket: Ticket; from: number; to: number };

// Only the first transfer is travelling; the rest still wait at their origins.
export function dockStock(line: Line, index: number, queue: Transfer[]) {
  const pending = queue.slice(1);
  const waiting = new Set(pending.map(move => move.ticket.key));
  const mail = line[stops[index].id].filter(ticket => !waiting.has(ticket.key));
  const outbound = pending.filter(move => move.from === index).map(({ ticket, to }) => ({
    ...ticket, detail: "Leaving for " + stops[to].name + " · " + ticket.detail,
  }));
  const arrival = queue[0]?.to === index ? queue[0] : undefined;
  return { mail, outbound, arrival };
}

// The feed's 50-pull window can omit merges to make room for open work.
// Keep shipped drawers across gaps, yielding to newer shipments as they arrive.
const archiveSize = 50;
function shippedAt({ item }: Ticket) {
  return item.mergedAt ?? item.updatedAt;
}

export function dispatchSnapshot(before: Line | undefined, line: Line): Line {
  if (!before) return line;
  const live = (ticket: Ticket) => ticket.kind === "PR" && !ticket.key.startsWith("archive-");
  const filed = new Map(line.merged.filter(live).map(ticket => [ticket.key, ticket]));
  for (const ticket of before.merged) {
    if (live(ticket) && !filed.has(ticket.key)) filed.set(ticket.key, ticket);
  }
  if (!filed.size) return line;
  const shipments = [...filed.values()].sort((a, b) => shippedAt(b).localeCompare(shippedAt(a)));
  const merged = line.merged.filter(ticket => ticket.kind === "Idea").concat(shipments.slice(0, archiveSize));
  const current = (ticket: Ticket) => !filed.has(ticket.key);
  return {
    ...line, merged, review: line.review.filter(current), building: line.building.filter(current),
  };
}

export function transfers(before: Line, after: Line, pending: Transfer[] = []): Transfer[] {
  const origins = new Map<string, number>();
  stops.forEach(({ id }, i) => before[id].forEach(ticket => origins.set(ticket.key, i)));
  const remaining = pending.flatMap((move, index) => {
    const ticket = after[stops[move.to].id].find(item => item.key === move.ticket.key);
    if (ticket) return [{ ...move, ticket }];
    // A rerouted box still on the rack never reached its old destination.
    if (index > 0) origins.set(move.ticket.key, move.from);
    return [];
  });
  return remaining.concat(stops.flatMap(({ id }, to) => after[id].flatMap(ticket => {
    const from = origins.get(ticket.key);
    if (from === undefined || from === to) return [];
    // A linked idea closes alongside its PR, but only the reviewed change flies.
    if (id === "merged" && (stops[from].id !== "review" || ticket.kind !== "PR" || ticket.key.startsWith("archive-"))) return [];
    return [{ ticket, from, to }];
  })));
}

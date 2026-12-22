import type { Change, RoadmapItem, Vec3 } from "@sdk";
import { factory, pullLabel, type Feed, type Stage } from "../world-feed/factory";

export const stops = [
  { id: "intake", name: "Intake", prop: "Mail dock", note: "The mailbot packs each new idea into a numbered box." },
  { id: "triage", name: "Triage", prop: "Sorting dock", note: "The sorter weighs proposals and checks prerequisites." },
  { id: "ready", name: "Ready", prop: "Queue dock", note: "The dispatcher tags ideas ready for a builder." },
  { id: "building", name: "Building", prop: "Assembly dock", note: "The builder presses work in progress, including draft PRs." },
  { id: "review", name: "PR / Review", prop: "Inspection dock", note: "The inspector checks open PRs for fixes before shipping." },
  { id: "merged", name: "Merged", prop: "Shipping dock", note: "The packer ties bows on merged PRs and completed ideas." },
  { id: "declined", name: "Declined", prop: "Return dock", note: "The return bot marks ideas set aside or flagged as duplicates." },
] as const;

export type Stop = typeof stops[number]["id"];
export const origin: Vec3 = [15.48, 0, -2.84];
export const spacing = 2.16;
export const span = spacing * stops.length;
export const stationX = (index: number) => (index - (stops.length - 1) / 2) * spacing;

export type Ticket = { key: string; item: Change; kind: "Idea" | "PR"; detail: string };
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
    return from === undefined || from === to ? [] : [{ ticket, from, to }];
  })));
}

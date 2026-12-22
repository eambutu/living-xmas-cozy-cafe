import type { Change, RoadmapItem } from "@sdk";
import { factory, type Feed } from "./factory";

const order = [
  "Intake", "Queued", "Building", "PR opened", "Open PR", "Checks pending",
  "Needs Fix", "Checks canceled", "Checks passed", "Shipped", "Declined",
] as const;
export type ActivityStage = typeof order[number];
type Activity = { item: Change | RoadmapItem; stage: ActivityStage; at: number };

// The board groups linked work using today's PR body. Timeline events belong
// to their original issue or PR, so editing a link can't move or erase them.
export function wallActivity(feed: Feed) {
  const { lanes, dependencies } = factory(feed);
  const changes: Activity[] = [];
  const issues = feed.sampleIssues ? [] : feed.issues;
  const pulls = feed.samplePulls && !feed.sampleIssues ? [] : feed.pulls;
  for (const item of [...issues, ...pulls]) {
    const timeline: Activity[] = [];
    const created = Date.parse(item.createdAt ?? "");
    const closed = Date.parse(item.closedAt ?? item.mergedAt ?? "");
    function add(stage: ActivityStage, time?: string) {
      if (!time) return;
      const at = Date.parse(time);
      if (!Number.isFinite(at) || at > closed || at < created) return;
      timeline.push({ item, stage, at });
    }

    for (const change of item.stageChanges ?? []) add(change.stage, change.at);
    if ("status" in item) {
      if (item.state === "closed") add(item.status === "Declined" ? "Declined" : "Shipped", item.closedAt);
    } else {
      add("PR opened", item.createdAt);
      add("Shipped", item.mergedAt);
    }

    timeline.sort((a, b) => a.at - b.at || order.indexOf(a.stage) - order.indexOf(b.stage));
    for (const [index, event] of timeline.entries()) {
      if (timeline[index - 1]?.stage !== event.stage) changes.push(event);
    }
  }
  changes.sort((a, b) => b.at - a.at || b.item.number - a.item.number || order.indexOf(b.stage) - order.indexOf(a.stage));
  return { lanes, dependencies, rows: changes.slice(0, 4) };
}

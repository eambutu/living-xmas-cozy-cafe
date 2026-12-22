import type { Change, RoadmapItem } from "@sdk";
import { factory, type Feed } from "./factory";

export type ActivityStage = NonNullable<Change["stageChanges"]>[number]["stage"] | "PR opened" | "Shipped" | "Declined";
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

    if (!("status" in item)) add("PR opened", item.createdAt);
    for (const change of item.stageChanges ?? []) add(change.stage, change.at);
    if ("status" in item) {
      if (item.state === "closed") add(item.status === "Declined" ? "Declined" : "Shipped", item.closedAt);
    } else {
      add("Shipped", item.mergedAt);
    }

    // Stable sort preserves the source sequence for same-second events.
    timeline.sort((a, b) => a.at - b.at);
    for (let index = timeline.length - 1; index >= 0; index--) {
      const event = timeline[index];
      if (timeline[index - 1]?.stage !== event.stage) changes.push(event);
    }
  }
  changes.sort((a, b) => b.at - a.at || b.item.number - a.item.number);
  return { lanes, dependencies, rows: changes.slice(0, 4) };
}

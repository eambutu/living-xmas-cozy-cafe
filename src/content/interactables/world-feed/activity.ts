import type { Change, RoadmapItem } from "@sdk";
import { factory, stages, type Feed, type Stage } from "./factory";

// Creation alone doesn't say whether the PR was a draft. A historical green
// run alone doesn't establish mergeability either.
export type ActivityStage = Stage | "PR opened" | "Checks passed";
const order: ActivityStage[] = ["PR opened", ...stages.slice(0, -2), "Checks passed", "Shipped", "Declined"];
type Activity = { item: Change | RoadmapItem; stage: ActivityStage; at: number; pull?: Change };

// A ticket can occupy several rows. A comment, edit or re-fetch must never
// promote it, so only use timestamps for known lifecycle events.
export function wallActivity(feed: Feed) {
  const { lanes, linkedPulls, dependencies } = factory(feed);
  const changes: Activity[] = [];
  for (const current of stages) {
    for (const item of lanes[current]) {
      const timeline: Activity[] = [];
      const created = Date.parse(item.createdAt ?? "");
      const closed = Date.parse(item.closedAt ?? item.mergedAt ?? "");
      function add(stage: ActivityStage, time?: string, pull?: Change) {
        if (!time) return;
        const at = Date.parse(time);
        if (!Number.isFinite(at) || at > closed || at < created) return;
        timeline.push({ item, stage, at, pull });
      }
      const issue = "area" in item;
      if (issue) {
        if (feed.sampleIssues) continue;
        for (const change of item.stageChanges ?? []) add(change.stage, change.at);
      } else if (feed.samplePulls && !feed.sampleIssues) continue;

      const pulls = issue ? linkedPulls.get(item.number) ?? [] : [item];
      for (const pr of pulls) {
        if (current === "Intake") continue;
        add("PR opened", pr.createdAt, pr);
        for (const change of pr.stageChanges ?? []) add(change.stage, change.at, pr);
        // A linked merge may only be partial. The issue owns the closure.
        if (!issue) add("Shipped", pr.mergedAt);
      }
      if (issue && item.state === "closed") add(current, item.closedAt);

      timeline.sort((a, b) => a.at - b.at || order.indexOf(a.stage) - order.indexOf(b.stage));
      for (const [index, event] of timeline.entries()) {
        if (timeline[index - 1]?.stage !== event.stage) changes.push(event);
      }
    }
  }
  changes.sort((a, b) => b.at - a.at || b.item.number - a.item.number || order.indexOf(b.stage) - order.indexOf(a.stage));
  return { lanes, dependencies, rows: changes.slice(0, 4) };
}

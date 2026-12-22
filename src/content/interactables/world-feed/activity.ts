import type { Change, RoadmapItem } from "@sdk";
import { factory, stages, type Feed, type Stage } from "./factory";

type Activity = { item: Change | RoadmapItem; stage: Stage; at: number; pull?: Change };

// A ticket can occupy several rows. A comment, edit or re-fetch must never
// promote it, so only use timestamps for known lifecycle events.
export function wallActivity(feed: Feed) {
  const { lanes, linkedPulls, dependencies } = factory(feed);
  const changes: Activity[] = [];
  for (const current of stages) {
    for (const item of lanes[current]) {
      const timeline: Activity[] = [];
      const closed = Date.parse(item.closedAt ?? item.mergedAt ?? "");
      function add(stage: Stage, time?: string, pull?: Change) {
        if (!time) return;
        const at = Date.parse(time);
        if (!Number.isFinite(at) || at > closed) return;
        timeline.push({ item, stage, at, pull });
      }
      const issue = "area" in item;
      if (issue) {
        if (feed.sampleIssues) continue;
        if (item.labels.some(label => label.toLowerCase() === "intake") || item.status === "intake") {
          add("Intake", item.createdAt);
        }
        for (const change of item.stageChanges ?? []) {
          add(current === "Blocked" && change.stage !== "Intake" ? "Blocked" : change.stage, change.at);
        }
      } else if (feed.samplePulls && !feed.sampleIssues) continue;

      const pulls = issue ? linkedPulls.get(item.number) ?? [] : [item];
      for (const pr of pulls) {
        if (current === "Intake") continue;
        add(pr.draft ? "Building" : "Open PR", pr.createdAt, pr);
        add("Checks pending", pr.checksStartedAt, pr);
        if (pr.checks === "failed") add("Needs Fix", pr.checksCompletedAt, pr);
        if (pr.checks === "passed") add("Ready / In Review", pr.checksCompletedAt, pr);
        // A linked merge may only be partial. The issue owns the closure.
        if (!issue) add("Shipped", pr.mergedAt);
      }
      if (issue && item.state === "closed") add(current, item.closedAt);

      timeline.sort((a, b) => a.at - b.at || stages.indexOf(a.stage) - stages.indexOf(b.stage));
      for (const [index, event] of timeline.entries()) {
        if (timeline[index - 1]?.stage !== event.stage) changes.push(event);
      }
    }
  }
  changes.sort((a, b) => b.at - a.at || b.item.number - a.item.number || stages.indexOf(b.stage) - stages.indexOf(a.stage));
  return { lanes, dependencies, rows: changes.slice(0, 4) };
}

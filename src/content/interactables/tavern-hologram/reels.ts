import type { Change } from "@sdk";
import { factory, type Feed } from "../world-feed/factory";

export const modes = ["Shipped", "Building", "Queued"] as const;

export function emptyMessage(feed: Feed, mode: typeof modes[number]) {
  if (feed.sampleIssues || (mode !== "Queued" && feed.samplePulls)) return "Live data unavailable";
  return "No recent work";
}

function activityTime(item: Change) {
  return item.merged ? (item.mergedAt ?? item.updatedAt) : item.updatedAt;
}

function recent(a: Change, b: Change) {
  return activityTime(b).localeCompare(activityTime(a)) || b.number - a.number;
}

export function reels(feed: Feed): Change[][] {
  // The PR archive contains real merges, but the sample roadmap is fictional.
  const issues = feed.sampleIssues ? [] : feed.issues;
  const { lanes, linkedPulls } = factory(feed, "Roadmap");
  // The PR itself represents linked work, including drafts in the Building lane.
  const withoutOpenPR = (issue: Change) => !linkedPulls.get(issue.number)?.some(pr => pr.state === "open");
  const shipped = issues.filter(issue => issue.status === "Shipped" && withoutOpenPR(issue));
  const building = feed.sampleIssues ? [] : lanes.Building.filter(withoutOpenPR);
  return [
    [...feed.pulls.filter(pr => pr.merged), ...shipped].sort(recent),
    [...feed.pulls.filter(pr => !pr.merged && pr.state === "open"), ...building].sort(recent),
    feed.sampleIssues ? [] : [...lanes.Queued].sort(recent),
  ];
}

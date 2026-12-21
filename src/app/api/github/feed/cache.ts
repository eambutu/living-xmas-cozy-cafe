import type { RoadmapItem, WorldFeed } from "@/sdk/worldFeed";

// Next can bundle the two routes separately on the same server.
export type CachedIssue = { until: number; result: Promise<RoadmapItem | null> };
type FeedCache = {
  until: number;
  result?: Promise<WorldFeed>;
  issues: Map<number, CachedIssue>;
};
const instance = globalThis as typeof globalThis & { cafeFeed?: FeedCache };
export const feedCache: FeedCache = instance.cafeFeed ??= { until: 0, issues: new Map() };
if (!feedCache.issues) feedCache.issues = new Map();

import type { CommentPage, FactoryNetwork, Prompter, RoadmapItem, WorldFeed } from "@/sdk/worldFeed";

// Next can bundle the two routes separately on the same server.
export type CachedIssue = { until: number; background: boolean; result: Promise<RoadmapItem | null> };
export type CachedEtag = { etag: string; data: unknown; more: boolean };
type FeedCache = {
  until: number;
  result?: Promise<WorldFeed>;
  network?: { until: number; result: Promise<FactoryNetwork | null> };
  prompters?: { until: number; result: Promise<Prompter[] | null> };
  issues: Map<number, CachedIssue>;
  comments: Map<string, { until: number; result: Promise<CommentPage | null> }>;
  etags: Map<string, CachedEtag>;
  lookupWindowStart: number;
  lookupCount: number;
};
const instance = globalThis as typeof globalThis & { cafeFeed?: FeedCache };
export const feedCache: FeedCache = instance.cafeFeed ??= {
  until: 0,
  issues: new Map(),
  comments: new Map(),
  etags: new Map(),
  lookupWindowStart: 0,
  lookupCount: 0,
};
if (!feedCache.issues) feedCache.issues = new Map();
if (!feedCache.comments) feedCache.comments = new Map();
if (!feedCache.etags) feedCache.etags = new Map();
if (typeof feedCache.lookupWindowStart !== "number") feedCache.lookupWindowStart = 0;
if (typeof feedCache.lookupCount !== "number") feedCache.lookupCount = 0;

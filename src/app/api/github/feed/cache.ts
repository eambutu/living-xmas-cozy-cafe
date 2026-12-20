import type { WorldFeed } from "@/sdk/worldFeed";

// Next can bundle the two routes separately on the same server.
type FeedCache = { until: number; result?: Promise<WorldFeed> };
const instance = globalThis as typeof globalThis & { cafeFeed?: FeedCache };
export const feedCache: FeedCache = instance.cafeFeed ??= { until: 0 };

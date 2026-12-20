import { repository, sampleFeed, type RoadmapItem, type WorldFeed } from "@/sdk/worldFeed";
import { parseIssue, parsePull } from "./parse";

const ttl = 60_000;
let cache: { until: number; result: Promise<WorldFeed> } | undefined;

async function list(path: string, signal = AbortSignal.timeout(5000), publicPath = path) {
  const token = process.env.GITHUB_TOKEN;
  async function request(auth?: string) {
    const url = "https://api.github.com/repos/" + repository + "/" + (auth ? path : publicPath);
    return fetch(url, {
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": "living-xmas-cozy-cafe",
        ...(auth ? { Authorization: "Bearer " + auth } : {}),
      },
      signal,
      cache: "no-store",
    });
  }
  let authenticated = !!token;
  let response = await request(token);
  if (token && [401, 403, 429].includes(response.status)) {
    authenticated = false;
    response = await request();
  }
  if (!response.ok) throw new Error("Feed unavailable");
  const data: unknown = await response.json();
  if (!Array.isArray(data)) throw new Error("Invalid list");
  return { rows: data as unknown[], authenticated };
}

async function roadmap() {
  // GitHub counts PRs and untriaged proposals toward the page size. Bound
  // both the number of requests and their combined time per cache refresh.
  const signal = AbortSignal.timeout(5000);
  const items = new Map<number, RoadmapItem>();
  const pageSize = 30;
  const maxPages = 3;
  const path = (size: number, page: number) =>
    `issues?state=all&per_page=${size}&sort=updated&direction=desc&page=${page}`;
  // Public requests have a much smaller quota. Get the same window in one call.
  const publicPath = path(pageSize * maxPages, 1);
  for (let page = 1; page <= maxPages; page++) {
    const result = await list(path(pageSize, page), signal, publicPath).catch(() => null);
    if (!result) return items.size ? [...items.values()] : null;
    const { rows, authenticated } = result;
    if (!authenticated) return rows.flatMap(parseIssue).slice(0, pageSize);
    for (const item of rows.flatMap(parseIssue)) {
      if (!items.has(item.number)) items.set(item.number, item);
    }
    if (rows.length < pageSize || items.size >= pageSize) break;
  }
  return [...items.values()].slice(0, pageSize);
}

async function load(): Promise<WorldFeed> {
  const [pulls, issues] = await Promise.all([
    // Fetch a wider window, since untriaged PRs from the public are skipped,
    // and keep all eligible open PRs so recent merges cannot crowd them out.
    list("pulls?state=all&per_page=50&sort=updated&direction=desc").then(({ rows }) => {
      const parsed = rows.flatMap(parsePull);
      const open = parsed.filter(pr => pr.state === "open");
      const merged = parsed.filter(pr => pr.merged);
      return [...open, ...merged.slice(0, Math.max(0, 30 - open.length))]
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    }).catch(() => null),
    roadmap(),
  ]);
  return {
    pulls: pulls?.length ? pulls : sampleFeed.pulls,
    issues: issues ?? sampleFeed.issues,
    samplePulls: !pulls?.length,
    sampleIssues: issues === null,
  };
}

export async function GET() {
  // Coalesce concurrent visitors and cache failures too, so offline clients
  // cannot turn a rate limit into a retry storm.
  if (!cache || cache.until <= Date.now()) cache = { until: Date.now() + ttl, result: load() };
  return Response.json(await cache.result);
}

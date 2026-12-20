import { repository, sampleFeed, type RoadmapItem, type WorldFeed } from "@/sdk/worldFeed";
import { parseIssue, parsePull } from "./parse";

const ttl = 60_000;
let cache: { until: number; result: Promise<WorldFeed> } | undefined;

async function list(path: string, signal = AbortSignal.timeout(5000)): Promise<unknown[]> {
  const token = process.env.GITHUB_TOKEN;
  const url = "https://api.github.com/repos/" + repository + "/" + path;
  async function request(auth?: string) {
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
  let response = await request(token);
  if (token && [401, 403, 429].includes(response.status)) response = await request();
  if (!response.ok) throw new Error("Feed unavailable");
  const data: unknown = await response.json();
  if (!Array.isArray(data)) throw new Error("Invalid list");
  return data;
}

async function roadmap() {
  // GitHub counts PRs and untriaged proposals toward the page size. Bound
  // both the number of requests and their combined time per cache refresh.
  const signal = AbortSignal.timeout(5000);
  const items = new Map<number, RoadmapItem>();
  const pageSize = 30;
  for (let page = 1; page <= 3; page++) {
    const path = `issues?state=all&per_page=${pageSize}&sort=updated&direction=desc&page=${page}`;
    const rows = await list(path, signal).catch(() => null);
    if (!rows) return items.size ? [...items.values()] : null;
    for (const item of rows.flatMap(parseIssue)) {
      if (!items.has(item.number)) items.set(item.number, item);
    }
    if (rows.length < pageSize || items.size >= pageSize) break;
  }
  return [...items.values()].slice(0, pageSize);
}

async function load(): Promise<WorldFeed> {
  const [pulls, issues] = await Promise.all([
    list("pulls?state=all&per_page=15&sort=updated&direction=desc").then(rows => rows.flatMap(parsePull)).catch(() => null),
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

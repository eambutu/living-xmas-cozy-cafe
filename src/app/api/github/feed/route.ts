import { repository, sampleFeed, type WorldFeed } from "@/sdk/worldFeed";
import { parseIssue, parsePull } from "./parse";

const ttl = 60_000;
let cache: { until: number; result: Promise<WorldFeed> } | undefined;

async function list(path: string): Promise<unknown[]> {
  const token = process.env.GITHUB_TOKEN;
  const url = "https://api.github.com/repos/" + repository + "/" + path;
  const signal = AbortSignal.timeout(5000);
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

async function load(): Promise<WorldFeed> {
  const [pulls, issues] = await Promise.all([
    list("pulls?state=all&per_page=15&sort=updated&direction=desc").then(rows => rows.flatMap(parsePull)).catch(() => null),
    list("issues?state=all&per_page=30&sort=updated&direction=desc").then(rows => rows.flatMap(parseIssue)).catch(() => null),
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

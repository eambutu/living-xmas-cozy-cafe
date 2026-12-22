import { repository, sampleFeed, type RoadmapItem, type WorldFeed } from "@/sdk/worldFeed";
import { isTriage, needsAttentionLabel, parseHealth, parseIssue, parsePull, parseRecentCi, parseRegressionAlert, parseTrustedQuestion, pullChecks, regressionCheckLabel } from "./parse";
import { feedCache } from "./cache";
import { invalidateInstallationToken, resolveFeedToken } from "../intake/auth";
import { verifyPulse } from "../intake/pulse";

const ttl = 60_000;

async function github(path: string, signal = AbortSignal.timeout(5000), publicPath?: string, token?: string | null) {
  const fallbackToken = process.env.GITHUB_TOKEN?.trim() || null;
  let activeToken = token === undefined ? fallbackToken : token;
  async function request(auth?: string | null) {
    const url = "https://api.github.com/repos/" + repository + "/" + (auth ? path : publicPath ?? path);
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
  let authenticated = !!activeToken;
  let response = await request(activeToken);
  if (activeToken && response.status === 401) invalidateInstallationToken(activeToken);
  if (activeToken && fallbackToken && fallbackToken !== activeToken && [401, 403, 429].includes(response.status)) {
    activeToken = fallbackToken;
    response = await request(activeToken);
  }
  if (activeToken && publicPath && [401, 403, 429].includes(response.status)) {
    authenticated = false;
    activeToken = null;
    response = await request();
  }
  if (!response.ok) throw new Error("Feed unavailable");
  const data: unknown = await response.json();
  return { data, authenticated, token: activeToken };
}

async function list(path: string, signal?: AbortSignal, publicPath?: string, token?: string | null) {
  const { data, authenticated, token: activeToken } = await github(path, signal, publicPath ?? path, token);
  if (!Array.isArray(data)) throw new Error("Invalid list");
  return { rows: data as unknown[], authenticated, token: activeToken };
}

async function roadmap(token: string | null) {
  // GitHub counts PRs and untriaged proposals toward the page size. Bound
  // both the number of requests and their combined time per cache refresh.
  const signal = AbortSignal.timeout(5000);
  const items = new Map<number, RoadmapItem>();
  const commentCounts = new Map<number, number>();
  let health: WorldFeed["health"];
  const counts = { curated: 0, intake: 0, triage: 0 };
  let authenticated = false;
  let truncated = false;
  const pageSize = 30;
  const maxPages = 3;
  const path = (size: number, page: number) =>
    `issues?state=all&per_page=${size}&sort=updated&direction=desc&page=${page}`;
  // Public requests have a much smaller quota. Get the same window in one call.
  const publicPath = path(pageSize * maxPages, 1);
  let activeToken = token;
  for (let page = 1; page <= maxPages; page++) {
    const result = await list(path(pageSize, page), signal, publicPath, activeToken).catch(() => null);
    if (!result) return { health, issues: items.size ? [...items.values()] : null };
    const { rows } = result;
    authenticated = result.authenticated;
    activeToken = result.token;
    health ??= rows.map(row => parseHealth(row)).find(Boolean);
    // Keep chronological order without letting proposals displace guest ideas or tasks.
    for (const row of rows) {
      const parsed = parseIssue(row);
      if (!parsed.length) continue;
      const item = parsed[0];
      if (items.has(item.number)) continue;
      const bucket = isTriage(item) ? "triage" : item.status === "intake" ? "intake" : "curated";
      if (counts[bucket] >= pageSize) continue;
      counts[bucket]++;
      items.set(item.number, item);
      if (item.state === "open" && row && typeof row === "object" && "comments" in row) {
        const count = (row as { comments?: unknown }).comments;
        if (typeof count === "number" && Number.isSafeInteger(count) && count > 0) {
          commentCounts.set(item.number, count);
        }
      }
    }
    if (!authenticated || rows.length < pageSize) break;
    if (page === maxPages || Object.values(counts).every(count => count >= pageSize)) {
      truncated = true;
      break;
    }
  }
  if (authenticated && !health && truncated) {
    const fallback = await list(
      "issues?state=open&creator=github-actions%5Bbot%5D&per_page=10&sort=updated&direction=desc",
      signal,
      undefined,
      activeToken,
    ).catch(() => null);
    health ??= fallback?.rows.map(row => parseHealth(row)).find(Boolean);
  }
  if (authenticated && commentCounts.size) {
    const labeled: RoadmapItem[] = [];
    const requesterOpen: RoadmapItem[] = [];
    const proposals: RoadmapItem[] = [];
    for (const item of items.values()) {
      if (item.state !== "open" || !commentCounts.has(item.number)) continue;
      if (isTriage(item)) proposals.push(item);
      else if (item.labels.some(label => needsAttentionLabel.test(label))) labeled.push(item);
      else if (item.requester || item.status === "intake") requesterOpen.push(item);
    }
    const candidates = [...labeled, ...requesterOpen, ...proposals].slice(0, 8);
    await Promise.all(candidates.map(async item => {
      const count = commentCounts.get(item.number) ?? 1;
      const lastPage = Math.max(1, Math.ceil(count / 30));
      const commentsPath = `issues/${item.number}/comments?per_page=30&page=${lastPage}`;
      const comments = await github(commentsPath, signal, undefined, activeToken).then(res => res.data).catch(() => null);
      const hasLabel = item.labels.some(label => needsAttentionLabel.test(label));
      const question = parseTrustedQuestion(comments, !hasLabel);
      if (question) item.attentionQuestion = question;
    }));
  }
  return { health, issues: [...items.values()] };
}

async function pullWindow(token: string | null) {
  const signal = AbortSignal.timeout(5000);
  const { rows, authenticated, token: activeToken } = await list("pulls?state=all&per_page=50&sort=updated&direction=desc", signal, undefined, token);
  const parsed = rows.flatMap(row => parsePull(row).map(item => ({ item, row })));
  const open = parsed.filter(({ item }) => item.state === "open");
  const merged = parsed.filter(({ item }) => item.merged);
  // Share one workflow window. Mergeability is only available on individual
  // pulls; bound that fan-out and keep the feed usable if enrichment fails.
  const read = (path: string) => github(path, signal, undefined, activeToken).then(result => result.data).catch(() => null);
  const active = open.filter(({ item }) => !item.draft);
  let recentCi: WorldFeed["recentCi"];
  // Keep the public quota for the two lists, including on token failures.
  if (authenticated) {
    const runsPromise = read("actions/workflows/ci-guardrails.yml/runs?event=pull_request&per_page=50");
    const commentTargets: { item: (typeof active)[number]["item"]; headSha: string; count: number; labeled: boolean }[] = [];
    await Promise.all(active.map(async ({ item, row }, index) => {
      const detail = index < 12 ? await read("pulls/" + item.number) : null;
      Object.assign(item, pullChecks(row, await runsPromise, detail, rows));
      if (index < 12 && detail && typeof detail === "object" && "comments" in detail && row && typeof row === "object") {
        const count = (detail as { comments?: unknown }).comments;
        const head = (row as { head?: unknown }).head;
        const headSha = head && typeof head === "object" && "sha" in head && typeof (head as { sha?: unknown }).sha === "string"
          ? (head as { sha: string }).sha
          : "";
        if (typeof count === "number" && Number.isSafeInteger(count) && count > 0 && headSha) {
          commentTargets.push({
            item,
            headSha,
            count,
            labeled: item.labels.some(label => regressionCheckLabel.test(label)),
          });
        }
      }
    }));
    const regressionCandidates = [
      ...commentTargets.filter(target => target.labeled),
      ...commentTargets.filter(target => !target.labeled),
    ].slice(0, 8);
    await Promise.all(regressionCandidates.map(async ({ item, headSha, count }) => {
      const lastPage = Math.max(1, Math.ceil(count / 100));
      const comments = await read(`issues/${item.number}/comments?per_page=100&page=${lastPage}`);
      const alert = parseRegressionAlert(comments, headSha);
      if (alert) item.regressionAlert = alert;
    }));
    recentCi = parseRecentCi(await runsPromise);
  }
  return {
    pulls: [...open, ...merged.slice(0, Math.max(0, 30 - open.length))]
      .map(({ item }) => item).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    recentCi,
  };
}

async function load(): Promise<WorldFeed> {
  const token = await resolveFeedToken();
  const [pullData, { issues, health }] = await Promise.all([
    pullWindow(token).catch(() => null),
    roadmap(token),
  ]);
  const pulls = pullData?.pulls;
  return {
    health,
    ...(pullData?.recentCi ? { recentCi: pullData.recentCi } : {}),
    pulls: pulls?.length ? pulls : sampleFeed.pulls,
    issues: issues ?? sampleFeed.issues,
    samplePulls: !pulls?.length,
    sampleIssues: issues === null,
  };
}

export async function GET(request: Request) {
  const receipt = request.headers.get("x-intake-pulse");
  if (receipt != null) {
    const issued = verifyPulse(receipt);
    if (!issued) return new Response(null, { status: 403 });
    if (issued > feedCache.until - ttl) feedCache.until = 0;
  }
  // Coalesce concurrent visitors and cache failures too, so offline clients
  // cannot turn a rate limit into a retry storm.
  if (!feedCache.result || feedCache.until <= Date.now()) {
    feedCache.until = Date.now() + ttl;
    feedCache.result = load();
  }
  return Response.json(await feedCache.result);
}

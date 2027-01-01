import { classifyDecline } from "@/sdk/declineReason";
import { repository, sampleFeed, type RoadmapItem, type WorldFeed } from "@/sdk/worldFeed";
import { addCheckHistory, addStageChanges, isTriage, needsAttentionLabel, parseComment, parseDecisionNote, parseDispatchStatus, parseFactoryNetwork, parseHealth, parseIssue, parsePrompters, parsePull, parseRecentCi, parseRegressionAlert, parseTriageNoteWithFull, parseTrustedQuestion, pullChecks, regressionCheckLabel } from "./parse";
import { feedCache, type CachedEtag, type CachedIssue } from "./cache";
import { loadIntakeSafety } from "./intakeSafety";
import { invalidateInstallationToken, readGitHubAppConfig, resolveFeedToken } from "../intake/auth";
import { verifyPulse } from "../intake/pulse";

const ttl = 15_000;
const lookupWindowMs = 60_000;
const closedIssueTtl = 10 * 60_000;
const maxRecentDeclines = 6;
const summaryTtl = 60_000;
const promptersPageSize = 100;
const promptersMaxPages = 10;
const maxLookupIds = 25;
const maxCachedIssues = 500;
const maxCachedEtags = 256;
const lookupConcurrency = 5;
const maxAuthLookupsPerMinute = 60;
const maxPublicLookupsPerMinute = 15;
const mainFeedCacheControl = "public, s-maxage=15, stale-while-revalidate=30";
const summaryCacheControl = "public, s-maxage=60, stale-while-revalidate=60";

function setCachedEtag(key: string, entry: CachedEtag) {
  feedCache.etags.delete(key);
  feedCache.etags.set(key, entry);
  while (feedCache.etags.size > maxCachedEtags) {
    const oldest = feedCache.etags.keys().next().value;
    if (oldest === undefined) break;
    feedCache.etags.delete(oldest);
  }
}

async function github(path: string, signal = AbortSignal.timeout(5000), publicPath?: string, token?: string | null) {
  const fallbackToken = process.env.GITHUB_TOKEN?.trim() || null;
  let activeToken = token === undefined ? fallbackToken : token;
  async function request(auth?: string | null) {
    const url = "https://api.github.com/repos/" + repository + "/" + (auth ? path : publicPath ?? path);
    const etagKey = (auth ? "auth:" : "pub:") + url;
    const cached = feedCache.etags.get(etagKey);
    const response = await fetch(url, {
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": "living-xmas-cozy-cafe",
        ...(auth ? { Authorization: "Bearer " + auth } : {}),
        ...(cached ? { "If-None-Match": cached.etag } : {}),
      },
      signal,
      cache: "no-store",
    });
    return { response, etagKey, cached };
  }
  let authenticated = !!activeToken;
  let { response, etagKey, cached } = await request(activeToken);
  if (activeToken && response.status === 401) invalidateInstallationToken(activeToken);
  if (activeToken && fallbackToken && fallbackToken !== activeToken && [401, 403, 429].includes(response.status)) {
    activeToken = fallbackToken;
    ({ response, etagKey, cached } = await request(activeToken));
  }
  if (activeToken && publicPath && [401, 403, 429].includes(response.status)) {
    authenticated = false;
    activeToken = null;
    ({ response, etagKey, cached } = await request());
  }
  if (response.status === 304 && cached) {
    const nextEtag = response.headers.get("etag")?.trim() || cached.etag;
    setCachedEtag(etagKey, { etag: nextEtag, data: cached.data, more: cached.more });
    return { data: cached.data, authenticated, token: activeToken, more: cached.more };
  }
  if (!response.ok) {
    const error = new Error("Feed unavailable") as Error & { status?: number };
    error.status = response.status;
    throw error;
  }
  const data: unknown = await response.json();
  const more = response.headers.get("link")?.includes('rel="next"') ?? false;
  const etag = response.headers.get("etag")?.trim();
  if (etag) setCachedEtag(etagKey, { etag, data, more });
  return { data, authenticated, token: activeToken, more };
}

async function list(path: string, signal?: AbortSignal, publicPath?: string, token?: string | null) {
  const { data, authenticated, token: activeToken } = await github(path, signal, publicPath ?? path, token);
  if (!Array.isArray(data)) throw new Error("Invalid list");
  return { rows: data as unknown[], authenticated, token: activeToken };
}

function commentCount(row: unknown) {
  const count = row && typeof row === "object" && "comments" in row ? row.comments : 0;
  return typeof count === "number" && Number.isSafeInteger(count) && count > 0 ? count : 0;
}

async function addTriageNote(
  item: RoadmapItem, count: number, signal: AbortSignal, token: string, canRead?: () => boolean,
) {
  // A visitor reply can push the closing note just off the last page.
  const last = Math.ceil(count / 100);
  for (let page = last; page >= Math.max(1, last - 1); page--) {
    if (canRead && !canRead()) return;
    const path = `issues/${item.number}/comments?per_page=100&page=${page}`;
    const { data } = await github(path, signal, undefined, token);
    const parsed = parseTriageNoteWithFull(data, item.url);
    item.triageNote = parsed?.note;
    if (parsed) {
      // Refine the label-only reason with the full trusted closing note (e.g. "superseded by #12").
      item.declineReason = classifyDecline({
        stateReason: item.declineReason?.kind === "duplicate" ? "duplicate" : undefined,
        labels: item.labels,
        note: parsed.full,
      });
      return;
    }
  }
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
      if (item.status !== "Declined") {
        const bucket = isTriage(item) ? "triage" : item.status === "intake" ? "intake" : "curated";
        if (counts[bucket] >= pageSize) continue;
        counts[bucket]++;
      }
      items.set(item.number, item);
      const count = commentCount(row);
      if (count) commentCounts.set(item.number, count);
    }
    // GitHub orders by edits, but the dashboard shows the most recent closures.
    const declines = [...items.values()].filter(item => item.status === "Declined")
      .sort((a, b) => (b.closedAt ?? b.updatedAt).localeCompare(a.closedAt ?? a.updatedAt));
    for (const item of declines.slice(maxRecentDeclines)) {
      items.delete(item.number);
      commentCounts.delete(item.number);
    }
    if (!authenticated || rows.length < pageSize) break;
    if (page === maxPages || Object.values(counts).every(count => count >= pageSize)) {
      truncated = true;
      break;
    }
  }
  // One optional read per cached window, sharing the roadmap deadline. Keep
  // the public quota for the two lists even when authentication fails.
  const events = activeToken
    ? github("issues/events?per_page=100", signal, undefined, activeToken).then(res => res.data).catch(() => null)
    : null;
  if (authenticated && !health && truncated) {
    const fallback = await list(
      "issues?state=open&creator=github-actions%5Bbot%5D&per_page=10&sort=updated&direction=desc",
      signal,
      undefined,
      activeToken,
    ).catch(() => null);
    health ??= fallback?.rows.map(row => parseHealth(row)).find(Boolean);
  }
  if (activeToken && commentCounts.size) {
    const notes: Promise<void>[] = [];
    const labeled: RoadmapItem[] = [];
    const requesterOpen: RoadmapItem[] = [];
    const proposals: RoadmapItem[] = [];
    const decisions: RoadmapItem[] = [];
    const queuedPriority: RoadmapItem[] = [];
    const queuedOther: RoadmapItem[] = [];
    for (const item of items.values()) {
      const count = commentCounts.get(item.number);
      if (!count) continue;
      if (item.status === "Declined") {
        notes.push(addTriageNote(item, count, signal, activeToken).catch(() => {}));
        continue;
      }
      if (item.state === "closed") {
        if (item.requester || item.labels.some(label => /^(intake|roadmap)$/i.test(label))) decisions.push(item);
      } else if (item.labels.some(label => needsAttentionLabel.test(label))) labeled.push(item);
      else if (isTriage(item)) proposals.push(item);
      else if (item.requester || item.status === "intake") requesterOpen.push(item);
      else if (item.labels.some(label => /^(intake|roadmap)$/i.test(label))) decisions.push(item);
      if (item.state === "open" && item.status === "Queued") {
        if (item.labels.some(label => /^(queue:sequenced|duplicate)$/i.test(label))) queuedPriority.push(item);
        else queuedOther.push(item);
      }
    }
    const primary = [...labeled, ...requesterOpen, ...proposals, ...decisions].slice(0, 8);
    const seenCandidates = new Set(primary.map(item => item.number));
    const queuedCandidates = [...queuedPriority, ...queuedOther]
      .filter(item => !seenCandidates.has(item.number))
      .slice(0, 8);
    const candidates = [...primary, ...queuedCandidates];
    const questions = candidates.map(async item => {
      const count = commentCounts.get(item.number) ?? 1;
      const lastPage = Math.max(1, Math.ceil(count / 100));
      const commentsPath = `issues/${item.number}/comments?per_page=100&page=${lastPage}`;
      const comments = await github(commentsPath, signal, undefined, activeToken).then(res => res.data).catch(() => null);
      if (item.state === "open" && (item.status === "Queued" || item.status === "In Progress")) {
        let dispatch = parseDispatchStatus(comments);
        if (!dispatch && lastPage > 1) {
          const firstPage = await github(`issues/${item.number}/comments?per_page=100&page=1`, signal, undefined, activeToken)
            .then(res => res.data)
            .catch(() => null);
          dispatch = parseDispatchStatus(firstPage);
        }
        if (dispatch) item.dispatchStatus = dispatch;
      }
      item.triageNote = parseDecisionNote(comments, item);
      if (decisions.includes(item) || queuedCandidates.includes(item)) return;
      const question = parseTrustedQuestion(comments, !labeled.includes(item));
      if (question) item.attentionQuestion = question;
    });
    await Promise.all([...notes, ...questions]);
  }
  return { health, issues: [...items.values()], events: await events };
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
    const runs = await runsPromise;
    for (const { item, row } of parsed) addCheckHistory(item, row, runs, rows);
    recentCi = parseRecentCi(runs);
  }
  return {
    pulls: [...open, ...merged.slice(0, Math.max(0, 30 - open.length))]
      .map(({ item }) => item).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    recentCi,
  };
}

async function load(): Promise<WorldFeed> {
  const token = await resolveFeedToken();
  const [pullData, { issues, health, events }, intakeSafety] = await Promise.all([
    pullWindow(token).catch(() => null),
    roadmap(token),
    loadIntakeSafety().catch(() => null),
  ]);
  const pulls = pullData?.pulls;
  addStageChanges(issues ?? [], pulls ?? [], events);
  return {
    health,
    intakeSafety,
    ...(pullData?.recentCi ? { recentCi: pullData.recentCi } : {}),
    pulls: pulls?.length ? pulls : sampleFeed.pulls,
    issues: issues ?? sampleFeed.issues,
    samplePulls: !pulls?.length,
    sampleIssues: issues === null,
  };
}

function parseLookupIds(raw: string): number[] | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parts = trimmed.split(",");
  if (parts.length > maxLookupIds) return null;
  const unique = new Set<number>();
  for (const part of parts) {
    const token = part.trim();
    if (!/^[1-9]\d{0,8}$/.test(token)) return null;
    const id = Number(token);
    if (!Number.isSafeInteger(id) || id <= 0) return null;
    unique.add(id);
  }
  return unique.size ? [...unique] : null;
}

function setCachedIssue(id: number, entry: CachedIssue) {
  feedCache.issues.delete(id);
  feedCache.issues.set(id, entry);
  while (feedCache.issues.size > maxCachedIssues) {
    const oldest = feedCache.issues.keys().next().value;
    if (oldest === undefined) break;
    feedCache.issues.delete(oldest);
  }
}

function consumeLookupBudget(authenticated: boolean, background: boolean): boolean {
  const now = Date.now();
  if (now - feedCache.lookupWindowStart >= lookupWindowMs) {
    feedCache.lookupWindowStart = now;
    feedCache.lookupCount = 0;
  }
  const limit = authenticated ? maxAuthLookupsPerMinute : maxPublicLookupsPerMinute;
  // Leave half the shared window for guests explicitly opening My Tasks.
  if (feedCache.lookupCount >= (background ? Math.floor(limit / 2) : limit)) return false;
  feedCache.lookupCount++;
  return true;
}

async function lookupIssues(ids: number[], background: boolean) {
  const now = Date.now();
  const retryIds = new Set<number>();
  const resolved = new Map<number, RoadmapItem>();
  const pending: Promise<void>[] = [];
  const toFetch: number[] = [];

  if (feedCache.result && feedCache.until > now) {
    const current = await feedCache.result.catch(() => null);
    if (current && !current.sampleIssues) {
      const byId = new Map(current.issues.map(item => [item.number, item]));
      for (const id of ids) {
        const hit = byId.get(id);
        if (hit) resolved.set(id, hit);
      }
    }
  }

  for (const id of ids) {
    if (resolved.has(id)) continue;
    const cached = feedCache.issues.get(id);
    if (cached && cached.until > now) {
      // An interactive caller upgrades only the shared IDs, including pending comment reads.
      if (!background) cached.background = false;
      pending.push(cached.result.then(item => {
        if (!cached.until) retryIds.add(id);
        if (item) resolved.set(id, item);
      }));
    } else {
      toFetch.push(id);
    }
  }

  if (toFetch.length) {
    const tokenPromise = resolveFeedToken();
    const signal = AbortSignal.timeout(5000);
    let rateLimited = false;
    let nextIndex = 0;
    const deferred = new Map<number, { entry: CachedIssue; settle: (item: RoadmapItem | null) => void }>();

    // Register cache entries up front so concurrent callers coalesce onto one lookup.
    for (const id of toFetch) {
      let settle!: (item: RoadmapItem | null) => void;
      const result = new Promise<RoadmapItem | null>(resolve => { settle = resolve; });
      const entry = { until: now + ttl, background, result };
      deferred.set(id, { entry, settle });
      setCachedIssue(id, entry);
      pending.push(result.then(item => { if (item) resolved.set(id, item); }));
    }

    const worker = async () => {
      const token = await tokenPromise;
      let activeToken = token;
      while (nextIndex < toFetch.length) {
        const id = toFetch[nextIndex++];
        const { entry, settle } = deferred.get(id)!;
        const deferRetry = (item: RoadmapItem | null) => {
          retryIds.add(id);
          entry.until = 0;
          if (feedCache.issues.get(id) === entry) feedCache.issues.delete(id);
          settle(item);
        };
        if (rateLimited || signal.aborted || !consumeLookupBudget(!!activeToken, entry.background)) {
          deferRetry(null);
          continue;
        }
        try {
          let result;
          try {
            result = await github("issues/" + id, signal, undefined, activeToken);
          } catch (error) {
            const status = (error as { status?: number } | null)?.status;
            if (activeToken && status === 401) {
              activeToken = null;
              if (!consumeLookupBudget(false, entry.background)) {
                deferRetry(null);
                continue;
              }
              result = await github("issues/" + id, signal, undefined, null);
            } else {
              throw error;
            }
          }
          activeToken = result.token;
          const item = parseIssue(result.data)[0] ?? null;
          const count = commentCount(result.data);
          if (item?.status === "Declined" && count && activeToken) {
            try {
              await addTriageNote(item, count, signal, activeToken, () => {
                if (!rateLimited && consumeLookupBudget(true, entry.background)) return true;
                retryIds.add(id);
                return false;
              });
            } catch (error) {
              retryIds.add(id);
              const status = (error as { status?: number } | null)?.status;
              if (status === 403 || status === 429) rateLimited = true;
            }
          }
          if (retryIds.has(id)) {
            deferRetry(item);
            continue;
          }
          if (item?.state === "closed") entry.until = Date.now() + closedIssueTtl;
          settle(item);
        } catch (error) {
          const status = (error as { status?: number } | null)?.status;
          if (status === 403 || status === 429) rateLimited = true;
          settle(null);
        }
      }
    };

    const workers = Array.from({ length: Math.min(lookupConcurrency, toFetch.length) }, worker);
    await Promise.all(workers);
  }

  await Promise.all(pending);
  const issues = [...resolved.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return background && retryIds.size ? { issues, retryIds: [...retryIds] } : { issues };
}

async function loadNetwork() {
  const signal = AbortSignal.timeout(7000);
  const token = await resolveFeedToken();
  async function pages(resource: "issues" | "pulls") {
    const rows: unknown[] = [];
    for (let page = 1; page <= 2; page++) {
      const path = `${resource}?state=all&sort=updated&direction=desc&per_page=100&page=${page}`;
      const result = await list(path, signal, undefined, token);
      rows.push(...result.rows);
      if (!result.authenticated || result.rows.length < 100) break;
    }
    return rows;
  }
  const [issues, pulls, runs] = await Promise.all([
    pages("issues"), pages("pulls"),
    token ? github("actions/workflows/ci-guardrails.yml/runs?event=pull_request&per_page=50", signal, undefined, token)
      .then(result => result.data).catch(() => null) : null,
  ]);
  return parseFactoryNetwork(issues, pulls, runs);
}

async function loadPrompters() {
  const signal = AbortSignal.timeout(7000);
  let activeToken = await resolveFeedToken();
  const rows: unknown[] = [];
  for (let page = 1; page <= promptersMaxPages; page++) {
    const path = `issues?state=all&labels=intake&sort=created&direction=desc&per_page=${promptersPageSize}&page=${page}`;
    const result = await list(path, signal, undefined, activeToken);
    activeToken = result.token;
    rows.push(...result.rows);
    if (!result.authenticated || result.rows.length < promptersPageSize) break;
  }
  return parsePrompters(rows);
}

async function loadComments(number: string, page: string) {
  // Only the first public-budget slots can fall back to unauthenticated reads.
  const allowPublic = feedCache.lookupCount <= Math.floor(maxPublicLookupsPerMinute / 2);
  const token = await resolveFeedToken();
  if (!token && !allowPublic) return null;
  // GitHub serves both issue and PR conversation comments here.
  const path = `issues/${number}/comments?per_page=20&page=${page}`;
  const { data, more } = await github(path, undefined, allowPublic ? path : undefined, token);
  if (!Array.isArray(data)) return null;
  const comments = data.flatMap(parseComment);
  return { comments, more, hidden: comments.length < data.length };
}

const commentFailureTtl = 3_000;

async function commentPage(number: string, page: string) {
  if (!/^[1-9]\d{0,9}$/.test(number) || !/^[1-9]\d{0,4}$/.test(page)) {
    return Response.json({ error: "Invalid thread or page" }, { status: 400 });
  }
  const key = number + ":" + page;
  const cache = feedCache.comments;
  let entry = cache.get(key);
  if (!entry || entry.until <= Date.now()) {
    // Reserve synchronously before either exchanging a token or evicting a page.
    const configured = !!process.env.GITHUB_TOKEN?.trim() || readGitHubAppConfig().status === "configured";
    if (!consumeLookupBudget(configured, true)) return Response.json(null, { status: 503 });
    cache.delete(key);
    if (cache.size >= 64) cache.delete(cache.keys().next().value!);
    entry = { until: Date.now() + ttl, result: loadComments(number, page).catch(() => null) };
    cache.set(key, entry);
  }
  const result = await entry.result;
  if (!result && cache.get(key) === entry) {
    entry.until = Math.min(entry.until, Date.now() + commentFailureTtl);
  }
  return Response.json(result, {
    status: result ? 200 : 503,
    headers: { "Cache-Control": "no-store" },
  });
}

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const thread = params.get("comments");
  if (thread !== null) return commentPage(thread, params.get("page") ?? "1");
  const idsParam = params.get("ids");
  if (idsParam !== null) {
    const ids = parseLookupIds(idsParam);
    if (!ids) return Response.json({ error: "Invalid ids parameter" }, { status: 400 });
    return Response.json(await lookupIssues(ids, request.headers.get("x-bookmark-lookup") === "background"));
  }
  const receipt = request.headers.get("x-intake-pulse");
  const hasPulse = receipt != null || params.get("pulse") === "1";
  if (hasPulse) {
    const issued = receipt ? verifyPulse(receipt) : 0;
    if (!issued) {
      return new Response(null, {
        status: 403,
        headers: { "Cache-Control": "no-store", Vary: "x-intake-pulse" },
      });
    }
    if (issued > feedCache.until - ttl) feedCache.until = 0;
    if (feedCache.prompters && issued > feedCache.prompters.until - summaryTtl) {
      feedCache.prompters = undefined;
    }
    if (feedCache.network && issued > feedCache.network.until - summaryTtl) {
      feedCache.network = undefined;
    }
  }
  if (params.get("network") === "1") {
    if (!feedCache.network || feedCache.network.until <= Date.now()) {
      feedCache.network = { until: Date.now() + summaryTtl, result: loadNetwork().catch(() => null) };
    }
    const network = await feedCache.network.result;
    return Response.json(network, {
      status: network ? 200 : 503,
      headers: {
        "Cache-Control": network && !hasPulse ? summaryCacheControl : "no-store",
        Vary: "x-intake-pulse",
      },
    });
  }
  // The basement leaderboard has a separate intake window from the World Feed.
  if (params.get("prompters") === "1") {
    if (!feedCache.prompters || feedCache.prompters.until <= Date.now()) {
      feedCache.prompters = { until: Date.now() + summaryTtl, result: loadPrompters().catch(() => null) };
    }
    const people = await feedCache.prompters.result;
    return Response.json(people, {
      status: people ? 200 : 503,
      headers: {
        "Cache-Control": people && !hasPulse ? summaryCacheControl : "no-store",
        Vary: "x-intake-pulse",
      },
    });
  }
  // Coalesce concurrent visitors and cache failures too, so offline clients
  // cannot turn a rate limit into a retry storm.
  if (!feedCache.result || feedCache.until <= Date.now()) {
    feedCache.until = Date.now() + ttl;
    feedCache.result = load();
  }
  return Response.json(await feedCache.result, {
    headers: {
      "Cache-Control": hasPulse ? "no-store" : mainFeedCacheControl,
      Vary: "x-intake-pulse",
    },
  });
}

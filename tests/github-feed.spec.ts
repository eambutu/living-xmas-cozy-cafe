import { expect, test } from "@playwright/test";
import { generateKeyPairSync } from "node:crypto";
import { addCheckHistory, addStageChanges, parseComment, parseHealth, parseIssue, parsePull, parseRecentCi, pullChecks } from "../src/app/api/github/feed/parse";
import { clearInstallationTokenCache } from "../src/app/api/github/intake/auth";
import { signPulse } from "../src/app/api/github/intake/pulse";
import { feedCache } from "../src/app/api/github/feed/cache";
import { GET } from "../src/app/api/github/feed/route";
import { factory } from "../src/content/interactables/world-feed/factory";
import { attentionItems, triageSummary } from "../src/content/interactables/world-feed/triage";
import { repoUrl, repository, type WorldFeed } from "../src/sdk/worldFeed";

test("factory previews screen non-intake roadmap titles and PRs without dropping tickets", () => {
  const row = { number: 12, state: "open", updated_at: "2026-12-20T04:51:38Z", labels: ["roadmap"] };
  for (const parse of [parseIssue, parsePull]) {
    expect(parse({ ...row, title: "Use code MAPLE at checkout" })[0]).toMatchObject({ number: 12, hideIdeaPreview: true });
    expect(parse({ ...row, title: "Fix CI checkout on forks" })[0].hideIdeaPreview).toBeFalsy();
  }
});

test("discussion screening distinguishes checkout failures from coupon offers", () => {
  const row = { id: 12, user: { login: "Ash" }, body: "CI fails at checkout on forks" };
  expect(parseComment(row)).toEqual([{ id: 12, author: "Ash", body: row.body }]);
  const moderation = "Use promo screening for GitHub replies too.";
  expect(parseComment({ ...row, body: moderation })).toEqual([{ id: 12, author: "Ash", body: moderation }]);
  for (const body of ["Use coupon MAPLE for 20 dollars off your next order", "Redeem your voucher now", "Use code MAPLE at checkout"]) {
    expect(parseComment({ ...row, body })).toEqual([]);
  }
});

test("discussion text distinguishes literal comparisons from HTML tags", () => {
  const row = { id: 11, user: { login: "Ash" }, body: "Try <b>this</b>: `x < 5 && y > 2`" };
  expect(parseComment(row)).toEqual([{ id: 11, author: "Ash", body: "Try this : `x < 5 && y > 2`" }]);
});

test("discussion replies keep the explanation without rendering screenshot attachments", () => {
  const row = { id: 10, user: { login: "Ash" } };
  for (const image of ["![Screenshot](https://github.com/user-attachments/assets/example)", '<img src="https://example.org/photo.png">']) {
    expect(parseComment({ ...row, body: "The path is clear now. " + image })).toEqual([
      { id: 10, author: "Ash", body: "The path is clear now." },
    ]);
    expect(parseComment({ ...row, body: image })).toEqual([]);
  }
});

test("public discussion pages coalesce, screen replies and share the bounded lookup window", async () => {
  const original = globalThis.fetch;
  const { lookupCount, lookupWindowStart } = feedCache;
  const calls: string[] = [];
  try {
    feedCache.lookupWindowStart = Date.now();
    feedCache.lookupCount = 0;
    globalThis.fetch = async input => {
      calls.push(String(input));
      const row = { id: 71, user: { login: "Maple", email: "private" }, body: "Try `draw_lantern` at 2 * size <!-- hidden -->" };
      return Response.json([
        row, { ...row, id: 72, body: "Buy now at https://example.com" },
        { ...row, id: 73, user: { login: "Free-Crypto" } },
        { ...row, id: 74, body: "<!-- devin-pr-monitoring-controls -->bot controls" },
        { ...row, id: 76, body: "[Use code MAPLE at checkout](https://shop.example.com)" },
        { ...row, id: 77, body: "[Special gift for guests](https://shop.example.com)" },
        { ...row, id: 78, body: "Use code MAPLE at checkout" },
        { ...row, id: 75, body: "x".repeat(8001) }, null,
      ], { headers: { Link: '<https://api.github.com/next>; rel="next"' } });
    };
    const read = (query: string) => GET(new Request("https://cafe.test/api/github/feed?comments=" + query));
    for (const query of ["", "0", "1/labels", "-1", "42&page=0", "42&page=1.1"]) {
      expect((await read(query)).status).toBe(400);
    }
    const responses = await Promise.all([read("642&page=2"), read("642&page=2")]);
    for (const response of responses) {
      expect(await response.json()).toEqual({
        comments: [{ id: 71, author: "Maple", body: "Try `draw_lantern` at 2 * size" }], more: true, hidden: true,
      });
    }
    expect(calls).toEqual([`https://api.github.com/repos/${repository}/issues/642/comments?per_page=20&page=2`]);
    feedCache.lookupCount = 60;
    const cached = feedCache.comments.get("642:2")!;
    for (let i = 1; i < 64; i++) feedCache.comments.set(i + ":1", cached);
    expect((await read("642")).status).toBe(503);
    expect(feedCache.comments.has("642:1")).toBe(false);
    expect((await read("642&page=2")).status).toBe(200);
    expect(calls).toHaveLength(1);
  } finally {
    globalThis.fetch = original;
    feedCache.comments.clear();
    Object.assign(feedCache, { lookupCount, lookupWindowStart });
  }
});

test("parseComment preserves trusted bot comments including dispatch status, repo links and inline code while blocking spam and boilerplate", () => {
  const bot = { login: "devin-ai-integration[bot]", type: "Bot" };
  const guest = { login: "Maple", type: "User" };
  expect(parseComment({
    id: 801,
    user: bot,
    body: "<!-- factory-dispatch-status -->\n**Factory status:** Building — builder session launched",
  })).toEqual([{
    id: 801,
    author: "devin-ai-integration[bot]",
    body: "**Factory status:** Building — builder session launched",
  }]);
  expect(parseComment({
    id: 802,
    user: bot,
    body: `Fixed \`feedCache.comments\` in [PR #852](https://github.com/${repository}/pull/852#issuecomment-123) and https://github.com/${repository}/issues/856\n\n[Written by Devin](https://app.devin.ai/sessions/37e11832616b4e55b468ada1a3c923c0)`,
  })).toEqual([{
    id: 802,
    author: "devin-ai-integration[bot]",
    body: "Fixed `feedCache.comments` in PR #852 and #856 Written by Devin",
  }]);
  expect(parseComment({
    id: 803,
    user: { login: "eambutu", type: "User" },
    author_association: "OWNER",
    body: `Checked \`window.\ncafeScene\` in [repo](https://github.com/${repository}) and https://github.com/${repository}/issues/856—next at https://cozytavern.club/basement`,
  })).toEqual([{
    id: 803,
    author: "eambutu",
    body: "Checked `window. cafeScene` in repo and #856—next at cozytavern",
  }]);
  // Boilerplate, untrusted external links, obfuscated domains, and promo text stay hidden even from trusted bots.
  for (const body of [
    "<!-- devin-pr-monitoring-controls -->monitoring",
    "<!-- factory-health:start -->health",
    "[vc]: #preview",
    "See [external](https://evil.example.com/phish)",
    "Visit evil.example.com",
    "Visit evil*.*com",
    "Check `evil.com` now",
    "Check `https://evil.example.com` now",
    "Use coupon MAPLE for 20 dollars off",
  ]) {
    expect(parseComment({ id: 804, user: bot, body })).toEqual([]);
  }
  // Untrusted guests still cannot post spoofed dispatch notices, arbitrary domains, or repo URLs.
  expect(parseComment({
    id: 805,
    user: guest,
    body: "<!-- factory-dispatch-status -->\n**Factory status:** Building",
  })).toEqual([]);
  expect(parseComment({
    id: 806,
    user: guest,
    body: `Check https://github.com/${repository}/issues/856`,
  })).toEqual([]);
  expect(parseComment({
    id: 807,
    user: guest,
    body: "Try `feedCache.comments` please",
  })).toEqual([]);
});

test("comment endpoint uses a short failure TTL to protect lookup budget and recovers after expiry", async () => {
  const original = globalThis.fetch;
  const { lookupCount, lookupWindowStart } = feedCache;
  let attempts = 0;
  try {
    feedCache.lookupWindowStart = Date.now();
    feedCache.lookupCount = 0;
    globalThis.fetch = async () => {
      attempts += 1;
      if (attempts === 1) return new Response("upstream error", { status: 500 });
      return Response.json([
        {
          id: 901,
          user: { login: "devin-ai-integration[bot]", type: "Bot" },
          body: "<!-- factory-dispatch-status -->\n**Factory status:** Building — builder session launched",
        },
      ]);
    };
    const first = await GET(new Request("https://cafe.test/api/github/feed?comments=856&page=1"));
    expect(first.status).toBe(503);
    expect(first.headers.get("cache-control")).toBe("no-store");
    const cachedFailure = feedCache.comments.get("856:1");
    expect(cachedFailure).toBeDefined();
    expect(cachedFailure!.until - Date.now()).toBeLessThanOrEqual(3_000);

    // Immediate retry within the short failure TTL reuses the cached failure without spending another lookup slot.
    const throttled = await GET(new Request("https://cafe.test/api/github/feed?comments=856&page=1"));
    expect(throttled.status).toBe(503);
    expect(attempts).toBe(1);
    expect(feedCache.lookupCount).toBe(1);

    // Once the short failure TTL expires, the next retry fetches fresh and succeeds.
    cachedFailure!.until = Date.now() - 1;
    const recovered = await GET(new Request("https://cafe.test/api/github/feed?comments=856&page=1"));
    expect(recovered.status).toBe(200);
    expect(recovered.headers.get("cache-control")).toBe("no-store");
    expect(await recovered.json()).toEqual({
      comments: [{
        id: 901,
        author: "devin-ai-integration[bot]",
        body: "**Factory status:** Building — builder session launched",
      }],
      more: false,
      hidden: false,
    });
    expect(attempts).toBe(2);
  } finally {
    globalThis.fetch = original;
    feedCache.comments.clear();
    Object.assign(feedCache, { lookupCount, lookupWindowStart });
  }
});

test("feed parser excludes PRs from issues and extracts only explicit dependencies and public fields", () => {
  const row = {
    number: 50, state: "open", title: "New\nroom", updated_at: "2026-12-20T04:51:38Z",
    labels: [{ name: "status:in-progress" }, "area:rooms"], user: { login: "Maple", id: 3 },
    body: "Related #77\nDepends on #45, #46\nDepends on #46", url: "https://example.com",
  };
  expect(parseIssue({ ...row, pull_request: {} })).toEqual([]);
  expect(parseIssue({ ...row, body: "No longer depends on #45\n- Depends on #46" })[0].dependsOn).toEqual([46]);
  const list = "1. Depends on #45\r\n  - [ ] Depends on #46, #47\n2) [x] Depends on #48";
  expect(parseIssue({ ...row, body: list })[0].dependsOn).toEqual([45, 46, 47, 48]);
  for (const title of ["Buy now at https://example.com", "Buy Bitcoin today", "ＮＳＦＷ", "Join discord.gg/example"]) {
    expect(parseIssue({ ...row, title })).toEqual([]);
    expect(parsePull({ ...row, title })).toEqual([]);
  }
  expect(parseIssue({ ...row, labels: [] })).toEqual([]);
  expect(parseIssue({ ...row, labels: ["roadmap"] })[0].area).toBe("Other");
  for (const state_reason of ["not_planned", "duplicate"]) {
    expect(parseIssue({ ...row, state: "closed", state_reason })[0]).toMatchObject({ status: "Declined", dependsOn: [] });
  }
  const [item] = parseIssue(row);
  expect(item).toEqual({
    number: 50, title: "New room", state: "open", merged: false, updatedAt: "2026-12-20T04:51:38.000Z",
    url: repoUrl + "/issues/50", labels: ["status:in-progress", "area:rooms"], author: "Maple",
    dependsOn: [45, 46], area: "Rooms", status: "In Progress",
  });
  expect(parseIssue({ ...row, state: "closed" })[0].status).toBe("Shipped");
  expect(parseIssue({ ...row, labels: ["area:infra-security", "status:queued"] })[0])
    .toMatchObject({ area: "Infra & Security", status: "Queued" });
  expect(parsePull({ ...row, state: "closed" })).toEqual([]);
  expect(parsePull({ ...row, state: "closed", merged_at: row.updated_at })[0].merged).toBe(true);
});

test("pull parser keeps same-repo maintainer PRs, filters untrusted fork PRs, and extracts linked roadmap issues", () => {
  const base = {
    number: 88, state: "open", title: "Keep factory view current", updated_at: "2026-12-20T18:00:00Z",
    labels: [], user: { login: "devin-ai-integration[bot]" }, author_association: "CONTRIBUTOR",
    head: { repo: { full_name: repository } },
    body: `Related #77\n<!-- Closes #999 -->\nCloses #102\nPart of ${repository}#51\nFixes other/repo#9\nResolves #88`,
  };
  const [sameRepoPr] = parsePull(base);
  expect(sameRepoPr).toBeDefined();
  expect(sameRepoPr.linkedIssues).toEqual([102, 51]);

  const fork = { ...base, author_association: "NONE", head: { repo: { full_name: "stranger/living-xmas-cozy-cafe" } } };
  expect(parsePull(fork)).toEqual([]);
  expect(parsePull({ ...fork, labels: ["content-pr"] })).toEqual([]);
  expect(parsePull({ ...fork, labels: ["roadmap"] })).toHaveLength(1);
  expect(parsePull({ ...fork, author_association: "COLLABORATOR" })).toHaveLength(1);
  expect(parsePull({ ...fork, state: "closed", merged_at: base.updated_at })).toHaveLength(1);

  const [inProgressIssue] = parseIssue({
    number: 102, state: "open", title: "Enforce roadmap issue linking", updated_at: "2026-12-20T18:00:00Z",
    labels: ["roadmap", "area:infra-security", "status:in-progress"], user: { login: "eambutu" }, body: "",
  });
  const live = factory({ pulls: [sameRepoPr], issues: [inProgressIssue], samplePulls: false, sampleIssues: false });
  expect(live.lanes["Open PR"].map(item => item.number)).toEqual([102]);
  expect(live.linkedPulls.get(102)?.map(pr => pr.number)).toEqual([88]);
  const sample = factory({ pulls: [sameRepoPr], issues: [inProgressIssue], samplePulls: false, sampleIssues: true });
  expect(sample.linkedPulls.size).toBe(0);
});

test("only fresh CI Guardrails on the current PR head can signal readiness", () => {
  const row = { number: 167, head: { sha: "current" }, mergeable: true };
  const run = {
    pull_requests: [{ number: 167 }], head_sha: "current", updated_at: new Date().toISOString(),
    status: "completed", conclusion: "success",
  };
  const check = (change: object) => pullChecks(row, { workflow_runs: [{ ...run, ...change }] }, row).checks;
  const fork = { ...row, head: { ...row.head, repo: { id: 12 }, ref: "room" }, created_at: "2026-01-01" };
  const unlinked = { ...run, pull_requests: [], head_branch: "room", head_repository: { id: 12 }, created_at: run.updated_at };
  const infer = (changes: object, others: unknown[] = []) =>
    pullChecks(fork, { workflow_runs: [{ ...unlinked, ...changes }] }, fork, others).checks;
  expect(infer({})).toBe("unknown");
  expect(infer({ conclusion: "failure" })).toBe("failed");
  expect(infer({ status: "queued", conclusion: null })).toBe("pending");
  expect(infer({ conclusion: "failure" }, [{ ...fork, state: "closed", number: 168 }])).toBe("not-found");
  expect(infer({ conclusion: "failure", head_branch: "other" })).toBe("not-found");
  expect(infer({ conclusion: "failure", created_at: "2000-01-01" })).toBe("not-found");
  expect(infer({ conclusion: "failure" }, [{ ...fork, state: "open", number: 168 }])).toBe("not-found");
  expect(check({})).toBe("passed");
  expect(check({ status: "queued", conclusion: null })).toBe("pending");
  expect(check({ status: "in_progress", conclusion: null })).toBe("running");
  expect(check({ conclusion: "failure" })).toBe("failed");
  expect(check({ head_sha: "older" })).toBe("not-found");
  expect(check({ pull_requests: [{ number: 168 }] })).toBe("not-found");
  expect(check({ updated_at: "2000-01-01" })).toBe("stale");
  expect(check({ updated_at: "invalid" })).toBe("unknown");
  expect(pullChecks(row, { workflow_runs: [{ ...run, conclusion: "cancelled" }, run] }, row).checks).toBe("cancelled");
  expect(pullChecks(row, { workflow_runs: [] }, row).checks).toBe("not-found");
  expect(pullChecks(row, null, row).checks).toBe("unknown");
  expect(pullChecks(row, null, { ...row, mergeable: false }).conflicts).toBe(true);
  expect(pullChecks(row, { workflow_runs: [run] }, null).checks).toBe("merge-unconfirmed");
  expect(pullChecks(row, { workflow_runs: [run] }, { ...row, head: { sha: "new" } }).checks).toBe("unknown");
});

test("TV matches unique fork runs and reports cancellations without inferring mergeability", () => {
  const start = "2026-01-01T01:00:00.000Z";
  const end = "2026-01-01T02:00:00.000Z";
  const row = { number: 167, state: "open", title: "Lamp", labels: ["area:rooms"], created_at: start,
    updated_at: end, head: { sha: "sha", repo: { id: 12 }, ref: "room" } };
  const run = { pull_requests: [], head_repository: { id: 12 }, head_branch: "room", head_sha: "sha",
    created_at: start, updated_at: end, status: "completed", conclusion: "failure" };
  function history(change: object, others: unknown[] = []) {
    const [item] = parsePull(row);
    addCheckHistory(item, row, { workflow_runs: [{ ...run, ...change }] }, others);
    return item.stageChanges ?? [];
  }
  const pending = { stage: "Checks pending", at: start };
  expect(history({})).toEqual([pending, { stage: "Needs Fix", at: end }]);
  expect(history({ conclusion: "cancelled" })).toEqual([pending, { stage: "Checks canceled", at: end }]);
  expect(history({ conclusion: "success" })).not.toContainEqual({ stage: "Checks passed", at: end });
  expect(history({ head_sha: "different" })).toEqual([]);
  expect(history({}, [{ ...row, number: 168 }])).toEqual([]);
});

test("roadmap sync cannot announce Building until triage clears", () => {
  const row = { number: 52, title: "Lantern", state: "open", updated_at: "2026-01-01T01:00:00Z" };
  const progress = { issue: { number: 52 }, event: "labeled", created_at: row.updated_at, label: { name: "status:in-progress" } };
  const clear = { ...progress, event: "unlabeled", created_at: "2026-01-01T02:00:00.000Z", label: { name: "status:triage" } };
  const labels = ["roadmap", "status:in-progress"];
  const triage = parseIssue({ ...row, labels: [...labels, "status:triage"] });
  addStageChanges(triage, [], [progress]);
  expect(triage[0].stageChanges).toBeUndefined();
  const building = parseIssue({ ...row, labels });
  addStageChanges(building, [], [clear, progress]);
  expect(building[0].stageChanges).toEqual([{ stage: "Building", at: clear.created_at }]);
});

test("removing the last progress status returns a roadmap task to the default queue", () => {
  const at = "2026-01-01T02:00:00.000Z";
  for (const labels of [["roadmap"], ["roadmap", "intake"], ["area:rooms"]]) {
    const issues = parseIssue({ number: 52, title: "Lantern", state: "open", labels, updated_at: at });
    addStageChanges(issues, [], [
      { issue: { number: 52 }, event: "unlabeled", created_at: at, label: { name: "status:in-progress" } },
    ]);
    expect(issues[0].stageChanges).toEqual([{ stage: "Queued", at }]);
  }
});

test("CI retry activity uses attempt order rather than original run creation order", () => {
  const at = (hour: number) => "2026-01-01T" + hour + ":00:00.000Z";
  const row = { number: 167, state: "open", title: "Lamp", labels: ["area:rooms"], created_at: at(10),
    updated_at: at(17), head: { sha: "sha" } };
  const [pr] = parsePull(row);
  const run = { pull_requests: [{ number: 167 }], head_sha: "sha", status: "completed" };
  addCheckHistory(pr, row, { workflow_runs: [
    { ...run, created_at: at(12), updated_at: at(13), conclusion: "failure" },
    { ...run, run_attempt: 2, created_at: at(11), run_started_at: at(14), updated_at: at(15), conclusion: "success" },
  ] });
  expect(pr.stageChanges).toEqual([
    { stage: "Checks pending", at: at(14) }, { stage: "Checks passed", at: at(15) },
    { stage: "Checks pending", at: at(12) }, { stage: "Needs Fix", at: at(13) },
  ]);
});

test("a replacement queues before its runner starts and suppresses obsolete cancellations", () => {
  const at = (hour: number) => "2026-01-01T" + hour + ":00:00.000Z";
  const row = { number: 167, state: "open", title: "Lamp", labels: ["area:rooms"], created_at: at(10),
    updated_at: at(17), head: { sha: "sha" } };
  const [pr] = parsePull(row);
  const run = { pull_requests: [{ number: 167 }], head_sha: "sha", run_attempt: 1 };
  addCheckHistory(pr, row, { workflow_runs: [
    { ...run, created_at: at(12), run_started_at: at(14), status: "in_progress" },
    { ...run, created_at: at(11), updated_at: at(13), status: "completed", conclusion: "cancelled" },
  ] });
  expect(pr.stageChanges).toEqual([{ stage: "Checks pending", at: at(12) }, { stage: "Checks pending", at: at(11) }]);
});

test("feed parser only publishes merged, collaborator or triaged PRs and screens disguised spam", () => {
  const row = {
    number: 51, state: "open", title: "Add a snow globe", updated_at: "2026-12-20T04:51:38Z",
    labels: [], user: { login: "Maple" }, author_association: "CONTRIBUTOR",
  };
  for (const author_association of ["NONE", "CONTRIBUTOR", "FIRST_TIME_CONTRIBUTOR", undefined]) {
    expect(parsePull({ ...row, author_association })).toEqual([]);
  }
  expect(parsePull({ ...row, labels: ["content-pr"] })).toEqual([]);
  for (const author_association of ["OWNER", "MEMBER", "COLLABORATOR"]) {
    expect(parsePull({ ...row, author_association })).toHaveLength(1);
  }
  expect(parsePull({ ...row, labels: [{ name: "area:rooms" }] })).toHaveLength(1);
  expect(parsePull({ ...row, labels: ["Roadmap"] })).toHaveLength(1);
  expect(parsePull({ ...row, state: "closed", merged_at: row.updated_at })[0].merged).toBe(true);

  const trusted = { ...row, author_association: "COLLABORATOR" };
  for (const title of [
    "Claim free crypto at prize-drop.example", "Visit Prize-Drop.Example now", "pornhub mirror", "p\u043Ern",
    "freeporn", "p0rn", "p.o.r.n", "p o r n", "p..o..r..n", "por\u200Bn", "Buy crypt0", "Buy\u200BBitcoin", "On\u04CFyFans link", "\u039D\u0405FW", "n\u0301ude pics", "only-fans link", "promo code SNOW",
  ]) {
    expect(parsePull({ ...trusted, title }), title).toEqual([]);
    expect(parsePull({ ...trusted, state: "closed", merged_at: row.updated_at, title }), title).toEqual([]);
  }
  expect(parsePull({ ...trusted, user: { login: "x-porn-x" } })).toEqual([]);
  for (const title of ["Add DESIGN.md and link it from AGENTS.md", "Fix route.ts for Next.js 15.3", "Top ornaments for the tree", "Add a top-ornaments prop", "Seat only fans of cocoa at the bar"]) {
    expect(parsePull({ ...trusted, title }), title).toHaveLength(1);
  }
});

test("factory pulse accepts bot metrics up to 24h old and drops free text", () => {
  const now = Date.parse("2026-12-21T22:00:00Z");
  const freshAt = new Date(now - 5 * 60_000).toISOString();
  const threeHoursAgo = new Date(now - 3 * 60 * 60_000).toISOString();
  const expiredAt = new Date(now - 25 * 60 * 60_000).toISOString();
  const row = (p50: unknown, generatedAt = freshAt, mergeMinutes?: unknown, mergeBuckets?: unknown) => ({
    title: "Factory health", state: "open", user: { login: "github-actions[bot]" },
    body: ["<!-- factory-health:start -->", "```json", JSON.stringify({
      generatedAt, main: { redMinutes: 0 }, alerts: ["untrusted"],
      windows: { "2h": { queueMinutes: { p50 }, mergesPerHour: 3, mergeMinutes, mergeBuckets } },
    }), "```", "<!-- factory-health:end -->"].join("\n"),
  });
  expect(parseHealth(row(2), now)).toEqual({ queueMinutes: 2, mergesPerHour: 3, redMinutes: 0, generatedAt: freshAt });
  expect(parseHealth(row(2, freshAt, 12.5), now)?.mergeMinutes).toBe(12.5);
  const buckets = [1, 2, 0, 1, 2, 0];
  expect(parseHealth(row(2, freshAt, 12.5, buckets), now)?.mergeBuckets).toEqual(buckets);
  for (const invalid of [[6], [1, 1, 1, 1, 1, 2], [-1, 7, 0, 0, 0, 0], ["6", 0, 0, 0, 0, 0]]) {
    expect(parseHealth(row(2, freshAt, 12.5, invalid), now)).not.toHaveProperty("mergeBuckets");
  }
  for (const invalid of [null, -1, "12.5"]) {
    expect(parseHealth(row(2, freshAt, invalid), now)).not.toHaveProperty("mergeMinutes");
  }
  expect(parseHealth(row(0.12, threeHoursAgo), now)).toEqual({
    queueMinutes: 0.12, mergesPerHour: 3, redMinutes: 0, generatedAt: threeHoursAgo,
  });
  expect(parseHealth(row("untrusted"), now)).toBeUndefined();
  expect(parseHealth(row(2, expiredAt), now)).toBeUndefined();
  expect(parseHealth(row(2, "2000-01-01"), now)).toBeUndefined();
  expect(parseHealth({ ...row(2), user: { login: "visitor" } }, now)).toBeUndefined();
});

test("parseRecentCi summarizes completed workflow runs from the last 24h", () => {
  const now = Date.parse("2026-12-21T22:00:00Z");
  const recent = new Date(now - 10 * 60_000).toISOString();
  const stale = new Date(now - 25 * 60 * 60_000).toISOString();
  expect(parseRecentCi({
    workflow_runs: [
      { status: "completed", conclusion: "success", updated_at: recent },
      { status: "completed", conclusion: "success", updated_at: recent },
      { status: "completed", conclusion: "failure", updated_at: recent },
      { status: "completed", conclusion: "cancelled", updated_at: recent },
      { status: "in_progress", conclusion: null, updated_at: recent },
      { status: "completed", conclusion: "success", updated_at: stale },
    ],
  }, now)).toEqual({ passed: 2, completed: 4 });
  expect(parseRecentCi({ workflow_runs: [{ status: "in_progress", conclusion: null, updated_at: recent }] }, now)).toBeUndefined();
});

test("feed authenticates with GitHub App read token and fetches health fallback when truncated", async () => {
  const originalFetch = globalThis.fetch;
  const savedEnv = {
    GITHUB_TOKEN: process.env.GITHUB_TOKEN,
    GITHUB_APP_ID: process.env.GITHUB_APP_ID,
    GITHUB_APP_INSTALLATION_ID: process.env.GITHUB_APP_INSTALLATION_ID,
    GITHUB_APP_PRIVATE_KEY: process.env.GITHUB_APP_PRIVATE_KEY,
  };
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  const nowIso = new Date().toISOString();
  const healthIssue = {
    number: 242, title: "Factory health", state: "open", updated_at: nowIso,
    user: { login: "github-actions[bot]" }, labels: ["factory:alert"],
    body: ["<!-- factory-health:start -->", "```json", JSON.stringify({
      generatedAt: nowIso, main: { redMinutes: 0 },
      windows: { "2h": { queueMinutes: { p50: 0.25 }, mergesPerHour: 6.5 } },
    }), "```", "<!-- factory-health:end -->"].join("\n"),
  };
  try {
    delete process.env.GITHUB_TOKEN;
    process.env.GITHUB_APP_ID = "12345";
    process.env.GITHUB_APP_INSTALLATION_ID = "67890";
    process.env.GITHUB_APP_PRIVATE_KEY = pem;
    clearInstallationTokenCache();
    feedCache.until = 0;

    const { lookupCount, lookupWindowStart } = feedCache;
    try {
      feedCache.lookupCount = 29;
      feedCache.lookupWindowStart = Date.now();
      let exchanges = 0;
      globalThis.fetch = async () => {
        exchanges++;
        return new Response(null, { status: 503 });
      };
      for (const number of [777, 778]) {
        expect((await GET(new Request("https://cafe.test/api/github/feed?comments=" + number))).status).toBe(503);
      }
      expect(exchanges).toBe(1);
    } finally {
      feedCache.comments.clear();
      Object.assign(feedCache, { lookupCount, lookupWindowStart });
    }

    let tokenPermissions: Record<string, string> | undefined;
    let sawCreatorFallback = false;
    globalThis.fetch = async (input, init) => {
      const url = new URL(String(input));
      if (url.pathname === "/app/installations/67890/access_tokens") {
        const body = JSON.parse(String(init?.body ?? "{}"));
        tokenPermissions = body.permissions;
        return Response.json({
          token: "ghs_feed_read_token",
          expires_at: new Date(Date.now() + 3_600_000).toISOString(),
        });
      }
      const authHeader = new Headers(init?.headers).get("Authorization");
      expect(authHeader).toBe("Bearer ghs_feed_read_token");
      if (url.pathname.endsWith("/issues/events")) {
        const event = { event: "labeled", issue: { number: 501, body: "Not for display" }, created_at: nowIso };
        return Response.json([
          { ...event, label: { name: "status:ready" } },
          { ...event, label: { name: "area:factory" } },
          { ...event, label: { name: "intake" }, created_at: "invalid" },
          { ...event, event: "unlabeled", label: { name: "status:triage" } },
          { ...event, issue: { number: 999 }, label: { name: "status:in-progress" } },
        ]);
      }
      if (url.pathname.endsWith("/issues")) {
        if (url.searchParams.get("creator") === "github-actions[bot]") {
          sawCreatorFallback = true;
          return Response.json([healthIssue]);
        }
        return Response.json(Array.from({ length: 30 }, (_, i) => ({
          number: 500 + i, state: i === 3 ? "closed" : "open", title: `Task ${i}`, updated_at: nowIso,
          labels: i === 0 ? ["intake", "status:triage"] : i === 1 ? ["roadmap", "status:blocked"] : ["roadmap", "area:factory", "status:in-progress"],
          user: { login: "Cedar" }, comments: i < 2 ? 2 : i < 4 ? 1 : 0,
        })));
      }
      if (url.pathname.endsWith("/issues/500/comments")) {
        return Response.json([
          { user: { login: "guest" }, updated_at: nowIso, body: "Untrusted update" },
          { user: { login: "eambutu" }, author_association: "OWNER", updated_at: nowIso, body: "Waiting on an owner decision." },
        ]);
      }
      if (url.pathname.endsWith("/issues/501/comments")) {
        const owner = { user: { login: "eambutu" }, author_association: "OWNER" };
        return Response.json([
          { ...owner, updated_at: "2026-01-01T00:00:00Z", body: "Which garden?" },
          { ...owner, updated_at: nowIso, body: "Waiting on the winter garden." },
        ]);
      }
      if (url.pathname.endsWith("/issues/502/comments")) {
        return Response.json([{
          user: { login: "eambutu" }, author_association: "OWNER", updated_at: nowIso, body: "Garden path. ".repeat(20) + "Which path?",
        }]);
      }
      if (url.pathname.endsWith("/issues/503/comments")) {
        return Response.json([{
          user: { login: "eambutu" }, author_association: "OWNER", updated_at: nowIso, body: "Added to the garden.",
        }]);
      }
      if (url.pathname.endsWith("/pulls")) {
        return Response.json([{
          number: 400, state: "open", title: "Active PR", updated_at: nowIso,
          labels: ["area:factory"], head: { sha: "abc123", ref: "feat", repo: { id: 1, full_name: "eambutu/living-xmas-cozy-cafe" } },
          created_at: nowIso,
        }]);
      }
      if (url.pathname.endsWith("/pulls/400")) {
        return Response.json({ number: 400, head: { sha: "abc123" }, mergeable: true });
      }
      if (url.pathname.includes("/actions/workflows/ci-guardrails.yml/runs")) {
        return Response.json({
          workflow_runs: [
            { status: "in_progress", conclusion: null, head_sha: "abc123", created_at: nowIso, updated_at: nowIso, pull_requests: [{ number: 400 }] },
            { status: "completed", conclusion: "success", head_sha: "prev1", updated_at: nowIso, pull_requests: [{ number: 399 }] },
            { status: "completed", conclusion: "failure", head_sha: "prev2", updated_at: nowIso, pull_requests: [{ number: 398 }] },
          ],
        });
      }
      return new Response(null, { status: 404 });
    };

    const response = await GET(new Request("http://localhost/api/github/feed"));
    const feed: WorldFeed = await response.json();
    expect(tokenPermissions).toEqual({ metadata: "read" });
    expect(sawCreatorFallback).toBe(true);
    expect(feed.health).toEqual({ queueMinutes: 0.25, mergesPerHour: 6.5, redMinutes: 0, generatedAt: nowIso });
    expect(feed.recentCi).toEqual({ passed: 1, completed: 2 });
    expect(feed.pulls[0].checks).toBe("running");
    expect(feed.pulls[0].stageChanges).toEqual([{ stage: "Checks pending", at: nowIso }]);
    expect(feed.issues.flatMap(item => item.stageChanges ?? [])).toEqual([{ stage: "Queued", at: nowIso }]);
    expect(feed.issues[0].triageNote?.snippet).toBe("Waiting on an owner decision.");
    expect(feed.issues[0].attentionQuestion).toBeUndefined();
    expect(feed.issues[1].attentionQuestion?.snippet).toBe("Which garden?");
    expect(feed.issues[1].triageNote?.snippet).toBe("Waiting on the winter garden.");
    expect(feed.issues[2].triageNote?.snippet).not.toContain("?");
    expect(feed.issues[2].triageNote?.hasQuestion).toBe(true);
    expect(feed.issues[2].attentionQuestion).toBeUndefined();
    expect(feed.issues[3].triageNote?.snippet).toBe("Added to the garden.");
    expect(feed.issues[3].attentionQuestion).toBeUndefined();
    expect(attentionItems(feed).find(item => item.issue.number === 502)?.reasons).toEqual(["Review public question"]);
    expect(triageSummary(feed).Held.map(issue => issue.number)).toEqual([500, 501]);
  } finally {
    feedCache.until = 0;
    clearInstallationTokenCache();
    globalThis.fetch = originalFetch;
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test("optional CI and lifecycle requests never use the public list budget", async () => {
  const originalFetch = globalThis.fetch;
  const token = process.env.GITHUB_TOKEN;
  try {
    for (const authenticated of [false, true]) {
      if (authenticated) process.env.GITHUB_TOKEN = "test";
      else delete process.env.GITHUB_TOKEN;
      feedCache.until = 0;
      const calls: string[] = [];
      globalThis.fetch = async input => {
        const path = new URL(String(input)).pathname;
        calls.push(path);
        if (path.endsWith("/issues")) return Response.json([]);
        if (path.endsWith("/pulls")) return Response.json([{
          number: 167, state: "open", title: "CI work", updated_at: "2026-12-20T18:00:00Z",
          labels: ["area:ci"], head: { sha: "current" },
        }]);
        return new Response(null, { status: 403 });
      };
      const response = await GET(new Request("http://localhost/api/github/feed"));
      const feed: WorldFeed = await response.json();
      expect(factory(feed).lanes["Open PR"]).toHaveLength(1);
      expect(factory(feed).lanes["Checks pending"]).toHaveLength(0);
      // Even without issues, the authenticated event window can carry PR draft changes.
      expect(calls.filter(path => path.endsWith("/issues/events"))).toHaveLength(authenticated ? 1 : 0);
      expect(calls.filter(path => !path.endsWith("/issues/events"))).toHaveLength(authenticated ? 4 : 2);
    }
  } finally {
    feedCache.until = 0;
    globalThis.fetch = originalFetch;
    if (token === undefined) delete process.env.GITHUB_TOKEN;
    else process.env.GITHUB_TOKEN = token;
  }
});

test("a full page of PRs does not hide the public roadmap", async () => {
  const issue = {
    number: 50, state: "open", title: "Basement", updated_at: "2026-12-20T04:51:38Z",
    labels: ["area:rooms"], body: "Depends on #45, #46",
  };
  const sizes: number[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async input => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/pulls")) return Response.json([]);
    if (url.pathname.endsWith("/issues/events")) return new Response(null, { status: 403 });
    const size = Number(url.searchParams.get("per_page"));
    const page = Number(url.searchParams.get("page"));
    sizes.push(size);
    const mixed = [...Array(30).fill({ ...issue, pull_request: {} }), issue];
    return Response.json(mixed.slice((page - 1) * size, page * size));
  };
  try {
    const request = new Request("http://localhost/api/github/feed");
    const feed: WorldFeed = await (await GET(request)).json();
    expect(feed.sampleIssues).toBe(false);
    expect(feed.issues).toEqual(parseIssue(issue));
    await GET(request);
    expect(sizes).toEqual(process.env.GITHUB_TOKEN ? [30, 30] : [90]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("GitHub endpoint serves a cached feed with safe GitHub links", async ({ request }) => {
  const response = await request.get("/api/github/feed");
  expect(response.ok()).toBe(true);
  const data: WorldFeed = await response.json();
  expect(data.pulls.length).toBeGreaterThan(0);
  for (const rows of [data.pulls, data.issues]) {
    const updates = rows.map(item => item.updatedAt);
    expect(updates).toEqual([...updates].sort().reverse());
  }
  for (const item of data.pulls) {
    expect(item.url).toBe(repoUrl + "/pull/" + item.number);
    expect(item.merged || item.state === "open").toBe(true);
  }
  for (const item of data.issues) {
    expect(item.url).toBe(repoUrl + "/issues" + (data.sampleIssues ? "" : "/" + item.number));
    expect(item).not.toHaveProperty("body");
    expect(item).toHaveProperty("dependsOn");
  }
  expect(await (await request.get("/api/github/feed")).json()).toEqual(data);
});

test("GitHub ETag conditional requests reuse cached payloads on 304 and update on 200", async () => {
  const originalFetch = globalThis.fetch;
  const originalNow = Date.now;
  const savedToken = process.env.GITHUB_TOKEN;
  let now = 1_780_000_000_000;
  const seenIfNoneMatch: Record<string, (string | null)[]> = {};
  let issueTitle = "Initial lantern task";
  let issueEtag = 'W/"issues-v1"';
  let return304 = false;
  try {
    Date.now = () => now;
    process.env.GITHUB_TOKEN = "etag-test-token";
    feedCache.until = 0;
    feedCache.result = undefined;
    feedCache.etags.clear();

    globalThis.fetch = async (input, init) => {
      const url = new URL(String(input));
      const key = url.pathname + url.search;
      const headers = new Headers(init?.headers);
      const inm = headers.get("If-None-Match");
      (seenIfNoneMatch[key] ??= []).push(inm);

      if (url.pathname.endsWith("/issues")) {
        if (return304 && inm === issueEtag) {
          return new Response(null, { status: 304, headers: { ETag: issueEtag } });
        }
        return Response.json(
          [{
            number: 821,
            state: "open",
            title: issueTitle,
            updated_at: "2026-12-30T12:00:00Z",
            labels: ["roadmap", "area:factory", "status:ready"],
            user: { login: "Maple" },
            body: "",
          }],
          { headers: { ETag: issueEtag } },
        );
      }
      return Response.json([], { headers: { ETag: 'W/"empty-v1"' } });
    };

    const firstRes = await GET(new Request("http://localhost/api/github/feed"));
    expect(firstRes.status).toBe(200);
    const firstFeed: WorldFeed = await firstRes.json();
    expect(firstFeed.issues.map(i => i.title)).toEqual(["Initial lantern task"]);

    // Within 15s TTL, server cache serves without hitting GitHub again
    now += 10_000;
    await GET(new Request("http://localhost/api/github/feed"));
    const issuesKey = `/repos/${repository}/issues?state=all&per_page=30&sort=updated&direction=desc&page=1`;
    expect(seenIfNoneMatch[issuesKey]).toEqual([null]);

    // After 15s TTL expires, revalidation sends If-None-Match and reuses payload on 304
    now += 6_000;
    return304 = true;
    const secondRes = await GET(new Request("http://localhost/api/github/feed"));
    expect(secondRes.status).toBe(200);
    const secondFeed: WorldFeed = await secondRes.json();
    expect(secondFeed.issues.map(i => i.title)).toEqual(["Initial lantern task"]);
    expect(seenIfNoneMatch[issuesKey]).toEqual([null, 'W/"issues-v1"']);

    // When upstream changes and returns 200 with a new ETag, cached payload updates
    now += 16_000;
    return304 = false;
    issueTitle = "Updated lantern task";
    issueEtag = 'W/"issues-v2"';
    const thirdRes = await GET(new Request("http://localhost/api/github/feed"));
    expect(thirdRes.status).toBe(200);
    const thirdFeed: WorldFeed = await thirdRes.json();
    expect(thirdFeed.issues.map(i => i.title)).toEqual(["Updated lantern task"]);
    expect(seenIfNoneMatch[issuesKey]).toEqual([null, 'W/"issues-v1"', 'W/"issues-v1"']);
  } finally {
    Date.now = originalNow;
    globalThis.fetch = originalFetch;
    feedCache.until = 0;
    feedCache.result = undefined;
    feedCache.etags.clear();
    if (savedToken === undefined) delete process.env.GITHUB_TOKEN;
    else process.env.GITHUB_TOKEN = savedToken;
  }
});

test("feed endpoints emit edge Cache-Control headers and bypass edge cache on x-intake-pulse", async () => {
  const originalFetch = globalThis.fetch;
  const originalNow = Date.now;
  const savedToken = process.env.GITHUB_TOKEN;
  const savedPulse = process.env.INTAKE_PULSE_SECRET;
  const now = 1_780_000_100_000;
  try {
    Date.now = () => now;
    process.env.GITHUB_TOKEN = "cache-control-test-token";
    process.env.INTAKE_PULSE_SECRET = "cache-control-pulse-secret";
    feedCache.until = 0;
    feedCache.result = undefined;
    feedCache.prompters = undefined;
    feedCache.network = undefined;
    feedCache.etags.clear();

    globalThis.fetch = async () => Response.json([]);

    const mainRes = await GET(new Request("http://localhost/api/github/feed"));
    expect(mainRes.status).toBe(200);
    expect(mainRes.headers.get("Cache-Control")).toBe("public, s-maxage=15, stale-while-revalidate=30");
    expect(mainRes.headers.get("Vary")).toBe("x-intake-pulse");

    const promptersRes = await GET(new Request("http://localhost/api/github/feed?prompters=1"));
    expect(promptersRes.status).toBe(200);
    expect(promptersRes.headers.get("Cache-Control")).toBe("public, s-maxage=60, stale-while-revalidate=60");
    expect(promptersRes.headers.get("Vary")).toBe("x-intake-pulse");

    const networkRes = await GET(new Request("http://localhost/api/github/feed?network=1"));
    expect(networkRes.status).toBe(200);
    expect(networkRes.headers.get("Cache-Control")).toBe("public, s-maxage=60, stale-while-revalidate=60");
    expect(networkRes.headers.get("Vary")).toBe("x-intake-pulse");

    // ?pulse=1 without a valid receipt must fail closed with 403 and no-store
    const missingPulseRes = await GET(new Request("http://localhost/api/github/feed?pulse=1"));
    expect(missingPulseRes.status).toBe(403);
    expect(missingPulseRes.headers.get("Cache-Control")).toBe("no-store");

    const badPulseRes = await GET(new Request("http://localhost/api/github/feed?pulse=1", {
      headers: { "x-intake-pulse": "99.1700000000000." + "a".repeat(43) },
    }));
    expect(badPulseRes.status).toBe(403);
    expect(badPulseRes.headers.get("Cache-Control")).toBe("no-store");

    const pulse = signPulse(99, now + 10, "cache-control-pulse-secret");
    const mainPulseRes = await GET(new Request("http://localhost/api/github/feed?pulse=1", {
      headers: { "x-intake-pulse": pulse },
    }));
    expect(mainPulseRes.status).toBe(200);
    expect(mainPulseRes.headers.get("Cache-Control")).toBe("no-store");
    expect(mainPulseRes.headers.get("Vary")).toBe("x-intake-pulse");

    const promptersPulseRes = await GET(new Request("http://localhost/api/github/feed?prompters=1&pulse=1", {
      headers: { "x-intake-pulse": pulse },
    }));
    expect(promptersPulseRes.status).toBe(200);
    expect(promptersPulseRes.headers.get("Cache-Control")).toBe("no-store");

    const networkPulseRes = await GET(new Request("http://localhost/api/github/feed?network=1&pulse=1", {
      headers: { "x-intake-pulse": pulse },
    }));
    expect(networkPulseRes.status).toBe(200);
    expect(networkPulseRes.headers.get("Cache-Control")).toBe("no-store");
  } finally {
    Date.now = originalNow;
    globalThis.fetch = originalFetch;
    feedCache.until = 0;
    feedCache.result = undefined;
    feedCache.prompters = undefined;
    feedCache.network = undefined;
    feedCache.etags.clear();
    if (savedToken === undefined) delete process.env.GITHUB_TOKEN;
    else process.env.GITHUB_TOKEN = savedToken;
    if (savedPulse === undefined) delete process.env.INTAKE_PULSE_SECRET;
    else process.env.INTAKE_PULSE_SECRET = savedPulse;
  }
});

import { expect, test, type Page } from "@playwright/test";
import { generateKeyPairSync } from "node:crypto";
import { once } from "node:events";
import { unstable_dev } from "wrangler";
import type { DirectionalLight } from "three";
import { parseDecisionNote, parseHealth, parseIssue, parsePull, parseRecentCi, parseTrustedQuestion, pullChecks, unsafeVisitorText } from "../src/app/api/github/feed/parse";
import { clearInstallationTokenCache } from "../src/app/api/github/intake/auth";
import { feedCache } from "../src/app/api/github/feed/cache";
import { GET } from "../src/app/api/github/feed/route";
import { emptyMessage, reels } from "../src/content/interactables/tavern-hologram/reels";
import { factory, filterLanes, matchesMissingIssue, matchesSearch, recentActivity, searchTokens } from "../src/content/interactables/world-feed/factory";
import { attentionItems, triageSummary } from "../src/content/interactables/world-feed/triage";
import { factoryHealth } from "../src/content/interactables/world-feed/health";
import { ALL_INTERACTABLES, ALL_ROOMS } from "../src/generated-content";
import { buildFloor, canStand, doorwayArrival, stationRoute, toWorld, walk } from "../src/core/floor";
import { dockStock, sortMail, stops, transfers } from "../src/content/interactables/factory-floor/mail";
import { boxColor, rack } from "../src/content/interactables/factory-floor/workshop";
import { Model } from "../src/sdk/model";
import { RELOAD_SNAPSHOT_KEY } from "../src/core/features/presence/reloadSnapshot";
import { repoUrl, repository, sampleFeed, type WorldFeed } from "../src/sdk/worldFeed";
import { connectToParty, observeWorld, pauseBeforeWalking, project, waitForParty, watchRender } from "./world";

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

test("Factory lists open triage issues as intake without treating proposals as ready work", () => {
  const row = {
    number: 50, state: "open", title: "A book nook", updated_at: "2026-12-20T04:51:38Z",
    labels: ["roadmap", { name: "status:triage" }, "area:rooms", "status:in-progress"],
    body: "Depends on #45",
  };
  const [issue] = parseIssue(row);
  expect(issue).toMatchObject({ area: "Rooms", status: "intake", dependsOn: [] });
  expect(issue).not.toHaveProperty("body");
  expect(parseIssue({ ...row, labels: ["Status:Triage"] })[0]).toMatchObject({ area: "AI Triage", status: "intake" });
  expect(parseIssue({ ...row, state: "closed" })).toEqual([]);
  expect(parseIssue({ ...row, pull_request: {} })).toEqual([]);
  expect(parseIssue({ ...row, title: "Shop now" })).toEqual([]);
  expect(parseIssue({ ...row, title: "Join our crypto airdrop" })).toEqual([]);
  expect(parseIssue({ ...row, user: { login: "Free-Crypto" } })).toEqual([]);
  expect(parseIssue({ ...row, body: "Use this discount code" })).toEqual([]);

  const [pull] = parsePull({ ...row, number: 51, body: "Closes #50" });
  const feed = { issues: [issue], pulls: [pull], sampleIssues: false, samplePulls: false };
  for (const tab of ["Board", "Roadmap", "My Tasks"] as const) {
    const { lanes, linkedPulls } = factory(feed, tab, [50]);
    expect(linkedPulls.get(50)).toEqual([pull]);
    expect(filterLanes(lanes, { query: "status:triage", area: "Rooms" }).Intake).toEqual([issue]);
    expect(Object.values(lanes).flat()).toEqual([issue]);
  }
  expect(factory(feed, "PRs").lanes["Open PR"]).toEqual([pull]);
  const guest = parseIssue({ ...row, labels: ["intake"] });
  expect(factory({ ...feed, issues: guest, pulls: [{ ...pull, checks: "failed" }] }).lanes["Needs Fix"]).toEqual(guest);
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

test("the wall, overlay and parcel line share one stage per linked task", () => {
  const base = { state: "open", title: "Factory work", updated_at: "2026-12-20T18:00:00Z" };
  const [issue] = parseIssue({ ...base, number: 145, labels: ["roadmap", "area:ci", "status:in-progress"] });
  expect(issue.area).toBe("Factory");
  const [pr] = parsePull({ ...base, number: 167, labels: ["area:factory"], body: "Closes #145" });
  const feed = { issues: [issue], pulls: [pr], sampleIssues: false, samplePulls: false };
  expect(factory({ ...feed, pulls: [] }).lanes.Building).toEqual([issue]);
  for (const [stage, fields] of [
    ["Building", { draft: true }], ["Checks pending", { checks: "running" }], ["Checks pending", { checks: "pending" }],
    ["Needs Fix", { checks: "failed" }], ["Needs Fix", { conflicts: true }],
    ["Ready / In Review", { checks: "passed" }], ["Open PR", {}], ["Open PR", { checks: "unknown" }],
    ["Open PR", { checks: "not-found" }], ["Open PR", { checks: "stale" }],
    ["Open PR", { checks: "cancelled" }], ["Open PR", { checks: "merge-unconfirmed" }],
  ] as const) {
    for (const tab of ["Board", "PRs", "Roadmap", "My Tasks"] as const) {
      const pull = { ...pr, ...fields };
      const { lanes } = factory({ ...feed, pulls: [pull] }, tab, [issue.number]);
      const expected = tab === "PRs" ? pull : issue;
      expect(lanes[stage]).toEqual([expected]);
      expect(Object.values(lanes).flat()).toEqual([expected]);
    }
  }
  const held = factory({ ...feed, issues: [{ ...issue, dependsOn: [99] }] });
  expect(held.hasHolds).toBe(true);
  expect(held.lanes.Blocked).toHaveLength(0);
  expect(factory(feed).hasHolds).toBe(false);
  const standalone = { ...pr, number: 170, linkedIssues: [999], checks: "running" as const };
  const multiple = factory({ ...feed, pulls: [pr, { ...pr, number: 169, conflicts: true }, standalone] });
  expect(multiple.lanes["Needs Fix"]).toEqual([issue]);
  expect(multiple.lanes["Checks pending"]).toEqual([standalone]);
  expect(Object.values(multiple.lanes).flat()).toHaveLength(2);
});

test("Factory counts completed tasks once and keeps standalone merges and partial work visible", () => {
  const base = { state: "closed", title: "Ship the reading nook", updated_at: "2026-12-20T18:00:00Z", labels: ["area:rooms"] };
  const [done] = parseIssue({ ...base, number: 10 });
  const [queued] = parseIssue({ ...base, number: 11, state: "open" });
  const [merged] = parsePull({ ...base, number: 20, body: "Closes #10", merged_at: base.updated_at });
  const partial = { ...merged, number: 21, linkedIssues: [11] };
  const standalone = { ...merged, number: 22, linkedIssues: [999] };
  const feed = { issues: [done, queued], pulls: [merged, partial, standalone], sampleIssues: false, samplePulls: false };
  const { lanes, linkedPulls } = factory(feed);
  expect(lanes.Shipped).toEqual([done, standalone]);
  expect(lanes.Queued).toEqual([queued]);
  expect(Object.values(lanes).flat()).toHaveLength(3);
  expect(filterLanes(lanes, { query: "#20", area: "Rooms", linkedPulls }).Shipped).toEqual([done]);
  expect(filterLanes(lanes, { query: "#21", linkedPulls }).Queued).toEqual([queued]);
  expect(factory(feed, "My Tasks", [10]).lanes.Shipped).toEqual([done]);
  expect(factory(feed, "PRs").lanes.Shipped).toEqual(feed.pulls);
  expect(Object.values(factory(feed, "Roadmap").lanes).flat()).toEqual([queued]);
  const followUp = { ...merged, number: 23, state: "open" as const, merged: false };
  for (const view of ["Board", "My Tasks"] as const) {
    const result = factory({ ...feed, pulls: [merged, followUp] }, view, [10]);
    expect(result.lanes.Shipped).toEqual([done]);
    expect(result.lanes["Open PR"]).toEqual([]);
    expect(result.linkedPulls.get(10)).toEqual([merged, followUp]);
  }
});

test("Factory recent activity orders tasks across stages by the newest issue or PR update", () => {
  const base = { state: "open", title: "Light the path", updated_at: "2026-12-20T18:00:00Z", labels: ["area:rooms"] };
  const [issue] = parseIssue({ ...base, number: 10 });
  const [done] = parseIssue({ ...base, number: 11, state: "closed", updated_at: "2026-12-20T20:00:00Z" });
  const [pr] = parsePull({ ...base, number: 20, body: "Closes #10", updated_at: "2026-12-20T21:00:00Z" });
  const standalone = { ...pr, number: 21, linkedIssues: [], updatedAt: "2026-12-20T19:00:00Z" };
  const { lanes, linkedPulls } = factory({
    issues: [issue, done, { ...issue, number: 12, updatedAt: "" }],
    pulls: [standalone, pr, { ...pr, number: 22, updatedAt: issue.updatedAt }],
    sampleIssues: false, samplePulls: false,
  });
  const rows = recentActivity(lanes, linkedPulls);
  expect(rows.map(row => row.item.number)).toEqual([10, 11, 21, 12]);
  expect(rows[0].updatedAt).toBe(Date.parse(pr.updatedAt));
  expect(recentActivity(lanes, linkedPulls, ["Shipped"]).map(row => row.item)).toEqual([done]);
  expect(lanes["Open PR"]).toEqual([issue, standalone]);
});

test("Factory distinguishes triage, unlinked tasks, open PRs and confirmed checks", async ({ page }) => {
  const row = { state: "open", updated_at: "2026-12-20T18:00:00Z", user: { login: "Maple" } };
  const issues = [
    "Plant a winter herb garden", "Add a reading nook", "Light the snowy path", "Send a postcard",
  ].flatMap((title, index) => parseIssue({ ...row, title, number: 100 + index, labels: ["area:rooms"] }));
  const pulls = issues.slice(1).flatMap(issue => parsePull({
    ...row, number: issue.number + 10, title: issue.title, body: "Closes #" + issue.number, labels: ["roadmap"],
  }));
  pulls[0].draft = true;
  pulls[1].title = "Install lanterns";
  pulls[1].updatedAt = "2026-12-21T19:00:00Z";
  pulls[2].checks = "pending";
  issues.push(...parseIssue({ ...row, number: 104, title: "A book nook", labels: ["roadmap", "status:triage", "area:rooms"] }));
  issues.push(...parseIssue({ ...row, number: 105, title: "A tea cart", labels: ["area:rooms"] }));
  const feed: WorldFeed = { issues, pulls, sampleIssues: false, samplePulls: false };
  await page.route("**/api/auth/github/session", route => route.fulfill({
    json: { configured: true, signedIn: true, user: { login: "Maple", avatarUrl: "" } },
  }));
  await page.route("**/api/github/feed", route => route.fulfill({ json: feed }));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?open=world-feed");
  const sheet = page.getByRole("dialog", { name: "Devin World Feed" });
  const allIssues = sheet.getByRole("button", { name: "All issues", exact: true });
  await expect(allIssues).toHaveAttribute("aria-pressed", "true");
  await expect(sheet.getByRole("button", { name: /^(All|PRs|Roadmap)$/ })).toHaveCount(0);
  await expect(sheet.getByRole("article").filter({ hasText: issues[0].title })).toContainText("No linked PR in this feed");
  await expect(sheet.getByRole("link", { name: /PR #111 · Draft/ })).toBeVisible();
  await expect(sheet.getByRole("link", { name: /PR #112 · Checks unavailable here/ })).toHaveAttribute("href", pulls[1].url);
  await expect(sheet.getByRole("link", { name: /PR #113 · Checks pending/ })).toBeVisible();
  await expect(sheet.locator("section[data-stage='Queued']").getByRole("article")).toHaveCount(2);
  const rows = sheet.getByRole("article");
  await expect(rows).toHaveCount(6);
  expect(await rows.evaluateAll(nodes => nodes.every((node, index) =>
    !index || node.getBoundingClientRect().top >= nodes[index - 1].getBoundingClientRect().bottom))).toBe(true);
  await page.screenshot({ path: "smoke-screenshots/factory-states.png" });
  await sheet.getByRole("button", { name: "Recent activity" }).click();
  await expect(rows).toHaveCount(6);
  await expect(rows.first()).toContainText("Light the snowy path");
  await expect(rows.first()).toContainText("Open PR");
  await expect(rows.first().locator("time")).toHaveAttribute("datetime", "2026-12-21T19:00:00.000Z");
  await page.screenshot({ path: "smoke-screenshots/factory-recent.png" });
  await sheet.getByRole("button", { name: "Comment on PR #112" }).click();
  const draft = sheet.getByLabel("Comment on #112");
  await draft.fill("Please keep this draft");
  await allIssues.click();
  await expect(rows.first()).toContainText("A book nook");
  await expect(draft).toHaveValue("Please keep this draft");
  await sheet.getByRole("button", { name: "1 Intake" }).click();
  await expect(sheet.getByRole("article")).toHaveCount(1);
  await expect(sheet.getByRole("link", { name: /#104.*A book nook/ })).toHaveAttribute("href", repoUrl + "/issues/104");

  await page.setViewportSize({ width: 390, height: 844 });
  await sheet.getByRole("button", { name: "Recent activity" }).click();
  await sheet.getByRole("button", { name: "1 Open PR" }).click();
  await expect(sheet.getByRole("article")).toHaveCount(1);
  await expect(sheet.getByRole("link", { name: /Light the snowy path/ })).toHaveAttribute("href", issues[2].url);
  await expect(sheet.getByRole("link", { name: "Checks for PR #112" })).toHaveAttribute("href", pulls[1].url + "/checks");
  await expect(sheet.getByRole("button", { name: "Comment on issue #102" })).toBeVisible();
  await expect(draft).toHaveValue("Please keep this draft");
  await sheet.getByRole("button", { name: "Cancel" }).click();
  await sheet.getByRole("searchbox").fill("lanterns #112");
  await expect(sheet.getByRole("status")).toContainText("1 matching task");
  await expect(sheet.getByRole("article")).toContainText("Install lanterns");
  expect(await sheet.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.screenshot({ path: "smoke-screenshots/factory-open-pr.png" });
  await page.route("**/api/github/comment", route => route.fulfill({
    status: 401, json: { error: "Your GitHub session expired." },
  }));
  await sheet.getByRole("button", { name: "Comment on PR #112" }).click();
  await expect(draft).toHaveValue("Please keep this draft");
  await sheet.getByRole("button", { name: "Post comment" }).click();
  await expect(sheet.getByRole("alert")).toContainText("Your GitHub session expired.");
  await expect(draft).toHaveValue("Please keep this draft");
  await expect(sheet.getByRole("article").getByRole("button", { name: "Sign in with GitHub", exact: true })).toBeVisible();
});

test("factory plain-text search matches literal tokens across fields and composes with filters", () => {
  expect(searchTokens("")).toEqual([]);
  expect(searchTokens("   \t\n  ")).toEqual([]);
  expect(searchTokens("  Rooftop   #12 ")).toEqual(["rooftop", "#12"]);

  const base = { state: "open" as const, updated_at: "2026-12-20T18:00:00Z" };
  const [issueA] = parseIssue({
    ...base, number: 154, title: "Factory view: add plain-text search bar",
    labels: ["roadmap", "area:factory", "status:in-progress"], user: { login: "Maple" }, body: "",
  });
  const [issueB] = parseIssue({
    ...base, number: 155, title: "Open the rooftop observatory",
    labels: ["roadmap", "area:rooms", "status:queued"], user: { login: "Cedar" }, body: "",
  });
  const [linkedPr] = parsePull({
    ...base, number: 201, title: "Implement board search",
    labels: ["area:factory"], user: { login: "devin-ai-integration[bot]" },
    body: "Closes #154",
  });
  const [standalonePr] = parsePull({
    ...base, number: 202, title: "Polish cocoa steam",
    labels: ["area:cozy-gameplay"], user: { login: "eambutu" },
    body: "Part of #999",
  });
  const feed: WorldFeed = {
    issues: [issueA, issueB],
    pulls: [{ ...linkedPr, checks: "running" }, { ...standalonePr, checks: "passed" }],
    sampleIssues: false,
    samplePulls: false,
  };
  const board = factory(feed);

  // Empty and whitespace queries are no-ops.
  expect(matchesSearch(issueA, "", board.linkedPulls)).toBe(true);
  expect(matchesSearch(issueA, "   ", board.linkedPulls)).toBe(true);

  // Case-insensitive title, #number, area, label, author, and linked PR matching.
  expect(matchesSearch(issueA, "PLAIN-TEXT", board.linkedPulls)).toBe(true);
  expect(matchesSearch(issueA, "#154", board.linkedPulls)).toBe(true);
  expect(matchesSearch(issueA, "154", board.linkedPulls)).toBe(true);
  expect(matchesSearch(issueA, "factory maple", board.linkedPulls)).toBe(true);
  expect(matchesSearch(issueA, "@maple status:in-progress", board.linkedPulls)).toBe(true);
  expect(matchesSearch(issueA, "#201 [bot]", board.linkedPulls)).toBe(true);
  expect(matchesSearch(issueA, "pull request #201", board.linkedPulls)).toBe(true);
  expect(matchesSearch(issueA, ".*")).toBe(false);
  expect(matchesSearch(standalonePr, "#999 eambutu")).toBe(true);
  expect(matchesSearch(standalonePr, "pull request cocoa")).toBe(true);

  // Missing bookmarked issue matching.
  expect(matchesMissingIssue(321, "")).toBe(true);
  expect(matchesMissingIssue(321, "#321")).toBe(true);
  expect(matchesMissingIssue(321, "issue 321")).toBe(true);
  expect(matchesMissingIssue(321, "observatory")).toBe(false);

  // Composing search with tab and area filters updates stage lane counts accurately.
  const allFiltered = filterLanes(board.lanes, { query: "factory #201", linkedPulls: board.linkedPulls });
  expect(allFiltered["Checks pending"]).toEqual([issueA]);
  expect(allFiltered.Queued).toEqual([]);
  expect(allFiltered["Ready / In Review"]).toEqual([]);

  const areaAndSearch = filterLanes(board.lanes, {
    query: "rooftop",
    area: "Rooms",
    linkedPulls: board.linkedPulls,
  });
  expect(areaAndSearch.Queued).toEqual([issueB]);
  expect(areaAndSearch["Checks pending"]).toEqual([]);
  const gameplay = filterLanes(board.lanes, { query: "cocoa", area: "Cozy Gameplay" });
  expect(Object.values(gameplay).flat()).toEqual([feed.pulls[1]]);
  expect(recentActivity(gameplay, board.linkedPulls).map(row => row.item)).toEqual([feed.pulls[1]]);
  const ci = { ...standalonePr, labels: ["Area:CI"] };
  const infra = { ...standalonePr, number: 203, labels: ["area:infra-security"] };
  const pullsOnly = factory({ ...feed, issues: [], pulls: [ci, infra] });
  expect(filterLanes(pullsOnly.lanes, { area: "Factory" })["Open PR"]).toEqual([ci]);
  expect(filterLanes(pullsOnly.lanes, { area: "Infra & Security" })["Open PR"]).toEqual([infra]);

  const wrongArea = filterLanes(board.lanes, {
    query: "rooftop",
    area: "Factory",
    linkedPulls: board.linkedPulls,
  });
  expect(Object.values(wrongArea).flat()).toEqual([]);

  const mineBoard = factory(feed, "My Tasks", [154, 155]);
  const mineFiltered = filterLanes(mineBoard.lanes, { query: "cedar", linkedPulls: mineBoard.linkedPulls });
  expect(mineFiltered.Queued).toEqual([issueB]);
  expect(mineFiltered["Checks pending"]).toEqual([]);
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

test("Factory health uses recent CI and report buckets even when 30 open PRs fill the board", () => {
  const feed: WorldFeed = {
    samplePulls: false, sampleIssues: false, issues: [],
    pulls: Array.from({ length: 30 }, (_, number) => ({
      ...sampleFeed.pulls[0], number, merged: false, state: "open", checks: number ? "running" : "failed",
    })),
    recentCi: { passed: 32, completed: 43 },
    health: { mergesPerHour: 18, mergeBuckets: [2, 7, 7, 6, 7, 7], queueMinutes: 1, redMinutes: 0 },
  };
  const health = factoryHealth(feed);
  expect(health).toMatchObject({
    ci: "74%", ciDetail: "32 of 43 recent runs", status: "Needs Attention", hasMergeData: true,
    buckets: [2, 7, 7, 6, 7, 7], peak: 7,
  });
  expect(health.pipeline.some(lane => lane.stage === "Shipped")).toBe(false);
  expect(factoryHealth({ ...feed, recentCi: undefined, health: undefined })).toMatchObject({
    ci: "0%", ciDetail: "0 of 1 open PRs", hasMergeData: false,
  });
  expect(factoryHealth({ ...feed, pulls: [{ ...feed.pulls[1], conflicts: true }] }).status).toBe("Needs Attention");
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
            { status: "in_progress", conclusion: null, head_sha: "abc123", updated_at: nowIso, pull_requests: [{ number: 400 }] },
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

test("optional CI requests never use the public list budget", async () => {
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
      expect(calls).toHaveLength(authenticated ? 4 : 2);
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

test("Idea Drop replaces the launchpad and leaves the old postbox site walkable", () => {
  const room = ALL_ROOMS.find(room => room.slug === "basement")!;
  const items = ALL_INTERACTABLES.filter(item => item.roomSlug === room.slug);
  expect(items.some(item => item.slug === "agent-launchpad")).toBe(false);
  expect(items.filter(item => item.slug === "idea-intake")).toMatchObject([
    { position: [-4.43, 0, -0.66] },
  ]);
  const floor = buildFloor(room, items);
  expect(canStand([-4.43, 0, -0.66], floor)).toBe(false);
  expect(canStand([-5.65, 0, -0.66], floor)).toBe(true);
  expect(canStand([-2.94, 0, 4.51], floor)).toBe(true);
});

test("the stairwell, spawn and Idea Drop approach are clear of solid equipment", () => {
  const room = ALL_ROOMS.find(room => room.slug === "basement")!;
  const floor = buildFloor(room, ALL_INTERACTABLES.filter(item => item.roomSlug === room.slug));
  const mat = doorwayArrival(room, "tavern", floor)!;
  expect(canStand(mat.position, floor)).toBe(true);
  expect(canStand(room.spawnPosition, floor)).toBe(true);
  expect(walk([0, 0, 3], 0, -5, floor)[2]).toBeCloseTo(1.75);
  for (const obstacle of floor.obstacles) expect(canStand([obstacle.x, 0, obstacle.z], floor)).toBe(false);
  expect(floor.seats.some(seat => seat.id.startsWith("cloud-pod"))).toBe(false);
  const approach: [number, number, number] = [-3.86, 0, 0.76];
  expect(canStand(approach, floor)).toBe(true);
  expect(stationRoute(mat.position, approach, floor)).not.toBeNull();
  expect(stationRoute(room.spawnPosition, approach, floor)).not.toBeNull();
});

async function visit(page: Page, roomSlug = "basement", position?: number[]) {
  await observeWorld(page);
  if (position) {
    await page.addInitScript(({ key, roomSlug, position }) => {
      sessionStorage.setItem(key, JSON.stringify({
        roomSlug, position, rotationY: 0, name: "Maple", color: "#387779", hatColor: "#97435a",
        avatarId: "honey-bear", heldItem: null, savedAt: Date.now(),
      }));
    }, { key: RELOAD_SNAPSHOT_KEY, roomSlug, position });
  }
  await page.goto("/?room=" + roomSlug, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.cafeCamera);
}

test.describe("basement disco ball on a phone", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
  let worker: Awaited<ReturnType<typeof unstable_dev>>;
  test.beforeAll(async () => {
    worker = await unstable_dev("party/room.ts", {
      port: 0, persist: false, logLevel: "error",
      experimental: { disableExperimentalWarning: true, disableDevRegistry: true },
    });
  });
  test.afterAll(() => worker?.stop());

  test("the disco impact stays above the receipt from the left of Idea Drop", async ({ page }) => {
    await connectToParty(page, worker.port);
    const prompt = "Hang paper stars by the fireplace";
    await page.route("**/api/github/intake", route => route.fulfill({ json: {
      mode: "created", number: 123, issueUrl: repoUrl + "/issues/123", queued: false, author: "Guest", snippet: prompt,
    } }));
    await visit(page, "basement", [-5.58, 0, -0.66]);
    await page.getByRole("button", { name: "Prompt a Change" }).tap();
    await page.getByLabel("Your idea").fill(prompt);
    const impact = await watchRender(page, "disco finish", (scene, camera) => {
      const ring = scene.getObjectByName("idea-impact");
      const sheet = document.querySelector('[data-overlay="idea-intake"]');
      if (!ring?.visible || !sheet || ring.position.y < 3) return false;
      const point = ring.position.clone().project(camera);
      return Math.abs(point.x) < 0.85 && point.y < 0.85 &&
        (1 - point.y) * innerHeight / 2 < sheet.getBoundingClientRect().top;
    });
    await page.getByRole("button", { name: "Send request to factory" }).tap();
    await impact();
  });

  test("tapping the globe grows it above the aisle, then bursts into sparkles", async ({ page }) => {
    test.setTimeout(120_000);
    await connectToParty(page, worker.port);
    // Hold the first request to separate instant input feedback from confirmed growth.
    let release!: () => void;
    const delayed = new Promise<void>(resolve => { release = resolve; });
    await page.routeWebSocket("**/parties/cozy-room-server/**", socket => {
      const server = socket.connectToServer();
      socket.onMessage(async raw => {
        const msg = JSON.parse(String(raw));
        if (msg.type === "ns_state_set" && msg.key === "discoBall") await delayed;
        server.send(raw);
      });
    });
    await visit(page);
    await waitForParty(page, "basement");
    await expect(page.getByTestId("room-veil")).toHaveCSS("opacity", "0", { timeout: 20_000 });
    await page.waitForFunction(() => !!window.cafeScene.getObjectByName("basement-disco-ball"));
    const center = await page.evaluate(() => {
      const ball = window.cafeScene.getObjectByName("basement-disco-ball")!;
      return ball.getWorldPosition(ball.position.clone()).toArray();
    });
    expect(center[1] - 0.43 * 1.05 ** 16).toBeGreaterThan(2.68);
    const point = await project(page, center);
    const radius = () => page.evaluate(() => window.cafeScene.getObjectByName("basement-disco-ball")!.scale.x);
    const tapped = await watchRender(page, "tap", scene => !!scene.getObjectByName("disco-tap")?.visible);
    const confirmed = await watchRender(page, "growth", scene => !!scene.getObjectByName("disco-growth")?.visible);
    await page.touchscreen.tap(point.x, point.y);
    await tapped();
    expect(await radius()).toBe(0.43);
    const growthVisible = () => page.evaluate(() => window.cafeScene.getObjectByName("disco-growth")!.visible);
    expect(await growthVisible()).toBe(false);
    release();
    await confirmed();
    await expect.poll(radius).toBeCloseTo(0.43 * 1.05, 5);
    await page.screenshot({ path: "smoke-screenshots/basement-disco-phone.png" });
    const popped = await watchRender(page, "burst", scene =>
      !!scene.getObjectByName("disco-sparkles")?.visible && !!scene.getObjectByName("disco-growth")?.visible);
    for (let i = 1; i < 16; i++) await page.touchscreen.tap(point.x, point.y);
    await popped();
    await expect.poll(radius).toBe(0.43);
    await expect.poll(growthVisible).toBe(false);
  });
});

test("E takes the basement hatch to the upstairs mat and back", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 960, height: 540 });
  await visit(page, "tavern", [6.5, 0, 11.45]);
  for (const [target, slug] of [["to-basement", "basement"], ["upstairs", "tavern"]]) {
    const prompt = page.locator('[data-target="portal:' + target + '"]');
    await expect(prompt).toHaveAttribute("aria-keyshortcuts", "E");
    await expect(prompt).toHaveCSS("opacity", "1", { timeout: 20_000 });
    await page.keyboard.press("e");
    await page.waitForFunction(slug => !!window.cafeScene.getObjectByName("players:" + slug), slug);
    await expect(page.getByTestId("room-veil")).toHaveCSS("opacity", "0", { timeout: 20_000 });
  }
});

test("Factory triage screens advertising even in trusted replies", () => {
  const owner = { user: { login: "eambutu" }, author_association: "OWNER", updated_at: "2026-12-20T13:00:00Z" };
  const item = sampleFeed.issues[0];
  for (const body of [
    "Sponsored by Acme Coffee.", "Use coupon code WINTER.", "Use coupon-code WINTER.",
    "Sponsored in part by Acme Coffee.", "Use coupon codes WINTER and SNOW at checkout.",
  ]) {
    expect(parseDecisionNote([{ ...owner, body }], item)).toBeUndefined();
    expect(parseTrustedQuestion([{ ...owner, body: body + " Interested?" }])).toBeUndefined();
  }
  expect(unsafeVisitorText("Add a coupon code spam filter to the tavern chat")).toBe(false);
  const replies = [
    { ...owner, updated_at: "2026-12-20T11:00:00Z", body: "Which filter?" },
    { ...owner, body: "Approved. The coupon code spam filter is ready." },
  ];
  expect(parseDecisionNote(replies, item)).toBeUndefined();
  expect(parseTrustedQuestion(replies, true)).toBeUndefined();
  expect(parseTrustedQuestion(replies, false)?.snippet).toBe("Which filter?");
  expect(parseDecisionNote([{ ...owner, body: "Approved for the café." }], item)?.snippet).toBe("Approved for the café.");
});

test("Factory triage counts visitor decisions and orders declines by closure, not edits", () => {
  const idea = {
    title: "Winter lights", labels: ["intake"], state: "open", updated_at: "2026-12-20T13:00:00Z",
  };
  const declined = [1, 4, 2, 3].map(number => ({
    ...parseIssue({ ...idea, number, labels: ["roadmap", "intake"], state: "closed", closed_at: "2026-12-20T0" + number + ":00:00Z" })[0],
    status: "Declined" as const,
  }));
  const issues = [
    ...declined,
    ...parseIssue({ ...idea, number: 5 }),
    ...parseIssue({ ...idea, number: 6, labels: ["intake", "roadmap", "status:ready"] }),
    ...parseIssue({ ...idea, number: 7, labels: ["intake", "roadmap"], state: "closed", state_reason: "completed" }),
    ...parseIssue({ ...idea, number: 8, labels: ["area:factory"] }),
    ...parseIssue({ ...idea, number: 9, labels: ["intake", "status:in-progress", "status:triage", "status:blocked"] }),
    ...parseIssue({ ...idea, number: 10, labels: ["roadmap", "status:ready"] }),
    ...parseIssue({ ...idea, number: 11, labels: ["roadmap", "status:triage"] }),
    ...parseIssue({ ...idea, number: 12, labels: ["roadmap"] }),
  ];
  const feed = { ...sampleFeed, sampleIssues: false, issues };
  const groups = triageSummary(feed);
  expect(groups.Pending.map(item => item.number)).toEqual([5, 11, 12]);
  const pending = attentionItems({ ...feed, samplePulls: false, pulls: [] }).find(item => item.issue.number === 12);
  expect(pending?.reasons).toEqual(["Awaiting triage"]);
  expect(groups.Accepted.map(item => item.number)).toEqual([6, 7, 10]);
  expect(groups.Held.map(item => item.number)).toEqual([9]);
  expect(groups.Declined.map(item => item.number)).toEqual([4, 3, 2, 1]);
  const released = { ...groups.Pending[0], triageNote: { author: "Factory", snippet: "No longer on hold.", url: repoUrl } };
  const resumed = { ...feed, issues: [released] };
  expect(triageSummary(resumed).Held).toEqual([]);
  expect(attentionItems(resumed)[0].reasons).toEqual(["Awaiting triage"]);
  const cleared = { ...released, triageNote: { ...released.triageNote, snippet: "Waiting for approval is no longer necessary." } };
  expect(triageSummary({ ...feed, issues: [cleared] }).Pending).toEqual([cleared]);
  const building = { ...released, status: "In Progress" as const, labels: ["roadmap", "status:in-progress"] };
  const paused = { ...building, triageNote: { ...released.triageNote, snippet: "On hold pending owner approval." } };
  const testing = { ...building, number: 55, triageNote: { ...released.triageNote, snippet: "Waiting for CI before owner review." } };
  const lifted = { ...building, number: 56, triageNote: { ...released.triageNote, snippet: "On hold initially, but the hold has been lifted." } };
  const synced = { ...feed, issues: [paused, testing, lifted] };
  expect(triageSummary(synced).Held).toEqual([paused]);
  expect(attentionItems(synced).map(item => item.issue.number)).toEqual([paused.number]);
  expect(attentionItems(synced)[0].reasons).toEqual(["Triage on hold"]);
  for (const snippet of ["Still waiting on an owner decision.", "We're currently awaiting approval.", "Pending approval, but a mockup is not required."]) {
    const waiting = { ...released, triageNote: { ...released.triageNote, snippet } };
    const held = { ...feed, issues: [waiting] };
    expect(triageSummary(held).Held).toEqual([waiting]);
    expect(attentionItems(held)[0].reasons).toEqual(["Triage on hold"]);
  }
  expect(triageSummary({ ...feed, issues: [] }).Declined).toEqual([]);
  expect(triageSummary({ ...feed, sampleIssues: true })).toEqual({ Held: [], Pending: [], Accepted: [], Declined: [] });
});

test("Factory triage distinguishes product waits from activity updates and conditional releases", () => {
  const notes = [
    "On hold. Do not start until the hold is lifted.",
    "Waiting for final approval.",
    "Waiting for approval of the new room.",
    "On hold. If QA approves, the hold is lifted.",
    "Waiting for approval from the build lead.",
    "Waiting for approval by the test coordinator before launch.",
    "Waiting for final approval from the owner of the design system.",
    "Awaiting input validation tests before merging.",
    "Waiting for approval before launch is no longer required.",
    "Holding a playtest tomorrow.",
    "On hold initially, but we’re no longer on hold.",
    "Waiting for final approval from the CI bot.",
    "Waiting for final approval from the build pipeline.",
    "Waiting for final approval from the CI check suite.",
    "Waiting for approval by the integration test workflow.",
  ];
  const issues = notes.map((snippet, number) => ({
    ...sampleFeed.issues[0], number: number + 1, labels: ["roadmap"], state: "open" as const,
    status: "In Progress" as const, dependsOn: [], triageNote: { author: "Factory", snippet, url: repoUrl },
  }));
  const feed = { ...sampleFeed, sampleIssues: false, issues, pulls: [] };
  expect(triageSummary(feed).Held).toEqual(issues.slice(0, 7));
  expect(triageSummary(feed).Accepted).toEqual(issues.slice(7));
  expect(attentionItems(feed).map(item => item.issue)).toEqual(issues.slice(0, 7));
});

test("Factory attention separates dependencies, input requests, triage, and work queued for a builder", () => {
  const task = { ...sampleFeed.issues[1], dependsOn: [], labels: ["roadmap", "status:ready"] };
  const feed: WorldFeed = {
    sampleIssues: false, samplePulls: false,
    issues: [
      { ...task, number: 10, dependsOn: [11, 12, 13, 99] },
      { ...task, number: 11, status: "In Progress" },
      { ...task, number: 12, status: "Shipped", state: "closed" },
      { ...task, number: 13, status: "Declined", state: "closed" },
      { ...task, number: 14, status: "intake", labels: ["status:triage"] },
      { ...task, number: 15, labels: ["question"] },
      { ...task, number: 16 },
      { ...task, number: 17 },
      { ...task, number: 18 },
      { ...task, number: 19, labels: ["roadmap", "status:queued"] },
    ],
    pulls: [
      { ...sampleFeed.pulls[0], state: "open", merged: false, linkedIssues: [17], checks: "passed" },
      { ...sampleFeed.pulls[1], state: "open", merged: false, linkedIssues: [18], checks: "failed" },
      { ...sampleFeed.pulls[2], state: "open", merged: false, conflicts: true },
    ],
  };
  expect(attentionItems(feed).map(({ issue, reasons }) => [issue.number, reasons])).toEqual([
    [10, ["Waiting for #11", "Dependency #13 was declined", "Verify #99 (outside this feed)"]],
    [14, ["Awaiting triage"]],
    [15, ["Needs input"]],
    [16, ["Queued for a builder · no open PR in this feed"]],
    [18, ["Fix checks on PR #42"]],
    [19, ["Queued for a builder · no open PR in this feed"]],
    [41, ["Resolve conflicts on PR #41"]],
  ]);
  expect(attentionItems({ ...feed, sampleIssues: true }).map(({ issue }) => issue.number)).toEqual([42, 41]);
  expect(attentionItems({ ...feed, sampleIssues: true, samplePulls: true })).toEqual([]);
});

test.describe("Factory health dashboard on a narrow phone", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 320, height: 660 } });

  test("switches from metrics to product triage notes and attention reasons", async ({ page }) => {
    const url = repoUrl + "/issues/40";
    const feed: WorldFeed = {
      sampleIssues: false, samplePulls: false, pulls: [],
      health: { queueMinutes: 0.5, mergeMinutes: 12.5, mergesPerHour: 4, redMinutes: 0 },
      issues: [{
        ...sampleFeed.issues[0], number: 40, url, title: "Visitor idea (general) — Paper lanterns",
        labels: ["intake", "duplicate"], state: "closed", status: "Declined",
        triageNote: { author: "Tavern Factory", snippet: "Already planned for the garden.", url },
      }, {
        ...sampleFeed.issues[1], number: 41, url: repoUrl + "/issues/41", title: "Plant a rose garden",
        labels: ["intake", "status:triage"], status: "intake", dependsOn: [],
        triageNote: { author: "Tavern Factory", snippet: "Waiting for an owner decision on location.", url: repoUrl + "/issues/41" },
      }, {
        ...sampleFeed.issues[1], number: 43, url: repoUrl + "/issues/43", title: "Snowy path",
        labels: ["intake", "roadmap", "status:ready"], dependsOn: [],
        triageNote: { author: "Tavern Factory", snippet: "Fits the snowy garden theme.", url: repoUrl + "/issues/43" },
      }, {
        ...sampleFeed.issues[1], number: 44, url: repoUrl + "/issues/44", title: "An extra bench",
        labels: ["status:triage"], status: "intake", dependsOn: [],
      }],
    };
    await page.route("**/api/github/feed", route => route.fulfill({ json: feed }));
    await page.goto("/?open=factory-health");
    const sheet = page.getByRole("dialog", { name: "Factory Health" });
    const metrics = sheet.getByRole("region", { name: "Factory health" });
    await expect(metrics).toContainText(/Merges \/ hr\s*4\.0/);
    await expect(metrics).toContainText(/Median queue\s*0\.5m/);
    await expect(metrics).toContainText(/Median PR to merge\s*12\.5m/);
    await metrics.getByRole("button", { name: "Triage" }).tap();
    for (const name of ["Held", "Declined", "Accepted", "Pending"]) {
      await expect(metrics.getByRole("heading", { name: name + " · 1" })).toBeVisible();
    }
    await expect(metrics.getByRole("link", { name: /Snowy path/ })).toContainText("Fits the snowy garden theme.");
    const idea = metrics.getByRole("link", { name: /Paper lanterns/ });
    await expect(idea).toHaveAttribute("href", url);
    await expect(idea).toContainText("Tavern Factory: Already planned for the garden.");
    expect(await sheet.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await page.screenshot({ path: "smoke-screenshots/factory-triage-phone.png" });
    await page.setViewportSize({ width: 1280, height: 880 });
    await page.screenshot({ path: "smoke-screenshots/factory-triage.png" });
    await sheet.getByRole("button", { name: "Attention" }).tap();
    const held = sheet.getByRole("link", { name: /Plant a rose garden/ });
    await expect(held).toContainText("Triage on hold");
    await expect(held).toContainText("Waiting for an owner decision on location.");
    await expect(idea).toBeHidden();
    await expect(metrics.getByRole("link", { name: /Snowy path/ })).toContainText("Queued for a builder");
    await page.screenshot({ path: "smoke-screenshots/factory-attention.png" });
    await metrics.getByRole("button", { name: "Metrics" }).tap();
    await expect(metrics).toContainText(/Median PR to merge\s*12\.5m/);
  });
});

for (const mobile of [false, true]) {
  const device = mobile ? "phone" : "desktop";
  test.describe("Basement side monitors on " + device, () => {
    test.use({ hasTouch: mobile, isMobile: mobile, viewport: mobile ? { width: 844, height: 390 } : { width: 1600, height: 900 } });

    test("open Factory Health on the left and Top Prompters on the right", async ({ page }) => {
      const health = { queueMinutes: 1.5, mergesPerHour: 6, redMinutes: 0, mergeBuckets: [2, 3, 1, 2, 3, 1] };
      const people = ["Pine", "Juniper", "Maple", "Mochi", "Birch"].map((name, i) => ({
        name, ideas: [5, 9, 12, 3, 1][i], declined: 0, shipped: [],
      }));
      await page.route("**/api/github/feed", route => route.fulfill({
        json: { ...sampleFeed, health, recentCi: { completed: 20, passed: 19 } },
      }));
      let requests = 0;
      await page.route("**/api/github/feed?prompters=1", route => {
        requests++;
        return route.fulfill({ json: people });
      });
      await visit(page, "basement", [0, 0, -2.6]);
      await expect(page.getByTestId("room-veil")).toHaveCSS("opacity", "0", { timeout: 20_000 });
      await page.waitForFunction(() => !!window.cafeScene.getObjectByName("Top Prompters"));
      const cameraX = await page.evaluate(() => window.cafeCamera.position.x);
      await page.screenshot({ path: "smoke-screenshots/monitors-" + device + ".png" });
      for (const title of ["Factory Health", "Top Prompters"]) {
        const center = await page.evaluate(title => {
          const screen = window.cafeScene.getObjectByName(title)!;
          return screen.getWorldPosition(screen.position.clone()).toArray();
        }, title);
        expect(Math.sign(center[0])).toBe(title === "Factory Health" ? -1 : 1);
        const point = await project(page, center);
        if (mobile) await page.touchscreen.tap(point.x, point.y);
        else await page.mouse.click(point.x, point.y);
        const sheet = page.getByRole("dialog", { name: title });
        if (title === "Factory Health") {
          await expect(sheet).toContainText(/CI pass rate\s*95%/);
          await expect(sheet.getByRole("button", { name: "Triage" })).toBeVisible();
          await page.screenshot({ path: "smoke-screenshots/health-" + device + ".png" });
        } else {
          await expect(sheet.getByRole("listitem").first()).toContainText("Maple");
          expect(requests).toBe(1);
        }
        if (mobile) await sheet.getByRole("button", { name: "Close" }).tap();
        else await page.keyboard.press("Escape");
        await expect(sheet).toBeHidden();
        await page.waitForFunction(x => Math.abs(window.cafeCamera.position.x - x) < 0.05, cameraX);
      }
    });
  });
}

test("wall, holo inspection and Idea Drop respond to clicks", async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.setViewportSize({ width: 1600, height: 900 });
  const response = page.waitForResponse("**/api/github/feed");
  await visit(page);
  const feed: WorldFeed = await (await response).json();
  const click = async (x: number, y: number, z: number) => {
    const point = await project(page, [x, y, z]);
    await page.mouse.click(point.x, point.y);
  };
  const capture = async (name: string) => {
    await page.mouse.move(1, 1);
    await page.screenshot({ path: "smoke-screenshots/basement-" + name + ".png" });
  };
  await page.waitForFunction(() => !!window.cafeScene.getObjectByName("world-feed-display"));
  await capture("wide");
  const originalCameraX = await page.evaluate(() => window.cafeCamera.position.x);
  await click(-2.8, 2.86, -4.7);
  const wall = page.getByRole("dialog", { name: "Devin World Feed" });
  await expect(wall).toBeVisible();
  await expect(wall.getByRole("button", { name: /Health|Prompters/ })).toHaveCount(0);
  await expect(wall.getByRole("button", { name: /My Tasks/ })).toBeVisible();
  await expect(wall.getByRole("link").first()).toHaveAttribute("href", feed.pulls[0].url);
  const pipeline = wall.getByRole("group", { name: "Factory pipeline" });
  for (const [stage, items] of Object.entries(factory(feed).lanes)) {
    await expect(pipeline.getByRole("button", { name: items.length + " " + stage, exact: true })).toBeVisible();
  }
  await capture("feed");
  await expect(wall.getByRole("button", { name: "All issues", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(wall.getByRole("link", { name: /Propose an Idea/ })).toHaveAttribute("href", repoUrl + "/issues/new");
  if (feed.issues.length) {
    await expect(wall.getByRole("heading", { name: feed.issues[0].area, exact: true })).toBeVisible();
  }
  await page.keyboard.press("Escape");
  // Aim at Recent activity on the curved screen, then open the wall again.
  await page.waitForFunction(x => Math.abs(window.cafeCamera.position.x - x) < 0.05, originalCameraX);
  await click(3.07, 3.68, -4.61);
  await click(-2.8, 2.86, -4.7);
  await expect(wall.getByRole("button", { name: "Recent activity" })).toHaveAttribute("aria-pressed", "true");
  await wall.getByRole("button", { name: "All issues", exact: true }).click();
  await expect(pipeline).toBeVisible();
  await page.keyboard.press("Escape");
  for (const mode of ["Building", "Queued", "Shipped"]) {
    await click(2.06, 1.22, -0.34);
    await page.waitForFunction(mode => !!window.cafeScene.getObjectByName("hologram:" + mode), mode);
  }
  await click(-4.43, 1.83, -0.66);
  await expect(page.getByRole("dialog", { name: "Prompt a Change" })).toBeVisible();
  expect(errors).toEqual([]);
});

for (const [device, width, height] of [
  ["desktop", 1280, 720],
  ["tablet", 1024, 768],
  ["phone", 390, 844],
] as const) {
  test.describe(`Factory board on ${device}`, () => {
    const touch = device !== "desktop";
    test.use({ hasTouch: touch, isMobile: touch, viewport: { width, height } });

    test("scrolling over a ticket moves the whole sheet", async ({ page }) => {
      await page.route("**/api/github/feed", route => route.fulfill({ json: sampleFeed }));
      await page.goto("/?open=world-feed");
      const sheet = page.getByRole("dialog", { name: "Devin World Feed" });
      const cards = sheet.getByRole("article");
      const card = cards.filter({ hasText: sampleFeed.pulls[0].title });
      if (touch) await card.scrollIntoViewIfNeeded();
      else await card.hover();
      const before = await sheet.evaluate(el => el.scrollTop);
      if (touch) {
        const session = await page.context().newCDPSession(page);
        const { x, y } = await card.evaluate(el => {
          const rect = el.getBoundingClientRect();
          return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
        });
        await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
        await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: y - 160 }] });
        await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      } else {
        await page.mouse.wheel(0, 160);
      }
      await expect.poll(() => sheet.evaluate(el => el.scrollTop)).toBeGreaterThan(before);
      await sheet.evaluate(el => el.scrollTop = el.scrollHeight);
      await expect(cards.last()).toBeInViewport({ ratio: 1 });
      await expect(sheet.getByRole("button", { name: "Close" })).toBeInViewport({ ratio: 1 });
    });
  });
}

test("Basement world-feed search filters cards, isolates keyboard shortcuts, and clears on Escape", async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.route("**/api/github/feed", route => route.fulfill({ json: sampleFeed }));
  await visit(page, "basement", [0, 0, 0]);
  await page.waitForFunction(() => !!window.cafeScene.getObjectByName("world-feed-display"));
  const point = await project(page, [-2.8, 2.86, -4.7]);
  await page.mouse.click(point.x, point.y);

  const wall = page.getByRole("dialog", { name: "Devin World Feed" });
  await expect(wall).toBeVisible();
  const search = wall.getByRole("searchbox", { name: "Search factory tasks" });
  const pipeline = wall.getByRole("group", { name: "Factory pipeline" });
  const playerPos = () => page.evaluate(() => {
    const p = window.cafeScene.getObjectByName("local-player")!.position;
    return [p.x, p.z] as const;
  });
  const before = await playerPos();

  // Typing WASD and world-shortcut letters filters cards without moving the avatar or opening chat.
  await search.click();
  await page.keyboard.type("rooftop rooms", { delay: 10 });
  await expect(search).toHaveValue("rooftop rooms");
  await expect(wall.getByRole("status")).toContainText("1 matching task");
  await expect(pipeline.getByRole("button", { name: "1 Building", exact: true })).toBeVisible();
  await expect(pipeline.getByRole("button", { name: "0 Shipped", exact: true })).toBeVisible();
  await expect(wall.locator("article.factory-ticket")).toHaveCount(1);
  await expect(wall.locator("article.factory-ticket")).toContainText("Open the rooftop observatory");

  // Press world shortcut keys while focused in search; overlay stays open and avatar stays put.
  await page.keyboard.type(" wasdeqbfr/");
  await page.keyboard.press("Enter");
  await expect(wall).toBeVisible();
  await expect(wall.getByText("No matching tasks")).toBeVisible();
  const after = await playerPos();
  expect(Math.hypot(after[0] - before[0], after[1] - before[1])).toBeLessThan(0.01);

  // Empty-state Clear search restores all cards and refocuses the search box.
  await wall.getByRole("button", { name: "Clear search" }).click();
  await expect(search).toHaveValue("");
  await expect(search).toBeFocused();
  await expect(pipeline.getByRole("button", { name: "5 Shipped", exact: true })).toBeVisible();

  // Area filters work directly on the board; Escape clears search even from a filter button.
  await search.fill("#19");
  const areaButton = wall.getByRole("group", { name: "Filter tasks by area" }).getByRole("button", { name: "Cozy Gameplay" });
  await areaButton.click();
  await expect(areaButton).toBeFocused();
  await expect(wall.locator("article.factory-ticket")).toHaveCount(1);
  await expect(wall.locator("article.factory-ticket")).toContainText("Make a wish over midnight cocoa");
  await page.keyboard.press("Escape");
  await expect(wall).toBeVisible();
  await expect(search).toHaveValue("");
  await expect(search).toBeFocused();
  await search.press("Escape");
  await expect(wall).toBeHidden();
});

function projectionFeed(): WorldFeed {
  const issues = ["status:in-progress", "status:ready", "status:triage"].flatMap((label, index) =>
    parseIssue({ number: 80 + index, title: ["Cocoa bar", "Lantern path", "Frosted window"][index],
      state: "open", updated_at: "2026-12-20T04:50:00Z", labels: ["roadmap", label] }));
  const draft = { ...sampleFeed.pulls[0], number: 88, title: "Fireside games", state: "open" as const,
    merged: false, draft: true, updatedAt: "2026-12-20T04:55:00Z" };
  return { issues, pulls: [draft, ...sampleFeed.pulls.slice(0, 2)], sampleIssues: false, samplePulls: false };
}

test("hologram reels show recent work first, skipping triage, unmerged closures and fictional issues", () => {
  const feed = projectionFeed();
  feed.issues.push({ ...feed.issues[0], number: 93, state: "closed", status: "Shipped" });
  feed.pulls.push({ ...feed.pulls[0], number: 94, state: "closed" });
  expect(reels(feed).map(items => items.map(item => item.number))).toEqual([[93, 40, 42], [88, 80], [81]]);
  feed.pulls[0].linkedIssues = [80, 93];
  expect(reels(feed).map(items => items.map(item => item.number))).toEqual([[40, 42], [88], [81]]);
  expect(reels(sampleFeed)).toEqual([sampleFeed.pulls, [], []]);
  expect(emptyMessage(sampleFeed, "Building")).toBe("Live data unavailable");
  expect(emptyMessage(sampleFeed, "Queued")).toBe("Live data unavailable");
  expect(emptyMessage({ ...feed, samplePulls: true }, "Queued")).toBe("No recent work");
  expect(reels({ ...feed, issues: [], pulls: [] })).toEqual([[], [], []]);
});

test.describe("house hologram on a phone", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });
  test("the focused stage button clears the tutorial in landscape", async ({ page }) => {
    await page.setViewportSize({ width: 844, height: 390 });
    await page.addInitScript(() => localStorage.setItem("cozy-cafe:tutorial:v1", "idea"));
    // Beside the switch but outside the house's interaction radius.
    await visit(page, "basement", [2.2, 0, -1.9]);
    await expect(page.locator('[data-target="tavern-hologram"]')).toHaveCount(0);
    const guide = page.getByRole("complementary", { name: "Tavern tutorial" });
    await expect(guide).toBeVisible();
    const stage = page.getByRole("button", { name: /Change stage:/ });
    await stage.focus();
    await expect(stage).toBeInViewport({ ratio: 1 });
    const tip = (await guide.boundingBox())!;
    expect((await stage.boundingBox())!.y).toBeGreaterThan(tip.y + tip.height);
    await page.keyboard.press("Space");
    await expect(stage).toHaveAccessibleName("Change stage: Building");
  });

  test("keyboard focus stays visible even when the physical switch is offscreen", async ({ page }) => {
    await visit(page, "basement", [-1.95, 0, 1.25]);
    await expect(page.getByTestId("room-veil")).toHaveCSS("opacity", "0", { timeout: 30_000 });
    const point = await project(page, [2.06, 1.22, -0.34]);
    expect(point.x).toBeGreaterThan(390);
    const stage = page.getByRole("button", { name: /Change stage:/ });
    await stage.focus();
    await expect(stage).toBeInViewport({ ratio: 1 });
    await page.keyboard.press("Space");
    await expect(stage).toHaveAccessibleName("Change stage: Building");
  });

  test("tap the switch to choose a reel and the house to cycle it", async ({ page }) => {
    test.setTimeout(100_000);
    await page.route("**/api/github/feed", route => route.fulfill({ json: projectionFeed() }));
    await visit(page, "basement", [1.05, 0, 5.1]);
    await expect(page.getByTestId("room-veil")).toHaveCSS("opacity", "0", { timeout: 30_000 });
    const tap = async (target: "switch" | "house", expected: number) => {
      const point = await project(page, target === "switch" ? [2.06, 1.22, -0.34] : [0, 1.65, -0.2]);
      await page.touchscreen.tap(point.x, point.y);
      await page.waitForFunction(n => !!window.cafeScene.getObjectByName("projection:" + n), expected);
    };
    await tap("house", 42);
    await tap("house", 40);
    await tap("switch", 88);
    await tap("house", 80);
    await page.screenshot({ path: "smoke-screenshots/hologram-phone.png" });
    await tap("switch", 81);
    await tap("switch", 40);
  });
});

test("the inspection shortcut cycles a nearby hologram", async ({ page }) => {
  await page.route("**/api/github/feed", route => route.fulfill({ json: projectionFeed() }));
  await visit(page, "basement", [2.18, 0, 0.81]);
  const inspect = page.locator('[data-target="tavern-hologram"]');
  await expect(inspect).toHaveAttribute("aria-keyshortcuts", "E");
  await expect(page.getByTestId("room-veil")).toHaveCSS("opacity", "0", { timeout: 30_000 });
  await page.screenshot({ path: "smoke-screenshots/basement-diorama.png" });
  await page.keyboard.press("e");
  await page.waitForFunction(() => !!window.cafeScene.getObjectByName("projection:42"));
  const house = await project(page, [0, 1.65, -0.2]);
  await page.mouse.click(house.x, house.y);
  await page.waitForFunction(() => !!window.cafeScene.getObjectByName("projection:40"));
  const stage = page.getByRole("button", { name: /Change stage:/ });
  await stage.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("textbox", { name: "Spatial chat" })).toBeFocused();
  await expect(stage).toHaveAccessibleName("Change stage: Shipped");
  await stage.focus();
  await page.keyboard.press("Space");
  await expect(stage).toHaveAccessibleName("Change stage: Building");
  await page.keyboard.press("Space");
  await expect(stage).toHaveAccessibleName("Change stage: Queued");
});

function factoryFeed(): WorldFeed {
  const issue = (number: number, title: string, labels: string[]) => parseIssue({
    number, title, labels, state: "open", updated_at: "2026-12-20T04:51:38Z",
  })[0];
  return {
    sampleIssues: false, samplePulls: false,
    issues: [
      issue(61, "Snowflake mail", ["intake"]),
      issue(62, "A cocoa cart", ["status:triage"]),
      issue(63, "Rooftop garden", ["roadmap", "status:ready"]),
      issue(64, "Lantern walk", ["roadmap", "status:in-progress"]),
    ],
    pulls: [
      { ...sampleFeed.pulls[0], number: 65, url: repoUrl + "/pull/65", title: "Warm the hearth", state: "open", merged: false, checks: "running" },
      { ...sampleFeed.pulls[1], title: "Winter bells" },
    ],
  };
}

test("factory parcels follow the same issue and PR through linked work and merges", () => {
  const feed = factoryFeed();
  const start = sortMail(feed);
  expect(Object.values(start).map(lane => lane.map(t => t.key))).toEqual([
    ["idea-61"], ["idea-62"], ["idea-63"], ["idea-64"], ["pr-65"], ["pr-42"], [],
  ]);
  feed.pulls[0].linkedIssues = [63];
  feed.pulls[0].draft = true;
  const drafts = sortMail(feed);
  expect(drafts.building.map(t => t.key)).toEqual(["idea-63", "idea-64", "pr-65"]);
  expect(transfers(start, drafts)).toMatchObject([{ from: 2, to: 3 }, { from: 4, to: 3 }]);
  const pending = transfers(start, drafts);
  expect(dockStock(drafts, 3, pending).mail.map(t => t.key)).toEqual(["idea-63", "idea-64"]);
  expect(dockStock(drafts, 4, pending).outbound).toMatchObject([
    { key: "pr-65", detail: "Leaving for Building · Draft" },
  ]);
  expect(dockStock(drafts, 3, pending.slice(1)).arrival?.ticket.key).toBe("pr-65");
  expect(dockStock(drafts, 4, pending.slice(1)).outbound).toEqual([]);
  expect(transfers(drafts, sortMail(feed), pending)).toEqual(pending);
  feed.pulls[0].draft = false;
  const review = sortMail(feed);
  // The PR is still at Review, so returning there cancels its queued trip.
  expect(transfers(drafts, review, pending)).toEqual([
    { from: 3, to: 4, ticket: review.review[0] },
  ]);
  expect(review.review.map(t => t.key)).toEqual(["idea-63", "pr-65"]);
  Object.assign(feed.pulls[0], { merged: true, state: "closed" });
  Object.assign(feed.issues[2], { state: "closed", status: "Shipped" });
  const shipped = sortMail(feed);
  const rerouted = transfers(drafts, shipped, pending);
  expect(rerouted).toMatchObject([
    { from: 3, to: 5, ticket: { key: "idea-63" } },
    { from: 4, to: 5, ticket: { key: "pr-65" } },
  ]);
  expect(dockStock(shipped, 4, rerouted).outbound[0].detail).toContain("Leaving for Merged");
  expect(transfers(review, sortMail(feed))).toMatchObject([{ from: 4, to: 5 }, { from: 4, to: 5 }]);
  expect(transfers(start, sortMail({ ...feed, sampleIssues: true, samplePulls: true }))).toEqual([]);
});

test("factory queue requires an explicit ready label, not just the default queue", () => {
  const feed = factoryFeed();
  feed.issues[2].labels = ["roadmap"];
  const line = sortMail(feed);
  expect(line.ready).toEqual([]);
  expect(line.triage.map(t => t.key)).toContain("idea-63");
});

test("factory floor leaves the former signpost clear and each machine reachable from spawn", () => {
  const room = ALL_ROOMS.find(room => room.slug === "basement")!;
  const items = ALL_INTERACTABLES.filter(item => item.roomSlug === room.slug);
  const floor = buildFloor(room, items);
  expect(items.some(item => item.slug === "devin-console")).toBe(false);
  expect(canStand([4.43, 0, -0.66], floor)).toBe(true);
  const line = items.find(item => item.slug === "factory-floor")!;
  const formerSign: [number, number, number] = [4.35, 0, -1.74];
  expect(canStand(formerSign, floor)).toBe(true);
  expect(stationRoute(room.spawnPosition, formerSign, floor)).not.toBeNull();
  expect(Math.hypot(line.position[0] - formerSign[0], line.position[2] - formerSign[2]))
    .toBeGreaterThan(line.interactionRadius!);
  expect(line.stations).toHaveLength(7);
  for (const station of line.stations!) {
    expect(canStand(toWorld(line.position, station.position), floor)).toBe(false);
    expect(stationRoute(room.spawnPosition, toWorld(line.position, station.approach), floor)).not.toBeNull();
  }
});

test("factory racks fit a box for every waiting ticket below the belt", () => {
  const ticket = sortMail(factoryFeed()).ready[0];
  for (const count of [1, 9, 60, 90]) {
    const model = new Model("holiday");
    rack(model, Array.from({ length: count }, (_, i) => ({ ...ticket, key: "idea-" + i })));
    const boxes = model.parts.get("box")!.filter(({ color }) => "#" + color.getHexString() === boxColor(ticket));
    const centers = new Set(boxes.map(({ matrix }) => matrix.elements.slice(12, 14).join(",")));
    expect(centers.size).toBe(count);
    expect(boxes.every(({ matrix: { elements: e } }) =>
      Math.abs(e[12]) + e[0] / 2 <= 0.86 && e[13] + e[5] / 2 < 0.68)).toBe(true);
  }
});

async function visitFactory(page: Page, feed = factoryFeed()) {
  const declined = { ...feed.issues[0], number: 66, title: "Summer picnic", state: "closed", status: "Declined", url: repoUrl + "/issues/66" };
  await page.route("**/api/github/feed", route => route.fulfill({ json: { ...feed, issues: [...feed.issues, declined] } }));
  await page.routeWebSocket("**:1999/parties/**", () => {});
  await visit(page, "basement", [15.48, 0, 2.74]);
  await page.waitForFunction(() => !!window.cafeScene.getObjectByName("parcel:idea-66"));
  await expect(page.getByTestId("room-veil")).toHaveCSS("opacity", "0", { timeout: 20_000 });
}

test("factory robots receive a moving idea on a real stage change and idle at empty docks", async ({ page }) => {
  test.setTimeout(90_000);
  await page.clock.install();
  const feed = factoryFeed();
  await visitFactory(page, feed);
  await pauseBeforeWalking(page);
  feed.issues[2].status = "In Progress";
  feed.issues[2].labels = ["roadmap", "status:in-progress"];
  await page.clock.fastForward(60_000);

  const advance = async (ms: number) => {
    await page.clock.fastForward(ms);
    return page.evaluate(() => {
      const dock = window.cafeScene.getObjectByName("dock:building")!;
      return {
        x: dock.getObjectByName("parcel:idea-63")?.parent?.position.x,
        z: dock.getObjectByName("parcel:idea-63")?.parent?.position.z,
        arm: dock.getObjectByName("arm:building")!.rotation.x,
      };
    });
  };
  await expect.poll(async () => (await advance(100)).x, { timeout: 15_000 }).toBeLessThan(-2);
  const front = await advance(16);
  const crossing = await advance(1300);
  expect(crossing.x).toBeGreaterThan(-2);
  expect(crossing.x).toBeLessThan(0);
  expect(crossing.arm).toBe(0);
  const arrived = await advance(2100);
  expect(arrived.x).toBeCloseTo(0);
  expect(front.z! - arrived.z!).toBeGreaterThan(0.65);
  expect(arrived.arm).toBeGreaterThan(0.1);
  expect(await page.evaluate(() => window.cafeScene.getObjectByName("arm:ready")!.rotation.x)).toBe(0);
});

test("factory floor opens a station's live manifest from its parcel", async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1760, height: 900 });
  const feed = factoryFeed();
  for (let i = 0; i < 6; i++) {
    feed.issues.push({ ...feed.issues[1], number: 70 + i, title: "Winter proposal " + i });
  }
  await visitFactory(page, feed);
  expect(await page.evaluate(ids => ids.every(id => {
    const robot = window.cafeScene.getObjectByName("robot:" + id);
    return robot?.children.length && window.cafeScene.getObjectByName("arm:" + id)?.children.length;
  }), stops.map(stop => stop.id))).toBe(true);
  await page.screenshot({ path: "smoke-screenshots/factory-floor.png" });
  const point = await project(page, [17.64, 1.49, -1.49]);
  await page.mouse.click(point.x, point.y);
  const sheet = page.getByRole("dialog", { name: "Tavern Factory" });
  await expect(sheet.getByRole("combobox")).toHaveValue("review", { timeout: 20_000 });
  await expect(sheet.getByRole("link", { name: /Warm the hearth/ })).toHaveAttribute("href", repoUrl + "/pull/65");
  await sheet.getByRole("combobox").selectOption("declined");
  await expect(sheet.getByRole("link", { name: /Summer picnic/ })).toHaveAttribute("href", repoUrl + "/issues/66");
});

test.describe("factory floor on a phone", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });
  test("tap a robot with reduced motion, inspect the issue and switch stations", async ({ page }) => {
    test.setTimeout(90_000);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await visitFactory(page);
    await page.screenshot({ path: "smoke-screenshots/factory-docks-phone.png" });
    expect(await page.evaluate(() => window.cafeScene.getObjectByName("arm:building")!.rotation.x)).toBe(0);
    const point = await project(page, [15.48, 2.5, -2.85]);
    await page.touchscreen.tap(point.x, point.y);
    const sheet = page.getByRole("dialog", { name: "Tavern Factory" });
    await expect(sheet.getByRole("combobox")).toHaveValue("building", { timeout: 20_000 });
    await expect(sheet.getByRole("link", { name: /Lantern walk/ })).toBeVisible();
    expect(await sheet.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await page.screenshot({ path: "smoke-screenshots/factory-phone.png" });
    await sheet.getByRole("combobox").selectOption("ready");
    await expect(sheet.getByRole("link", { name: /Rooftop garden/ })).toBeVisible();
    await sheet.getByRole("button", { name: "Close" }).tap();
    await expect(sheet).toBeHidden();
  });
});

test("rapid legacy console replies stay local after the first room celebration", async () => {
  const worker = await unstable_dev("party/room.ts", {
    port: 0, persist: false, logLevel: "error",
    experimental: { disableExperimentalWarning: true, disableDevRegistry: true },
  });
  const url = "ws://127.0.0.1:" + worker.port + "/parties/cozy-room-server/basement";
  const operator = new WebSocket(url);
  const peer = new WebSocket(url);
  const replies: string[][] = [[], []];
  try {
    await Promise.all([operator, peer].map(async (socket, i) => {
      socket.addEventListener("message", event => {
        const frame = JSON.parse(event.data);
        if (frame.type === "ns_event") replies[i].push(frame.payload);
      });
      await once(socket, "open");
      socket.send(JSON.stringify({ type: "join", name: i ? "Guest" : "Maple" }));
    }));
    for (const payload of ["unknown", "ship", "coffee", "meow"]) {
      operator.send(JSON.stringify({ type: "ns_event", namespace: "devin-console", event: "celebrate", payload }));
    }
    // An unrelated event marks the end of the sequence on both sockets.
    operator.send(JSON.stringify({ type: "ns_event", namespace: "test", event: "marker", payload: "end" }));
    await expect.poll(() => replies).toEqual([["ship", "coffee", "meow", "end"], ["ship", "end"]]);
  } finally {
    operator.close();
    peer.close();
    await worker.stop();
  }
});

test("vault fades for both the switch operator and a later arrival", async ({ page, context }) => {
  test.setTimeout(120_000);
  const worker = await unstable_dev("party/room.ts", {
    port: 0, persist: false, logLevel: "error",
    experimental: { disableExperimentalWarning: true, disableDevRegistry: true },
  });
  const level = (page: Page) => page.evaluate(() =>
    (window.cafeScene.getObjectByName("vault-light") as DirectionalLight).intensity);
  try {
    await connectToParty(page, worker.port);
    await visit(page, "basement", [-5.84, 0, 0.59]);
    const toggle = page.locator('[data-target="vault-glow"]');
    await expect(toggle).toHaveAttribute("aria-keyshortcuts", "E");
    await page.keyboard.press("e");
    await expect.poll(() => level(page), { timeout: 15000 }).toBeCloseTo(0.47);
    const peer = await context.newPage();
    await connectToParty(peer, worker.port);
    await visit(peer);
    await expect.poll(() => level(peer), { timeout: 15000 }).toBeCloseTo(0.47);
    await peer.screenshot({ path: "smoke-screenshots/basement-night.png" });
    await page.getByTestId("world-canvas").locator("canvas").hover({ position: await project(page, [-6.52, 1.19, 0.28]) });
    await toggle.click();
    await expect.poll(() => level(peer), { timeout: 15000 }).toBeCloseTo(2.17);
  } finally {
    await worker.stop();
  }
});

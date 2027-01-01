import { expect, test, type Locator } from "@playwright/test";
import { addCheckHistory, addPullPrompters, addStageChanges, parseIssue, parsePrompters, parsePull } from "../src/app/api/github/feed/parse";
import { wallActivity } from "../src/content/interactables/world-feed/activity";
import { contributorName, contributors, factory, filterLanes, matchesMissingIssue, matchesSearch, recentActivity, searchTokens } from "../src/content/interactables/world-feed/factory";
import {
  feedTabs, getFeedTab, initialContributorSelection, networkMatches,
  parseReceiptIssue, resolveVisibleTab, searchStatusText, selectFeedTab, subscribeFeedTab,
} from "../src/content/interactables/world-feed/feedView";
import { parseBookmarkSnapshots } from "../src/sdk/useBookmarkedIssues";
import { repoUrl, sampleFeed, type WorldFeed } from "../src/sdk/worldFeed";
import { visit } from "./basement-helpers";
import { pauseBeforeWalking, project } from "./world";
import { confirmGitHubPost } from "./github-write";

const garden = { ...sampleFeed.issues[0], title: "Garden lanterns", area: "Rooms" as const,
  number: 101, author: "Ivy", status: "Queued" as const, dependsOn: [], updatedAt: "2026-12-20T12:00:00Z" };
const contributorFeed: WorldFeed = {
  sampleIssues: false, samplePulls: false,
  issues: [
    { ...garden, author: "Maple", requester: "Pine · tavern · GitHub Ivy · abcdef00" },
    { ...garden, number: 102, author: "maple", requester: "Pine · basement · abcdef02", title: "Winter lanterns", updatedAt: "2026-12-21T12:00:00Z" },
    { ...garden, number: 103, title: "Warm the cider", area: "Social", requester: "Guest · tavern · abcdef01" },
  ],
  pulls: [
    { ...sampleFeed.pulls[0], title: "Light the garden", number: 201, linkedIssues: [101],
      merged: false, state: "open", author: "Cedar", updatedAt: "2026-12-22T12:00:00Z" },
  ],
};

test("feedView helpers resolve receipt sections, shortcut tabs, network matches, and search status", () => {
  expect(parseReceiptIssue("#42")).toBe(42);
  expect(parseReceiptIssue("#0")).toBe(0);
  expect(parseReceiptIssue("#-5")).toBe(0);
  expect(parseReceiptIssue("#1.5")).toBe(0);
  expect(parseReceiptIssue("mine")).toBe(0);
  expect(parseReceiptIssue(undefined)).toBe(0);

  expect(initialContributorSelection("mine", 0)).toEqual({ value: "mine", label: "" });
  expect(initialContributorSelection("my-tasks", 0)).toEqual({ value: "mine", label: "" });
  expect(initialContributorSelection("#77", 77)).toEqual({ value: "mine", label: "" });
  expect(initialContributorSelection(undefined, 0)).toEqual({ value: "all", label: "" });

  expect(resolveVisibleTab(feedTabs[2], true)).toBe(feedTabs[0]);
  expect(resolveVisibleTab(feedTabs[1], true)).toBe(feedTabs[1]);
  expect(resolveVisibleTab(feedTabs[2], false)).toBe(feedTabs[2]);

  const initialTab = getFeedTab();
  const seen: string[] = [];
  const unsubscribe = subscribeFeedTab(() => seen.push(getFeedTab()));
  try {
    selectFeedTab(feedTabs[1]);
    expect(getFeedTab()).toBe(feedTabs[1]);
    expect(seen).toEqual([feedTabs[1]]);
  } finally {
    unsubscribe();
    selectFeedTab(initialTab);
  }

  const network = {
    updatedAt: "2026-12-24T00:00:00Z",
    nodes: [
      { id: "issue-10", kind: "issue" as const, number: 10, title: "A", stage: "Queued", area: "Factory", author: "github:maple", human: "name:maple", updatedAt: "2026-12-24T00:00:00Z", url: "" },
      { id: "issue-11", kind: "issue" as const, number: 11, title: "B", stage: "Building", area: "Rooms", author: "github:pine", human: "name:pine", updatedAt: "2026-12-24T00:00:00Z", url: "" },
      { id: "pr-20", kind: "pr" as const, number: 20, title: "C", stage: "Open PR", area: "Factory", author: "github:cedar", human: "name:cedar", updatedAt: "2026-12-24T00:00:00Z", url: "" },
    ],
    edges: [],
  };
  expect([...networkMatches(network, { contributor: "all", mine: false, saved: [11] })]).toEqual([]);
  expect([...networkMatches(network, { contributor: "mine", mine: true, githubLogin: "Maple", saved: [11] })]).toEqual([10, 11]);
  expect([...networkMatches(network, { contributor: "name:cedar", mine: false, person: "name:cedar", saved: [] })]).toEqual([20]);

  expect(searchStatusText({ hasQuery: false, totalVisible: 5, totalAcrossStages: 5 })).toBe("");
  expect(searchStatusText({ hasQuery: true, totalVisible: 1, totalAcrossStages: 1 })).toBe("1 matching task");
  expect(searchStatusText({ hasQuery: true, totalVisible: 3, totalAcrossStages: 3 })).toBe("3 matching tasks");
  expect(searchStatusText({ hasQuery: true, focus: "Queued", totalVisible: 2, totalAcrossStages: 5 })).toBe("2 in Queued · 5 total");
  expect(searchStatusText({ hasQuery: true, focus: "Queued", totalVisible: 2, totalAcrossStages: 2 })).toBe("2 matching tasks");
});

test("contributors enumerate prompters instead of linked PR GitHub authors without changing Mine", () => {
  expect(contributors(contributorFeed)).toEqual([
    ["name:ivy", "Ivy"], ["name:pine", "Pine"],
  ]);
  expect(contributors(contributorFeed, undefined, [
    { name: "Foris", ideas: 4, declined: 0, shipped: [] },
    { name: "pine", ideas: 2, declined: 0, shipped: [] },
  ])).toEqual([
    ["name:foris", "Foris"], ["name:ivy", "Ivy"], ["name:pine", "pine"],
  ]);
  const standalonePull = { ...contributorFeed.pulls[0], number: 202, linkedIssues: [], author: "Cedar" };
  expect(contributors({ ...contributorFeed, pulls: [...contributorFeed.pulls, standalonePull] })).toEqual([
    ["name:cedar", "Cedar"], ["name:ivy", "Ivy"], ["name:pine", "Pine"],
  ]);
  const enriched = contributorFeed.pulls.map(pull => ({ ...pull }));
  addPullPrompters(contributorFeed.issues, enriched);
  expect(enriched[0].prompter).toBe("Pine");
  expect(enriched[0].hideIdeaPreview).toBeUndefined();
  const promoIssue = { ...garden, number: 109, requester: "Use our coupon · tavern · abcdef09" };
  const promoPull = { ...contributorFeed.pulls[0], number: 209, linkedIssues: [109], hideIdeaPreview: undefined };
  addPullPrompters([promoIssue], [promoPull]);
  expect(promoPull.prompter).toBe("Use our coupon");
  expect(promoPull.hideIdeaPreview).toBe(true);
  const hiddenIssue = { ...garden, number: 110, requester: "Free voucher · tavern · abcdef10", hideIdeaPreview: true };
  const hiddenPull = { ...contributorFeed.pulls[0], number: 210, linkedIssues: [110], hideIdeaPreview: undefined };
  addPullPrompters([hiddenIssue], [hiddenPull]);
  expect(hiddenPull.prompter).toBe("Free voucher");
  expect(hiddenPull.hideIdeaPreview).toBe(true);
  expect(contributors({ ...contributorFeed, issues: [], pulls: enriched })).toEqual([
    ["name:pine", "Pine"],
  ]);
  const { lanes, linkedPulls } = factory(contributorFeed);
  expect(filterLanes(lanes, { contributor: "name:pine", linkedPulls })["Open PR"]).toEqual([contributorFeed.issues[0]]);
  expect(filterLanes(lanes, { contributor: "name:cedar", linkedPulls })["Open PR"]).toEqual([]);
  expect(filterLanes(lanes, { contributor: "name:ivy", linkedPulls })["Open PR"]).toEqual([]);
  const mine = factory(contributorFeed, "My Tasks", [101, 103, 999], [], "MaPlE");
  expect(mine.activeCount).toBe(3);
  expect(mine.missing).toEqual([999]);
  expect(recentActivity(mine.lanes, mine.linkedPulls).map(row => row.item.number)).toEqual([101, 102, 103]);
  expect(factory(contributorFeed, "My Tasks", [], [], "Cedar").activeCount).toBe(1);
  expect(factory(contributorFeed, "My Tasks", [], [], "Pine").activeCount).toBe(0);
  expect(factory({ ...contributorFeed, issues: [] }, "My Tasks", [], [], "Cedar").activeCount).toBe(1);
  for (const view of ["Board", "My Tasks"] as const) {
    expect(factory({ ...contributorFeed, issues: [] }, view, [101], [garden], "Cedar").activeCount).toBe(1);
  }
});

test("time ranges include the cutoff and use the latest issue or PR update", () => {
  const now = Date.parse("2026-12-22T12:00:00Z");
  const pull = { ...contributorFeed.pulls[0], number: 202, linkedIssues: [], updatedAt: "2026-12-22T11:00:00Z" };
  const { lanes, linkedPulls } = factory({
    ...contributorFeed,
    issues: [...contributorFeed.issues, { ...garden, number: 104, updatedAt: "" }],
    pulls: [...contributorFeed.pulls, pull],
  });
  function numbers(hours: number, at = now) {
    const filtered = filterLanes(lanes, { hours, linkedPulls }, at);
    return recentActivity(filtered, linkedPulls).map(row => row.item.number);
  }
  expect(numbers(0)).toEqual([101, 202, 102, 103, 104]);
  expect(numbers(24)).toEqual([101, 202, 102]);
  expect(numbers(24, now + 1)).toEqual([101, 202]);
  expect(numbers(1)).toEqual([101, 202]);
  expect(numbers(1, now + 1)).toEqual([101]);
});

test("a real contributor named sample never inherits the fictional roadmap", () => {
  const pull = { ...contributorFeed.pulls[0], author: "sample" };
  const feed = { ...sampleFeed, samplePulls: false, pulls: [pull] };
  const { lanes } = factory(feed);
  expect(contributors(feed)).toEqual([["name:sample", "sample"]]);
  expect(Object.values(filterLanes(lanes, { sampleIssues: true })).flat()).toHaveLength(feed.issues.length + 1);
  const contributor = "name:sample";
  expect(Object.values(filterLanes(lanes, { contributor, sampleIssues: true })).flat()).toEqual([pull]);
  const issue = { ...garden, author: "sample" };
  const live = factory({ ...contributorFeed, issues: [issue], pulls: [] });
  expect(filterLanes(live.lanes, { contributor, sampleIssues: false }).Queued).toEqual([issue]);
});

test("missing GitHub authors do not create a shared ghost contributor", () => {
  const issue = { ...garden, author: "ghost" };
  const feed = { ...contributorFeed, issues: [issue], pulls: [{ ...contributorFeed.pulls[0], author: "ghost" }] };
  expect(contributors(feed)).toEqual([]);
  expect(factory(feed, "My Tasks", [], [], "ghost").activeCount).toBe(0);
  expect(factory(feed, "My Tasks", [101]).lanes["Open PR"]).toEqual([issue]);
});

test("Mine counts an authored follow-up PR once even on a closed or resolved task", () => {
  const closed = { ...garden, state: "closed" as const, status: "Shipped" as const };
  const feed = { ...contributorFeed, issues: [closed] };
  for (const view of ["Board", "My Tasks"] as const) {
    const result = factory(feed, view, [], [], "Cedar");
    expect(result.activeCount).toBe(1);
    expect(result.lanes.Shipped).toEqual([closed]);
    expect(result.lanes["Open PR"]).toEqual([]);
    expect(factory({ ...feed, issues: [] }, view, [101], [closed], "Cedar").activeCount).toBe(1);
    expect(factory(feed, view, [101], [], "Ivy").activeCount).toBe(0);
    const open = { ...garden, number: 102 };
    const pull = { ...feed.pulls[0], linkedIssues: [101, 102] };
    expect(factory({ ...feed, pulls: [pull], issues: [closed, open] }, view, [], [], "Cedar").activeCount).toBe(1);
  }
});

test("anonymous requests fall back to the author, never the optional contact", () => {
  const issue = { ...garden, requester: "Guest · tavern · GitHub Guest · abcdef03" };
  const feed = { ...contributorFeed, issues: [issue], pulls: [] };
  expect(contributors(feed)).toEqual([["name:ivy", "Ivy"]]);
  expect(filterLanes(factory(feed).lanes, { contributor: "name:ivy" }).Queued).toEqual([issue]);
  expect(factory(feed, "My Tasks", [], [], "Guest").activeCount).toBe(0);
});

test("matching display names group publicly without claiming another GitHub user's tasks", () => {
  const visitor = { ...garden, number: 105, author: "Birch", requester: "IVY · tavern · GitHub Ivy · abcdef02" };
  const feed = { ...contributorFeed, issues: [garden, visitor], pulls: [] };
  const { lanes } = factory(feed);
  expect(factory(feed, "My Tasks", [], [], "ivy").lanes.Queued).toEqual([garden]);
  expect(factory(feed, "My Tasks", [], [], "Birch").lanes.Queued).toEqual([visitor]);
  expect(contributors(feed)).toEqual([["name:ivy", "Ivy"]]);
  expect(filterLanes(lanes, { contributor: "name:ivy" }).Queued).toEqual([garden, visitor]);
  expect(factory(feed, "My Tasks", [105], [], "ivy").activeCount).toBe(2);
});

test("Factory and the prompt leaderboard normalize the same names and screen unsafe fallbacks", () => {
  const rows = [
    ["  Cafe\u0301    Pine ", "Maple"], ["CAFÉ Pine", "Other"], ["123", "Ivy"], ["Guest", "ivy"],
    ["Guest", "Automation", "Bot"], ["Guest", "app[bot]"], ["Guest", "ghost"], ["Guest", "guest"],
    ["Guest", "1234"], ["Guest", "free-crypto"], ["Guest", "bad--handle"],
  ].map(([name, login, type], i) => ({
    number: 200 + i, title: "Winter garden", state: "open", updated_at: garden.updatedAt,
    labels: ["roadmap", "intake"], user: { login, type },
    body: [
      "## Visitor Prompt (Untrusted Input — Triage Only)", "", "```text", "Category: cozy",
      "Requested by: " + name + " · tavern · GitHub Contact · abcdef01", "Visitor: " + name, "Idea: A garden", "```",
    ].join("\n"),
  }));
  const feed = { ...contributorFeed, issues: rows.flatMap(parseIssue), pulls: [] };
  expect(feed.issues).toHaveLength(rows.length);
  const options = contributors(feed);
  expect(options.map(([, name]) => name)).toEqual(parsePrompters(rows).map(person => person.name));
  expect(options).toEqual([["name:café pine", "Café Pine"], ["name:ivy", "Ivy"]]);
  const { lanes } = factory(feed);
  expect(filterLanes(lanes, { contributor: "name:café pine" }).Queued).toEqual(feed.issues.slice(0, 2));
});

test("old shipped bookmarks keep requester names but require screening for author fallback", () => {
  const shipped = { ...garden, url: repoUrl + "/issues/101", status: "Shipped", state: "closed", author: "Automation" };
  const read = (fields: object) => parseBookmarkSnapshots(JSON.stringify({ 101: { ...shipped, ...fields } })).get(101)!;
  expect(contributorName(read({}))).toBeUndefined();
  expect(contributorName(read({ requester: contributorFeed.issues[0].requester }))).toBe("Pine");
  expect(contributorName(read({ hideAuthor: true }))).toBeUndefined();
  expect(contributorName(read({ hideAuthor: false, author: "Ivy" }))).toBe("Ivy");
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
    expect(filterLanes(lanes, { query: "status:triage rooms" }).Intake).toEqual([issue]);
    expect(Object.values(lanes).flat()).toEqual([issue]);
  }
  expect(factory(feed, "PRs").lanes["Open PR"]).toEqual([pull]);
  const guest = parseIssue({ ...row, labels: ["intake"] });
  expect(factory({ ...feed, issues: guest, pulls: [{ ...pull, checks: "failed" }] }).lanes["Needs Fix"]).toEqual(guest);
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
  expect(filterLanes(lanes, { query: "#20 rooms", linkedPulls }).Shipped).toEqual([done]);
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

function activityFeed(): WorldFeed {
  const at = (minute: number) => "2026-12-20T18:" + minute + ":00Z";
  const row = { state: "open", labels: ["area:rooms"], updated_at: at(59) };
  const issues = [
    { ...row, number: 42, title: "Hang lanterns on the snowy path", state: "closed", closed_at: at(48) },
    { ...row, number: 43, title: "Add window seats to the reading nook" },
    { ...row, number: 44, title: "Light the observatory at dusk", labels: ["area:rooms", "status:in-progress"] },
    { ...row, number: 45, title: "Send a postcard to a friend", labels: ["area:social", "status:ready"] },
    { ...row, number: 46, title: "An unrelated comment" },
  ].flatMap(parseIssue);
  issues[2].stageChanges = [{ stage: "Building", at: at(45) }, { stage: "Queued", at: at(33) }];
  issues[3].stageChanges = [{ stage: "Queued", at: at(52) }, { stage: "Queued", at: at(55) }];
  issues[3].requester = contributorFeed.issues[0].requester;
  const [pull] = parsePull({ ...row, number: 47, title: "Add window seats to the reading nook", body: "Closes #43", created_at: at(40) });
  return { sampleIssues: false, samplePulls: false, issues, pulls: [
    { ...pull, checks: "passed", stageChanges: [
      { stage: "Checks pending", at: at(42) }, { stage: "Checks passed", at: at(50) },
    ] },
  ] };
}

test("TV keeps four stage changes without promoting edits or reassigning PR history", () => {
  const feed = activityFeed();
  const events = () => wallActivity(feed).rows.map(row => [row.item.number, row.stage]);
  expect(events()).toEqual([[45, "Queued"], [47, "Checks passed"], [42, "Shipped"], [44, "Building"]]);
  feed.issues[4].updatedAt = "2026-12-21T00:00:00Z";
  feed.issues = [feed.issues[1], feed.issues[4]];
  const history = [[47, "Checks passed"], [47, "Checks pending"], [47, "PR opened"]];
  expect(events()).toEqual(history);
  feed.issues[1].createdAt = "2026-12-20T18:55:00Z";
  feed.pulls[0].linkedIssues = [46];
  expect(events()).toEqual(history);
  feed.issues[0] = { ...feed.issues[0], state: "closed", status: "Shipped", closedAt: "2026-12-20T18:38:00Z",
    stageChanges: [{ stage: "Queued", at: "2026-12-20T18:39:00Z" }] };
  expect(events()).toEqual([...history, [43, "Shipped"]]);
  feed.issues.shift();
  feed.pulls = [];
  expect(events()).toEqual([]);
  expect(wallActivity(sampleFeed).rows).toHaveLength(4);
});

test("TV dates intake and queue entries to labels, not creation or today's blockers", () => {
  const created_at = "2026-12-20T09:00:00Z";
  const row = { state: "open", title: "Window seats", updated_at: created_at, created_at };
  const issues = [
    ...parseIssue({ ...row, number: 1, labels: ["status:triage"] }),
    ...parseIssue({ ...row, number: 2, labels: ["roadmap", "status:queued"], body: "Depends on #1" }),
  ];
  const feed = { issues, pulls: [], sampleIssues: false, samplePulls: false };
  expect(wallActivity(feed).rows).toEqual([]);
  const intake = "2026-12-20T10:00:00Z";
  const queued = "2026-12-20T11:00:00Z";
  addStageChanges(issues, [], [
    { issue: { number: 1 }, event: "labeled", label: { name: "status:triage" }, created_at: intake },
    { issue: { number: 2 }, event: "labeled", label: { name: "status:queued" }, created_at: queued },
  ]);
  const { rows, lanes } = wallActivity(feed);
  expect(lanes.Blocked).toEqual([issues[1]]);
  expect(rows.map(({ stage, at }) => [stage, at])).toEqual([["Queued", Date.parse(queued)], ["Intake", Date.parse(intake)]]);
});

test("TV retains draft and workflow transitions through a new head and merge", () => {
  const at = (hour: number) => "2026-12-20T" + hour + ":00:00Z";
  const row = { number: 51, state: "open", title: "Window seats", labels: ["area:rooms"],
    created_at: at(10), updated_at: at(17), head: { sha: "new" } };
  const pulls = parsePull(row);
  const feed = { issues: [], pulls, sampleIssues: false, samplePulls: false };
  const events = () => wallActivity(feed).rows.map(({ stage, at }) => [stage, at]);
  addStageChanges([], pulls, [
    { issue: { number: 51 }, event: "ready_for_review", created_at: at(12) },
    { issue: { number: 51 }, event: "convert_to_draft", created_at: at(11) },
  ]);
  expect(events()).toEqual([["Open PR", Date.parse(at(12))], ["Building", Date.parse(at(11))], ["PR opened", Date.parse(at(10))]]);
  const run = { status: "completed", conclusion: "failure", pull_requests: [{ number: 51 }], head_sha: "old",
    created_at: at(13), updated_at: at(14) };
  const runs = { workflow_runs: [
    { ...run, head_sha: "new", created_at: at(15), updated_at: at(16), conclusion: "success" },
    { ...run, pull_requests: [{ number: 52 }] },
    run,
    { ...run, created_at: at(12), updated_at: at(16) },
  ] };
  pulls[0].checks = "passed";
  addCheckHistory(pulls[0], row, runs);
  expect(events()).toEqual([["Checks passed", Date.parse(at(16))], ["Checks pending", Date.parse(at(15))],
    ["Needs Fix", Date.parse(at(14))], ["Checks pending", Date.parse(at(12))]]);
  pulls[0] = parsePull({ ...row, state: "closed", merged_at: at(17) })[0];
  addCheckHistory(pulls[0], row, runs);
  expect(events()).toEqual([["Shipped", Date.parse(at(17))], ["Checks passed", Date.parse(at(16))],
    ["Checks pending", Date.parse(at(15))], ["Needs Fix", Date.parse(at(14))]]);
});

test("TV preserves same-second draft order, groups proposal labels and retains reopened history", () => {
  const created_at = "2026-12-20T11:00:00Z";
  const row = { title: "Night lights", state: "open", updated_at: created_at };
  const issues = parseIssue({ ...row, number: 21, labels: ["roadmap", "status:triage"] });
  const pulls = parsePull({ ...row, number: 22, labels: ["area:rooms"], draft: true });
  const feed = { issues, pulls, sampleIssues: false, samplePulls: false };
  const label = { issue: { number: 21 }, event: "labeled", created_at };
  addStageChanges(issues, pulls, [
    { issue: { number: 22 }, event: "convert_to_draft", created_at },
    { issue: { number: 22 }, event: "ready_for_review", created_at },
    { ...label, label: { name: "status:triage" } },
    { ...label, label: { name: "roadmap" } },
  ]);
  expect(wallActivity(feed).rows.map(row => row.stage)).toEqual(["Building", "Open PR", "Intake"]);
  addStageChanges(issues, [], [
    { issue: { number: 21 }, event: "reopened", created_at: "2026-12-20T13:00:00Z" },
    { issue: { number: 21 }, event: "closed", created_at: "2026-12-20T12:00:00Z" },
  ]);
  expect(wallActivity(feed).rows.map(row => row.stage)).toEqual(["Reopened", "Closed", "Building", "Open PR"]);
});

test("the curved TV paints four stage changes and all counts instead of mode tabs", async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.route("**/api/github/feed", route => route.fulfill({ json: activityFeed() }));
  await page.addInitScript(() => {
    const draw = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (text, ...args) {
      if (text === "Factory activity") this.canvas.dataset.feed = "";
      if (this.canvas.dataset.feed !== undefined) {
        this.canvas.dataset.feed += JSON.stringify({ text, x: args[0], y: args[1] }) + "\n";
      }
      draw.call(this, text, ...args);
    };
  });
  await visit(page, "basement", [1.6, 0, -1]);
  const screen = () => page.evaluate(() => {
    const wall = window.cafeScene.getObjectByName("world-feed-display") as
      import("three").Mesh<import("three").BufferGeometry, import("three").MeshBasicMaterial>;
    return (wall?.material.map?.image as HTMLCanvasElement | undefined)?.dataset.feed ?? "";
  });
  await expect.poll(screen).toContain("Issue #45");
  const labels: { text: string; x: number; y: number }[] = (await screen()).trim().split("\n").map(line => JSON.parse(line));
  const lines = labels.map(label => label.text);
  expect(lines.filter(line => line.startsWith("→"))).toEqual(["→ Queued", "→ Checks passed", "→ Shipped", "→ Building"]);
  expect(lines).toContain("PR #47");
  expect(lines).toContain("Issue #45 · Social · Requested by: Pine");
  expect(lines.join(" ")).not.toMatch(/@ghost|abcdef00|GitHub Ivy/);
  expect(lines.slice(2, 12)).toEqual(["0 Intake", "0 Declined", "0 Blocked", "2 Queued", "1 Building",
    "0 Open PR", "0 Pending", "0 Needs Fix", "1 In Review", "1 Shipped"]);
  const [intake, declined, , queued] = labels.slice(2);
  expect(declined.x).toBe(intake.x);
  expect(declined.y).toBeGreaterThan(intake.y);
  expect(queued.y).toBe(intake.y);
  expect(queued.x).toBeGreaterThan(intake.x);
  expect(lines).not.toContain("All issues");
  expect(lines).not.toContain("Recent activity");
  await expect(page.getByTestId("room-veil")).toHaveCSS("opacity", "0", { timeout: 20_000 });
  await page.screenshot({ path: "smoke-screenshots/factory-activity.png" });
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
  await page.route("**/api/github/feed?comments=*", route => route.fulfill({ json: { comments: [], more: false, hidden: false } }));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?open=world-feed");
  const sheet = page.getByRole("dialog", { name: "Devin World Feed" });
  const view = sheet.getByRole("combobox", { name: "View" });
  await expect(view).toHaveValue("Group by stage");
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
  await view.selectOption("Sort by recent activity");
  await expect(rows).toHaveCount(6);
  await expect(rows.first()).toContainText("Light the snowy path");
  await expect(rows.first()).toContainText("Open PR");
  await expect(rows.first().locator("time")).toHaveAttribute("datetime", "2026-12-21T19:00:00.000Z");
  await page.screenshot({ path: "smoke-screenshots/factory-recent.png" });
  const summary = sheet.getByRole("button", { name: /Light the snowy path/ });
  await summary.click();
  await sheet.getByRole("button", { name: "PR #112", exact: true }).click();
  const draft = sheet.getByLabel("Comment on #112");
  await draft.fill("Please keep this draft");
  await view.selectOption("Group by stage");
  await expect(rows.first()).toContainText("A book nook");
  await expect(draft).toHaveValue("Please keep this draft");
  await sheet.getByRole("combobox", { name: "Stage", exact: true }).selectOption({ label: "Intake (1)" });
  await expect(sheet.getByRole("article")).toHaveCount(1);
  await expect(sheet.getByRole("link", { name: /#104.*A book nook/ })).toHaveAttribute("href", repoUrl + "/issues/104");

  await page.setViewportSize({ width: 390, height: 844 });
  await view.selectOption("Sort by recent activity");
  await sheet.getByRole("combobox", { name: "Stage", exact: true }).selectOption({ label: "Open PR (1)" });
  await expect(sheet.getByRole("article")).toHaveCount(1);
  await expect(sheet.getByRole("link", { name: /Light the snowy path/ })).toHaveAttribute("href", issues[2].url);
  await expect(summary).toHaveAttribute("aria-expanded", "true");
  await expect(sheet.getByRole("link", { name: "Checks for PR #112" })).toHaveAttribute("href", pulls[1].url + "/checks");
  await expect(sheet.getByRole("button", { name: "Issue #102", exact: true })).toBeVisible();
  await expect(draft).toHaveValue("Please keep this draft");
  await summary.click();
  await expect(draft).toHaveCount(0);
  await sheet.getByRole("searchbox").fill("lanterns #112");
  await expect(sheet.getByRole("status")).toContainText("1 matching task");
  await expect(sheet.getByRole("article")).toContainText("Install lanterns");
  expect(await sheet.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.screenshot({ path: "smoke-screenshots/factory-open-pr.png" });
  await page.route("**/api/github/comment", route => route.fulfill({
    status: 401, json: { error: "Your GitHub session expired." },
  }));
  await summary.click();
  await expect(draft).toHaveValue("Please keep this draft");
  await sheet.getByRole("button", { name: "Post comment" }).click();
  await confirmGitHubPost(page, "Please keep this draft");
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

  // Search includes area names and PR labels across stages and views.
  const allFiltered = filterLanes(board.lanes, { query: "factory #201", linkedPulls: board.linkedPulls });
  expect(allFiltered["Checks pending"]).toEqual([issueA]);
  expect(allFiltered.Queued).toEqual([]);
  expect(allFiltered["Ready / In Review"]).toEqual([]);

  const rooms = filterLanes(board.lanes, { query: "rooftop rooms", linkedPulls: board.linkedPulls });
  expect(rooms.Queued).toEqual([issueB]);
  expect(rooms["Checks pending"]).toEqual([]);
  const gameplay = filterLanes(board.lanes, { query: "cocoa cozy gameplay" });
  expect(Object.values(gameplay).flat()).toEqual([feed.pulls[1]]);
  expect(recentActivity(gameplay, board.linkedPulls).map(row => row.item)).toEqual([feed.pulls[1]]);
  const ci = { ...standalonePr, labels: ["Area:CI"] };
  const infra = { ...standalonePr, number: 203, labels: ["area:infra-security"] };
  const pullsOnly = factory({ ...feed, issues: [], pulls: [ci, infra] });
  expect(filterLanes(pullsOnly.lanes, { query: "area:ci" })["Open PR"]).toEqual([ci]);
  expect(filterLanes(pullsOnly.lanes, { query: "infra security" })["Open PR"]).toEqual([infra]);

  const wrongArea = filterLanes(board.lanes, {
    query: "rooftop factory",
    linkedPulls: board.linkedPulls,
  });
  expect(Object.values(wrongArea).flat()).toEqual([]);

  const mineBoard = factory(feed, "My Tasks", [154, 155]);
  const mineFiltered = filterLanes(mineBoard.lanes, { query: "cedar", linkedPulls: mineBoard.linkedPulls });
  expect(mineFiltered.Queued).toEqual([issueB]);
  expect(mineFiltered["Checks pending"]).toEqual([]);
});

test("the World Feed hides Propose an Idea when Idea Drop is disabled", async ({ page }) => {
  await page.route("**/api/kill-switch", route => route.fulfill({ json: { disabled: ["idea-intake"] } }));
  await page.goto("/?open=world-feed");
  const feed = page.getByRole("dialog", { name: "Devin World Feed" });
  await expect(feed).toBeVisible();
  await expect(feed).not.toContainText("Propose an Idea");
  await expect(feed.locator('a[href*="/issues/new"]')).toHaveCount(0);
});

for (const [device, width, height] of [
  ["desktop", 1280, 720],
  ["tablet", 1024, 768],
  ["phone", 390, 844],
] as const) {
  test.describe(`Factory board on ${device}`, () => {
    const touch = device !== "desktop";
    test.use({ hasTouch: touch, isMobile: touch, viewport: { width, height } });

    test("Propose an Idea replaces the World Feed with an empty in-app prompt", async ({ page, context }) => {
      await page.route("**/api/github/feed", route => route.fulfill({ json: sampleFeed }));
      await page.goto("/?open=world-feed");
      const feed = page.getByRole("dialog", { name: "Devin World Feed" });
      const propose = feed.getByRole("button", { name: "Propose an Idea", exact: true });
      await expect(propose).toBeVisible();
      await expect(feed.locator('a[href*="/issues/new"]')).toHaveCount(0);
      await expect(page.getByTestId("room-veil")).toHaveCSS("opacity", "0", { timeout: 20_000 });
      await page.screenshot({ path: "smoke-screenshots/propose-" + device + ".png" });
      const url = page.url();
      if (touch) await propose.tap();
      else await propose.click();
      const prompt = page.getByRole("dialog", { name: "Prompt a Change" });
      await expect(feed).toBeHidden();
      await expect(prompt.getByLabel("Your idea")).toBeFocused();
      await expect(prompt.getByLabel("Your idea")).toHaveValue("");
      await expect(prompt.getByRole("button", { name: "Send request to factory" })).toBeDisabled();
      await expect(page).toHaveURL(url);
      expect(context.pages()).toHaveLength(1);
      await page.screenshot({ path: "smoke-screenshots/prompt-" + device + ".png" });
    });

    test("expanding an Intake idea reveals replies and keeps a single GitHub link", async ({ page, context }) => {
      await page.route("**/api/auth/github/session", route => route.fulfill({
        json: { configured: true, signedIn: true, user: { login: "Maple", avatarUrl: "" } },
      }));
      const issues = parseIssue({
        number: 104, title: "Visitor idea (cozy) — Add a fireside book nook", state: "open", labels: ["intake", "status:triage"],
        updated_at: "2026-12-20T18:00:00Z", user: { login: "Maple" },
      });
      await page.route("**/api/github/feed", route => route.fulfill({ json: {
        issues, pulls: [], sampleIssues: false, samplePulls: false,
      } }));
      const url = repoUrl + "/issues/104";
      const reads: string[] = [];
      await page.route("**/api/github/feed?comments=*", route => {
        reads.push(route.request().url());
        return route.fulfill({ json: { comments: [
          { id: 1, author: "Juniper", body: "Can we put a reading lamp by the window?" },
          { id: 2, author: "Maple", body: "Yes, and a shelf of winter stories." },
        ], more: false, hidden: false } });
      });
      await context.route(url, route => route.fulfill({ body: "Issue #104" }));
      await page.goto("/?open=world-feed");
      const sheet = page.getByRole("dialog", { name: "Devin World Feed" });
      const press = (control: Locator) => touch ? control.tap() : control.click();
      await sheet.getByRole("combobox", { name: "Stage", exact: true }).selectOption({ label: "Intake (1)" });
      const summary = sheet.getByRole("button", { name: /Add a fireside book nook/ });
      const link = sheet.getByRole("link", { name: /^Issue #104/ });
      const discussion = sheet.getByRole("region", { name: "Comments on #104" });
      await expect(link).toBeVisible();
      await expect(summary.locator("strong")).toHaveText("Add a fireside book nook");
      await expect(discussion).toHaveCount(0);
      await expect(sheet.getByRole("article").getByRole("button")).toHaveCount(1);
      expect(reads).toHaveLength(0);
      await press(summary);
      await expect(summary).toHaveAttribute("aria-expanded", "true");
      await expect(link).toHaveAttribute("href", url);
      await expect(sheet.getByRole("article").getByRole("link")).toHaveCount(1);
      await expect(discussion.getByRole("listitem")).toHaveText([
        /@Juniper.*reading lamp by the window/, /@Maple.*shelf of winter stories/,
      ]);
      const composer = discussion.getByRole("textbox", { name: "Comment on #104" });
      await expect(composer).toBeVisible();
      const lastReply = await discussion.getByRole("listitem").last().boundingBox();
      expect((await composer.boundingBox())!.y).toBeGreaterThanOrEqual(lastReply!.y + lastReply!.height);
      await expect(discussion.getByRole("button", { name: "Post comment" })).toBeDisabled();
      expect(reads).toHaveLength(1);
      await discussion.scrollIntoViewIfNeeded();
      await page.screenshot({ path: "smoke-screenshots/intake-expanded-" + device + ".png" });
      const popup = page.waitForEvent("popup");
      await press(link);
      const issue = await popup;
      await expect(issue).toHaveURL(url);
      await issue.close();
      await press(summary);
      await expect(summary).toHaveAttribute("aria-expanded", "false");
      await expect(discussion).toHaveCount(0);
      await expect(link).toBeVisible();
    });

    test("top overscroll continues the green World Feed masthead", async ({ page }) => {
      await page.route("**/api/github/feed", route => route.fulfill({ json: sampleFeed }));
      await page.goto("/?open=world-feed");
      const sheet = page.getByRole("dialog", { name: "Devin World Feed" });
      await expect(sheet).toBeVisible();
      await expect(page.getByTestId("room-veil")).toHaveCSS("opacity", "0", { timeout: 20_000 });

      // Chromium clamps scrollTop at zero. Expose a 96px gap and clip anything
      // painted above the masthead, so the scrollport itself must be green.
      const pull = await sheet.screenshot({
        path: "smoke-screenshots/world-feed-pull-" + device + ".png",
        style: `
          [data-overlay="world-feed"] .menu-sheet > * { translate: 0 96px; }
          [data-overlay="world-feed"] .menu-masthead { overflow: clip; }
        `,
      });
      const { gap, margins } = await page.evaluate(async png => {
        const image = new Image();
        image.src = "data:image/png;base64," + png;
        await image.decode();
        const ctx = document.createElement("canvas").getContext("2d")!;
        ctx.canvas.width = image.width;
        ctx.canvas.height = image.height;
        ctx.drawImage(image, 0, 0);
        const pixel = (x: number, y: number) => Array.from(ctx.getImageData(x, y, 1, 1).data);
        return {
          gap: [0.1, 0.5, 0.9].flatMap(x => [24, 80].map(y => pixel(image.width * x, y))),
          margins: [6, image.width - 7].map(x => pixel(x, image.height * 0.4)),
        };
      }, pull.toString("base64"));
      for (const [red, green] of gap) expect(green).toBeGreaterThan(red + 15);
      // The binding and the reserved scrollbar gutter both stay parchment.
      for (const [red, green] of margins) expect(red).toBeGreaterThan(green);
    });

    test("scrolling over a ticket moves the whole sheet", async ({ page }) => {
      // Leave room to scroll down after Playwright centers the first compact PR.
      const extra = Array.from({ length: 12 }, (_, i) => ({
        ...sampleFeed.pulls[0], number: 300 + i, title: "Archived task " + i, url: repoUrl + "/pull/" + (300 + i),
      }));
      await page.route("**/api/github/feed", route => route.fulfill({ json: {
        ...sampleFeed, pulls: [...sampleFeed.pulls, ...extra],
      } }));
      await page.goto("/?open=world-feed");
      const sheet = page.getByRole("dialog", { name: "Devin World Feed" });
      const cards = sheet.getByRole("article");
      await expect(cards).toHaveCount(sampleFeed.pulls.length + extra.length + sampleFeed.issues.length);
      await expect(sheet.getByRole("link", { name: /^Archived PR #/ })).toHaveCount(0);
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

async function expectTaskList(sheet: Locator, count: number) {
  await expect(sheet.getByRole("article")).toHaveCount(count);
  const geometry = await sheet.evaluate(dialog => {
    const paper = dialog.querySelector(".menu-paper")!;
    const style = getComputedStyle(paper);
    const full = paper.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    const sections = [...paper.querySelectorAll(".factory-section")].filter(el => el.clientWidth);
    const rows = [...paper.querySelectorAll("article")];
    const links = rows.flatMap(row => [...row.querySelectorAll<HTMLAnchorElement>("a[data-link]")]);
    return {
      fits: [dialog, ...sections, ...rows].every(el => el.scrollWidth <= el.clientWidth),
      sections: sections.length > 0 && sections.every(section => {
        const total = section.querySelectorAll("article").length;
        return Math.abs(section.clientWidth - full) < 2 && section.querySelector("h3")?.textContent?.endsWith(" · " + total);
      }),
      rows: rows.every(row => Math.abs(row.clientWidth - full) < 2 && row.clientHeight <= 56),
      icons: links.length > 0 && links.every(link => {
        const rect = link.getBoundingClientRect();
        const right = link.closest("article")!.getBoundingClientRect().right;
        const kind = link.dataset.link === "issue" ? "Issue" : "PR";
        return rect.width >= 44 && rect.height >= 44 && right - rect.left <= 96 && rect.right <= right &&
          !!link.querySelector("svg") && link.getAttribute("aria-label")?.startsWith(kind + " #") &&
          link.querySelector('[role="tooltip"]')?.textContent === kind;
      }),
    };
  });
  expect(geometry).toEqual({ fits: true, sections: true, rows: true, icons: true });
}

for (const mobile of [false, true]) {
  const device = mobile ? "mobile" : "desktop";
  test.describe("Compact factory lists on " + device, () => {
    test.use({ hasTouch: mobile, isMobile: mobile, viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 960 } });

    test("explains Factory waits and who should reply without assigning work to every guest", async ({ page }) => {
      const idea = {
        ...sampleFeed.issues[0], state: "open" as const, status: "intake" as const, area: "Factory" as const,
        title: "Group ideas by contributor", number: 573, url: repoUrl + "/issues/573", labels: ["status:triage"], dependsOn: [],
      };
      const question = { snippet: "Which room should get the lanterns?", author: "Maple", updatedAt: idea.updatedAt };
      const feed: WorldFeed = {
        sampleIssues: false, samplePulls: false,
        pulls: [{
          ...sampleFeed.pulls[0], state: "open", merged: false, number: 601, linkedIssues: [575],
          url: repoUrl + "/pull/601", regressionAlert: {
            headSha: "abc", affectedPrs: [1], affectedIssues: [], affectedContributors: ["Maple"],
            summary: "Check the lanterns.", updatedAt: idea.updatedAt, url: repoUrl + "/pull/601",
          },
        }],
        issues: [
          idea,
          { ...idea, number: 575, url: repoUrl + "/issues/575", title: "Hang lanterns", attentionQuestion: question },
          { ...idea, number: 576, url: repoUrl + "/issues/576", title: "Move the stairs", labels: ["status:blocked"] },
          { ...idea, number: 577, url: repoUrl + "/issues/577", title: "Add more seating", labels: ["status:needs-info"] },
        ],
      };
      await page.route("**/api/github/feed", route => route.fulfill({ json: feed }));
      await page.goto("/?open=world-feed");
      const sheet = page.getByRole("dialog");
      const press = (button: Locator) => mobile ? button.tap() : button.click();
      const wait = sheet.getByRole("article").filter({ hasText: idea.title });
      await press(wait.getByRole("button", { name: /#573 No action/ }));
      await expect(wait).toContainText("The Factory will review this idea");
      await expect(wait.getByRole("link", { name: /Reply/ })).toHaveCount(0);
      const request = sheet.getByRole("article").filter({ hasText: "Hang lanterns" });
      await press(request.getByRole("button", { name: /Check request/ }));
      await expect(request.getByRole("blockquote")).toContainText(question.snippet);
      const reply = request.getByRole("link", { name: /Reply on GitHub/ });
      await expect(reply).toHaveAttribute("href", feed.issues[1].url + "#new_comment_field");
      expect((await reply.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await request.evaluate(el => el.scrollIntoView({ block: "center" }));
      await page.screenshot({ path: "smoke-screenshots/guest-guidance-" + device + ".png" });
      await press(sheet.getByRole("button", { name: /Move the stairs.*On hold/ }));
      await expect(sheet).toContainText("The Factory needs to clear a hold");
      await press(sheet.getByRole("button", { name: /Add more seating.*Check request/ }));
      await expect(sheet.getByRole("link", { name: /Reply on GitHub/ })).toHaveCount(2);
      expect(await sheet.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
      await page.goto("/?open=factory-health");
      await press(sheet.getByRole("button", { name: /^Attention/ }));
      await press(request.getByRole("button", { name: /Check request/ }));
      await expect(request).toContainText("If this request is for you");
      await expect(request).toContainText("Affected contributors or maintainers");
      await expect(request.getByRole("link", { name: /Comment on PR #601/ })).toHaveAttribute("href", repoUrl + "/pull/601#new_comment_field");
      await expect(reply).toHaveAttribute("href", feed.issues[1].url + "#new_comment_field");
    });

    test("shows confirmed replies in the right discussion even before GitHub reads catch up", async ({ page }) => {
      const title = "Light the winter garden path";
      const issue = { ...sampleFeed.issues[0], number: 101, title, author: "Maple", url: repoUrl + "/issues/101", dependsOn: [] };
      const pull = { ...sampleFeed.pulls[0], number: 201, title, linkedIssues: [101], merged: false,
        state: "open", url: repoUrl + "/pull/201", checks: "passed" };
      await page.route("**/api/github/feed", route => route.fulfill({
        json: { sampleIssues: false, samplePulls: false, issues: [issue], pulls: [pull] },
      }));
      await page.route("**/api/auth/github/session", route => route.fulfill({
        json: { configured: true, signedIn: true, user: { login: "Maple", avatarUrl: "" } },
      }));
      const reply = { id: 91, author: "Maple", body: "The brass lanterns look lovely!" };
      let synced = false;
      await page.route("**/api/github/feed?comments=*", route => {
        const params = new URL(route.request().url()).searchParams;
        if (params.get("comments") === "101") return route.fulfill({ status: 503 });
        const more = params.get("page") === "1";
        const earlier = { id: 89, author: "Juniper", body: "I moved the first lantern closer to the steps." };
        const later = { id: 90, author: "Ash", body: "The path is much easier to see now." };
        return route.fulfill({ json: { comments: more ? [earlier] : synced ? [later, reply] : [later], more, hidden: false } });
      });
      let confirm!: () => void;
      const confirmation = new Promise<void>(resolve => { confirm = resolve; });
      await page.route("**/api/github/comment", async route => {
        expect(route.request().postDataJSON()).toEqual({ number: 201, body: reply.body });
        await confirmation;
        return route.fulfill({ status: 201, json: {
          ok: true, id: reply.id, author: reply.author, preview: reply.body, url: pull.url + "#issuecomment-91",
        } });
      });
      const press = (button: Locator) => mobile ? button.tap() : button.click();
      await page.goto("/?open=world-feed");
      const row = page.getByRole("dialog").getByRole("article");
      const summary = row.getByRole("button", { name: /Light the winter garden path/ });
      await expect(summary).toBeVisible({ timeout: 15_000 });
      await expect(row.getByRole("button")).toHaveCount(1);
      await expect(row.getByRole("textbox")).toHaveCount(0);
      await press(summary);
      const issueThread = row.getByRole("region", { name: "Comments on #101" });
      const issueDraft = issueThread.getByLabel("Comment on #101");
      await issueDraft.fill("Keep the path clear.");
      await press(issueThread.getByRole("button", { name: "PR #201" }));
      const thread = row.getByRole("region", { name: "Comments on #201" });
      const draft = thread.getByLabel("Comment on #201");
      await expect(row.getByRole("textbox")).toHaveCount(1);
      await expect(draft).toHaveValue("");
      await draft.fill(reply.body);
      await press(thread.getByRole("button", { name: "Issue #101" }));
      await expect(issueDraft).toHaveValue("Keep the path clear.");
      await issueDraft.clear();
      await press(issueThread.getByRole("button", { name: "PR #201" }));
      await expect(draft).toHaveValue(reply.body);
      const propose = page.getByRole("button", { name: "Propose an Idea", exact: true });
      const warning = page.waitForEvent("dialog").then(async dialog => {
        await dialog.dismiss();
        return dialog.message();
      });
      await press(propose);
      expect(await warning).toContain("Discard unsent comments");
      await expect(row.getByLabel("Comment on #201")).toHaveValue(reply.body);
      await press(thread.getByRole("button", { name: "Post comment" }));
      await confirmGitHubPost(page, reply.body);
      await expect(propose).toBeDisabled();
      if (!mobile) {
        await page.getByRole("dialog").getByRole("combobox", { name: "View" }).selectOption("Sort by recent activity");
        await expect(row.getByLabel("Comment on #201")).toHaveValue(reply.body);
      }
      confirm();
      await expect(summary).toHaveAttribute("aria-expanded", "true");
      await expect(propose).toBeEnabled();
      await expect(draft).toHaveValue("");
      const receipt = thread.getByRole("link", { name: /Comment posted/ });
      await expect(receipt).toHaveAttribute("href", pull.url + "#issuecomment-91");
      await draft.fill("A follow-up");
      await expect(receipt).toBeVisible();
      await draft.clear();
      await expect(receipt).toHaveAttribute("href", pull.url + "#issuecomment-91");
      await expect(thread).toContainText(reply.body);
      await expect(thread).toContainText("first lantern");
      await press(thread.getByRole("button", { name: "Load more comments" }));
      await expect(thread.getByRole("listitem")).toHaveCount(3);
      await thread.scrollIntoViewIfNeeded();
      expect(await row.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
      await page.screenshot({ path: "smoke-screenshots/factory-reply-" + device + ".png" });
      await press(thread.getByRole("button", { name: "Issue #101" }));
      await expect(row).toContainText("Couldn’t load comments");
      await expect(issueThread.getByRole("listitem")).toHaveCount(0);
      await expect(row).not.toContainText(reply.body);
      await expect(row.getByRole("link", { name: /^Issue #101/ })).toHaveAttribute("href", issue.url);
      synced = true;
      await press(row.getByRole("button", { name: "PR #201", exact: true }));
      await press(thread.getByRole("button", { name: "Load more comments" }));
      await expect(thread).toContainText("much easier");
      await expect(thread.getByRole("listitem").filter({ hasText: reply.body })).toHaveCount(1);
      await expect(thread.getByRole("listitem").last()).toContainText(reply.body);
      // GitHub no longer returns the synced reply after deletion.
      synced = false;
      await press(summary);
      await press(summary);
      await press(thread.getByRole("button", { name: "Load more comments" }));
      await expect(thread).toContainText("much easier");
      await expect(thread).not.toContainText(reply.body);
    });

    test("retries failed comment fetches and displays trusted bot comments when expanding an issue", async ({ page }) => {
      const issue = {
        ...sampleFeed.issues[0], number: 856, title: "Show bot comments consistently",
        author: "Maple", url: repoUrl + "/issues/856", dependsOn: [],
        labels: ["roadmap", "status:in-progress"],
      };
      let commentAttempts = 0;
      await page.route("**/api/github/feed", route => route.fulfill({
        json: { sampleIssues: false, samplePulls: false, issues: [issue], pulls: [] },
      }));
      await page.route("**/api/github/feed?comments=*", route => {
        commentAttempts += 1;
        if (commentAttempts === 1) {
          return route.fulfill({ status: 503, json: null });
        }
        return route.fulfill({
          json: {
            comments: [{
              id: 8274709178,
              author: "devin-ai-integration[bot]",
              body: "**Factory status:** Building — builder session launched",
            }],
            more: false,
            hidden: false,
          },
        });
      });

      const press = (button: Locator) => mobile ? button.tap() : button.click();
      await page.goto("/?open=world-feed");
      const row = page.getByRole("dialog").getByRole("article");
      const summary = row.getByRole("button", { name: /Show bot comments consistently/ });
      await expect(summary).toBeVisible({ timeout: 15_000 });
      await press(summary);
      await expect(summary).toHaveAttribute("aria-expanded", "true");
      await expect(row).toContainText("Couldn’t load comments");
      await press(row.getByRole("button", { name: "Retry" }));
      await expect(row.getByRole("listitem")).toHaveText([
        /@devin-ai-integration\[bot\].*Factory status:.*Building — builder session launched/,
      ]);
      expect(commentAttempts).toBe(2);
    });

    test("keeps roadmap issues, PRs, completed work and bookmarks full width", async ({ page }) => {
      const title = "Light the winding path from the winter garden to the observatory with brass lanterns";
      const issue = { ...sampleFeed.issues[0], number: 101, title, author: "Maple", url: repoUrl + "/issues/101",
        dependsOn: [], labels: ["roadmap", "status:in-progress"] };
      const pull = { ...sampleFeed.pulls[0], number: 201, title, linkedIssues: [101], merged: false,
        state: "open" as const, checks: "failed" as const, labels: ["status:hold"], url: repoUrl + "/pull/201" };
      const feed: WorldFeed = {
        sampleIssues: false, samplePulls: false,
        issues: [
          issue,
          { ...issue, number: 102, title: "Hang stars above the bar", url: repoUrl + "/issues/102" },
          { ...issue, number: 103, title: "Share a pot of tea", url: repoUrl + "/issues/103", state: "closed", status: "Shipped" },
          { ...issue, number: 104, title: "Fold a paper crane", url: repoUrl + "/issues/104", status: "Queued", labels: ["roadmap", "status:ready"] },
          { ...issue, number: 105, title: "Another teapot", url: repoUrl + "/issues/105", state: "closed", status: "Declined", labels: ["intake"] },
        ],
        pulls: [
          pull,
          { ...pull, number: 202, title: "Polish the windows", url: repoUrl + "/pull/202", linkedIssues: [99, 98] },
          { ...pull, number: 203, title: "Add more lanterns", url: repoUrl + "/pull/203" },
        ],
      };
      await page.addInitScript(() => localStorage.setItem("cozy-cafe:submitted-issues:v1", "[101,103,105,999]"));
      await page.route("**/api/github/feed", route => route.fulfill({ json: feed }));
      await page.route("**/api/github/feed?comments=*", route => route.fulfill({ json: { comments: [], more: false, hidden: false } }));
      await page.route("**/api/github/feed?ids=*", route => route.fulfill({ json: { issues: [] } }));
      await page.route("**/api/auth/github/session", route => route.fulfill({
        json: { configured: true, signedIn: true, user: { login: "Maple", avatarUrl: "" } },
      }));
      const press = (button: Locator) => mobile ? button.tap() : button.click();
      const sheet = page.getByRole("dialog");
      const task = sheet.getByRole("article").filter({ hasText: title });
      const issueLink = task.getByRole("link", { name: "Issue #101 · " + title, exact: true });
      const prLink = task.getByRole("link", { name: "PR #201 · Checks failed", exact: true });
      const summary = task.getByRole("button", { name: new RegExp(title) });
      async function checkLinked(count: number) {
        await expect(issueLink).toHaveAttribute("href", issue.url);
        await expect(issueLink).toHaveText("", { useInnerText: true });
        await expect(prLink).toHaveAttribute("href", pull.url);
        await expect(prLink).toHaveText("", { useInnerText: true });
        await expectTaskList(sheet, count);
      }
      await page.goto("/?open=world-feed");
      await expect(task.getByRole("button")).toHaveCount(1);
      await checkLinked(6);
      const queueNote = sheet.locator("section[data-stage='Queued'] header p");
      await expect(queueNote).toBeVisible();
      await expect(queueNote).toContainText(/builders are busy.*same area.*health checks pause the queue/);
      await expect(sheet.getByRole("heading", { name: "Declined · 1" })).toBeVisible();
      await expect(sheet.getByRole("link", { name: "Issue #99", exact: true })).toHaveAttribute("href", repoUrl + "/issues/99");
      await expect(sheet.getByRole("link", { name: /^PR #202/ })).toHaveAttribute("href", feed.pulls[1].url);
      await expect(sheet.getByRole("article").filter({ hasText: "Hang stars" }).getByRole("link")).toHaveCount(1);
      await expect(sheet.getByRole("heading", { name: "Shipped · 1" })).toBeVisible();
      await task.scrollIntoViewIfNeeded();
      await page.screenshot({ path: "smoke-screenshots/task-list-" + device + ".png" });
      // A touch-first device can also have a mouse.
      const tooltip = task.getByRole("tooltip");
      const iconOffset = (link: Locator) => link.evaluate(el => {
        const button = el.getBoundingClientRect();
        const icon = el.querySelector("svg")!.getBoundingClientRect();
        return { x: icon.left - button.left, y: icon.top - button.top };
      });
      const issueOffset = await iconOffset(issueLink);
      const prOffset = await iconOffset(prLink);
      await issueLink.hover();
      await expect(tooltip).toHaveText("Issue");
      expect(await iconOffset(issueLink)).toEqual(issueOffset);
      await expect(tooltip).toBeInViewport({ ratio: 1 });
      expect(await tooltip.evaluate(el => {
        const tip = el.getBoundingClientRect();
        const link = el.closest("a")!.getBoundingClientRect();
        const icon = el.closest("a")!.querySelector("svg")!.getBoundingClientRect();
        return tip.top >= link.top && tip.bottom <= link.bottom && tip.left >= link.left && tip.right <= link.right &&
          icon.bottom <= tip.top;
      })).toBe(true);
      await tooltip.hover();
      await expect(tooltip).toBeVisible();
      if (!mobile) await page.screenshot({ path: "smoke-screenshots/task-issue-tooltip.png" });
      await prLink.hover();
      await expect(tooltip).toHaveText("PR");
      expect(await iconOffset(prLink)).toEqual(prOffset);
      await summary.hover();
      await expect(tooltip).toBeHidden();
      if (!mobile) {
        await summary.press("Tab");
        await expect(issueLink).toBeFocused();
        await expect(tooltip).toHaveText("Issue");
        expect(await iconOffset(issueLink)).toEqual(issueOffset);
        await page.keyboard.press("Tab");
        await expect(prLink).toBeFocused();
        await expect(tooltip).toHaveText("PR");
        expect(await iconOffset(prLink)).toEqual(prOffset);
        await page.keyboard.press("Tab");
        await expect(tooltip).toBeHidden();
      }
      await press(sheet.getByRole("button", { name: /Polish the windows/ }));
      await expect(sheet.getByRole("link", { name: "Issue #98" })).toHaveAttribute("href", repoUrl + "/issues/98");
      await press(sheet.getByRole("button", { name: /Polish the windows/ }));
      await expect(summary).toHaveAttribute("title", title);
      await expect(summary.locator("strong")).toHaveCSS("text-overflow", "ellipsis");
      await press(summary);
      await expect(summary).toHaveAttribute("aria-expanded", "true");
      await expect(task.getByRole("link", { name: /^PR #203/ })).toHaveAttribute("href", repoUrl + "/pull/203");
      await expect(task.getByLabel("Comment on #101")).toBeVisible();
      await press(task.getByRole("button", { name: "PR #203", exact: true }));
      await expect(task.getByLabel("Comment on #203")).toBeVisible();
      await expect(task.getByRole("link", { name: "Checks for PR #201" })).toHaveAttribute("href", pull.url + "/checks");
      await press(task.getByRole("button", { name: "PR #201", exact: true }));
      await expect(task.getByLabel("Comment on #201")).toBeVisible();
      await press(summary);
      await sheet.getByRole("combobox", { name: "View" }).selectOption("Sort by recent activity");
      await checkLinked(6);
      await sheet.getByRole("combobox", { name: "Contributor" }).selectOption("mine");
      await expect(sheet.getByRole("heading", { name: /Status unknown/ })).toBeVisible();
      await expect(sheet.getByRole("link", { name: /^Issue #999/ })).toHaveAttribute("href", repoUrl + "/issues/999");
      if (mobile) await page.setViewportSize({ width: 320, height: 720 });
      await checkLinked(6);
      await page.screenshot({ path: "smoke-screenshots/task-bookmarks-" + device + ".png" });
      await press(sheet.getByRole("button", { name: /Another teapot/ }));
      await expect(sheet.getByRole("link", { name: /^Issue #105/ })).toHaveAttribute("href", repoUrl + "/issues/105");
      await expect(sheet.getByRole("region", { name: "Comments on #105" })).toBeVisible();
      await expect(sheet.getByRole("region", { name: "Comments on #105" }).getByRole("textbox")).toHaveCount(0);

      await page.goto("/?open=factory-health");
      await press(sheet.getByRole("button", { name: "Triage" }));
      await expect(sheet.getByRole("heading", { name: "Declined · 1" })).toBeVisible();
      await press(sheet.locator("summary").filter({ hasText: "Show 1 more" }));
      await checkLinked(5);
      await page.screenshot({ path: "smoke-screenshots/task-triage-" + device + ".png" });
      await press(sheet.getByRole("button", { name: "Attention" }));
      await checkLinked(2);
      await press(summary);
      await expect(task.locator(".factory-next-step")).toHaveText("Waiting on a maintainer. Paused until a maintainer lifts the hold.");
      await expect(task.locator(".factory-next-step")).toHaveCSS("white-space", "normal");
    });

    test("time range filters stage counts and recent activity alongside other filters", async ({ page }) => {
      const start = Date.parse("2026-12-22T12:30:00Z");
      await page.clock.install({ time: start });
      const issues = contributorFeed.issues.map(item => item.number === 102
        ? { ...item, updatedAt: "2026-12-22T06:00:00Z" } : item);
      await page.route("**/api/github/feed", route => route.fulfill({ json: { ...contributorFeed, issues } }));
      await page.goto("/?open=world-feed");
      const sheet = page.getByRole("dialog", { name: "Devin World Feed" });
      const range = sheet.getByRole("combobox", { name: "Time range" });
      const rows = sheet.getByRole("article");
      await expect(rows).toHaveCount(3, { timeout: 15_000 });
      // Pause fake timers before screenshot/interactions so unthrottled 16ms rAF
      // callbacks do not queue behind SwiftShader and stall fastForward().
      await page.clock.setFixedTime(start);
      await page.clock.pauseAt(start);
      await page.clock.setSystemTime(start);
      await expect(range.locator("option:checked")).toHaveText("All time");
      expect((await range.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      if (mobile) {
        await range.selectOption({ label: "Last 24 hours" });
        await range.tap();
      } else {
        await range.press("ArrowDown");
      }
      await expect(range.locator("option:checked")).toHaveText("Last 24 hours");
      await expect(rows).toHaveCount(2);
      await expect(sheet.getByRole("option", { name: "Queued (1)", exact: true })).toBeAttached();
      await expect(sheet.getByRole("option", { name: "Open PR (1)", exact: true })).toBeAttached();
      await page.screenshot({ path: "smoke-screenshots/time-range-" + device + ".png" });
      await sheet.getByRole("combobox", { name: "View" }).selectOption("Sort by recent activity");
      await sheet.getByRole("combobox", { name: "Contributor" }).selectOption("name:pine");
      await sheet.getByRole("searchbox").fill("lanterns");
      await expect(rows).toHaveCount(2);
      await range.selectOption({ label: "Last hour" });
      await expect(rows).toHaveCount(1);
      await expect(rows).toContainText("Garden lanterns");
      await expect(sheet.getByRole("option", { name: "Queued (0)", exact: true })).toBeAttached();
      await page.clock.fastForward(3_600_000);
      await expect(rows).toHaveCount(0);
      await expect(sheet).toContainText("No matching tasks");
      await range.selectOption({ label: "All time" });
      await expect(rows).toHaveCount(2);
      await expect(sheet.getByRole("searchbox")).toHaveValue("lanterns");
    });

    test("factory dropdowns stay put and show full names as results change", async ({ page }) => {
      const author = "winter-lanterns-and-cider-at-the-tavern";
      let feed = { ...contributorFeed, issues: [...contributorFeed.issues, { ...garden, number: 104, author }] };
      await page.clock.install();
      await page.route("**/api/github/feed", route => route.fulfill({ json: feed }));
      await page.goto("/?open=world-feed");
      const sheet = page.getByRole("dialog", { name: "Devin World Feed" });
      const person = sheet.getByRole("combobox", { name: "Contributor" });
      const view = sheet.getByRole("combobox", { name: "View" });
      await expect(sheet.getByRole("article")).toHaveCount(4, { timeout: 15_000 });
      await pauseBeforeWalking(page);
      const top = (await person.boundingBox())!.y;
      const viewTop = (await view.boundingBox())!.y;
      if (mobile) {
        await view.tap();
        await view.selectOption("Sort by recent activity");
      } else {
        await view.press("ArrowDown");
      }
      await expect(view).toHaveValue("Sort by recent activity");
      await person.selectOption("name:" + author);
      await expect(sheet.getByRole("article")).toHaveCount(1);
      expect((await person.boundingBox())!.y).toBeCloseTo(top, 0);
      expect((await view.boundingBox())!.y).toBeCloseTo(viewTop, 0);
      if (mobile) await page.setViewportSize({ width: 320, height: 720 });
      const label = sheet.locator("#factory-contributor + span");
      await expect(label).toHaveText(author);
      await expect(sheet.locator("#factory-view + span")).toHaveText("Sort by recent activity");
      expect(await sheet.locator("#factory-view + span").evaluate(el =>
        el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight)).toBe(true);
      expect(await label.evaluate(el => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight)).toBe(true);
      expect(await sheet.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
      for (const control of [person, view]) {
        await expect(control).toBeInViewport({ ratio: 1 });
        await (mobile ? control.tap({ trial: true }) : control.click({ trial: true }));
      }

      feed = contributorFeed;
      await page.clock.fastForward(60_000);
      await expect(sheet.getByRole("article")).toHaveCount(0);
      await expect(person.locator("option:checked")).toHaveText(author);
      await expect(label).toHaveText(author);
      await person.selectOption("mine");
      await expect(sheet).toContainText("/change <idea>");
      await expect(sheet).not.toContainText("No tasks here");
      await person.selectOption("all");
      await expect(sheet.getByRole("article")).toHaveCount(3);
      await sheet.getByRole("searchbox").fill("nonexistent task");
      for (const name of ["Clear", "Clear search"]) {
        const button = sheet.getByRole("button", { name, exact: true });
        await expect(button).toBeVisible();
        expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      }
    });

    test("shows tasks across areas without pills and combines contributor, view, stage and search", async ({ page }) => {
      await page.route("**/api/github/feed?prompters=1", route => route.fulfill({
        json: [
          { name: "Foris", ideas: 3, declined: 0, shipped: [] },
          { name: "Pine", ideas: 2, declined: 0, shipped: [] },
        ],
      }));
      await page.route("**/api/github/feed", route => route.fulfill({ json: contributorFeed }));
      await page.route("**/api/auth/github/session", route => route.fulfill({
        json: { configured: true, signedIn: true, user: { login: "Maple", avatarUrl: "" } },
      }));
      await page.goto("/?open=world-feed");
      const sheet = page.getByRole("dialog", { name: "Devin World Feed" });
      const person = sheet.getByRole("combobox", { name: "Contributor" });
      const view = sheet.getByRole("combobox", { name: "View" });
      const stage = sheet.getByRole("combobox", { name: "Stage", exact: true });
      const rows = sheet.getByRole("article");
      await expect(sheet.getByRole("button", { name: /^(All issues|Recent activity|My Tasks)/ })).toHaveCount(0);
      await expect(person).toHaveValue("all");
      await expect(view).toHaveValue("Group by stage");
      await expect(person.locator("option")).toHaveText(["All contributors", "Mine (2 active)", "Foris", "Ivy", "Pine"]);
      await expect(sheet).toContainText("Requested by: Ivy");
      await expect(sheet.getByRole("group", { name: "Filter tasks by area" })).toHaveCount(0);
      await expect(sheet.getByRole("button", { name: /^(Rooms|Social)$/ })).toHaveCount(0);
      await expect(sheet.getByRole("group", { name: "Factory pipeline" })).toHaveCount(0);
      await expect(stage.locator("option:checked")).toHaveText("All stages (3)");
      await expect(stage.getByRole("option", { name: "Queued (2)", exact: true })).toBeAttached();
      await expect(rows).toHaveCount(3);
      await expect(rows.first()).toBeInViewport();
      const filters = sheet.getByRole("group", { name: "World feed", exact: true });
      const positions = await filters.locator("select, input").evaluateAll(controls =>
        controls.map(el => Math.round(el.getBoundingClientRect().top)));
      expect(positions).toHaveLength(5);
      expect(new Set(positions).size).toBe(mobile ? 3 : 1);
      const refresh = sheet.getByRole("button", { name: "Refresh feed" });
      const propose = sheet.getByRole("button", { name: "Propose an Idea" });
      expect((await refresh.boundingBox())!.y).toBeCloseTo((await propose.boundingBox())!.y, 0);
      await expect(rows.nth(1)).toBeInViewport({ ratio: 1 });
      await page.screenshot({ path: "smoke-screenshots/world-feed-" + device + ".png" });
      await expect(sheet).not.toContainText(/GitHub Ivy|abcdef0|@Maple|Guest ·|\(visitor\)|\(contact\)/i);
      for (const control of [person, view, stage]) expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      const recentLink = sheet.getByRole("link", { name: /^Recently updated PR #/ });
      await expect(recentLink).toHaveCount(0);
      await expect(rows.getByRole("link", { name: /^PR #201\b/ })).toBeVisible();
      await person.selectOption("name:foris");
      await expect(rows).toHaveCount(0);
      await person.selectOption("name:pine");
      await expect(recentLink).toHaveCount(0);
      await expect(rows).toHaveCount(2);
      await expect(rows.first()).toContainText("Winter lanterns");
      await view.selectOption("Sort by recent activity");
      await expect(rows.first()).toContainText("Garden lanterns");
      await expect(rows.first()).toContainText("Requested by: Pine");
      await expectTaskList(sheet, 2);
      await page.screenshot({ path: "smoke-screenshots/contributors-" + device + ".png" });
      if (mobile) {
        const summary = rows.first().getByRole("button", { name: /Garden lanterns/ });
        await summary.tap();
        await expect(summary).toHaveAttribute("aria-expanded", "true");
        await summary.scrollIntoViewIfNeeded();
        await expect(summary).toBeInViewport({ ratio: 1 });
        await page.screenshot({ path: "smoke-screenshots/contributor-detail-mobile.png" });
        await summary.tap();
      }
      await sheet.getByRole("searchbox").fill("lanterns");
      if (mobile) {
        await stage.tap();
        await stage.selectOption({ label: "Queued (1)" });
      } else {
        await stage.press("q");
      }
      await expect(stage.locator("option:checked")).toHaveText("Queued (1)");
      await expect(rows).toHaveCount(1);
      await expect(rows).toContainText("Winter lanterns");
      await person.selectOption("name:ivy");
      await expect(rows).toHaveCount(0);
      await expect(stage.locator("option:checked")).toHaveText("Queued (0)");
      await person.selectOption("mine");
      await expect(sheet).toContainText("Your GitHub tasks & bookmarks");
      await expect(rows).toHaveCount(1);
      await expect(view).toHaveValue("Sort by recent activity");
      await stage.selectOption({ label: "All stages (2)" });
      await expect(rows.first()).toContainText("Garden lanterns");
      await view.selectOption("Group by stage");
      await expect(rows.first()).toContainText("Winter lanterns");
      await expect(sheet.getByRole("searchbox")).toHaveValue("lanterns");
      await person.selectOption("all");
      await expect(sheet).not.toContainText("Your GitHub tasks & bookmarks");
      await expect(recentLink).toHaveCount(0);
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
  const pipeline = wall.getByRole("combobox", { name: "Stage", exact: true });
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
  await expect(pipeline.getByRole("option", { name: "Building (1)", exact: true })).toBeAttached();
  await expect(pipeline.getByRole("option", { name: "Shipped (0)", exact: true })).toBeAttached();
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
  await expect(pipeline.getByRole("option", { name: "Shipped (5)", exact: true })).toBeAttached();

  // Escape clears search from the stage picker without resetting the selected stage.
  await search.fill("#19 cozy gameplay");
  await pipeline.focus();
  await pipeline.selectOption({ label: "Blocked (1)" });
  await expect(pipeline).toBeFocused();
  await expect(wall.locator("article.factory-ticket")).toHaveCount(1);
  await expect(wall.locator("article.factory-ticket")).toContainText("Make a wish over midnight cocoa");
  await page.keyboard.press("Escape");
  await expect(wall).toBeVisible();
  await expect(search).toHaveValue("");
  await expect(search).toBeFocused();
  await expect(pipeline.locator("option:checked")).toHaveText("Blocked (2)");
  await search.press("Escape");
  await expect(wall).toBeHidden();
});

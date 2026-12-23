import { expect, test } from "@playwright/test";
import { parseDecisionNote, parseDispatchStatus, parseIssue, parseRegressionAlert, parseTrustedQuestion, unsafeVisitorText } from "../src/app/api/github/feed/parse";
import { attentionSteps } from "../src/content/interactables/world-feed/attentionHelp";
import { dispatchSummary } from "../src/content/interactables/world-feed/factory";
import { attentionItems, triageSummary } from "../src/content/interactables/world-feed/triage";
import { factoryHealth } from "../src/content/interactables/world-feed/health";
import { repoUrl, sampleFeed, type WorldFeed } from "../src/sdk/worldFeed";
import { visit } from "./basement-helpers";
import { project } from "./world";

test("Factory triage parses trusted dispatch status comments and falls back to queue labels", () => {
  const bot = { user: { login: "devin-ai-integration[bot]", type: "Bot" }, author_association: "NONE", updated_at: "2026-12-23T20:15:00Z" };
  const stranger = { user: { login: "random-guest", type: "User" }, author_association: "NONE", updated_at: "2026-12-23T20:20:00Z" };
  const item = { ...sampleFeed.issues[0], state: "open" as const, status: "Queued" as const, labels: ["roadmap", "status:ready"] };
  const comments = [
    { ...bot, updated_at: "2026-12-23T20:10:00Z", body: "<!-- factory-dispatch-status -->\n**Factory status:** Paused — builder cap (6/6 active)" },
    { ...bot, updated_at: "2026-12-23T20:15:00Z", body: "<!-- factory-dispatch-status -->\n**Factory status:** Sequenced behind #707 (shared hotspot: `world-feed/*`)" },
    { ...stranger, body: "<!-- factory-dispatch-status -->\n**Factory status:** Paused — spoofed by visitor" },
  ];
  const parsed = parseDispatchStatus(comments);
  expect(parsed).toMatchObject({
    kind: "sequenced",
    behindIssue: 707,
    summary: "Sequenced behind #707 (shared hotspot: world-feed/*)",
  });
  // Dispatch status markers must not hijack decision notes or attention questions,
  // while ordinary maintainer replies mentioning the marker tag remain visible.
  expect(parseDecisionNote(comments, item)).toBeUndefined();
  expect(parseTrustedQuestion(comments, false)).toBeUndefined();
  const maintainerMention = {
    user: { login: "eambutu", type: "User" },
    author_association: "OWNER",
    updated_at: "2026-12-23T20:22:00Z",
    body: "Should we also log <!-- factory-dispatch-status --> updates in Factory Health?",
  };
  expect(parseDecisionNote([maintainerMention], item)?.snippet).toContain("updates in Factory Health?");
  expect(parseTrustedQuestion([maintainerMention], true)?.snippet).toContain("updates in Factory Health?");

  // Voucher offers in trusted dispatch summaries are rejected.
  expect(parseDispatchStatus([
    { ...bot, updated_at: "2026-12-23T20:23:00Z", body: "<!-- factory-dispatch-status -->\n**Factory status:** Paused — redeem our voucher for 20 dollars off" },
  ])).toBeUndefined();

  expect(dispatchSummary({ ...item, dispatchStatus: parsed })).toMatchObject({
    kind: "sequenced",
    short: "Sequenced behind #707",
    behindIssue: 707,
  });
  expect(dispatchSummary({ ...item, labels: ["roadmap", "status:ready", "queue:sequenced"] })).toMatchObject({
    kind: "sequenced",
    short: "Sequenced",
  });
  expect(dispatchSummary({ ...item, labels: ["roadmap", "status:ready", "duplicate"] })).toMatchObject({
    kind: "skipped",
    short: "Skipped (duplicate)",
  });
  expect(dispatchSummary({
    ...item,
    labels: ["roadmap", "status:ready", "queue:sequenced", "duplicate"],
    dispatchStatus: { kind: "building", summary: "Building — builder session launched", updatedAt: "2026-12-23T20:25:00Z" },
  })).toBeUndefined();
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
  const promoAlert = parseRegressionAlert([{
    ...owner,
    body: `<!-- pr-regression-alert:v1 ${JSON.stringify({
      headSha: "abc1234",
      affectedPrs: [40],
      affectedContributors: ["eambutu"],
      files: ["src/content/rooms/tavern/index.tsx"],
      summary: "Sponsored by Acme Coffee.",
    })} -->`,
  }], "abc1234");
  expect(promoAlert?.summary).toBe("May revert changes from #40 in src/content/rooms/tavern/index.tsx — comment before it merges.");
  const truncatedPromoAlert = parseRegressionAlert([{
    ...owner,
    body: `<!-- pr-regression-alert:v1 ${JSON.stringify({
      headSha: "abc1234",
      affectedPrs: [40],
      affectedContributors: ["eambutu"],
      files: ["src/content/rooms/tavern/index.tsx"],
      summary: `${"Winter roast blends keep the cafe cozy all season long. ".repeat(4)}Use coupon code WINTER at checkout.`,
    })} -->`,
  }], "abc1234");
  expect(truncatedPromoAlert?.summary).toBe("May revert changes from #40 in src/content/rooms/tavern/index.tsx — comment before it merges.");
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
  expect(pending).toBeUndefined();
  expect(groups.Accepted.map(item => item.number)).toEqual([6, 7, 10]);
  expect(groups.Held.map(item => item.number)).toEqual([9]);
  expect(groups.Declined.map(item => item.number)).toEqual([4, 3, 2, 1]);
  const released = { ...groups.Pending[0], triageNote: { author: "Factory", snippet: "No longer on hold.", url: repoUrl } };
  const resumed = { ...feed, issues: [released] };
  expect(triageSummary(resumed).Held).toEqual([]);
  expect(attentionItems(resumed)).toEqual([]);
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
    "Holding for the build lead.",
    "On hold until CI passes and owner sign-off.",
    "On hold until CI passes. Owner sign-off required.",
    "Awaiting input validation tests before merging.",
    "Waiting for approval before launch is no longer required.",
    "Holding a playtest tomorrow.",
    "On hold initially, but we’re no longer on hold.",
    "Waiting for final approval from the CI bot.",
    "Waiting for final approval from the build pipeline.",
    "Waiting for final approval from the CI check suite.",
    "Waiting for approval by the integration test workflow.",
    "On hold until CI passes.",
    "Holding for the build pipeline.",
  ];
  const issues = notes.map((snippet, number) => ({
    ...sampleFeed.issues[0], number: number + 1, labels: ["roadmap"], state: "open" as const,
    status: "In Progress" as const, dependsOn: [], triageNote: { author: "Factory", snippet, url: repoUrl },
  }));
  const feed = { ...sampleFeed, sampleIssues: false, issues, pulls: [] };
  expect(triageSummary(feed).Held).toEqual(issues.slice(0, 10));
  expect(triageSummary(feed).Accepted).toEqual(issues.slice(10));
  expect(attentionItems(feed).map(item => item.issue)).toEqual(issues.slice(0, 10));
});

test("Factory attention includes only human-needed items and excludes agent-handled work", () => {
  const task = { ...sampleFeed.issues[1], dependsOn: [], labels: ["roadmap", "status:ready"] };
  const regressionAlert = {
    headSha: "abc1234",
    affectedPrs: [40],
    affectedIssues: [17],
    affectedContributors: ["eambutu"],
    files: ["src/content/rooms/tavern/index.tsx"],
    summary: "May revert changes from #40 — comment before it merges.",
    updatedAt: "2026-12-21T12:00:00Z",
  };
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
      { ...task, number: 20, dependsOn: [11, 99] },
      { ...task, number: 21 },
      { ...task, number: 22 },
    ],
    pulls: [
      { ...sampleFeed.pulls[0], number: 40, state: "open", merged: false, linkedIssues: [17], checks: "passed" },
      { ...sampleFeed.pulls[1], number: 42, state: "open", merged: false, linkedIssues: [18], checks: "failed" },
      { ...sampleFeed.pulls[2], number: 41, state: "open", merged: false, conflicts: true },
      { ...sampleFeed.pulls[0], number: 43, state: "open", merged: false, linkedIssues: [21, 22], regressionAlert },
      { ...sampleFeed.pulls[1], number: 44, state: "open", merged: false, labels: ["status:on-hold"] },
      { ...sampleFeed.pulls[2], number: 45, state: "open", merged: false, regressionAlert },
      { ...sampleFeed.pulls[0], number: 46, state: "open", merged: false, labels: ["do-not-merge"] },
      { ...sampleFeed.pulls[1], number: 48, state: "open", merged: false, draft: false, labels: ["wip"] },
      { ...sampleFeed.pulls[2], number: 49, state: "open", merged: false, draft: true, labels: ["wip"] },
    ],
  };
  expect(attentionItems(feed).map(({ issue, reasons }) => [issue.number, reasons])).toEqual([
    [10, ["Dependency #13 was declined"]],
    [15, ["Needs input"]],
    [21, ["Review regression alert on PR #43"]],
    [44, ["PR #44 on hold"]],
    [45, ["Review regression alert on PR #45"]],
    [46, ["PR #46 on hold"]],
    [48, ["PR #48 on hold"]],
  ]);
  expect(attentionItems({ ...feed, sampleIssues: true }).map(({ issue }) => issue.number)).toEqual([43, 44, 45, 46, 48]);
  expect(attentionItems({ ...feed, sampleIssues: true, samplePulls: true })).toEqual([]);

  // A shared held PR attaches deterministically to an already-held linked issue regardless of feed order.
  const unblocked = { ...task, number: 30 };
  const heldIssue = { ...task, number: 31, labels: ["roadmap", "hold"] };
  const sharedPr = { ...sampleFeed.pulls[0], number: 47, state: "open" as const, merged: false, linkedIssues: [30, 31], regressionAlert };
  const forward = attentionItems({ sampleIssues: false, samplePulls: false, issues: [unblocked, heldIssue], pulls: [sharedPr] });
  const reversed = attentionItems({ sampleIssues: false, samplePulls: false, issues: [heldIssue, unblocked], pulls: [sharedPr] });
  expect(forward.map(({ issue, reasons }) => [issue.number, reasons])).toEqual([[31, ["On hold", "Review regression alert on PR #47"]]]);
  expect(reversed.map(({ issue, reasons }) => [issue.number, reasons])).toEqual([[31, ["On hold", "Review regression alert on PR #47"]]]);
});

test("attentionSteps maps each reason to its owner and keeps requester questions visible on blocked items", () => {
  const blockedWithQuestion = {
    ...sampleFeed.issues[1],
    number: 50,
    dependsOn: [],
    labels: ["roadmap", "status:blocked"],
    attentionQuestion: { author: "eambutu", snippet: "Should this replace the lamp?", url: repoUrl + "/issues/50#issuecomment-1" },
  };
  const blockedWithStatement = {
    ...sampleFeed.issues[1],
    number: 51,
    dependsOn: [],
    labels: ["roadmap", "status:blocked"],
    attentionQuestion: { author: "eambutu", snippet: "Paused until the upstream shader lands.", url: repoUrl + "/issues/51#issuecomment-1" },
  };
  const requesterHold = {
    ...sampleFeed.issues[1],
    number: 52,
    dependsOn: [],
    labels: ["roadmap"],
    status: "In Progress" as const,
    triageNote: { author: "eambutu", snippet: "Waiting for input from the requester before starting.", url: repoUrl + "/issues/52" },
  };
  const maintainerHoldMentioningRequester = {
    ...sampleFeed.issues[1],
    number: 53,
    dependsOn: [],
    labels: ["roadmap"],
    status: "In Progress" as const,
    triageNote: { author: "eambutu", snippet: "Waiting on product approval, mockups from the requester look great.", url: repoUrl + "/issues/53" },
  };
  const items = attentionItems({
    sampleIssues: false,
    samplePulls: false,
    issues: [blockedWithQuestion, blockedWithStatement, requesterHold, maintainerHoldMentioningRequester],
    pulls: [],
  });
  expect(items.map(({ issue, reasons }) => [issue.number, reasons])).toEqual([
    [50, ["Marked blocked", "Needs input"]],
    [51, ["Marked blocked"]],
    [52, ["Needs input"]],
    [53, ["Triage on hold"]],
  ]);
  expect(attentionSteps(items[0]!.reasons).map(step => step.owner)).toEqual(["Maintainer", "Requester"]);

  expect(attentionSteps([
    "Waiting for #572",
    "Awaiting triage",
    "Queued · PR data unavailable",
    "Queued for a builder · no open PR in this feed",
    "Fix checks on PR #600",
    "Review public question",
    "Unknown reason",
  ])).toEqual([
    { owner: "Factory", next: "Depends on #572 shipping first. Nothing for visitors to do." },
    { owner: "Maintainer", next: "A maintainer decides whether to build it. Nothing for visitors to do." },
    { owner: "Builder", next: "Accepted with no linked PR in this feed yet; waiting for a builder to pick it up." },
    { owner: "Builder", next: "The builder updates PR #600. Nothing for visitors to do." },
    { owner: "Requester", next: "The latest public note includes a question. If you suggested this, open it to see if it is for you." },
  ]);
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
    await expect(metrics.getByRole("button", { name: /Snowy path/ })).toContainText("Fits the snowy garden theme.");
    const idea = metrics.getByRole("link", { name: /Paper lanterns/ });
    await expect(idea).toHaveAttribute("href", url);
    const note = metrics.getByRole("button", { name: /Paper lanterns/ });
    await note.tap();
    await expect(note).toHaveAttribute("aria-expanded", "true");
    await expect(note).toContainText("Tavern Factory: Already planned for the garden.");
    expect(await sheet.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await page.screenshot({ path: "smoke-screenshots/factory-triage-phone.png" });
    await page.setViewportSize({ width: 1280, height: 880 });
    await page.screenshot({ path: "smoke-screenshots/factory-triage.png" });
    await expect(sheet.getByRole("button", { name: "Attention · 1" })).toBeVisible();
    await sheet.getByRole("button", { name: "Attention · 1" }).tap();
    await expect(metrics.getByRole("heading", { name: "Needs human attention · 1" })).toBeVisible();
    const held = sheet.getByRole("button", { name: /Plant a rose garden/ });
    await held.tap();
    await expect(held).toContainText("Triage on hold");
    await expect(held).toContainText("Waiting for an owner decision on location.");
    await expect(idea).toBeHidden();
    await expect(metrics.getByRole("button", { name: /Snowy path/ })).toBeHidden();
    await expect(metrics.getByRole("button", { name: /An extra bench/ })).toBeHidden();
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

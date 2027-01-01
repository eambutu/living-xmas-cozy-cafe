import { expect, test } from "@playwright/test";
import { feedCache } from "../src/app/api/github/feed/cache";
import { GET } from "../src/app/api/github/feed/route";
import { parseIssue, parseTriageNote } from "../src/app/api/github/feed/parse";
import { repoUrl, sampleFeed } from "../src/sdk/worldFeed";
import { issueNumbers } from "../src/sdk/submitIdea";
import { bookmarkSnapshotKey, parseBookmarkSnapshots } from "../src/sdk/useBookmarkedIssues";
import { confirmIntake } from "../src/sdk/useWorldFeed";
import { factory } from "../src/content/interactables/world-feed/factory";
import { factoryHealth } from "../src/content/interactables/world-feed/health";
import { bookmarks, fillPrompt, issue, openChat, prompt, wisp } from "./intake-helpers";
import { confirmGitHubPost } from "./github-write";

test("Cafe menu shows only live completions and explicit questions for this browser's ideas", async ({ page }) => {
  test.setTimeout(90_000);
  await page.routeWebSocket("**/parties/cozy-room-server/**", () => {});
  const issues = [
    ...parseIssue({ ...issue, number: 41, title: "Hang paper stars by the fireplace", labels: ["roadmap"], state: "closed" }),
    ...parseIssue({ ...issue, number: 42, title: "Visitor idea (cozy) — Add a gingerbread workshop", labels: ["roadmap", "question"] }),
    ...parseIssue({ ...issue, number: 43, title: "Another guest’s idea", labels: ["roadmap"], state: "closed" }),
    ...parseIssue({ ...issue, number: 44, title: "Needs your input", labels: ["roadmap"], body: "Depends on #999" }),
    ...parseIssue({ ...issue, number: 45, title: "Light up the garden", labels: ["roadmap", "status:needs-input"] }),
  ];
  await page.route("**/api/github/feed", route => route.fulfill({ json: {
    ...sampleFeed, sampleIssues: false, issues,
  } }));
  const menu = page.getByRole("button", { name: "Menu", exact: true });
  const panel = page.getByRole("region", { name: "Cafe menu" });
  const updates = panel.getByRole("region", { name: "Factory updates" });
  const save = (numbers: number[]) => page.evaluate(({ key, numbers }) => {
    localStorage.setItem(key, JSON.stringify(numbers));
    window.dispatchEvent(new StorageEvent("storage", { key }));
  }, { key: bookmarks, numbers });
  await page.goto("/?style=1");
  await expect(page.locator("[data-avatar-id]")).toBeVisible({ timeout: 20_000 });
  await menu.click();
  await expect(panel.getByRole("switch", { name: "Browser Notifications" })).toBeVisible();
  await expect(panel.getByRole("button", { name: "Backroom Arcade" })).toBeHidden();
  await expect(panel.getByRole("button", { name: "Replay tutorial" })).toBeHidden();
  await expect(panel.getByText("WASD / arrows")).toBeHidden();
  await expect(updates).toHaveCount(0);
  await page.screenshot({ path: "smoke-screenshots/cafe-compact.png" });
  await menu.click();
  await save([41, 42, 42, 44, 45, 999]);
  await expect(menu).toHaveAccessibleDescription(/3 Factory updates/);
  await menu.click();
  const links = updates.getByRole("link");
  await expect(links).toHaveCount(2);
  await expect(links.first()).toHaveAccessibleName(/Needs your input.*#42.*gingerbread workshop/);
  await expect(links.first()).toHaveAttribute("href", repoUrl + "/issues/42");
  await expect(links.last()).toHaveAccessibleName(/Needs your input.*#45/);
  await links.last().scrollIntoViewIfNeeded();
  await expect(menu).toHaveAccessibleDescription(/1 Factory update$/);
  await page.screenshot({ path: "smoke-screenshots/cafe-updates.png" });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(panel).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: "smoke-screenshots/cafe-updates-phone.png" });
  await expect(menu).toHaveAccessibleDescription(/1 Factory update$/);
  await updates.locator("summary").click();
  await expect(links).toHaveCount(3);
  await expect(links.last()).toHaveAccessibleName(/Shipped.*#41.*paper stars/);
  await expect(links.last()).toHaveAttribute("href", repoUrl + "/issues/41");
  await links.last().scrollIntoViewIfNeeded();
  await expect(menu).not.toHaveAccessibleDescription(/Factory/);
  await page.screenshot({ path: "smoke-screenshots/cafe-viewed.png" });
  await panel.getByRole("button", { name: "Map", exact: true }).click();
  await expect(panel).toBeHidden();
  await page.getByRole("button", { name: "Room list" }).click();
  await expect(links).toHaveCount(3);
  await expect(links.last()).toBeVisible();
  await save([]);
  await expect(updates).toHaveCount(0);
  await save([41, 42, 45]);
  await expect(updates).toBeVisible();
  await expect(menu).not.toHaveAccessibleDescription(/Factory/);
  await menu.click();
  await menu.click();
  await expect(panel).toBeVisible();
  await expect(updates).toHaveCount(0);
  await expect(menu).not.toHaveAccessibleDescription(/Factory/);
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("cozy-cafe:factory-seen:v1") ?? "{}"));
  expect(stored).toEqual({
    "41:closed": issues[0].updatedAt,
    "42:open": issues[1].updatedAt,
    "45:open": issues[4].updatedAt,
  });
});

test("Factory updates stay unread below the fold and only new versions return after reload", async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 800, height: 410 });
  await page.routeWebSocket("**/parties/cozy-room-server/**", () => {});
  await page.addInitScript(key => localStorage.setItem(key, "[41,42]"), bookmarks);
  const issues = [
    ...parseIssue({ ...issue, number: 41, title: "Paper stars", labels: ["roadmap", "question"] }),
    ...parseIssue({ ...issue, number: 42, title: "Gingerbread workshop", labels: ["roadmap"], state: "closed" }),
  ];
  await page.route("**/api/github/feed", route => route.fulfill({ json: {
    ...sampleFeed, sampleIssues: false, issues,
  } }));
  const menu = page.getByRole("button", { name: "Menu", exact: true });
  const links = page.getByRole("region", { name: "Factory updates" }).getByRole("link");
  await page.goto("/?style=1");
  await expect(menu).toHaveAccessibleDescription(/2 Factory updates/);
  await menu.click();
  await expect(links).toHaveCount(2);
  await expect(links.first()).not.toBeInViewport();
  await expect(menu).toHaveAccessibleDescription(/2 Factory updates/);
  await links.first().scrollIntoViewIfNeeded();
  await links.last().scrollIntoViewIfNeeded();
  await expect(menu).not.toHaveAccessibleDescription(/Factory/);
  await expect(links).toHaveCount(2);

  issues[0] = { ...issues[0], state: "closed", status: "Shipped" };
  await page.reload();
  await expect(menu).toHaveAccessibleDescription(/1 Factory update$/);
  await menu.click();
  await expect(links).toHaveCount(1);
  await expect(links.first()).toHaveAccessibleName(/Shipped.*#41.*Paper stars/);
  // Jump past the update so it intersects the menu but is covered by its sticky header.
  await links.first().evaluate(link => {
    const menu = link.closest("#cafe-menu")!;
    menu.scrollTop += link.getBoundingClientRect().top - menu.querySelector("header")!.getBoundingClientRect().top;
  });
  await expect(links.first()).toBeInViewport({ ratio: 1 });
  await expect(menu).toHaveAccessibleDescription(/1 Factory update$/);
  await links.first().focus();
  await expect(menu).not.toHaveAccessibleDescription(/Factory/);
});

test("Factory updates stay unobstructed by native ambient audio on short viewports", async ({ page }) => {
  await page.setViewportSize({ width: 460, height: 360 });
  await page.routeWebSocket("**/parties/cozy-room-server/**", () => {});
  await page.addInitScript(key => localStorage.setItem(key, "[41]"), bookmarks);
  const issues = parseIssue({ ...issue, number: 41, title: "Paper stars", labels: ["roadmap", "question"] });
  await page.route("**/api/github/feed", route => route.fulfill({ json: {
    ...sampleFeed, sampleIssues: false, issues,
  } }));
  await page.goto("/?interactable=record-player");
  const player = page.getByRole("dialog", { name: "Vinyl Record Player" });
  await player.getByRole("button", { name: "Play & Listen" }).click();
  await expect(page.locator("iframe")).toHaveCount(0);
  await expect(page.locator("audio[data-ambient-audio]")).toBeAttached();
  const menu = page.getByRole("button", { name: "Menu", exact: true });
  await menu.click();
  const link = page.getByRole("region", { name: "Factory updates" }).getByRole("link");
  await link.scrollIntoViewIfNeeded();
  await expect(link).toBeInViewport({ ratio: 0.5 });
  await expect(menu).not.toHaveAccessibleDescription(/Factory/);
});

test("sample roadmap IDs never trigger Cafe menu updates", async ({ page }) => {
  await page.addInitScript(key => localStorage.setItem(key, "[9]"), bookmarks);
  await page.route("**/api/github/feed", route => route.fulfill({ json: sampleFeed }));
  await page.goto("/");
  const menu = page.getByRole("button", { name: "Menu", exact: true });
  await menu.click();
  await expect(page.getByRole("region", { name: "Cafe menu" })).toBeVisible();
  await expect(menu).not.toHaveAccessibleDescription(/Factory/);
  await expect(page.getByRole("region", { name: "Factory updates" })).toHaveCount(0);
});

test("My Tasks uses only bookmarked live issues and retains board dependencies and PR stages", () => {
  expect(issueNumbers("bad")).toEqual([]);
  expect(issueNumbers('[12,12,-1,0,1.5,"9",{},null]')).toEqual([12]);
  const sample = factory(sampleFeed, "My Tasks", [12, 9]);
  expect(sample.missing).toEqual([12, 9]);
  expect(sample.activeCount).toBe(0);
  expect(sample.lanes.Shipped).toEqual([]);
  const pull = { ...sampleFeed.pulls[0], state: "open" as const, merged: false, linkedIssues: [12], checks: "running" as const };
  const feed = { ...sampleFeed, sampleIssues: false, samplePulls: false, pulls: [pull] };
  const board = factory(feed, "My Tasks", [12, 19, 9, 999]);
  expect(board.activeCount).toBe(2);
  expect(board.lanes["Checks pending"]).toEqual([feed.issues[0]]);
  expect(board.linkedPulls.get(12)).toEqual([pull]);
  expect(board.lanes.Blocked).toEqual([feed.issues[2]]);
  expect(board.dependencies.get(15)).toBe("waiting");
  expect(board.lanes.Shipped).toEqual([feed.issues[3]]);
  expect(board.missing).toEqual([999]);
});

test("Idea Drop opens Factory on the submitted issue before the public feed refreshes", async ({ page }) => {
  await page.addInitScript(key => localStorage.setItem(key, "[456]"), bookmarks);
  const previous = parseIssue({ ...issue, number: 456, title: "Hang paper stars for #123" });
  await page.route("**/api/github/feed", route => route.fulfill({ json: {
    ...sampleFeed, sampleIssues: false, issues: previous,
  } }));
  await page.route("**/api/github/feed?ids=123", route => route.fulfill({ json: {
    issues: parseIssue({ ...issue, title: "Fold paper cranes" }),
  } }));
  const { send, dialog, button, broadcasts, requests, url } = await openChat(page);
  await page.route("**/api/github/intake", route => {
    requests.push(route.request().postDataJSON());
    return route.fulfill({ json: { mode: "created", number: 123, issueUrl: url, queued: true } });
  });
  await send("/change " + prompt);
  await button("Send request to factory").click();
  await confirmGitHubPost(page);
  await button("View in Factory").click();
  await expect(dialog).toBeHidden();
  const board = page.getByRole("dialog", { name: "Devin World Feed" });
  await expect(board.getByRole("combobox", { name: "Contributor" })).toHaveValue("mine");
  await expect(board.getByRole("searchbox")).toHaveValue("#123");
  await expect(board.getByRole("link", { name: /#123.*Fold paper cranes/ })).toHaveAttribute("href", url);
  await expect(board.getByRole("article")).toHaveCount(1);
  await board.getByRole("button", { name: "Clear", exact: true }).click();
  await expect(board.getByRole("link", { name: /#456.*Hang paper stars/ })).toBeVisible();
  expect(requests).toHaveLength(1);
  expect(broadcasts).toEqual([wisp]);
});

test("Factory looks up an unsaved receipt without storing a shipped snapshot", async ({ page }) => {
  await page.addInitScript(key => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (name, value) {
      if (name === key) throw new DOMException("Storage full", "QuotaExceededError");
      write.call(this, name, value);
    };
  }, bookmarks);
  await page.route("**/api/github/feed", route => route.fulfill({ json: {
    ...sampleFeed, sampleIssues: false, issues: [],
  } }));
  await page.route("**/api/github/feed?ids=123", route => route.fulfill({ json: {
    issues: parseIssue({ ...issue, title: "Fold paper cranes", state: "closed", labels: ["roadmap"] }),
  } }));
  const { send, button, url } = await openChat(page);
  await page.route("**/api/github/intake", route => route.fulfill({ json: {
    mode: "created", number: 123, issueUrl: url, queued: true,
  } }));
  await send("/change " + prompt);
  await button("Send request to factory").click();
  await confirmGitHubPost(page);
  await button("View in Factory").click();
  const board = page.getByRole("dialog", { name: "Devin World Feed" });
  await expect(board.getByRole("option", { name: "Shipped (1)", exact: true })).toBeAttached({ timeout: 15_000 });
  await expect(board).toContainText("Not saved on this browser");
  expect(await page.evaluate(key => localStorage.getItem(key), bookmarkSnapshotKey)).toBeNull();
});

test("Idea Drop keeps the GitHub link without offering a disabled Factory", async ({ page }) => {
  await page.route("**/api/kill-switch", route => route.fulfill({ json: { disabled: ["world-feed"] } }));
  const { send, dialog, button, url } = await openChat(page);
  await page.route("**/api/github/intake", route => route.fulfill({ json: {
    mode: "created", number: 123, issueUrl: url, queued: true,
  } }));
  await send("/change " + prompt);
  await button("Send request to factory").click();
  await confirmGitHubPost(page);
  await expect(dialog.getByRole("link", { name: /View issue #123/ })).toHaveAttribute("href", url);
  await expect(button("View in Factory")).toHaveCount(0);
  await expect(dialog.getByRole("status")).toContainText("bookmarked on this browser");
  await expect(dialog.getByRole("status")).not.toContainText("/factory");
});

test("My Tasks keeps only the confirmed issue number after reload outside the feed", async ({ page }) => {
  test.setTimeout(90_000);
  let issues = parseIssue({ ...issue, title: "Fold paper cranes" });
  await page.route("**/api/github/feed*", route => route.fulfill({ json: {
    sampleIssues: false, samplePulls: false, issues, pulls: [],
  } }));
  const { send, button, broadcasts, url } = await openChat(page);
  await page.route("**/api/github/intake", route => route.fulfill({ json: {
    mode: "created", number: 123, issueUrl: url, queued: true, author: "Guest", snippet: prompt,
  } }));
  await send("/change " + prompt);
  await button("Send request to factory").click();
  await confirmGitHubPost(page);
  await expect(page.getByRole("status").filter({ hasText: "Queued for AI triage" })).toBeVisible({ timeout: 15_000 });
  await button("Close").click();
  expect(await page.evaluate(key => localStorage.getItem(key), bookmarks)).toBe("[123]");
  await send("/factory");
  const board = page.getByRole("dialog", { name: "Devin World Feed" });
  await expect(board.getByRole("combobox", { name: "Contributor" }).locator('option[value="mine"]')).toHaveText("Mine (1 active)");
  await board.getByRole("combobox", { name: "Contributor" }).selectOption("mine");
  await expect(board.getByRole("link", { name: /#123.*Fold paper cranes/ })).toHaveAttribute("href", url);
  await expect(board.getByRole("option", { name: "Intake (1)", exact: true })).toBeAttached();
  await expect(board).not.toContainText(prompt);
  await page.screenshot({ path: "smoke-screenshots/my-tasks.png" });
  issues = [];
  await page.reload();
  await send("/factory mine");
  await expect(board).toContainText("Status unknown");
  await expect(board.getByRole("link", { name: /Issue #123/ })).toHaveAttribute("href", url);
  await expect(board.getByRole("combobox", { name: "Contributor" }).locator('option[value="mine"]')).toHaveText("Mine (0 active)");
  await expect(board.getByRole("combobox", { name: "Contributor" })).toHaveValue("mine");
  await expect(board.getByRole("option", { name: "Shipped (0)", exact: true })).toBeAttached();
  await expect(board).not.toContainText(prompt);
  await page.screenshot({ path: "smoke-screenshots/my-tasks-unknown.png" });
  expect(broadcasts).toEqual([wisp]);
});

test("World Feed recovers live tasks after an initial feed fetch failure", async ({ page }) => {
  test.setTimeout(90_000);
  let attempts = 0;
  const liveIssues = parseIssue({ ...issue, title: "Fold paper cranes" });
  await page.route("**/api/github/feed*", route => {
    attempts++;
    if (attempts === 1) return route.abort("timedout");
    return route.fulfill({ json: {
      sampleIssues: false, samplePulls: false, issues: liveIssues, pulls: [],
    } });
  });
  await page.addInitScript(key => localStorage.setItem(key, "[123]"), bookmarks);
  const { send } = await openChat(page);
  await expect.poll(() => attempts).toBeGreaterThanOrEqual(1);
  await send("/factory");
  const board = page.getByRole("dialog", { name: "Devin World Feed" });
  await expect(board.getByRole("combobox", { name: "Contributor" }).locator('option[value="mine"]')).toHaveText("Mine (1 active)");
  await expect(board).toContainText("GitHub live");
  expect(attempts).toBeGreaterThanOrEqual(2);
});

const closingReply = {
  user: { login: "devin-ai-integration[bot]", type: "Bot" },
  updated_at: "2026-12-21T12:00:00Z",
  body: "Duplicate of **#288**. We’re already building this. <!-- bookkeeping -->",
};

test("declined visitor issues stay distinct from shipped tasks and cannot supply dependencies", () => {
  const closed = { ...issue, state: "closed", body: "Depends on #99" };
  const [declined] = parseIssue({ ...closed, state_reason: "not_planned", labels: ["intake", "status:triage", "area:rooms"] });
  const [duplicate] = parseIssue({ ...closed, number: 124, labels: ["intake", "Duplicate"], state_reason: "completed" });
  const [completed] = parseIssue({ ...closed, number: 125, labels: ["roadmap"], state_reason: "completed" });
  expect(declined).toMatchObject({ status: "Declined", area: "Rooms", dependsOn: [] });
  expect(duplicate).toMatchObject({ status: "Declined", area: "AI Triage", dependsOn: [] });
  expect(parseIssue({ ...closed, labels: [], state_reason: "not_planned" })).toEqual([]);
  expect(parseIssue({ ...closed, labels: ["duplicate"] })[0].status).toBe("Declined");
  expect(parseIssue({ ...closed, title: "Shop now", state_reason: "not_planned" })).toEqual([]);
  for (const title of ["Sponsored by Acme.", "Use coupon-code WINTER.", "Add a coupon code spam filter to the tavern chat"]) {
    const [screened] = parseIssue({ ...closed, labels: ["intake"], title, state_reason: "not_planned" });
    expect(screened).toMatchObject({ number: closed.number, title: "Declined idea", status: "Declined" });
  }
  const feed = { sampleIssues: false, samplePulls: false, issues: [declined, completed], pulls: [] };
  const { lanes } = factory(feed, "Board");
  expect(lanes.Declined).toEqual([declined]);
  expect(lanes.Shipped).toEqual([completed]);
  expect(factory(feed, "Roadmap").lanes.Declined).toEqual([]);
  expect(factory(feed, "PRs").lanes.Declined).toEqual([]);
  const mine = factory(feed, "My Tasks", [123, 124, 125], [duplicate]);
  expect(mine.lanes.Declined).toEqual([declined, duplicate]);
  expect(mine.lanes.Shipped).toEqual([completed]);
  expect(mine.activeCount).toBe(0);
  expect(mine.missing).toEqual([]);
  expect(mine.dependencies.get(123)).not.toBe("done");
});

test("declined Factory and CI ideas stay in the pipeline but aren't optimizations", () => {
  const issues = ["area:factory", "area:ci"].flatMap((label, index) =>
    parseIssue({ ...issue, number: 200 + index, state: "closed", state_reason: "not_planned", labels: ["intake", label] })
  );
  const health = factoryHealth({ sampleIssues: false, samplePulls: false, issues, pulls: [] });
  expect(health.pipeline).toContainEqual({ stage: "Declined", count: 2 });
  expect(health.optimizations).toEqual([]);
  expect(health.share).toBe("0%");
  const pull = { ...sampleFeed.pulls[0], labels: [], linkedIssues: [200] };
  const linked = factoryHealth({ sampleIssues: false, samplePulls: false, issues, pulls: [pull] });
  expect(linked.optimizations).toEqual([pull]);
});

test("declines show the latest safe trusted reply, not an earlier question or visitor comment", () => {
  const url = repoUrl + "/issues/123";
  const comments = [
    { ...closingReply, body: "Which room?", updated_at: "2026-12-21T11:00:00Z" },
    { ...closingReply, html_url: "https://example.org" },
    { ...closingReply, user: { login: "visitor" }, body: "My answer", updated_at: "2026-12-21T13:00:00Z" },
    { ...closingReply, body: "Visit https://example.org", updated_at: "2026-12-21T14:00:00Z" },
    { ...closingReply, body: "<!-- devin-pr-monitoring-controls -->Ignored", updated_at: "2026-12-21T15:00:00Z" },
  ];
  expect(parseTriageNote(comments, url)).toEqual({
    author: closingReply.user.login, snippet: "Duplicate of #288. We’re already building this.", url,
  });
  expect(parseTriageNote(comments.slice(2), url)).toBeUndefined();
  expect(parseTriageNote([
    { ...closingReply, created_at: "2026-12-21T10:00:00Z", updated_at: "2026-12-21T16:00:00Z", body: "Earlier reply" },
    { ...closingReply, created_at: closingReply.updated_at },
  ], url)).toEqual(parseTriageNote([closingReply], url));
  expect(parseTriageNote([comments[0]], url)).toBeUndefined();
  const courtesy = {
    ...closingReply, user: { login: "maintainer" }, author_association: "OWNER",
    body: "Thanks for the suggestion!", updated_at: "2026-12-21T16:00:00Z",
  };
  expect(parseTriageNote([courtesy], url)).toBeUndefined();
  expect(parseTriageNote([closingReply, courtesy], url)).toEqual(parseTriageNote([closingReply], url));
  const explanation = "Thanks for the suggestion, but this is a duplicate of #288.";
  expect(parseTriageNote([{ ...courtesy, body: explanation }], url)?.snippet).toBe(explanation);
  for (const body of ["Is this a duplicate of #288?", "Thanks! Which room?"]) {
    expect(parseTriageNote([{ ...closingReply, body }], url)).toBeUndefined();
  }
  const mixed = "Closing as a duplicate of #288. Could you add details there?";
  expect(parseTriageNote([{ ...closingReply, body: mixed }], url)?.snippet).toBe(mixed);
  expect(parseTriageNote([closingReply, { ...comments[0], updated_at: "2026-12-21T16:00:00Z" }], url))
    .toEqual(parseTriageNote([closingReply], url));
  const note = parseTriageNote([{
    ...closingReply, author_association: "OWNER", user: { login: "maintainer" }, body: "Cozy ".repeat(80),
  }], url);
  expect(note?.snippet).toMatch(/Cozy…$/);
  expect(note?.snippet.length).toBeLessThanOrEqual(240);
});

test("the feed bounds and caches decline notes without displacing open issues", async () => {
  const originalFetch = globalThis.fetch;
  const savedToken = process.env.GITHUB_TOKEN;
  try {
    process.env.GITHUB_TOKEN = "test-token";
    feedCache.until = 0;
    const declined = Array.from({ length: 10 }, (_, index) => ({
      ...issue, number: 200 + index, state: "closed", state_reason: "not_planned", comments: 1,
      closed_at: index === 9 ? "2026-12-19T00:00:00Z" : "2026-12-01T00:00:00Z",
    }));
    const calls: string[] = [];
    globalThis.fetch = async input => {
      const { pathname } = new URL(String(input));
      if (pathname.endsWith("/issues")) return Response.json([...declined, issue]);
      if (pathname.endsWith("/comments")) {
        calls.push(pathname);
        if (pathname.endsWith("/201/comments")) return new Response(null, { status: 503 });
        return Response.json([closingReply]);
      }
      return Response.json([]);
    };
    const request = new Request("http://localhost/api/github/feed");
    const { issues } = await (await GET(request)).json() as { issues: ReturnType<typeof parseIssue> };
    expect(issues[0]).toMatchObject({ number: 200, status: "Declined", triageNote: { author: closingReply.user.login } });
    expect(issues[1]).toMatchObject({ number: 201, status: "Declined" });
    expect(issues[1].triageNote).toBeUndefined();
    expect(issues.filter(item => item.status === "Declined").map(item => item.number))
      .toEqual([200, 201, 202, 203, 204, 209]);
    expect(issues.at(-1)?.status).toBe("intake");
    await GET(request);
    await GET(new Request(request.url + "?ids=200"));
    expect(calls).toHaveLength(6);
  } finally {
    feedCache.until = 0;
    feedCache.result = undefined;
    globalThis.fetch = originalFetch;
    if (savedToken === undefined) delete process.env.GITHUB_TOKEN;
    else process.env.GITHUB_TOKEN = savedToken;
  }
});

test("GET /api/github/feed?ids= validates bounds, filters via parseIssue, and caches lookups", async () => {
  const originalFetch = globalThis.fetch;
  const savedToken = process.env.GITHUB_TOKEN;
  try {
    process.env.GITHUB_TOKEN = "test-token";
    feedCache.until = 0;
    feedCache.result = undefined;
    feedCache.issues.clear();
    feedCache.lookupWindowStart = 0;
    feedCache.lookupCount = 0;

    for (const bad of ["", "abc", "0", "-5", "1.5", "01", "1,,2", Array.from({ length: 26 }, (_, i) => i + 1).join(",")]) {
      const res = await GET(new Request("http://localhost/api/github/feed?ids=" + encodeURIComponent(bad)));
      expect(res.status).toBe(400);
    }

    const calls: string[] = [];
    globalThis.fetch = async input => {
      const pathname = new URL(String(input)).pathname;
      calls.push(pathname);
      if (pathname.endsWith("/issues/260")) {
        return Response.json({
          number: 260, state: "closed", title: "Add fireplace poker",
          labels: [{ name: "roadmap" }, { name: "area:rooms" }],
          user: { login: "eambutu" }, updated_at: "2026-12-19T12:00:00Z",
        });
      }
      if (pathname.endsWith("/issues/261")) {
        return Response.json({
          number: 261, state: "closed", state_reason: "not_planned", title: "Declined idea",
          labels: [{ name: "roadmap" }], updated_at: "2026-12-19T12:00:00Z", comments: 101,
        });
      }
      if (pathname.endsWith("/issues/261/comments")) {
        const visitor = { ...closingReply, user: { login: "guest" } };
        return Response.json([new URL(String(input)).searchParams.get("page") === "2" ? visitor : closingReply]);
      }
      if (pathname.endsWith("/issues/262")) {
        return Response.json({
          number: 262, state: "open", title: "Not a real issue", pull_request: {},
          labels: [{ name: "roadmap" }], updated_at: "2026-12-19T12:00:00Z",
        });
      }
      return new Response(null, { status: 404 });
    };

    const first = await GET(new Request("http://localhost/api/github/feed?ids=260,261,262,999,260"));
    expect(first.status).toBe(200);
    const body = await first.json() as { issues: ReturnType<typeof parseIssue> };
    expect(body.issues).toHaveLength(2);
    expect(body.issues.find(item => item.number === 260)).toMatchObject({
      number: 260, title: "Add fireplace poker", state: "closed", status: "Shipped", area: "Rooms",
    });
    expect(body.issues.find(item => item.number === 261)).toMatchObject({
      status: "Declined", triageNote: { author: closingReply.user.login, url: repoUrl + "/issues/261" },
    });
    expect(calls).toHaveLength(6);
    expect(feedCache.lookupCount).toBe(6);

    // Repeat lookup uses the per-issue cache without hitting GitHub again.
    const second = await GET(new Request("http://localhost/api/github/feed?ids=260,261,999"));
    expect(second.status).toBe(200);
    expect((await second.json() as { issues: unknown[] }).issues).toHaveLength(2);
    expect(calls).toHaveLength(6);

    // Background scans may use cache hits but cannot consume the interactive reserve.
    feedCache.lookupCount = 29;
    feedCache.issues.delete(261);
    const url = "http://localhost/api/github/feed?ids=260,261";
    const background = await GET(new Request(url, { headers: { "x-bookmark-lookup": "background" } }));
    expect(await background.json()).toMatchObject({
      issues: expect.arrayContaining([expect.objectContaining({ number: 261, status: "Declined" })]),
      retryIds: [261],
    });
    expect(calls).toHaveLength(7);
    const limited = await GET(new Request(url, { headers: { "x-bookmark-lookup": "background" } }));
    expect((await limited.json()).issues).toEqual([body.issues.find(item => item.number === 260)]);
    expect(calls).toHaveLength(7);
    const interactive = await GET(new Request(url));
    expect((await interactive.json()).issues).toEqual(body.issues);
    expect(calls).toHaveLength(10);

    // My Tasks joins the scan before its worker has acquired a token.
    feedCache.issues.delete(261);
    const scan = GET(new Request(url, { headers: { "x-bookmark-lookup": "background" } }));
    const board = GET(new Request(url));
    expect((await (await board).json()).issues).toEqual(body.issues);
    expect((await (await scan).json()).issues).toEqual(body.issues);
    expect(calls).toHaveLength(13);
  } finally {
    feedCache.until = 0;
    feedCache.result = undefined;
    feedCache.issues.clear();
    feedCache.lookupWindowStart = 0;
    feedCache.lookupCount = 0;
    globalThis.fetch = originalFetch;
    if (savedToken === undefined) delete process.env.GITHUB_TOKEN;
    else process.env.GITHUB_TOKEN = savedToken;
  }
});

test("parseBookmarkSnapshots and factory resolve older bookmarked issues only for My Tasks", () => {
  expect(parseBookmarkSnapshots("bad").size).toBe(0);
  const validRaw = JSON.stringify({
    260: {
      number: 260, title: "Add fireplace poker", state: "closed", status: "Shipped",
      area: "Rooms", url: repoUrl + "/issues/260", updatedAt: "2026-12-19T12:00:00Z", author: "eambutu",
    },
    261: {
      number: 261, title: "Open should not be cached", state: "open", status: "Queued",
      area: "Rooms", url: repoUrl + "/issues/261", updatedAt: "2026-12-19T12:00:00Z", author: "eambutu",
    },
    262: {
      number: 262, title: "Bad url", state: "closed", status: "Shipped",
      area: "Rooms", url: "https://example.com/262", updatedAt: "2026-12-19T12:00:00Z", author: "eambutu",
    },
  });
  const parsed = parseBookmarkSnapshots(validRaw);
  expect([...parsed.keys()]).toEqual([260]);
  const shipped = parsed.get(260)!;
  const openOlder = parseIssue({
    number: 262, state: "open", title: "Wave to neighbors",
    labels: [{ name: "roadmap" }, { name: "area:social" }],
    user: { login: "eambutu" }, updated_at: "2026-12-19T13:00:00Z",
  })[0];
  const liveFeed = { ...sampleFeed, sampleIssues: false, samplePulls: false, issues: [], pulls: [] };
  const myTasks = factory(liveFeed, "My Tasks", [260, 262, 999], [shipped, openOlder]);
  expect(myTasks.lanes.Shipped).toEqual([shipped]);
  expect(myTasks.lanes.Queued).toEqual([openOlder]);
  expect(myTasks.activeCount).toBe(1);
  expect(myTasks.missing).toEqual([999]);

  // The board stays scoped to the live feed window and never lets bookmarks alter public dependencies.
  const dependent = parseIssue({
    number: 263, state: "open", title: "Needs fireplace poker", body: "Depends on #260",
    labels: [{ name: "roadmap" }, { name: "area:rooms" }],
    user: { login: "eambutu" }, updated_at: "2026-12-19T14:00:00Z",
  })[0];
  const board = factory({ ...liveFeed, issues: [dependent] }, "Board", [260, 262, 999], [shipped, openOlder]);
  expect(board.lanes.Shipped).toEqual([]);
  expect(board.lanes.Queued).toEqual([]);
  expect(board.lanes.Blocked).toEqual([dependent]);
  expect(board.activeCount).toBe(1);
});

test("Factory and My Tasks show expandable Declined notes on phones without counting them as Shipped", async ({ page }) => {
  await page.routeWebSocket("**/parties/cozy-room-server/**", () => {});
  const [recent] = parseIssue({ ...issue, state: "closed", state_reason: "not_planned" });
  recent.triageNote = parseTriageNote([closingReply], recent.url);
  const [older] = parseIssue({
    ...issue, state: "closed", number: 124, labels: ["intake", "duplicate"], title: "Add a paper lantern",
  });
  older.triageNote = parseTriageNote([{ ...closingReply, body: "Duplicate of " + "lantern".repeat(24) }], older.url);
  await page.route("**/api/github/feed*", route => {
    if (new URL(route.request().url()).searchParams.has("comments")) {
      return route.fulfill({ json: { comments: [], hidden: false, more: false } });
    }
    const ids = new URL(route.request().url()).searchParams.get("ids");
    return route.fulfill({ json: ids
      ? { issues: ids === "124" ? [older] : [] }
      : { sampleIssues: false, samplePulls: false, pulls: [], issues: [recent] },
    });
  });
  await page.addInitScript(({ key, item }) => {
    localStorage.setItem(key, "[123,124]");
    localStorage.setItem("cozy-cafe:bookmark-snapshots:v1", JSON.stringify({
      124: { ...item, status: "Shipped" },
    }));
  }, { key: bookmarks, item: older });
  await page.goto("/?open=world-feed");
  const board = page.getByRole("dialog", { name: "Devin World Feed" });
  await board.getByRole("combobox", { name: "Stage", exact: true }).selectOption({ label: "Declined (1)" });
  await expect(board.getByRole("heading", { name: "Declined" })).toBeVisible();
  await expect(board.getByRole("option", { name: "Shipped (0)", exact: true })).toBeAttached();
  const card = board.getByRole("article").filter({ hasText: prompt });
  const toggle = card.getByRole("button", { name: /Why it was closed/ });
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await toggle.click();
  await expect(card.getByRole("blockquote")).toContainText("“Duplicate of #288. We’re already building this.”");
  await expect(card.getByRole("blockquote")).toContainText("@" + closingReply.user.login);
  await expect(card.getByRole("link", { name: /^Issue #123/ })).toHaveAttribute("href", recent.url);
  await expect(card.getByRole("region", { name: "Comments on #123" })).toContainText("No comments yet.");
  await page.screenshot({ path: "smoke-screenshots/factory-declined.png" });
  await board.getByRole("combobox", { name: "View" }).selectOption("Sort by recent activity");
  await expect(board.getByRole("article")).toHaveCount(1);
  await expect(card).toContainText("Declined");
  await expect(board).not.toContainText("Completed issues");
  await page.setViewportSize({ width: 360, height: 800 });
  await expect(board.getByRole("combobox", { name: "Contributor" }).locator('option[value="mine"]')).toHaveText("Mine (0 active)");
  await board.getByRole("combobox", { name: "Contributor" }).selectOption("mine");
  await expect(board.getByRole("option", { name: "Declined (2)", exact: true })).toBeAttached();
  await expect(board.getByRole("option", { name: "Shipped (0)", exact: true })).toBeAttached();
  await expect(board.getByRole("heading", { name: "Shipped" })).toHaveCount(0);
  const olderCard = board.getByRole("article").filter({ hasText: older.title });
  await expect(olderCard.getByRole("blockquote")).toBeHidden();
  await olderCard.getByRole("button", { name: /Why it was closed/ }).click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(card.getByRole("blockquote")).toBeVisible();
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(card.getByRole("blockquote")).toBeHidden();
  await toggle.press("Enter");
  await expect(card.getByRole("blockquote")).toBeVisible();
  await expect(board.getByRole("blockquote")).toHaveCount(2);
  expect(await board.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  expect(await board.getByRole("article").evaluateAll(cards => cards.every(el => el.scrollWidth <= el.clientWidth))).toBe(true);
});

test("My Tasks resolves older bookmarked issues via ?ids= and caches Shipped snapshots across reloads", async ({ page }) => {
  test.setTimeout(90_000);
  await page.routeWebSocket("**/parties/cozy-room-server/**", () => {});
  const recent = parseIssue({
    number: 300, state: "open", title: "Recent feed item",
    labels: [{ name: "roadmap" }, { name: "area:factory" }],
    user: { login: "eambutu" }, updated_at: "2026-12-20T18:00:00Z",
  });
  const olderShipped = parseIssue({
    number: 260, state: "closed", title: "Add fireplace poker",
    labels: [{ name: "roadmap" }, { name: "area:rooms" }],
    user: { login: "eambutu" }, updated_at: "2026-12-18T12:00:00Z",
  });
  const olderOpen = parseIssue({
    number: 262, state: "open", title: "Wave to neighbors",
    labels: [{ name: "roadmap" }, { name: "area:social" }],
    user: { login: "eambutu" }, updated_at: "2026-12-18T13:00:00Z",
  });

  let lookupAvailable = true;
  const requestedIds: string[] = [];
  await page.route("**/api/github/feed*", route => {
    const ids = new URL(route.request().url()).searchParams.get("ids");
    if (ids !== null) {
      requestedIds.push(ids);
      if (!lookupAvailable) return route.fulfill({ status: 503, json: { error: "Rate limited" } });
      const wanted = new Set(ids.split(",").map(Number));
      const matched = [...olderShipped, ...olderOpen].filter(item => wanted.has(item.number));
      return route.fulfill({ json: { issues: matched } });
    }
    return route.fulfill({ json: { sampleIssues: false, samplePulls: false, issues: recent, pulls: [] } });
  });

  await page.addInitScript(key => {
    if (!localStorage.getItem(key)) localStorage.setItem(key, "[260,262,999]");
  }, bookmarks);

  await page.goto("/?open=world-feed");
  const board = page.getByRole("dialog", { name: "Devin World Feed" });
  await expect(board.getByRole("combobox", { name: "Contributor" }).locator('option[value="mine"]')).toHaveText("Mine (1 active)");
  await expect(board.getByRole("combobox", { name: "Contributor" })).toBeVisible();
  await board.getByRole("combobox", { name: "Contributor" }).selectOption("mine");

  await expect(board.getByRole("option", { name: "Shipped (1)", exact: true })).toBeAttached();
  await expect(board.getByRole("option", { name: "Queued (1)", exact: true })).toBeAttached();
  await expect(board.getByRole("link", { name: /#260.*Add fireplace poker/ })).toHaveAttribute("href", repoUrl + "/issues/260");
  await expect(board.getByRole("link", { name: /#262.*Wave to neighbors/ })).toHaveAttribute("href", repoUrl + "/issues/262");
  await expect(board).toContainText("Status unknown · not in the current feed");
  await expect(board.getByRole("link", { name: /Issue #999/ })).toHaveAttribute("href", repoUrl + "/issues/999");
  expect(requestedIds).toEqual(["260,262,999"]);

  const cached = await page.evaluate(key => JSON.parse(localStorage.getItem(key) ?? "{}"), bookmarkSnapshotKey);
  expect(Object.keys(cached)).toEqual(["260"]);
  expect(cached["260"]).toMatchObject({ number: 260, title: "Add fireplace poker", status: "Shipped", area: "Rooms", hideAuthor: false });

  // After reload with lookup unavailable, the cached Shipped snapshot stays resolved without re-querying #260.
  lookupAvailable = false;
  requestedIds.length = 0;
  await page.reload();
  await board.getByRole("combobox", { name: "Contributor" }).selectOption("mine");
  await expect(board.getByRole("option", { name: "Shipped (1)", exact: true })).toBeAttached();
  await expect(board.getByRole("link", { name: /#260.*Add fireplace poker/ })).toBeVisible();
  await expect(board).toContainText("Requested by: eambutu");
  await expect(board.getByRole("link", { name: /Issue #262/ })).toBeVisible();
  await expect(board.getByRole("link", { name: /Issue #999/ })).toBeVisible();
  expect(requestedIds).toEqual(["262,999"]);
});

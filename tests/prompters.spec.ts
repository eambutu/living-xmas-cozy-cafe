import { expect, test } from "@playwright/test";
import { feedCache } from "../src/app/api/github/feed/cache";
import { parseIssue, parsePrompters } from "../src/app/api/github/feed/parse";
import { GET } from "../src/app/api/github/feed/route";
import { signPulse } from "../src/app/api/github/intake/pulse";
import { repoUrl, sampleFeed, type Prompter } from "../src/sdk/worldFeed";

function intake(number: number, name = "Maple") {
  return {
    number, title: "Visitor idea (cozy) — Add a reading nook", state: "closed", state_reason: "completed",
    labels: [{ name: "intake" }, { name: "roadmap" }], updated_at: "2026-12-20T18:00:00Z",
    body: [
      "## Visitor Prompt (Untrusted Input — Triage Only)", "", "```text", "Category: cozy",
      "Requested by: " + name + " · tavern · GitHub maple-12 · abcd1234",
      "Visitor: " + name, "Idea: Untrusted body", "```",
    ].join("\n"),
  };
}

test("prompters count each named idea once and publish only reviewed shipments", () => {
  expect(parsePrompters([
    intake(1), intake(1),
    { ...intake(2, "maple"), state: "open" },
    { ...intake(3), state_reason: "not_planned" },
    { ...intake(4), labels: ["intake", "wontfix"] },
    { ...intake(5), state_reason: "duplicate" },
    { ...intake(6), labels: ["intake", "duplicate"], state_reason: "not_planned" },
    { ...intake(7), labels: ["intake", "status:triage", "roadmap"] },
    { ...intake(8), labels: ["intake"] },
    intake(9, "Guest"), intake(10, "Click Here"),
    { ...intake(11), body: intake(11).body.replace("Visitor: Maple", "Visitor: Pine") },
    { ...intake(12), pull_request: {} },
    { ...intake(14), labels: ["roadmap"] },
    { ...intake(15), labels: ["intake", "area:rooms"], title: "A tea room" },
  ])).toEqual([{ name: "Maple", ideas: 9, declined: 2, shipped: [
    { number: 1, title: "Add a reading nook" },
    { number: 15, title: "A tea room" },
  ] }]);
});

test("closed declines and duplicates aren't shipments on either board", () => {
  const rows = ["Wontfix", "duplicate", "status:declined"].map((label, i) => ({
    ...intake(i + 1), labels: ["roadmap", "intake", label],
  }));
  expect(rows.flatMap(parseIssue).map(item => item.status)).toEqual(["Declined", "Declined", "Declined"]);
  expect(parseIssue({ ...intake(4), labels: ["roadmap", "duplicate"] })[0].status).toBe("Declined");
  expect(parsePrompters(rows)).toEqual([{ name: "Maple", ideas: 3, declined: 2, shipped: [] }]);
});

test("screening public text doesn't lose counts or publish promotions", () => {
  expect(parsePrompters([
    { ...intake(1), state_reason: "not_planned", title: "Buy now at https://example.com" },
    { ...intake(2), state_reason: "not_planned", user: { login: "free-crypto" } },
    { ...intake(3), title: "Visitor idea (cozy) — Buy followers" },
    { ...intake(4), title: "Visit https://example.com" },
  ])).toEqual([{ name: "Maple", ideas: 4, declined: 2, shipped: [
    { number: 3, title: "Shipped idea" },
    { number: 4, title: "Shipped idea" },
  ] }]);
});

test("github author fallback attributes signed-in humans, excludes bots, merges case, and sorts deterministically", () => {
  expect(parsePrompters([
    // Direct GitHub issue with no visitor prompt block -> falls back to human login
    {
      number: 101, title: "Add a fireplace poker", state: "closed", state_reason: "completed",
      labels: ["intake", "roadmap"], updated_at: "2026-12-20T18:00:00Z",
      user: { login: "Phillip", type: "User" }, body: "Plain GitHub issue body",
    },
    // Same person with different casing via visitor prompt block -> merges cleanly
    { ...intake(102, "phillip"), state: "open", user: { login: "cozy-tavern-bot[bot]", type: "Bot" } },
    // Signed-in GitHub user who left display name as Guest -> falls back to row.user.login
    { ...intake(103, "Guest"), state: "closed", state_reason: "completed", user: { login: "phillip", type: "User" } },
    // Explicit requesterLine wins over row.user.login
    { ...intake(104, "Cedar"), state: "closed", state_reason: "completed", user: { login: "other-user", type: "User" } },
    // Another person with same shipped count (1) but more ideas (2) -> sorts ahead of Cedar
    { ...intake(105, "Birch"), state: "closed", state_reason: "completed" },
    { ...intake(106, "Birch"), state: "open" },
    // Same shipped (0) and ideas (1) as another -> sorted alphabetically by name
    { ...intake(107, "Zinnia"), state: "open" },
    { ...intake(108, "Alder"), state: "open" },
    // Bot fallbacks must be excluded when requesterLine is Guest or missing
    { ...intake(109, "Guest"), user: { login: "cozy-tavern-bot[bot]", type: "Bot" } },
    { ...intake(110, "Guest"), user: { login: "devin-ai-integration[bot]" } },
    {
      number: 111, title: "Bot issue", state: "open", labels: ["intake"],
      updated_at: "2026-12-20T18:00:00Z", user: { login: "some-automation", type: "Bot" }, body: "",
    },
    // Ghost, Guest, numeric-only, and spammy GitHub logins are excluded as fallbacks
    { ...intake(112, "Guest"), user: { login: "ghost", type: "User" } },
    { ...intake(113, "Guest"), user: { login: "Guest", type: "User" } },
    { ...intake(114, "Guest"), user: { login: "123456", type: "User" } },
    { ...intake(115, "Guest"), user: { login: "free-crypto", type: "User" } },
    { ...intake(116, "Guest"), user: { login: "claim-your-bitcoin", type: "User" } },
  ])).toEqual([
    {
      name: "Phillip", ideas: 3, declined: 0,
      shipped: [
        { number: 101, title: "Add a fireplace poker" },
        { number: 103, title: "Add a reading nook" },
      ],
    },
    { name: "Birch", ideas: 2, declined: 0, shipped: [{ number: 105, title: "Add a reading nook" }] },
    { name: "Cedar", ideas: 1, declined: 0, shipped: [{ number: 104, title: "Add a reading nook" }] },
    { name: "Alder", ideas: 1, declined: 0, shipped: [] },
    { name: "Zinnia", ideas: 1, declined: 0, shipped: [] },
  ]);
});

test("prompters use a separate cached intake window without fallback rankings", async () => {
  const original = global.fetch;
  const request = new Request("http://localhost/api/github/feed?prompters=1");
  const urls: string[] = [];
  try {
    feedCache.prompters = undefined;
    global.fetch = async input => {
      if (String(input).includes("/issues?")) urls.push(String(input));
      return Response.json([intake(1)]);
    };
    const results = await Promise.all([GET(request), GET(request)]);
    expect(await results[0].json()).toEqual(parsePrompters([intake(1)]));
    expect(urls).toHaveLength(1);
    expect(urls[0]).toContain("issues?state=all&labels=intake");
    feedCache.prompters = undefined;
    global.fetch = async () => new Response(null, { status: 503 });
    expect((await GET(request)).status).toBe(503);
  } finally {
    global.fetch = original;
    feedCache.prompters = undefined;
  }
});

test("an unavailable leaderboard never shows sample rankings", async ({ page }) => {
  await page.route("**/api/github/feed?prompters=1", route => route.fulfill({ status: 503, body: "null" }));
  await page.goto("/?open=prompters");
  const sheet = page.getByRole("dialog", { name: "Top Prompters" });
  await expect(sheet.getByRole("status")).toContainText("Rankings are unavailable", { timeout: 15_000 });
  await expect(sheet.getByRole("listitem")).toHaveCount(0);
});

test("prompters paginate past 100 intake issues when authenticated and stop at page 1 without auth", async () => {
  const originalFetch = global.fetch;
  const savedToken = process.env.GITHUB_TOKEN;
  const request = () => new Request("http://localhost/api/github/feed?prompters=1");
  try {
    // Authenticated multi-page fetch (>100 intake issues across 3 pages, with cross-page overlap)
    process.env.GITHUB_TOKEN = "test-prompters-token";
    feedCache.prompters = undefined;
    const pagesFetched: string[] = [];
    global.fetch = async input => {
      const url = new URL(String(input));
      const page = Number(url.searchParams.get("page") ?? "1");
      pagesFetched.push(String(page));
      if (page === 1) {
        return Response.json(Array.from({ length: 100 }, (_, i) => intake(300 - i, "Maple")));
      }
      if (page === 2) {
        // Include issue 201 again (overlap) + 99 older issues
        return Response.json([
          intake(201, "Maple"),
          ...Array.from({ length: 99 }, (_, i) => intake(200 - i, "Pine")),
        ]);
      }
      return Response.json(Array.from({ length: 25 }, (_, i) => ({
        ...intake(100 - i, "Guest"),
        user: { login: "eambutu", type: "User" },
      })));
    };
    const authRes = await GET(request());
    expect(authRes.status).toBe(200);
    expect(pagesFetched).toEqual(["1", "2", "3"]);
    const ranked = (await authRes.json()) as Prompter[];
    expect(ranked.map(p => ({ name: p.name, ideas: p.ideas, shipped: p.shipped.length }))).toEqual([
      { name: "Maple", ideas: 100, shipped: 100 },
      { name: "Pine", ideas: 99, shipped: 99 },
      { name: "eambutu", ideas: 25, shipped: 25 },
    ]);

    // Bounded at 10 pages max even when every page is full
    feedCache.prompters = undefined;
    const boundedPages: number[] = [];
    global.fetch = async input => {
      const page = Number(new URL(String(input)).searchParams.get("page") ?? "1");
      boundedPages.push(page);
      return Response.json(Array.from({ length: 100 }, (_, i) => intake(page * 1000 + i, "Cedar")));
    };
    const boundedRes = await GET(request());
    expect(boundedRes.status).toBe(200);
    expect(boundedPages).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(((await boundedRes.json()) as Prompter[])[0].ideas).toBe(1000);

    // Later-page failure returns 503 instead of caching truncated rankings
    feedCache.prompters = undefined;
    global.fetch = async input => {
      const page = Number(new URL(String(input)).searchParams.get("page") ?? "1");
      if (page === 1) return Response.json(Array.from({ length: 100 }, (_, i) => intake(900 - i, "Maple")));
      return new Response(null, { status: 503 });
    };
    expect((await GET(request())).status).toBe(503);

    // Unauthenticated stops after page 1 even when page 1 has 100 rows
    delete process.env.GITHUB_TOKEN;
    feedCache.prompters = undefined;
    const publicPages: number[] = [];
    global.fetch = async input => {
      const page = Number(new URL(String(input)).searchParams.get("page") ?? "1");
      publicPages.push(page);
      return Response.json(Array.from({ length: 100 }, (_, i) => intake(500 - i, "Maple")));
    };
    const publicRes = await GET(request());
    expect(publicRes.status).toBe(200);
    expect(publicPages).toEqual([1]);
    expect(((await publicRes.json()) as Prompter[])[0].ideas).toBe(100);
  } finally {
    global.fetch = originalFetch;
    feedCache.prompters = undefined;
    if (savedToken === undefined) delete process.env.GITHUB_TOKEN;
    else process.env.GITHUB_TOKEN = savedToken;
  }
});

test("x-intake-pulse invalidates feedCache.prompters while rejecting forged pulses", async () => {
  const originalFetch = global.fetch;
  const originalNow = Date.now;
  const savedToken = process.env.GITHUB_TOKEN;
  let now = 1_770_000_000_000;
  try {
    Date.now = () => now;
    process.env.GITHUB_TOKEN = "pulse-secret-token";
    feedCache.prompters = undefined;
    feedCache.until = 0;

    let intakeRows = [intake(1, "Maple")];
    let prompterFetches = 0;
    global.fetch = async input => {
      const url = String(input);
      if (url.includes("labels=intake")) {
        prompterFetches++;
        return Response.json(intakeRows);
      }
      return Response.json([]);
    };

    const initial = await GET(new Request("http://localhost/api/github/feed?prompters=1"));
    expect(initial.status).toBe(200);
    expect(prompterFetches).toBe(1);

    // Forged pulse is rejected with 403 and does not drop cached prompters
    const forged = signPulse(1, now + 50, "wrong-secret");
    const rejected = await GET(new Request("http://localhost/api/github/feed?prompters=1", {
      headers: { "x-intake-pulse": forged },
    }));
    expect(rejected.status).toBe(403);
    expect(feedCache.prompters).toBeDefined();

    // Valid newer pulse on /api/github/feed invalidates feedCache.prompters too
    now += 100;
    intakeRows = [intake(2, "Juniper"), intake(1, "Maple")];
    const pulse = signPulse(2, now, "pulse-secret-token");
    const feedRes = await GET(new Request("http://localhost/api/github/feed", {
      headers: { "x-intake-pulse": pulse },
    }));
    expect(feedRes.status).toBe(200);
    expect(feedCache.prompters).toBeUndefined();

    const refreshed = await GET(new Request("http://localhost/api/github/feed?prompters=1"));
    expect(refreshed.status).toBe(200);
    expect(prompterFetches).toBe(2);
    expect(((await refreshed.json()) as Prompter[]).map(p => p.name)).toEqual(["Juniper", "Maple"]);

    // Replaying the same pulse after refresh does not re-invalidate the fresh cache
    const cachedEntry = feedCache.prompters;
    const replay = await GET(new Request("http://localhost/api/github/feed?prompters=1", {
      headers: { "x-intake-pulse": pulse },
    }));
    expect(replay.status).toBe(200);
    expect(prompterFetches).toBe(2);
    expect(feedCache.prompters).toBe(cachedEntry);

    // Direct pulse on ?prompters=1 invalidates and refetches immediately
    now += 100;
    intakeRows = [intake(3, "Pine"), intake(2, "Juniper"), intake(1, "Maple")];
    const secondPulse = signPulse(3, now, "pulse-secret-token");
    const directRes = await GET(new Request("http://localhost/api/github/feed?prompters=1", {
      headers: { "x-intake-pulse": secondPulse },
    }));
    expect(directRes.status).toBe(200);
    expect(prompterFetches).toBe(3);
    expect(((await directRes.json()) as Prompter[]).map(p => p.name)).toEqual(["Juniper", "Maple", "Pine"]);
  } finally {
    Date.now = originalNow;
    global.fetch = originalFetch;
    feedCache.prompters = undefined;
    feedCache.until = 0;
    if (savedToken === undefined) delete process.env.GITHUB_TOKEN;
    else process.env.GITHUB_TOKEN = savedToken;
  }
});

const people: Prompter[] = [
  { name: "Juniper", ideas: 9, declined: 0, shipped: [
    { number: 82, title: "Hang paper lanterns by the hearth" },
    { number: 61, title: "Add a bell to the front door" },
  ] },
  { name: "Pine", ideas: 5, declined: 2, shipped: [] },
  { name: "Maple", ideas: 12, declined: 1, shipped: [{ number: 94, title: "Build a reading nook" }] },
  { name: "Mochi", ideas: 3, declined: 0, shipped: [{ number: 42, title: "Fold paper cranes" }] },
];

for (const mobile of [false, true]) {
  const device = mobile ? "mobile" : "desktop";
  test.describe("Prompters on " + device, () => {
    test.use({ hasTouch: mobile, isMobile: mobile, viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 800 } });

    test("rank by each metric and inspect shipped ideas", async ({ page }) => {
      if (mobile) await page.addInitScript(() => Reflect.deleteProperty(AbortSignal, "any"));
      await page.route("**/api/github/feed", route => route.fulfill({ json: sampleFeed }));
      await page.route("**/api/github/feed?prompters=1", route => route.fulfill({ json: people }));
      await page.goto("/?open=prompters");
      const sheet = page.getByRole("dialog", { name: "Top Prompters" });
      const press = async (name: string | RegExp) => {
        const button = sheet.getByRole("button", { name, exact: true });
        if (mobile) await button.tap();
        else await button.click();
      };
      const board = sheet.getByRole("region", { name: "Top prompters" });
      const first = board.getByRole("listitem").first();
      await expect(first).toContainText("Maple", { timeout: 15_000 });
      await press("Shipped");
      await expect(first).toContainText("Juniper");
      await press(/Juniper/);
      await expect(first.getByRole("link")).toHaveCount(2);
      await expect(first.getByRole("link").first()).toHaveAttribute("href", repoUrl + "/issues/82");
      await page.screenshot({ path: "smoke-screenshots/prompters-" + device + ".png" });
      await press("Declined");
      await expect(first).toContainText("Pine");
      await press(/Pine/);
      await expect(first).toContainText("No shipped ideas yet");
      await expect(board.getByRole("link")).toHaveCount(0);
      await press("Ideas");
      await expect(first).toContainText("Maple");
      if (mobile) await page.setViewportSize({ width: 320, height: 640 });
      expect(await sheet.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
      await press("Close");
      await expect(sheet).toBeHidden();
    });
  });
}

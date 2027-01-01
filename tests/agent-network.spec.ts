import { expect, test } from "@playwright/test";
import { feedCache } from "../src/app/api/github/feed/cache";
import { parseFactoryNetwork } from "../src/app/api/github/feed/parse";
import { GET } from "../src/app/api/github/feed/route";
import { signPulse } from "../src/app/api/github/intake/pulse";
import { networkLayout } from "../src/content/interactables/world-feed/networkLayout";
import { repoUrl, sampleFeed } from "../src/sdk/worldFeed";

const bot = { login: "factory[bot]", type: "Bot" };
const base = {
  title: "Light the reading nook", state: "open", updated_at: "2026-12-20T18:00:00Z",
  labels: ["roadmap", "area:rooms"], user: bot,
};
function intake(name: string) {
  return [
    "## Visitor Prompt (Untrusted Input — Triage Only)", "", "```text", "Category: cozy",
    "Requested by: " + name + " · tavern · GitHub private-handle · abcd1234",
    "Visitor: " + name, "Idea: Do not echo this", "```",
  ].join("\n");
}
const merged = { ...base, labels: [], state: "closed", merged_at: base.updated_at };

test("network screens public data, attributes humans once and links only visible work", () => {
  const first = { ...base, number: 1, body: intake("Pine") };
  const graph = parseFactoryNetwork([
    first, first, { ...base, number: 2, user: { login: "Maple" }, body: "Depends on #1, #3, #2, #6" },
    { ...base, number: 3, title: "Free crypto now!" }, { ...base, number: 4, body: intake("Buy followers") },
    { ...base, number: 5, body: intake("Guest") }, { ...base, number: 6, pull_request: {} },
    { ...base, number: 7, user: { login: "Robotics", type: "Bot" } },
    { ...base, number: 8, labels: ["invalid", "roadmap"] },
  ], [
    { ...merged, number: 6, user: { login: "Cedar" }, body: "Closes #1, Part of #2. Fixes other/repo#7 <!-- Closes #4 -->" },
    { ...base, number: 9, head: { sha: "abc" }, body: "Closes #5, Part of #1" },
    { ...base, number: 10, head: { sha: "def" } },
  ], { workflow_runs: [{
    head_sha: "abc", status: "completed", conclusion: "success", updated_at: new Date().toISOString(),
    pull_requests: [{ number: 9 }, { number: 10 }],
  }] });
  expect(graph.humans.map(person => person.name).sort()).toEqual(["Guests", "Maple", "Pine"]);
  expect(graph.humans.find(person => person.id === "name:pine")?.count).toBe(3);
  expect(JSON.stringify(graph)).not.toMatch(/crypto|private-handle|abcd1234|Do not echo|followers|coupon|sponsored/i);
  expect(graph.totals).toEqual({ nodes: 8, human: 5, agent: 14, infra: 2 });
  expect(graph.edges).toEqual(expect.arrayContaining([
    { kind: "human", from: "name:pine", to: 1 }, { kind: "human", from: "name:maple", to: 2 },
    { kind: "human", from: "name:pine", to: 6 }, { kind: "human", from: "name:pine", to: 9 },
    { kind: "agent", from: 2, to: 1, relation: "depends" },
    { kind: "agent", from: 2, to: 6, relation: "depends" },
    { kind: "agent", from: 6, to: 1, relation: "links" },
    { kind: "agent", from: 6, to: 2, relation: "links" },
    { kind: "agent", from: 6, to: "Rooms", relation: "area" },
    { kind: "infra", from: 6, to: "ci" }, { kind: "infra", from: 9, to: "ci" },
  ]));
});

test("screening offers hides the wording without deleting moderation work or its links", () => {
  const graph = parseFactoryNetwork([
    { ...base, number: 11, title: "Use our coupon at checkout" },
    { ...base, number: 12, title: "Block coupon code spam" },
  ], [{ ...merged, number: 13, title: "Sponsored by a shop", body: "Closes #12" }]);
  expect(graph.nodes.map(node => node.title)).toEqual(["Pull request", "Issue", "Issue"]);
  expect(graph.edges).toContainEqual({ kind: "agent", relation: "links", from: 13, to: 12 });
});

test("paginated reads coalesce, expire, and only a verified pulse busts the cache", async () => {
  const previous = { fetch: global.fetch, now: Date.now, env: process.env, cache: feedCache.network, until: feedCache.until };
  let now = Date.now();
  const calls: string[] = [];
  const read = (receipt?: string) => GET(new Request("https://cafe.test/api/github/feed?network=1", {
    headers: receipt ? { "x-intake-pulse": receipt } : undefined,
  }));
  try {
    process.env = { ...process.env, GITHUB_TOKEN: "test-only", INTAKE_PULSE_SECRET: "test-pulse" };
    Date.now = () => now;
    feedCache.network = undefined;
    global.fetch = async input => {
      const url = new URL(String(input));
      calls.push(url.pathname);
      const pull = url.pathname.endsWith("/pulls");
      if (!pull && !url.pathname.endsWith("/issues")) return Response.json({});
      const second = url.searchParams.get("page") === "2";
      return Response.json(Array.from({ length: second ? 1 : 100 }, (_, i) =>
        ({ ...base, number: (pull ? 300 : 1) + (second ? 100 : i) })));
    };
    const [one, two] = await Promise.all([read(), read()]);
    const graph = await one.json();
    expect(graph).toEqual(await two.json());
    expect(graph.nodes).toHaveLength(160);
    expect(calls).toHaveLength(5);
    now += 1;
    expect((await read("forged")).status).toBe(403);
    await read();
    expect(calls).toHaveLength(5);
    const pulse = signPulse(123, now, "test-pulse");
    await read(pulse);
    await read(pulse);
    expect(calls).toHaveLength(10);
    now += 300_000;
    await read();
    expect(calls).toHaveLength(15);
  } finally {
    global.fetch = previous.fetch;
    Date.now = previous.now;
    process.env = previous.env;
    feedCache.network = previous.cache;
    feedCache.until = previous.until;
  }
});

const issues = Array.from({ length: 64 }, (_, i) => ({
  ...base, number: 101 + i, comments: i % 9,
  labels: ["roadmap", "area:" + ["rooms", "social", "factory", "infra-security", "cozy-gameplay"][i % 5]],
  body: intake(["Pine", "Maple", "Pine", "Guest", "Ash", "Maple", "Pine"][i % 7]) +
    (i === 0 ? "\nDepends on #201" : i > 2 ? "\nDepends on #" + (i + 98) : ""),
}));
const pulls = issues.slice(0, 48).map(({ number }) => ({
  ...merged, number: number + 100, body: "Closes #" + number, title: "Hang lanterns in the reading nook",
}));
const graph = parseFactoryNetwork(issues, pulls);

test("layout is stable across pagination order, with separated hubs and bounded dots", () => {
  const layout = networkLayout(graph);
  expect(layout).toEqual(networkLayout(parseFactoryNetwork([...issues].reverse(), [...pulls].reverse())));
  expect(layout.points).toHaveLength(112);
  for (const { x, y, radius } of layout.points) {
    expect(Math.hypot(x - 320, y - 286) + radius).toBeLessThan(230);
  }
  for (const a of layout.hubs) for (const b of layout.hubs) {
    if (a !== b) expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(80);
  }
});

for (const mobile of [false, true]) {
  test.describe(mobile ? "mobile" : "desktop", () => {
    test.use({ hasTouch: mobile, viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 960 } });
    test("inspect the agent network and focus a contributor", async ({ page }) => {
      if (mobile) await page.addInitScript(() => Reflect.deleteProperty(AbortSignal, "any"));
      await page.route("**/api/github/feed", route => route.fulfill({ json: sampleFeed }));
      await page.route("**/api/github/feed?prompters=1", route => route.fulfill({ json: { prompters: [], available: false } }));
      await page.route("**/api/github/feed?network=1", route => route.fulfill({ json: graph }));
      await page.goto("/?open=world-feed");
      const sheet = page.getByRole("dialog", { name: "Devin World Feed" });
      const view = sheet.getByRole("combobox", { name: "View" });
      await view.selectOption("Agent network");
      const figure = sheet.getByRole("region", { name: "Agent network" });
      const svg = figure.locator("svg");
      await expect(svg.locator("[data-human]")).toHaveCount(4);
      await expect(svg.locator("[data-node]")).toHaveCount(graph.totals.nodes);
      await expect(svg.locator("[data-area]")).toHaveCount(5);
      for (const kind of ["human", "agent", "infra"] as const) {
        const paths = svg.locator('path[data-kind="' + kind + '"]');
        await expect(paths).toHaveCount(graph.totals[kind]);
        await expect(paths.first()).toHaveAttribute("d", / C/);
        await expect(paths.first()).toHaveAttribute("stroke", kind === "human" ? "#188057" : "#65594f");
      }
      await expect(svg).toContainText("CI Guardrails");
      await expect(svg).toContainText("Merge Train");
      await expect(figure).toContainText("Human prompts & authorship");
      const legend = figure.getByRole("group", { name: "Network legend" });
      await expect(legend).toContainText("Shared / Factory");
      if (mobile) await figure.scrollIntoViewIfNeeded();
      await page.screenshot({ path: "smoke-screenshots/network-" + (mobile ? "mobile" : "desktop") + ".png" });
      const node = svg.getByRole("button", { name: /^#101 / });
      const detail = figure.getByRole("link");
      if (!mobile) {
        await legend.getByRole("button", { name: /Pine/ }).hover();
        await expect(figure.locator(".network-detail")).toContainText("Pine");
        await svg.locator('[data-human="name:maple"]').focus();
        await expect(figure.locator(".network-detail")).toContainText("Maple");
        await node.hover();
        await expect(detail).toHaveAttribute("href", repoUrl + "/issues/101");
      }
      await (mobile ? node.tap() : node.click());
      await expect(node).toHaveAttribute("aria-pressed", "true");
      await expect(figure.locator(".network-detail")).toContainText("Linked PRs: #201");
      await expect(figure.locator(".network-detail")).toContainText("Depends on: #201");
      await expect(svg.locator('[data-node="201"]')).toHaveAttribute("opacity", "1");
      const before = await node.locator("circle").last().getAttribute("fill");
      const toggle = figure.getByRole("button", { name: "By area" });
      await (mobile ? toggle.tap() : toggle.click());
      await expect(legend).toContainText("Rooms");
      await expect(node.locator("circle").last()).not.toHaveAttribute("fill", before!);
      await sheet.getByRole("button", { name: "Factory map" }).click();
      await expect(figure).toBeHidden();
      await sheet.getByRole("button", { name: "Activity", exact: true }).click();
      await expect(toggle).toHaveAttribute("aria-pressed", "true");
      await expect(node).toHaveAttribute("aria-pressed", "true");
      await sheet.getByRole("combobox", { name: "Contributor" }).selectOption("name:pine");
      await expect(svg.locator('[data-node="102"]')).toHaveAttribute("opacity", "0.18");
      await expect(node).toHaveAttribute("opacity", "1");
      if (mobile) await page.setViewportSize({ width: 320, height: 720 });
      expect(await sheet.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
      const contributor = sheet.getByRole("combobox", { name: "Contributor" });
      await expect(contributor.locator("option")).toHaveText(["All contributors", "Mine (0 active)", "Ash", "Maple", "Pine"]);
      await contributor.selectOption("all");
      const guests = svg.locator('[data-human="visitor:guest"]');
      await (mobile ? guests.tap() : guests.click());
      await expect(guests).toHaveAttribute("aria-pressed", "true");
      await expect(svg.locator('[data-node="104"]')).toHaveAttribute("opacity", "1");
      await expect(svg.locator('[data-node="102"]')).toHaveAttribute("opacity", "0.18");
      await view.selectOption("Group by stage");
      await expect(contributor).toHaveValue("all");
      await expect(sheet.getByRole("searchbox")).toBeVisible();
    });
  });
}

test("network is opt-in, recovers from an offline window, and stops polling on exit", async ({ page }) => {
  let requests = 0;
  await page.clock.install();
  await page.route("**/api/github/feed", route => route.fulfill({ json: sampleFeed }));
  await page.route("**/api/github/feed?network=1", route =>
    route.fulfill(++requests === 1 ? { status: 503, json: null } : { json: graph }));
  await page.goto("/?open=world-feed");
  const view = page.getByRole("combobox", { name: "View" });
  await expect(view).toBeVisible();
  expect(requests).toBe(0);
  await view.selectOption("Agent network");
  await expect(page.getByRole("dialog")).toContainText("Agent network offline");
  await page.clock.fastForward(300_000);
  await expect(page.getByRole("region", { name: "Agent network" })).toBeVisible();
  await view.selectOption("Sort by recent activity");
  await page.clock.fastForward(300_000);
  await expect(page.getByRole("searchbox")).toBeVisible();
  expect(requests).toBe(2);
});

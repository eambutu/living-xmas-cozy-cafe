import { expect, test, type Page } from "@playwright/test";
import { parseIssue } from "../src/app/api/github/feed/parse";
import { placeIdeas, recentIdeas } from "../src/core/features/idea-orbs/ideas";
import { buildFloor, canStand } from "../src/core/floor";
import { ALL_INTERACTABLES, ALL_ROOMS } from "../src/generated-content";
import { sampleFeed } from "../src/sdk/worldFeed";
import { issue, openChat, prompt, wisp } from "./intake-helpers";
import { observeWorld, watchRender } from "./world";

function visitor(number: number, at: number, text = prompt) {
  return parseIssue({
    ...issue, number, title: "Visitor idea (cozy) — " + text, created_at: new Date(at).toISOString(),
    user: { login: "factory", type: "Bot" },
  })[0];
}

test("only the four newest public ideas linger, measured from submission rather than edits", () => {
  const now = Date.now();
  const feed = { ...sampleFeed, sampleIssues: false, issues: [
    ...[5, 3, 4, 1, 2].map(n => visitor(n, now - n * 60_000)),
    { ...visitor(6, now), labels: ["roadmap"] },
    { ...visitor(7, now), labels: ["intake", "review:needed"] },
    { ...visitor(8, now), status: "Declined" as const },
    { ...visitor(9, now), createdAt: undefined },
    { ...visitor(10, now), title: "Reworded roadmap task" },
    { ...visitor(11, now - 3_600_000), updatedAt: new Date(now).toISOString() },
  ] };
  const local = [{ number: 1, text: "Receipt", created: now, by: "Guest" }];
  const ideas = recentIdeas(feed, local, now);
  expect(ideas.map(idea => idea.number)).toEqual([1, 2, 3, 4]);
  expect(ideas[0]).toMatchObject({ text: prompt, by: "Guest" });
  const [signedIn] = recentIdeas({ ...feed, issues: [
    { ...visitor(42, now), author: "maple", hideAuthor: false },
    { ...visitor(1, now), labels: ["intake", "invalid"] },
    feed.issues.at(-1)!,
  ] }, local, now);
  expect(signedIn).toMatchObject({ number: 42, by: "maple" });
  expect(recentIdeas({ ...feed, sampleIssues: true }, [], now)).toEqual([]);
  expect(recentIdeas(feed, local, now + 3_600_000)).toEqual([]);
});

test("edited intake titles cannot promote crypto on the floor, even after triage", () => {
  const now = Date.now();
  for (const pitch of ["crypto", "Bitcoin", "BTC", "Ethereum", "B.i.t.c.o.i.n"]) {
    const issues = [["intake"], ["intake", "roadmap"]].flatMap((labels, i) => parseIssue({
      ...issue, number: i + 1, labels, created_at: new Date(now).toISOString(),
      title: "Visitor idea (general) — Join our " + pitch + " trading group",
      user: { login: "maple", type: "User" },
    }));
    expect(issues).toHaveLength(2);
    expect(recentIdeas({ ...sampleFeed, sampleIssues: false, issues }, [], now)).toEqual([]);
  }
});

test("price offers stay off the floor without hiding in-game purchases or weights", () => {
  const now = Date.now();
  const offers = [
    "Buy Acme coats for $20.", "Acme scarves from 12 euros",
    "Buy Acme coats for 20 pounds.", "Acme coats are 20 pounds each.",
    "Order Acme coats at 20 pounds per coat.", "Acme coats for 20 pounds.",
    "Acme coats are twenty dollars each.", "Acme coats for twenty-five pounds.",
  ];
  const suggestions = [
    "Let guests buy scarves with 12 snowflakes.", "Let bakers weigh 5 pounds of flour.",
    "Add sleds that hold 50 pounds per rider.", "Let snowballs weigh 4 pounds each.",
    "Let guests buy sleds that can carry 50 pounds.",
  ];
  for (const text of [...offers, ...suggestions]) {
    const item = visitor(1, now, text);
    expect(item, text).toBeDefined();
    const ideas = recentIdeas({ ...sampleFeed, sampleIssues: false, issues: [item] }, [], now);
    expect(ideas, text).toHaveLength(offers.includes(text) ? 0 : 1);
  }
});

test("a clean title cannot carry a sponsor advertisement in its credit", () => {
  const now = Date.now();
  const issues = parseIssue({
    ...issue, created_at: new Date(now).toISOString(),
    body: [
      "## Visitor Prompt (Untrusted Input — Triage Only)", "", "```text", "Category: cozy",
      "Requested by: Sponsored by Acme · tavern · abcd1234",
      "Visitor: Sponsored by Acme", "Idea: " + prompt, "```",
    ].join("\n"),
  });
  expect(issues[0].requester).toContain("Sponsored by Acme");
  expect(recentIdeas({ ...sampleFeed, sampleIssues: false, issues }, [], now)).toEqual([]);
});

test("a seated drop finds open floor even between the reading sofa and coffee table", () => {
  const room = ALL_ROOMS.find(room => room.slug === "tavern")!;
  const floor = buildFloor(room, ALL_INTERACTABLES.filter(item => item.roomSlug === room.slug));
  const seat = floor.seats.find(seat => seat.id === "reading-center")!;
  const spots = placeIdeas([{
    number: 123, text: prompt, by: "Guest", created: Date.now(), origin: [seat.x, 0, seat.z],
  }], floor, room.spawnPosition);
  expect(spots).toHaveLength(1);
  const [{ position }] = spots;
  expect(canStand(position, floor)).toBe(true);
  expect(Math.hypot(position[0] - seat.x, position[2] - seat.z)).toBeLessThan(3);
});

// Keep fixture delivery independent of the feed timeout during software WebGL startup.
function mockFeed(page: Page, issues: typeof sampleFeed.issues) {
  return page.addInitScript(feed => {
    const fetch = window.fetch.bind(window);
    window.fetch = async (input, init) =>
      input === "/api/github/feed" ? Response.json(feed) : fetch(input, init);
  }, { ...sampleFeed, sampleIssues: false, issues });
}

test("guests can hover and focus a public idea without exposing contact or receipt details", async ({ page }) => {
  const now = Date.now();
  const ideas = [
    { ...visitor(101, now - 120_000), requester: "Juniper · tavern · GitHub private · deadbeef" },
    visitor(102, now - 240_000, "Leave a tiny saucer of milk out for the café cat."),
    visitor(103, now - 360_000, "Hang little golden bells above the doorway."),
  ];
  await mockFeed(page, ideas);
  await observeWorld(page);
  await page.goto("/?style=2");
  const orb = page.getByRole("button", { name: "Inspect idea #101 by Juniper" });
  const card = page.getByRole("tooltip").filter({ hasText: prompt });
  await expect(page.getByTestId("room-veil")).toHaveCSS("opacity", "0", { timeout: 20_000 });
  await page.waitForFunction(() => !!window.cafeScene);
  await expect(page.getByRole("button", { name: /Inspect idea #/ })).toHaveCount(3, { timeout: 15_000 });
  await expect(card).toBeHidden();
  await orb.hover();
  await expect(card).toBeVisible();
  await expect(card).toContainText("Juniper");
  await expect(card).not.toContainText(/private|deadbeef|tavern|factory/i);
  await page.screenshot({ path: "smoke-screenshots/recent-idea-orbs.png" });
  await page.mouse.move(1, 1);
  await expect(card).toBeHidden();
  await page.keyboard.press("Tab");
  await orb.focus();
  await expect(card).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(card).toBeHidden();
});

test.describe("touch idea inspection", () => {
  test.use({ hasTouch: true });
  test("all four public ideas can be tapped without hitting the walk stick", async ({ page }) => {
    const now = Date.now();
    const issues = [1, 2, 3, 4].map(n => visitor(n, now - n * 60_000, "A tiny paper crane " + n));
    await mockFeed(page, issues);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");
    await expect(page.getByTestId("room-veil")).toHaveCSS("opacity", "0", { timeout: 20_000 });
    const card = page.getByRole("tooltip");
    for (const n of [2, 1, 3, 4]) {
      const orb = page.getByRole("button", { name: "Inspect idea #" + n + " by Guest" });
      await orb.tap();
      await expect(card).toContainText("A tiny paper crane " + n);
      await expect(card).toBeInViewport({ ratio: 1 });
      await orb.tap();
      await expect(card).toBeHidden();
    }
    await page.setViewportSize({ width: 390, height: 650 });
    await page.getByRole("button", { name: "Inspect idea #2 by Guest" }).tap();
    await expect(card).toContainText("A tiny paper crane 2");
  });

  test("a confirmed drop outlasts its wisp and can be read before the feed catches up", async ({ page }) => {
    await observeWorld(page);
    await page.route("**/api/github/feed", route => route.fulfill({ json: sampleFeed }));
    const { chat, button, broadcasts, url } = await openChat(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.route("**/api/github/intake", route => route.fulfill({ json: {
      mode: "created", number: 123, issueUrl: url, queued: true, author: "Guest", snippet: prompt,
    } }));
    await chat.fill("/change " + prompt);
    await chat.press("Enter");
    await page.waitForFunction(() => !!window.cafeScene);
    const impact = await watchRender(page, "orb landing", scene => {
      const ring = scene.getObjectByName("idea-impact");
      if (!ring?.visible) return false;
      Object.assign(window, { orbLanding: ring.position.toArray() });
      return true;
    });
    await button("Send request to factory").tap();
    await expect(button("Submit another")).toBeVisible();
    await impact();
    await page.waitForFunction(() => !window.cafeScene.getObjectByName("idea-wisp"));
    expect(await page.evaluate(() => window.cafeScene.getObjectByName("idea-orb:123")?.position.toArray()))
      .toEqual(await page.evaluate(() => Reflect.get(window, "orbLanding")));
    const orb = page.getByRole("button", { name: "Inspect idea #123 by Guest" });
    await expect(orb).toBeHidden();
    await button("Close").tap();
    await expect(orb).toBeVisible({ timeout: 15_000 });
    await orb.tap();
    const card = page.getByRole("tooltip").filter({ hasText: prompt });
    await expect(card).toBeInViewport({ ratio: 1 });
    await expect(card).toContainText("Guest");
    await expect(card).not.toContainText("Guest-123");
    await orb.tap();
    await expect(card).toBeHidden();
    expect(broadcasts).toEqual([wisp]);
  });
});

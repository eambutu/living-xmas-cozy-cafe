import { expect, test } from "@playwright/test";
import { feedCache } from "../src/app/api/github/feed/cache";
import { parseIssue, parsePrompters } from "../src/app/api/github/feed/parse";
import { GET } from "../src/app/api/github/feed/route";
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
  const rows = ["Wontfix", "duplicate"].map((label, i) => ({
    ...intake(i + 1), labels: ["roadmap", "intake", label],
  }));
  expect(rows.flatMap(parseIssue)).toEqual([]);
  expect(parseIssue({ ...intake(3), labels: ["roadmap", "duplicate"] })[0].status).toBe("Shipped");
  expect(parsePrompters(rows)).toEqual([{ name: "Maple", ideas: 2, declined: 1, shipped: [] }]);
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

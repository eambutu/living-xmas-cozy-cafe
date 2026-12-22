import { expect, test } from "@playwright/test";
import { parseIssue } from "../src/app/api/github/feed/parse";
import { classifyDecline, isDeclineReason } from "../src/sdk/declineReason";
import { repoUrl, type RoadmapItem, type WorldFeed } from "../src/sdk/worldFeed";

test("declined ideas get a reason category from GitHub's close reason, labels and the closing note", () => {
  expect(classifyDecline({ stateReason: "duplicate", labels: [] })).toEqual({ kind: "duplicate" });
  expect(classifyDecline({ labels: ["duplicate"], note: "Duplicate of #412, closing." })).toEqual({ kind: "duplicate", ref: 412 });
  expect(classifyDecline({ stateReason: "not_planned", labels: [], note: "Superseded by #12 which covers both rooms." }))
    .toEqual({ kind: "superseded", ref: 12 });
  expect(classifyDecline({ labels: ["superseded"] })).toEqual({ kind: "superseded" });
  expect(classifyDecline({ stateReason: "duplicate", labels: [], note: "Closing in favour of PR #88." }))
    .toEqual({ kind: "superseded", ref: 88 });
  expect(classifyDecline({ labels: ["invalid"], note: "Out of scope." })).toEqual({ kind: "rules" });
  expect(classifyDecline({ labels: [], note: "This would edit locked paths, which violates the contributor rules." }))
    .toEqual({ kind: "rules" });
  expect(classifyDecline({ labels: ["out-of-scope"] })).toEqual({ kind: "out-of-scope" });
  expect(classifyDecline({ labels: ["wontfix"], note: "Not a good fit for the café right now." })).toEqual({ kind: "out-of-scope" });
  expect(classifyDecline({ stateReason: "not_planned", labels: ["wontfix"] })).toEqual({ kind: "not-planned" });
  // A bare issue reference with no superseded/duplicate wording is not a replacement.
  expect(classifyDecline({ labels: [], note: "Thanks! See #5 for the roadmap." })).toEqual({ kind: "not-planned" });
  // Follow-up questions, active "supersedes", and earlier "see #N" context links do not override the closing decision.
  expect(classifyDecline({ labels: [], note: "Out of scope for the café. Is this a duplicate of #12?" }))
    .toEqual({ kind: "out-of-scope" });
  expect(classifyDecline({ stateReason: "duplicate", labels: [], note: "Duplicate of #412, which supersedes #88." }))
    .toEqual({ kind: "duplicate", ref: 412 });
  expect(classifyDecline({ labels: [], note: "See #5 for context. Duplicate of #412." }))
    .toEqual({ kind: "duplicate", ref: 412 });

  expect(isDeclineReason({ kind: "superseded", ref: 12 })).toBe(true);
  expect(isDeclineReason({ kind: "bogus" })).toBe(false);
  expect(isDeclineReason({ kind: "duplicate", ref: -1 })).toBe(false);
});

test("parseIssue attaches a decline reason only to declined ideas", () => {
  const row = {
    number: 70, title: "Visitor idea (general) — a toboggan run", updated_at: "2026-12-21T10:00:00Z",
    closed_at: "2026-12-21T10:00:00Z", user: { login: "cozy-tavern-bot" },
  };
  expect(parseIssue({ ...row, state: "closed", state_reason: "duplicate", labels: ["intake", "roadmap"] })[0])
    .toMatchObject({ status: "Declined", declineReason: { kind: "duplicate" } });
  expect(parseIssue({ ...row, state: "closed", state_reason: "not_planned", labels: ["intake", "invalid"] })[0])
    .toMatchObject({ status: "Declined", declineReason: { kind: "rules" } });
  expect(parseIssue({ ...row, state: "closed", state_reason: "not_planned", labels: ["intake"] })[0])
    .toMatchObject({ status: "Declined", declineReason: { kind: "not-planned" } });
  const open = parseIssue({ ...row, state: "open", labels: ["intake"] })[0];
  expect(open.status).toBe("intake");
  expect(open).not.toHaveProperty("declineReason");
});

test("the World Feed and Factory Health say why each declined idea was closed", async ({ page }) => {
  test.setTimeout(90_000);
  const declined = (number: number, title: string, extra: Partial<RoadmapItem>): RoadmapItem => ({
    number, title, state: "closed", merged: false, author: "cozy-tavern-bot", labels: ["intake", "roadmap"],
    url: `${repoUrl}/issues/${number}`, updatedAt: "2026-12-21T10:00:00Z", closedAt: "2026-12-21T10:00:00Z",
    area: "Social", status: "Declined", dependsOn: [], ...extra,
  });
  const feed: WorldFeed = {
    sampleIssues: false, samplePulls: false, pulls: [],
    issues: [
      declined(71, "Visitor idea (general) — snow globe photo booth", {
        declineReason: { kind: "superseded", ref: 12 },
        triageNote: { author: "eambutu", snippet: "Superseded by #12, which adds the booth to the Town Square.", url: `${repoUrl}/issues/71` },
      }),
      declined(72, "Visitor idea (general) — sled races", { declineReason: { kind: "duplicate" } }),
      declined(73, "Visitor idea (general) — unlock admin tools", { declineReason: { kind: "rules" } }),
    ],
  };
  await page.route("**/api/github/feed", route => route.fulfill({ json: feed }));
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/?open=world-feed&name=Maple");
  const sheet = page.getByRole("dialog", { name: "Devin World Feed" });
  const ticket = (number: number) => sheet.getByRole("article").filter({ has: page.getByRole("link", { name: new RegExp("#" + number) }) });

  await ticket(71).getByRole("button", { expanded: false }).click({ timeout: 45_000 });
  await expect(ticket(71).locator("[data-decline-kind='superseded']")).toContainText("Superseded");
  await expect(ticket(71).getByRole("link", { name: "See #12 ↗" })).toHaveAttribute("href", `${repoUrl}/issues/12`);
  await expect(ticket(71)).toContainText("Superseded by #12, which adds the booth");
  await ticket(72).getByRole("button", { expanded: false }).click();
  await expect(ticket(72).locator("[data-decline-kind='duplicate']")).toContainText("Another idea already covers this.");
  await expect(ticket(72)).toContainText("No closing note available here.");
  await ticket(73).getByRole("button", { expanded: false }).click();
  await expect(ticket(73).locator("[data-decline-kind='rules']")).toContainText("Breaks a house rule");
  await page.screenshot({ path: test.info().outputPath("declined-reasons-feed.png") });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/?open=factory-health&name=Maple");
  const health = page.getByRole("dialog", { name: "Factory Health" });
  await health.getByRole("button", { name: "Triage" }).click();
  const declinedRows = health.locator("[data-decline-kind]");
  await expect(declinedRows).toHaveCount(3, { timeout: 30_000 });
  await expect(health.locator("[data-decline-kind='superseded']")).toContainText("Superseded · #12");
  expect(await health.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.screenshot({ path: test.info().outputPath("declined-reasons-triage.png") });
});

import { expect, test, type Locator, type Page } from "@playwright/test";
import { ideaValidationMessage } from "../src/sdk/intake";
import { requestIdeaSubmission } from "../src/sdk/exports/githubWrites";
import { normalizeCommentText, normalizeIdeaText } from "../src/sdk/visitorText";
import { repoUrl, sampleFeed } from "../src/sdk/worldFeed";

const feed = {
  ...sampleFeed,
  source: "live" as const,
  sampleIssues: false,
  samplePulls: false,
  pulls: [{
    number: 512, title: "Add cozy lantern glow", state: "open" as const, merged: false,
    updatedAt: "2026-12-21T18:00:00.000Z", url: `${repoUrl}/pull/512`, author: "cozy-dev", labels: [], linkedIssues: [],
  }],
  issues: [],
};
const typed = "Lanterns   by the window,\n\n\n\nplease!";
const comment = "Lanterns by the window,\n\nplease!";
const idea = "Add a glowing snow globe on the counter";

async function stubGitHub(page: Page) {
  const comments: unknown[] = [];
  const ideas: unknown[] = [];
  await page.route("**/api/auth/github/session", route => route.fulfill({ json: {
    configured: true, signedIn: true, user: { login: "maple-dev", avatarUrl: "https://avatars.githubusercontent.com/u/1" },
  } }));
  await page.route("**/api/github/feed", route => route.fulfill({ json: feed }));
  await page.route("**/api/github/feed?comments=*", route => route.fulfill({ json: { comments: [], more: false, hidden: false } }));
  await page.route("**/api/github/comment", route => {
    comments.push(route.request().postDataJSON());
    return route.fulfill({ status: 201, json: { ok: true, id: 901, url: `${repoUrl}/pull/512#issuecomment-901`, author: "maple-dev" } });
  });
  await page.route("**/api/github/intake", route => {
    ideas.push(route.request().postDataJSON());
    return route.fulfill({ json: { mode: "created", number: 777, issueUrl: `${repoUrl}/issues/777`, queued: true } });
  });
  return { comments, ideas };
}

for (const device of ["desktop", "mobile"] as const) {
  test.describe(`GitHub write confirmation on ${device}`, () => {
    if (device === "mobile") test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const press = (target: Locator) => device === "mobile" ? target.tap() : target.click();

    test("a World Feed comment waits for a real visitor click on the core sheet", async ({ page }) => {
      const { comments } = await stubGitHub(page);
      await page.goto("/?open=world-feed");
      const board = page.getByRole("dialog", { name: "Devin World Feed" });
      await expect(board).toBeVisible({ timeout: 15_000 });
      await press(board.getByRole("button", { name: /Add cozy lantern glow/ }));
      const draft = board.getByLabel("Comment on #512");
      await draft.fill("Lanterns \u202Eplease glow");
      await press(board.getByRole("button", { name: "Post comment" }));
      await expect(board.getByRole("alert")).toContainText("hidden text-direction characters");
      await expect(page.getByRole("alertdialog", { name: "Confirm GitHub post" })).toHaveCount(0);
      await draft.fill(typed);
      await press(board.getByRole("button", { name: "Post comment" }));

      const sheet = page.getByRole("alertdialog", { name: "Confirm GitHub post" });
      await expect(sheet).toBeVisible();
      await expect(sheet).toContainText("Comment on #512");
      await expect(sheet).toContainText("@maple-dev");
      expect(await sheet.getByTestId("github-write-text").textContent()).toBe(comment);
      await expect(sheet.getByRole("link")).toHaveAttribute("href", `${repoUrl}/issues/512`);
      const post = sheet.getByRole("button", { name: "Post to GitHub" });
      expect((await post.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await expect(post).toBeEnabled();
      for (let step = 0; step < 4; step++) {
        await page.keyboard.press(step % 2 ? "Shift+Tab" : "Tab");
        expect(await sheet.evaluate(el => el.contains(document.activeElement))).toBe(true);
      }
      await sheet.getByRole("button", { name: "Cancel" }).focus();
      await page.keyboard.press("Shift+Tab");
      await expect(sheet.getByTestId("github-write-text")).toBeFocused();
      await post.evaluate(el => (el as HTMLButtonElement).click());
      await page.waitForTimeout(300);
      await expect(sheet).toBeVisible();
      expect(comments).toEqual([]);

      await press(sheet.getByRole("button", { name: "Cancel" }));
      await expect(sheet).toBeHidden();
      await expect(draft).toHaveValue(typed);
      await expect(board.getByRole("alert")).toHaveCount(0);
      expect(comments).toEqual([]);

      await press(board.getByRole("button", { name: "Post comment" }));
      await press(post);
      await expect(sheet).toBeHidden();
      await expect(board.getByRole("link", { name: /Comment posted/ })).toBeVisible();
      expect(comments).toEqual([{ number: 512, body: comment }]);
    });

    test("an Idea Drop submission shows the exact text and Escape cancels without closing Idea Drop", async ({ page }) => {
      const { ideas } = await stubGitHub(page);
      await page.goto("/?open=idea-intake");
      const dialog = page.getByRole("dialog", { name: "Prompt a Change" });
      await expect(dialog).toBeVisible({ timeout: 15_000 });
      const send = dialog.getByRole("button", { name: "Send request to factory" });
      await dialog.getByLabel("Your idea").fill("Add a glowing \u202Esnow globe on the counter");
      await press(send);
      await expect(dialog.getByRole("alert")).toHaveText(ideaValidationMessage);
      await expect(page.getByRole("alertdialog", { name: "Confirm GitHub post" })).toHaveCount(0);
      await dialog.getByLabel("Your idea").fill(idea);
      await press(send);

      const sheet = page.getByRole("alertdialog", { name: "Confirm GitHub post" });
      await expect(sheet).toContainText("New public issue");
      await expect(sheet.getByTestId("github-write-text")).toHaveText(idea);
      await expect(sheet.getByTestId("github-write-credits")).toContainText("Category: general");
      await expect(sheet.getByTestId("github-write-credits")).toContainText("Visitor name: ");
      await expect(sheet.getByTestId("github-write-credits")).toContainText("Room: basement");
      await page.keyboard.press("Escape");
      await expect(sheet).toBeHidden();
      await expect(dialog).toBeVisible();
      await expect(dialog.getByLabel("Your idea")).toHaveValue(idea);
      await expect(send).toBeEnabled();
      expect(ideas).toEqual([]);

      await press(send);
      await press(sheet.getByRole("button", { name: "Post to GitHub" }));
      await expect(dialog.getByRole("status")).toContainText("Queued for AI triage");
      expect(ideas).toEqual([{ prompt: idea, roomSlug: "basement", anonymous: false }]);
    });
  });
}

test("visitor text normalization is stable, so a second server pass keeps the approved text", () => {
  for (const normalize of [normalizeIdeaText, normalizeCommentText]) {
    const once = normalize("Cafe\u180E\u0301 lanterns");
    expect(once).toBe("Café lanterns");
    expect(normalize(once)).toBe(once);
  }
});

test("an Idea Drop request only attaches screenshot URLs from the intake upload", async () => {
  const prompt = "Add a glowing snow globe on the counter";
  for (const screenshotUrl of ["Buy cheap crypto now", "https://evil.example/screenshot.webp"]) {
    await expect(requestIdeaSubmission({ prompt, screenshotUrl })).rejects.toThrow(ideaValidationMessage);
  }
});

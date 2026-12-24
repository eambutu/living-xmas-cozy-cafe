import { expect, test } from "@playwright/test";
import { answerHelpQuestion, HELP_TOPICS } from "../src/core/features/chat/helpTopics";

test("help matcher answers curated questions deterministically without API calls", () => {
  const githubAvatar = answerHelpQuestion("how do I add my GitHub username to my avatar");
  expect(githubAvatar.kind).toBe("answer");
  if (githubAvatar.kind === "answer") {
    expect(githubAvatar.topic.id).toBe("avatar-name");
    expect(githubAvatar.topic.answer).toContain("Display name");
  }

  const cases: readonly [string, string][] = [
    ["how do I sign in with github", "github-signin"],
    ["where is the room map to switch rooms", "rooms"],
    ["How do I move to a new room?", "rooms"],
    ["how do I send a private dm to someone", "chat-dm"],
    ["how do I turn on push to talk voice chat", "voice"],
    ["how can I suggest a new room idea", "ideas-factory"],
    ["How do I propose a new room?", "ideas-factory"],
    ["how do I toggle first person camera", "controls"],
    ["How do I adjust camera pitch?", "controls"],
    ["how do I sit down or wave emote", "emotes-seats"],
    ["how do I open the emote menu", "emotes-seats"],
    ["Where is the emoji menu for reactions?", "chat-dm"],
    ["how do I order hot cocoa at the bar", "drinks"],
    ["how do I match local weather snow", "weather"],
    ["how do I block a guest or mute sound", "privacy-guests"],
  ];

  for (const [question, expectedId] of cases) {
    const res = answerHelpQuestion(question);
    expect(res.kind, question).toBe("answer");
    if (res.kind === "answer") {
      expect(res.topic.id, question).toBe(expectedId);
    }
  }

  const overview = answerHelpQuestion("   ");
  expect(overview.kind).toBe("overview");
  if (overview.kind === "overview") {
    expect(overview.topics.length).toBe(HELP_TOPICS.length);
  }

  const unknown = answerHelpQuestion("zxqwkj plmnbv");
  expect(unknown.kind).toBe("no-match");
  if (unknown.kind === "no-match") {
    expect(unknown.suggestions.length).toBeGreaterThan(0);
  }
});

test("/help answers questions privately without broadcasting or calling external APIs", async ({ page }) => {
  const broadcasts: unknown[] = [];
  const externalRequests: string[] = [];

  await page.routeWebSocket("**/parties/cozy-room-server/**", (socket) => {
    socket.onMessage((raw) => {
      const msg = JSON.parse(String(raw));
      if (msg.type === "chat") broadcasts.push(msg);
    });
    socket.send(
      JSON.stringify({
        type: "welcome",
        selfId: "me",
        players: {},
        recentChat: [],
        roomState: {},
      }),
    );
  });

  page.on("request", (req) => {
    const url = req.url();
    if (!url.startsWith("http://127.0.0.1") && !url.startsWith("http://localhost") && !url.startsWith("data:") && !url.startsWith("blob:")) {
      externalRequests.push(url);
    }
  });

  await page.goto("/", { waitUntil: "domcontentloaded" });
  const chat = page.getByRole("textbox", { name: "Spatial chat" });
  await expect(chat).toBeVisible();

  await chat.click();
  await chat.fill("/he");
  const list = page.getByRole("listbox", { name: "Chat commands" });
  await expect(list.getByRole("option", { name: /\/help/ })).toBeVisible();
  await chat.press("Tab");
  await expect(chat).toHaveValue("/help ");

  await chat.pressSequentially("how do I add my GitHub username to my avatar");
  await chat.press("Enter");

  const helpCard = page.getByRole("region", { name: "Cafe help" });
  await expect(helpCard).toBeVisible();
  await expect(helpCard).toContainText("Only visible to you");
  await expect(helpCard).toContainText("Rename your avatar or add a GitHub username");
  await expect(helpCard).toContainText("Display name");
  await expect(chat).toHaveValue("");
  expect(broadcasts).toEqual([]);
  expect(externalRequests).toEqual([]);

  // Related topic navigation and All topics overview
  await helpCard.getByRole("button", { name: "GitHub sign-in" }).click();
  await expect(helpCard).toContainText("Sign in or out with GitHub");

  await helpCard.getByRole("button", { name: "All topics" }).click();
  await expect(helpCard).toContainText("How can I help?");

  // Escape dismisses the help card
  await page.keyboard.press("Escape");
  await expect(helpCard).toBeHidden();

  // Unknown question falls back cleanly
  await chat.fill("/help zxqwkj plmnbv");
  await chat.press("Enter");
  await expect(helpCard).toBeVisible();
  await expect(helpCard).toContainText("No matching help topic yet");
  await helpCard.getByRole("button", { name: "Close help" }).click();
  await expect(helpCard).toBeHidden();

  // Non-command word starting with /help still broadcasts normally
  await chat.fill("/helpLater");
  await chat.press("Enter");
  await expect.poll(() => broadcasts).toEqual([{ type: "chat", text: "/helpLater" }]);
  expect(externalRequests).toEqual([]);
});

test.describe("touch /help command", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

  test("tapping /help opens the private topic picker and answers on mobile touch", async ({ page }) => {
    const broadcasts: unknown[] = [];
    await page.routeWebSocket("**/parties/cozy-room-server/**", (socket) => {
      socket.onMessage((raw) => {
        const msg = JSON.parse(String(raw));
        if (msg.type === "chat") broadcasts.push(msg);
      });
      socket.send(
        JSON.stringify({
          type: "welcome",
          selfId: "me",
          players: {},
          recentChat: [],
          roomState: {},
        }),
      );
    });

    await page.goto("/", { waitUntil: "domcontentloaded" });
    const chat = page.getByRole("textbox", { name: "Spatial chat" });
    await expect(chat).toBeVisible();

    await chat.tap();
    await chat.fill("/");
    await page.getByRole("option", { name: /\/help/ }).tap();

    const helpCard = page.getByRole("region", { name: "Cafe help" });
    await expect(helpCard).toBeVisible();
    await expect(helpCard).toContainText("How can I help?");

    await helpCard.getByRole("button", { name: "Avatar & GitHub name" }).tap();
    await expect(helpCard).toContainText("Rename your avatar or add a GitHub username");
    await expect(helpCard).toContainText("Display name");

    await helpCard.getByRole("button", { name: "Close help" }).tap();
    await expect(helpCard).toBeHidden();
    expect(broadcasts).toEqual([]);
  });

  test("help close button stays within short landscape viewports", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 270 });
    await page.goto("/", { waitUntil: "domcontentloaded" });
    const chat = page.getByRole("textbox", { name: "Spatial chat" });
    await expect(chat).toBeVisible();

    await chat.fill("/help");
    await chat.press("Enter");

    const helpCard = page.getByRole("region", { name: "Cafe help" });
    await expect(helpCard).toBeVisible();
    const close = helpCard.getByRole("button", { name: "Close help" });
    const box = await close.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.y).toBeGreaterThanOrEqual(0);
    expect(box!.y + box!.height).toBeLessThanOrEqual(270);
    await close.tap();
    await expect(helpCard).toBeHidden();
  });
});

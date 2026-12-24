import { expect, test } from "@playwright/test";
import { sampleFeed } from "../src/sdk/worldFeed";
import { factory } from "../src/content/interactables/world-feed/factory";
import { observeWorld } from "./world";
import { bookmarks, observeBroadcasts, openChat, prompt } from "./intake-helpers";

test("Enter runs the highlighted command once and returns to chat after Escape", async ({ page }) => {
  await page.route("**/api/github/feed", route => route.fulfill({ json: sampleFeed }));
  const { chat, broadcasts, dialog, requests } = await openChat(page);
  await expect(chat).toBeVisible();
  await page.keyboard.press("/");
  await expect(chat).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(dialog.getByLabel("Your idea")).toHaveValue("");
  await expect(chat).toHaveValue("");
  await expect(chat).not.toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  await page.keyboard.press("Enter");
  await expect(chat).toBeFocused();
  await chat.press("/");
  await chat.press("ArrowDown");
  await chat.press("Enter");
  const board = page.getByRole("dialog", { name: "Devin World Feed" });
  await expect(board.getByRole("button", { name: "Close" })).toBeFocused();
  await expect(chat).toHaveValue("");
  await expect(page.getByRole("listbox")).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(board).toBeHidden();
  expect(requests).toEqual([]);
  expect(broadcasts).toEqual([]);
});

test("clicking /change opens a blank idea without posting or broadcasting", async ({ page }) => {
  const { chat, broadcasts, dialog, requests } = await openChat(page);
  await chat.fill("/");
  await expect(page.getByRole("option", { name: /\/idea/ })).toHaveCount(0);
  await expect(page.getByRole("option", { name: /\/triage/ })).toHaveCount(0);
  await chat.press("ArrowDown");
  await page.getByRole("option", { name: /\/change/ }).click();
  await expect(dialog.getByLabel("Your idea")).toHaveValue("");
  await expect(dialog.getByLabel("Your idea")).toBeFocused();
  await expect(dialog.getByRole("button", { name: "Send request to factory" })).toBeDisabled();
  await expect(chat).toHaveValue("");
  await expect(chat).not.toBeFocused();
  await expect(page.getByRole("listbox")).toBeHidden();
  expect(requests).toEqual([]);
  expect(broadcasts).toEqual([]);
});

test("Tab completes slash commands for inline arguments without running them", async ({ page }) => {
  await page.route("**/api/github/feed", route => route.fulfill({ json: sampleFeed }));
  const { chat, broadcasts, dialog, requests } = await openChat(page);
  const list = page.getByRole("listbox", { name: "Chat commands" });
  const factory = list.getByRole("option", { name: /\/factory/ });
  await expect(chat).toBeVisible();
  await page.keyboard.press("/");
  await expect(chat).toBeFocused();
  await expect(chat).toHaveValue("/");
  await expect(list.getByRole("option")).toHaveCount(4);
  const nametag = page.locator("[data-avatar-id]");
  await expect(nametag).not.toContainText("Typing");
  await chat.press("ArrowDown");
  await expect(factory).toHaveAttribute("aria-selected", "true");
  await expect(chat).toHaveAttribute("aria-activedescendant", (await factory.getAttribute("id"))!);
  await chat.press("ArrowUp");
  await chat.press("Tab");
  await expect(chat).toHaveValue("/change ");
  await expect(chat).toBeFocused();
  await expect(nametag).toContainText("Typing an idea");
  await expect(dialog).toBeHidden();
  await expect(list).toBeHidden();
  await chat.pressSequentially("hello @guest");
  await expect(page.getByRole("listbox")).toBeHidden();
  await chat.press("Enter");
  await expect(dialog).toContainText("hello @guest");
  await page.keyboard.press("/");
  await expect(chat).not.toBeFocused();
  await page.keyboard.press("Escape");
  await chat.fill("/");
  await chat.press("Escape");
  await expect(list).toBeHidden();
  await expect(chat).toBeFocused();
  await chat.press("F");
  await expect(list.getByRole("option")).toHaveCount(1);
  await expect(factory).toBeVisible();
  await chat.press("Tab");
  await expect(chat).toHaveValue("/factory");
  await expect(list).toBeHidden();
  await expect(chat).toBeFocused();
  const board = page.getByRole("dialog", { name: "Devin World Feed" });
  await expect(board).toBeHidden();
  await chat.pressSequentially(" mine");
  await chat.press("Enter");
  await expect(board.getByRole("combobox", { name: "Contributor" })).toHaveValue("mine");
  expect(requests).toEqual([]);
  expect(broadcasts).toEqual([]);
});

test("empty chat shows a quiet command hint only on focus and preserves drafts", async ({ page }) => {
  const { chat, broadcasts } = await openChat(page);
  const tip = page.getByText("Type / for commands", { exact: true });
  await expect(chat).toBeVisible();
  await expect(page.getByRole("button", { name: "Show chat commands" })).toHaveCount(0);
  await expect(tip).toBeHidden();
  await chat.click();
  await expect(tip).toBeVisible();
  await expect(chat).toHaveAccessibleDescription("Type / for commands");
  await expect(page.getByText(/^Nearby · \d+m$/)).toBeVisible();
  await chat.press("/");
  await expect(page.getByRole("listbox", { name: "Chat commands" })).toBeVisible();
  await expect(chat).toHaveAccessibleDescription("");
  await expect(tip).toBeHidden();
  await expect(chat).toHaveValue("/");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(chat).toHaveValue("");
  await expect(tip).toBeHidden();
  await chat.fill("/");
  await chat.press("Escape");
  await expect(tip).toBeVisible();
  await chat.press("Enter");
  await expect(chat).toHaveValue("");
  await chat.fill("/");
  await chat.press("Tab");
  await expect(chat).toHaveValue("/change ");
  await expect(chat).toBeFocused();
  await chat.fill("tea");
  await chat.press("/");
  await expect(chat).toHaveValue("tea/");
  await expect(page.getByRole("listbox")).toBeHidden();
  await chat.press("Escape");
  await page.keyboard.press("/");
  await expect(chat).toHaveValue("tea/");
  expect(broadcasts).toEqual([]);
});

test.describe("touch chat commands", () => {
  test.use({ hasTouch: true });
  test("tapping empty chat and idea fields shows typing before any draft", async ({ page }) => {
    await observeWorld(page);
    const { chat, dialog, broadcasts, requests } = await openChat(page);
    await page.setViewportSize({ width: 390, height: 844 });
    const nametag = page.locator("[data-avatar-id]");
    await expect(nametag).toBeAttached();
    await chat.tap();
    await expect(chat).toHaveValue("");
    await expect(nametag).toContainText("Typing in chat…");
    await chat.fill("/");
    await page.getByRole("option", { name: /\/change/ }).tap();
    const idea = dialog.getByLabel("Your idea");
    await expect(idea).toBeFocused();
    await expect(idea).toHaveValue("");
    await expect(nametag).toContainText("Typing an idea");
    await idea.blur();
    await expect(nametag).not.toContainText("Typing");
    await idea.tap();
    await expect(nametag).toContainText("Typing an idea");
    await page.waitForFunction(() =>
      window.cafeScene?.getObjectByName("local-player")?.getObjectByName("activity:phone")?.visible);
    await idea.fill("a\u200b");
    await idea.fill("\u200b");
    await expect(nametag).not.toContainText("Typing");
    await idea.fill("A quiet spot by the window");
    await expect(nametag).toContainText("Typing an idea");
    await dialog.getByRole("button", { name: "Close" }).tap();
    await expect(nametag).not.toContainText("Typing");
    expect(broadcasts).toEqual([]);
    expect(requests).toEqual([]);
  });

  test("tapping a command opens the board on a narrow phone", async ({ page }) => {
    await page.route("**/api/github/feed", route => route.fulfill({ json: sampleFeed }));
    const { chat, broadcasts } = await openChat(page);
    await page.setViewportSize({ width: 320, height: 640 });
    const tip = page.getByText("Type / for commands", { exact: true });
    await chat.tap();
    await expect(tip).toBeInViewport({ ratio: 1 });
    await chat.fill("/");
    await expect(tip).toBeHidden();
    await expect(chat).toBeFocused();
    await page.getByRole("option", { name: /\/factory/ }).tap();
    const board = page.getByRole("dialog", { name: "Devin World Feed" });
    await board.getByRole("button", { name: "Close" }).tap();
    await expect(board).toBeHidden();
    await expect(chat).toHaveValue("");
    await expect(chat).not.toBeFocused();
    await expect(page.getByRole("listbox")).toBeHidden();
    expect(broadcasts).toEqual([]);
  });
});

test("Tavern /factory opens the Basement pipeline privately and replaces an open overlay", async ({ page }) => {
  await page.route("**/api/github/feed", route => route.fulfill({ json: sampleFeed }));
  const { chat, dialog, send, broadcasts } = await openChat(page);
  const board = page.getByRole("dialog", { name: "Devin World Feed" });
  await send("/FaCtOrY   ");
  const pipeline = board.getByRole("group", { name: "Factory pipeline" });
  for (const [stage, items] of Object.entries(factory(sampleFeed).lanes)) {
    await expect(pipeline.getByRole("button", { name: items.length + " " + stage, exact: true })).toBeVisible();
  }
  await expect(board.getByRole("button", { name: "Close" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(board).toBeHidden();
  await page.keyboard.press("Enter");
  await expect(chat).toBeFocused();
  await send("/factory");
  await board.getByRole("button", { name: "Close" }).click();
  await expect(board).toBeHidden();
  await expect(chat).not.toBeFocused();

  await send("/change " + prompt);
  await expect(dialog).toBeVisible();
  await send("/factory");
  await expect(board).toBeVisible();
  await expect(dialog).toBeHidden();
  await expect(board.getByRole("button", { name: "Close" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(board).toBeHidden();
  await send("/factoryLater");
  await expect.poll(() => broadcasts).toEqual([{ type: "chat", text: "/factoryLater" }]);
});

test("Enter runs slash commands while Factory view or another overlay is open", async ({ page }) => {
  await page.route("**/api/github/feed", route => route.fulfill({ json: sampleFeed }));
  const broadcasts = await observeBroadcasts(page);
  await page.goto("/?open=record-player");
  const chat = page.getByRole("textbox", { name: "Spatial chat" });
  const player = page.getByRole("dialog", { name: "Vinyl Record Player" });
  const board = page.getByRole("dialog", { name: "Devin World Feed" });
  const dialog = page.getByRole("dialog", { name: "Prompt a Change" });
  await expect(player).toBeVisible();

  // From another open overlay, Enter runs a highlighted slash command from the listbox.
  await chat.click();
  await chat.fill("/");
  await chat.press("ArrowDown");
  await chat.press("Enter");
  await expect(board).toBeVisible();
  await expect(player).toBeHidden();
  await expect(chat).toHaveValue("");
  await expect(chat).not.toBeFocused();
  await expect(board.getByRole("button", { name: "Close" })).toBeFocused();

  // While Factory view is open, Enter on /factory mine switches to My Tasks and /factory switches back.
  await chat.fill("/factory mine");
  await chat.press("Enter");
  await expect(board).toBeVisible();
  await expect(board.getByRole("combobox", { name: "Contributor" })).toHaveValue("mine");
  await expect(chat).toHaveValue("");

  await chat.fill("/factory");
  await chat.press("Enter");
  await expect(board).toBeVisible();
  await expect(board.getByRole("combobox", { name: "Contributor" })).toHaveValue("all");
  await expect(chat).toHaveValue("");

  // While Factory view is open, Enter on / or /triage switches to Idea Drop.
  await chat.click();
  await chat.fill("/");
  await chat.press("Enter");
  await expect(dialog).toBeVisible();
  await expect(board).toBeHidden();
  await expect(dialog.getByLabel("Your idea")).toHaveValue("");
  await expect(chat).toHaveValue("");

  await chat.fill("/triage " + prompt);
  await chat.press("Enter");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel("Your idea")).toHaveValue(prompt);
  await expect(chat).toHaveValue("");

  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  expect(broadcasts).toEqual([]);
});

test("/factory search preserves My Tasks and stage filters, isolates typing, and clears cleanly", async ({ page }) => {
  test.setTimeout(90_000);
  const liveFeed = {
    sampleIssues: false,
    samplePulls: false,
    issues: sampleFeed.issues.map(item => ({ ...item, requester: "Maple · tavern · abcd1234" })),
    pulls: sampleFeed.pulls,
  };
  await observeWorld(page);
  await page.route("**/api/github/feed", route => route.fulfill({ json: liveFeed }));
  await page.addInitScript(key => {
    localStorage.setItem(key, JSON.stringify([12, 19, 999]));
  }, bookmarks);
  const { chat, send, broadcasts } = await openChat(page);
  await page.waitForFunction(() => !!window.cafeScene?.getObjectByName("local-player"));
  const playerPos = () => page.evaluate(() => {
    const p = window.cafeScene.getObjectByName("local-player")!.position;
    return [p.x, p.z] as const;
  });
  const before = await playerPos();

  await send("/factory");
  const board = page.getByRole("dialog", { name: "Devin World Feed" });
  const search = board.getByRole("searchbox", { name: "Search factory tasks" });
  const pipeline = board.getByRole("group", { name: "Factory pipeline" });

  // Switch to My Tasks and search across bookmarked live + missing issues.
  await expect(board.getByRole("combobox", { name: "Contributor" }).locator('option[value="mine"]')).toHaveText("Mine (2 active)");
  await board.getByRole("combobox", { name: "Contributor" }).selectOption("mine");
  await search.click();
  await page.keyboard.type("cocoa", { delay: 10 });
  await expect(board.locator("article.factory-ticket")).toHaveCount(1);
  await expect(board.locator("article.factory-ticket")).toContainText("Make a wish over midnight cocoa");
  await expect(board.locator("article.factory-ticket")).toContainText("Requested by: Maple");
  await expect(board.locator("article.factory-ticket")).not.toContainText("abcd1234");
  await expect(pipeline.getByRole("button", { name: "1 Blocked", exact: true })).toBeVisible();
  await expect(pipeline.getByRole("button", { name: "0 Building", exact: true })).toBeVisible();
  await expect(board).not.toContainText("Issue #999");

  // Search for missing bookmarked issue by #number.
  await search.fill("#999");
  await expect(board.getByRole("link", { name: /Issue #999/ })).toBeVisible();
  await expect(board.getByRole("status")).toContainText("1 matching task");

  // Typing WASD/shortcuts in search does not move the player or focus chat.
  await page.keyboard.type(" wasd");
  await page.keyboard.press("Enter");
  await expect(board).toBeVisible();
  await expect(chat).not.toBeFocused();
  const after = await playerPos();
  expect(Math.hypot(after[0] - before[0], after[1] - before[1])).toBeLessThan(0.01);

  // Clear button inside search bar clears query and restores My Tasks cards.
  await board.getByRole("search").getByRole("button", { name: "Clear" }).click();
  await expect(search).toHaveValue("");
  await expect(search).toBeFocused();
  await expect(board.getByRole("link", { name: /Issue #999/ })).toBeVisible();

  // Stage filter + search + two-step Escape.
  await board.getByRole("combobox", { name: "Contributor" }).selectOption("all");
  await pipeline.getByRole("button", { name: "5 Shipped", exact: true }).click();
  await search.fill("#42");
  await expect(board.locator("article.factory-ticket")).toHaveCount(1);
  await expect(board.locator("article.factory-ticket")).toContainText("Find guests across rooms");
  await search.press("Escape");
  await expect(board).toBeVisible();
  await expect(search).toHaveValue("");
  await search.press("Escape");
  await expect(board).toBeHidden();
  expect(broadcasts).toEqual([]);
});

test("typing at the chat limit renews the badge without changing the draft", async ({ page }) => {
  await page.clock.install();
  const { chat, broadcasts } = await openChat(page);
  const nametag = page.locator("[data-avatar-id]");
  await expect(nametag).toBeAttached();
  const full = "a".repeat(180);
  await chat.focus();
  await expect(nametag).toContainText("Typing in chat…");
  await page.clock.fastForward(5100);
  await expect(nametag).not.toContainText("Typing in chat…");
  await chat.fill(full);
  await expect(nametag).toContainText("Typing in chat…");
  await page.clock.fastForward(3000);
  await chat.press("b");
  await page.clock.fastForward(2500);
  await expect(chat).toHaveValue(full);
  await expect(nametag).toContainText("Typing in chat…");
  await page.clock.fastForward(3000);
  await expect(nametag).not.toContainText("Typing in chat…");
  expect(broadcasts).toEqual([]);
});

test("chat keeps invalid and cancelled ideas local without changing ordinary messages", async ({ page }) => {
  const { chat, dialog, button, send, broadcasts, requests } = await openChat(page);
  const full = "a".repeat(176) + "tail";
  await chat.fill(full);
  await chat.press("Home");
  await chat.press("b");
  await expect(chat).toHaveValue(full);
  await chat.fill(full.slice(1));
  await chat.press("Home");
  await page.keyboard.insertText("🍵");
  await expect(chat).toHaveValue(full.slice(1));
  await send("hello");
  await expect.poll(() => broadcasts.length).toBe(1);
  for (const text of ["/change", "/change short", "/change\ufeffshort", "/change " + "a".repeat(1501)]) {
    await send(text);
    await expect(dialog.getByRole("alert")).toContainText("12–1500");
    await expect(button("Send request to factory")).toBeDisabled();
    await button("Close").click();
  }
  await chat.evaluate((input, idea) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", "/change\r\n" + idea);
    input.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
  }, prompt);
  await expect(chat).toHaveValue("/change " + prompt);
  await chat.press("Enter");
  await expect(dialog.getByLabel("Your idea")).toHaveValue(prompt);
  await button("Close").click();
  const long = (prompt + " ").padEnd(1500, "a");
  await send("  /CHANGE\u200b   " + long.slice(0, 10) + "\u200b" + long.slice(10));
  await expect(dialog.getByLabel("Your idea")).toHaveValue(long);
  await expect(dialog).toContainText("1500/1500");
  await expect(button("Send request to factory")).toBeEnabled();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  expect(requests).toEqual([]);
  await chat.fill("/changeLater");
  const nametag = page.locator("[data-avatar-id]");
  await expect(nametag).toContainText("Typing in chat…");
  await chat.press("Enter");
  await expect(nametag).not.toContainText("Typing in chat…");
  await expect.poll(() => broadcasts).toEqual([
    { type: "chat", text: "hello" }, { type: "chat", text: "/changeLater" },
  ]);
});

test("/idea and /triage stay hidden in the picker and work as aliases for /change", async ({ page }) => {
  const { chat, dialog, button, send, broadcasts, requests } = await openChat(page);
  const long = (prompt + " ").padEnd(1500, "a");
  const expected: { type: "chat"; text: string }[] = [];
  for (const alias of ["/idea", "/triage"]) {
    await chat.fill(alias.slice(0, 2));
    await expect(page.getByRole("listbox")).toBeHidden();
    await chat.fill(alias);
    await expect(page.getByRole("listbox")).toBeHidden();
    await chat.press("Enter");
    await expect(dialog.getByLabel("Your idea")).toHaveValue("");
    await button("Close").click();
    await chat.evaluate((input, { alias, idea }) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData("text/plain", `${alias}\r\n${idea}`);
      input.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
    }, { alias, idea: prompt });
    await expect(chat).toHaveValue(`${alias} ${prompt}`);
    await chat.press("Enter");
    await expect(dialog.getByLabel("Your idea")).toHaveValue(prompt);
    await button("Close").click();
    await send(`  ${alias.toUpperCase()}\u200b   ${long.slice(0, 10)}\u200b${long.slice(10)}`);
    await expect(dialog.getByLabel("Your idea")).toHaveValue(long);
    await expect(dialog).toContainText("1500/1500");
    await expect(button("Send request to factory")).toBeEnabled();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    expect(requests).toEqual([]);
    await send(`${alias}Later`);
    expected.push({ type: "chat", text: `${alias}Later` });
    await expect.poll(() => broadcasts).toEqual(expected);
  }
});

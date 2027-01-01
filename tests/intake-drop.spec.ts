import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { unstable_dev } from "wrangler";
import { ideaValidationMessage, maxScreenshotBytes, screenshotFormat } from "../src/sdk/intake";
import { parseIssue } from "../src/app/api/github/feed/parse";
import { RELOAD_SNAPSHOT_KEY } from "../src/core/features/presence/reloadSnapshot";
import { repoUrl, sampleFeed } from "../src/sdk/worldFeed";
import { connectToParty, observeWorld, project, openRooms, watchRender } from "./world";
import { bookmarks, expectFit, fillPrompt, issue, observeBroadcasts, openChat, privacyNote, prompt, wisp } from "./intake-helpers";
import { confirmGitHubPost } from "./github-write";

for (const hasTouch of [false, true]) {
  test.describe(`Idea Drop layout on ${hasTouch ? "mobile" : "desktop"}`, () => {
    test.use({ hasTouch, viewport: hasTouch ? { width: 320, height: 640 } : { width: 1280, height: 800 } });

    test("the counter and form stay put through digit and validation changes", async ({ page }) => {
      await page.route("**/api/github/intake/upload", route => route.fulfill({ json: { enabled: true } }));
      await page.route("**/api/github/intake", route => route.fulfill({ status: 400, json: { error: ideaValidationMessage } }));
      await page.route("**/api/auth/github/session", route => route.fulfill({ json: {
        configured: true, signedIn: hasTouch, user: hasTouch ? { login: "maple-dev" } : undefined,
      } }));
      await page.goto("/?open=idea-intake");
      const dialog = page.getByRole("dialog", { name: "Prompt a Change" });
      const idea = dialog.getByLabel("Your idea");
      const count = dialog.locator("#idea-count");
      const submit = dialog.getByRole("button", { name: "Send request to factory" });
      await expect(dialog.getByRole("button", { name: "Attach image" })).toBeVisible();
      await expect(dialog).toContainText(hasTouch ? "under your GitHub account" : "Sign in with GitHub");
      await page.evaluate(() => document.fonts.ready);
      const layout = () => Promise.all([dialog, idea, count, submit].map(control => control.boundingBox()));
      const initial = await layout();
      for (const length of [9, 10, 11, 12, 99, 100, 999, 1000, 1500, 0]) {
        await idea.fill("a".repeat(length));
        await expect(idea).toHaveAccessibleDescription(`${length}/1500`);
        await expect(dialog.getByRole("alert")).toHaveCount(length < 12 ? 1 : 0);
        expect(await layout(), `${length} characters`).toEqual(initial);
      }
      await idea.fill("Add a link to example.com");
      await submit.click();
      await confirmGitHubPost(page);
      await expect(dialog.getByRole("alert")).toHaveText(ideaValidationMessage);
      await expect(dialog.getByText(/Don’t include your name, email address or phone number/)).toBeVisible();
      expect(await layout()).toEqual(initial);
      await idea.fill(prompt);
      await expect(dialog.getByRole("alert")).toHaveCount(0);
      expect(await layout()).toEqual(initial);
      await expectFit(page);
    });
  });
}

test("/change posts only the edited idea and offers a fresh request after creation", async ({ page }) => {
  await page.route("**/api/auth/github/session", route => route.fulfill({ json: { configured: true, signedIn: false } }));
  await page.route("**/api/github/intake/upload", route => route.fulfill({ json: { enabled: false } }));
  const { dialog, button, send, broadcasts, requests, url } = await openChat(page);
  await page.route("**/api/github/intake", route => {
    requests.push(route.request().postDataJSON());
    return route.fulfill({ json: {
      mode: "created", number: 123, issueUrl: url, queued: true, author: "Guest", snippet: prompt,
    } });
  });
  await send("/change Fold paper cranes");
  const idea = dialog.getByLabel("Your idea");
  await expect(idea).toHaveValue("Fold paper cranes");
  await expect(idea).toBeFocused();
  await expect(dialog.getByRole("combobox")).toHaveCount(0);
  await expect(dialog.getByRole("heading", { name: "Public on GitHub & World Feed" })).toBeVisible();
  await expect(dialog).not.toContainText("Posts publicly on GitHub");
  const submit = button("Send request to factory");
  await expect(submit).toHaveAccessibleDescription(privacyNote);
  const full = (prompt + " ").padEnd(1500, "a");
  await expect(button("Sign in with GitHub")).toBeVisible();
  await expect(dialog.getByLabel("Public GitHub handle")).toHaveCount(0);
  await expect(dialog.getByRole("checkbox", { name: /Use Guest/ })).toHaveCount(0);
  await expect(dialog).not.toContainText(/Posting as|Guest-123/);
  await page.screenshot({ path: "smoke-screenshots/idea-sign-in.png" });
  await idea.fill(full + "b");
  const typing = page.locator("[data-avatar-id]").getByText("Typing an idea", { exact: true });
  await expect(typing).toHaveCount(1);
  await expect(idea).toHaveValue(full);
  await expect(idea).toHaveAccessibleDescription("1500/1500");
  expect(requests).toEqual([]);
  await submit.click();
  await Promise.all([page.waitForResponse("**/api/github/intake"), confirmGitHubPost(page, full)]);
  await expect(dialog.getByRole("status")).toHaveText("Queued for AI triage.");
  await expect(button("View in Factory")).toBeVisible();
  await expect(typing).toHaveCount(0);
  const link = dialog.getByRole("link", { name: /View issue #123/ });
  await expect(link).toHaveAttribute("href", url);
  await expect(link).toHaveCSS("text-decoration-line", "underline");
  expect(requests).toEqual([{ anonymous: true, prompt: full, roomSlug: "tavern" }]);
  await button("Submit another").click();
  await expect(idea).toBeFocused();
  await expect(idea).toHaveValue("");
  await expect(idea).toHaveAccessibleDescription("0/1500");
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await expect(submit).toBeDisabled();
  await page.keyboard.insertText(prompt);
  await submit.click();
  await confirmGitHubPost(page);
  await expect(link).toBeVisible();
  expect(requests).toEqual([{ anonymous: true, prompt: full, roomSlug: "tavern" }, { anonymous: true, prompt, roomSlug: "tavern" }]);
  await expect.poll(() => broadcasts).toEqual([wisp, wisp]);
});

test("Idea Drop shows the shortcut to send and start another idea without resubmitting", async ({ page }) => {
  const { dialog, button, send, requests, url } = await openChat(page);
  await page.route("**/api/github/intake", route => {
    requests.push(route.request().postDataJSON());
    return route.fulfill({ json: {
      mode: "created", number: 123, issueUrl: url, queued: true, author: "Guest", snippet: prompt,
    } });
  });
  await send("/change " + prompt);
  const submit = button("Send request to factory");
  const another = button("Submit another");
  const idea = dialog.getByLabel("Your idea");
  await expect(idea).toBeFocused();
  await expect(submit.getByText("Cmd/Ctrl+Enter", { exact: true })).toBeVisible();
  await expect(submit).toHaveAttribute("aria-keyshortcuts", "Meta+Enter Control+Enter");
  await page.screenshot({ path: "smoke-screenshots/idea-send.png" });
  await page.keyboard.press("Control+Enter");
  await confirmGitHubPost(page, prompt);
  await expect(another).toBeFocused();
  await expect(another.getByText("Cmd/Ctrl+Enter", { exact: true })).toBeVisible();
  await expect(another).toHaveAttribute("aria-keyshortcuts", "Meta+Enter Control+Enter");
  await page.screenshot({ path: "smoke-screenshots/idea-another.png" });
  await page.keyboard.press("Meta+Enter");
  await expect(idea).toBeFocused();
  await expect(idea).toHaveValue("");
  await expect(submit).toBeDisabled();
  expect(requests).toEqual([{ anonymous: true, prompt, roomSlug: "tavern" }]);
});

test("chat and Idea Drop keep punctuation, and only modified Enter submits a valid idea", async ({ page }) => {
  const { chat, dialog, button, requests, broadcasts } = await openChat(page);
  const idea = dialog.getByLabel("Your idea");
  const punctuation = ".,!?;:'\"/+-=%";
  await chat.pressSequentially(punctuation);
  await expect(chat).toHaveValue(punctuation);
  await chat.fill("/change");
  await chat.press("Enter");
  await expect(idea).toBeFocused();
  await idea.press("Control+Enter");
  await expect(idea).toHaveValue("");
  await idea.pressSequentially(punctuation);
  await idea.press("Enter");
  await expect(idea).toHaveValue(punctuation + "\n");
  await idea.fill("Tea/coffee + cocoa = 100% cozy!");
  expect(requests).toEqual([]);
  for (const shortcut of ["Meta+Enter", "Control+Enter"]) {
    await idea.press(shortcut);
    await Promise.all([page.waitForResponse("**/api/github/intake"), confirmGitHubPost(page)]);
    await expect(dialog.getByRole("alert")).toBeVisible();
    await expect(button("Send request to factory")).toBeEnabled();
    await idea.fill(prompt);
  }
  expect(requests).toEqual([
    { anonymous: true, prompt: "Tea/coffee + cocoa = 100% cozy!", roomSlug: "tavern" },
    { anonymous: true, prompt, roomSlug: "tavern" },
  ]);
  expect(broadcasts).toEqual([]);
});

test("/change previews one screenshot locally and uploads only on Send", async ({ page }) => {
  test.setTimeout(90_000);
  await observeWorld(page);
  const screenshotUrl = "https://cafe.supabase.co/storage/v1/object/public/intake-screenshots/34be17f4-0232-4a14-9e12-53f980f3acd0.webp";
  const uploads: Buffer[] = [];
  await page.route("**/api/github/feed*", route => route.fulfill({ json: sampleFeed }));
  await page.route("**/api/github/intake/upload", route => {
    if (route.request().method() === "GET") return route.fulfill({ json: { enabled: true } });
    uploads.push(route.request().postDataBuffer()!);
    return route.fulfill({ json: { url: screenshotUrl } });
  });
  const { dialog, button, send, broadcasts, requests, url } = await openChat(page, { width: 1280, height: 800 });
  await page.route("**/api/github/intake", route => {
    requests.push(route.request().postDataJSON());
    return route.fulfill({ json: { mode: "created", number: 123, issueUrl: url, queued: true } });
  });
  await page.waitForFunction(() => !!window.cafeCamera);
  await expect(page.getByTestId("room-veil")).toHaveCSS("opacity", "0", { timeout: 20_000 });
  await send("/change " + prompt);
  const preview = dialog.getByRole("img", { name: "Screenshot preview" });
  await expect(button("Capture view")).toBeVisible({ timeout: 20_000 });
  await page.screenshot({ path: "smoke-screenshots/idea-attach.png" });
  const chooser = page.waitForEvent("filechooser");
  await button("Attach image").click();
  await (await chooser).setFiles("public/inn-192.png");
  await expect(preview).toBeVisible({ timeout: 20_000 });
  await button("Remove screenshot").click();
  await expect(preview).toHaveCount(0);
  const pasted = await dialog.getByLabel("Your idea").evaluate(async el => {
    const data = new DataTransfer();
    const blob = await (await fetch("/inn-192.png")).blob();
    data.items.add(new File([blob], "pasted.png", { type: "image/png" }));
    const paste = () => el.dispatchEvent(new ClipboardEvent("paste", {
      clipboardData: data, bubbles: true, cancelable: true,
    }));
    data.setData("text/plain", "Keep this idea text");
    const mixed = paste();
    data.clearData("text/plain");
    return { mixed, imageOnly: paste() };
  });
  expect(pasted).toEqual({ mixed: true, imageOnly: false });
  await expect(preview).toBeVisible({ timeout: 20_000 });
  await expect(button("Attach image")).toHaveCount(0);
  await button("Remove screenshot").click();
  await button("Capture view").click();
  await expect(preview).toHaveCSS("background-image", /blob:/, { timeout: 20_000 });
  await expectFit(page);
  await page.screenshot({ path: "smoke-screenshots/idea-preview.png" });
  expect(uploads).toEqual([]);
  expect(requests).toEqual([]);
  await expect(button("Send request to factory")).toHaveAccessibleDescription(/Public on send/);
  await button("Send request to factory").click();
  await confirmGitHubPost(page);
  await expect(dialog.getByRole("link", { name: /View issue #123/ })).toBeVisible();
  expect(uploads).toHaveLength(1);
  expect(screenshotFormat(uploads[0])).toBe("image/webp");
  expect(uploads[0].length).toBeLessThanOrEqual(maxScreenshotBytes);
  expect(uploads[0].length).toBeGreaterThan(5000); // A blank WebGL frame compresses to a few KiB.
  expect(requests).toEqual([{ anonymous: true, prompt, roomSlug: "tavern", screenshotUrl }]);
  await button("Submit another").click();
  await expect(button("Attach image")).toBeVisible();
  await expect(preview).toHaveCount(0);
  await dialog.getByLabel("Your idea").fill(prompt);
  await button("Send request to factory").click();
  await confirmGitHubPost(page);
  await expect(button("Submit another")).toBeVisible();
  expect(requests).toEqual([
    { anonymous: true, prompt, roomSlug: "tavern", screenshotUrl },
    { anonymous: true, prompt, roomSlug: "tavern" },
  ]);
  expect(uploads).toHaveLength(1);
  await expect.poll(() => broadcasts).toEqual([wisp, wisp]);
});

test("chat shows private screening, retry and receipt states", async ({ page }) => {
  await page.route("**/api/github/feed", route => route.fulfill({ json: sampleFeed }));
  const { chat, dialog, button, send, broadcasts, requests, release, validation, retry, url } = await openChat(page);
  const invalid = "Add a link to example.com";
  await send("/change " + invalid);
  const submit = button("Send request to factory");
  await submit.click();
  await confirmGitHubPost(page);
  await expect(dialog.getByRole("alert")).toHaveText(validation, { timeout: 15_000 });
  expect(await dialog.locator("#idea-count").evaluate(el => {
    const text = document.createRange();
    text.selectNodeContents(el);
    return new Set(Array.from(text.getClientRects(), rect => rect.y)).size;
  })).toBe(1);
  await expect(dialog.getByLabel("Your idea")).toHaveValue(invalid);
  await dialog.getByLabel("Your idea").fill(prompt);
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await submit.click();
  await confirmGitHubPost(page);
  await expect(dialog.getByRole("alert")).toHaveText(retry);
  await submit.click();
  await confirmGitHubPost(page);
  await expect(dialog.getByRole("alert")).toContainText("It may have been submitted. Please don’t resend it yet.");
  await expect(dialog.getByLabel("Your idea")).toHaveValue(prompt);
  expect(requests).toHaveLength(3);
  expect(await page.evaluate(key => localStorage.getItem(key), bookmarks)).toBeNull();
  await submit.click();
  await confirmGitHubPost(page);
  await expect(button("Sending…")).toBeDisabled();
  expect(broadcasts).toEqual([]);
  await expect(dialog.getByLabel("Your idea")).toBeDisabled();
  await expect(button("Submit another")).toHaveCount(0);
  await button("Close").click();
  await page.keyboard.press("Escape");
  await chat.fill("/factory");
  await chat.press("Enter");
  await expect(dialog).toBeVisible();
  await expect(chat).toHaveValue("/factory");
  await chat.fill("");
  // Model another tab finishing a save while this receipt is in flight.
  await page.evaluate(key => new Promise<void>(ready => {
    void navigator.locks.request(key, async () => {
      ready();
      await new Promise<void>(resolve => window.addEventListener("finish-save", () => resolve(), { once: true }));
      localStorage.setItem(key, "[456]");
    });
  }), bookmarks);
  release();
  await expect.poll(() => page.evaluate(async key =>
    (await navigator.locks.query()).pending?.some(lock => lock.name === key), bookmarks)).toBe(true);
  await page.evaluate(() => window.dispatchEvent(new Event("finish-save")));
  await expect(dialog.getByRole("status")).toHaveText("Issue created, not queued.");
  await expect(button("View in Factory")).toBeVisible();
  expect(await page.evaluate(key => localStorage.getItem(key), bookmarks)).toBe("[123,456]");
  await expect(dialog.getByRole("link", { name: /View issue #123/ })).toHaveAttribute("href", url);
  await page.keyboard.press("Escape");
  await page.evaluate(key => {
    localStorage.removeItem(key);
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (name, value) {
      if (name === key) throw new DOMException("Storage full", "QuotaExceededError");
      write.call(this, name, value);
    };
  }, bookmarks);
  await send("/change " + prompt);
  await submit.click();
  await confirmGitHubPost(page);
  await expect(dialog.getByRole("status")).toContainText("Queued for AI triage");
  await expect(dialog.getByRole("status")).toContainText("bookmark failed");
  await expect(dialog.getByRole("status")).not.toContainText("/factory mine");
  await expect(dialog.getByRole("link", { name: /View issue #123/ })).toHaveAttribute("href", url);
  await button("View in Factory").click();
  const board = page.getByRole("dialog", { name: "Devin World Feed" });
  await expect(board).toContainText("Not saved on this browser");
  await expect(board.getByRole("link", { name: /Issue #123/ })).toHaveAttribute("href", url);
  await board.getByRole("button", { name: "Close" }).click();
  await send("/change " + prompt);
  await submit.click();
  await confirmGitHubPost(page);
  await expect(dialog.getByRole("alert")).toContainText("not submitted");
  await expect(dialog.getByLabel("Your idea")).toHaveValue(prompt);
  await expect(submit).toBeEnabled();
  await expect(dialog.getByRole("link")).toHaveCount(0);
  await expect(button("View in Factory")).toHaveCount(0);
  await button("Close").click();
  await send("done");
  await expect.poll(() => broadcasts).toEqual([wisp, wisp, { type: "chat", text: "done" }]);
  expect(requests).toEqual([invalid, prompt, prompt, prompt, prompt, prompt].map(prompt => ({ anonymous: true, prompt, roomSlug: "tavern" })));
});

for (const entry of ["chat", "Basement"]) {
  test(`${entry} keeps one private idea outcome through room travel`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    const broadcasts = await observeBroadcasts(page);
    await page.route("**/api/github/feed", route => route.fulfill({ json: sampleFeed }));
    const requests: unknown[] = [];
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    await page.route("**/api/github/intake", async route => {
      requests.push(route.request().postDataJSON());
      await pending;
      if (entry === "chat") return route.abort();
      return route.fulfill({ json: {
        mode: "created", number: 123, issueUrl: repoUrl + "/issues/123", queued: true,
        author: "Guest", snippet: prompt, pulse: "private",
      } });
    });
    const dialog = page.getByRole("dialog", { name: "Prompt a Change" });
    if (entry === "chat") {
      await page.goto("/");
      const chat = page.getByRole("textbox", { name: "Spatial chat" });
      await chat.fill("/change " + prompt);
      await chat.press("Enter");
    } else {
      await page.goto("/?open=idea-intake");
      await fillPrompt(page);
    }
    await dialog.getByRole("button", { name: "Send request to factory" }).click();
    await confirmGitHubPost(page);
    await expect.poll(() => requests.length).toBe(1);
    await openRooms(page);
    await page.getByRole("button", { name: "Backroom Arcade" }).click();
    await expect(page.getByRole("heading", { name: "Backroom Arcade" })).toBeVisible({ timeout: 10_000 });
    await expect(dialog.getByRole("button", { name: "Sending…" })).toBeDisabled();
    release();
    if (entry === "chat") {
      await expect(dialog.getByRole("alert")).toContainText("It may have been submitted. Please don’t resend it yet.");
      await expect(dialog.getByLabel("Your idea")).toHaveValue(prompt);
    } else {
      await expect(dialog.getByRole("link", { name: /View issue #123/ })).toHaveAttribute("href", repoUrl + "/issues/123");
    }
    await dialog.getByRole("button", { name: "Close", exact: true }).click();
    await expect(dialog).toBeHidden();
    expect(requests).toEqual([{ anonymous: true, prompt, roomSlug: entry === "chat" ? "tavern" : "basement" }]);
    expect(broadcasts).toEqual([]);
  });
}

test.describe("mobile idea light", () => {
  test.use({ hasTouch: true });

  test("a tap lights the phone and lands above the receipt", async ({ page }) => {
    await observeWorld(page);
    const { chat, dialog, button, broadcasts, url } = await openChat(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.route("**/api/github/intake", route => route.fulfill({ json: {
      mode: "created", number: 123, issueUrl: url, queued: false, author: "Guest", snippet: prompt,
    } }));
    await chat.fill("/change " + prompt);
    await chat.press("Enter");
    await page.waitForFunction(() => !!window.cafeScene);
    const launch = await watchRender(page, "launch", scene => {
      const screen = scene.getObjectByName("local-player")?.getObjectByName("activity:phone")?.getObjectByName("screen");
      const light = scene.getObjectByName("idea-light");
      return !!screen && !!light?.visible && light.scale.x > 0 &&
        screen.localToWorld(screen.position.clone().set(0, 0.19, 0)).distanceTo(light.position) < 0.2;
    });
    const peak = await watchRender(page, "peak", (scene, camera) => {
      const light = scene.getObjectByName("idea-light");
      if (!light?.visible || light.position.y < 2.7 || light.scale.x < 1.2 * light.scale.y) return false;
      const point = light.position.clone().project(camera);
      return Math.abs(point.x) < 1 && point.y > 0 && point.y < 1;
    });
    const impact = await watchRender(page, "impact", (scene, camera) => {
      const ring = scene.getObjectByName("idea-impact");
      if (!ring?.visible || ring.position.y > 0.1 || ring.scale.x < 0.4) return false;
      const point = ring.position.clone().project(camera);
      const sheet = document.querySelector('[data-overlay="idea-intake"]');
      return !!sheet && Math.abs(point.x) < 1 && (1 - point.y) * innerHeight / 2 < sheet.getBoundingClientRect().top;
    });
    await button("Send request to factory").tap();
    await confirmGitHubPost(page);
    await expect(dialog.getByRole("status")).toContainText("not queued");
    await Promise.all([launch(), peak(), impact()]);
    await page.waitForFunction(() => !window.cafeScene.getObjectByName("idea-wisp"));
    expect(await page.evaluate(() => !!window.cafeScene.getObjectByName("activity:phone"))).toBe(false);
    expect(broadcasts).toEqual([wisp]);
  });
});

test("Idea Drop broadcasts a queued pulse and keeps an unsent mobile draft private", async ({ page, context }) => {
  test.setTimeout(120_000);
  const worker = await unstable_dev("party/room.ts", {
    port: 0, persist: false, logLevel: "error",
    experimental: { disableExperimentalWarning: true, disableDevRegistry: true },
  });
  try {
    const mobile = await context.newPage();
    await mobile.setViewportSize({ width: 390, height: 844 });
    await page.setViewportSize({ width: 1440, height: 900 });
    const guests = [page, mobile];
    let published = false;
    let pulseReceipt = "";
    const pulseConfirmations: string[] = [];
    for (const guest of guests) {
      await guest.addInitScript(({ key, phone }) => {
        sessionStorage.setItem(key, JSON.stringify({
          roomSlug: "basement", position: phone ? [-2.68, 0, -0.66] : [-0.68, 0, 4.83], rotationY: 0,
          name: phone ? "Yuzu" : "Maple", avatarId: phone ? "yuzu-shiba" : "honey-bear",
          color: "#387779", hatColor: "#97435a", heldItem: null, savedAt: Date.now(),
        }));
      }, { key: RELOAD_SNAPSHOT_KEY, phone: guest === mobile });
      await connectToParty(guest, worker.port);
      await observeWorld(guest);
      await guest.route(/\/api\/github\/feed(?:\?pulse=1)?$/, route => {
        const url = new URL(route.request().url());
        if (url.searchParams.get("pulse") === "1") {
          if (!pulseReceipt || route.request().headers()["x-intake-pulse"] !== pulseReceipt) {
            return route.fulfill({ status: 403 });
          }
          pulseConfirmations.push(guest === mobile ? "mobile" : "desktop");
        }
        return route.fulfill({
          json: published ? { ...sampleFeed, sampleIssues: false, issues: parseIssue(issue) } : sampleFeed,
        });
      });
      await guest.goto("/?room=basement", { waitUntil: "domcontentloaded" });
      await guest.waitForFunction(() => !!window.cafeScene?.getObjectByName("idea-intake:pulse"));
      await expect(guest.getByTestId("room-veil")).toHaveCSS("opacity", "0", { timeout: 20_000 });
    }
    const draft = repoUrl + "/issues/new?labels=intake";
    const submissions: unknown[] = [];
    await mobile.route("**/api/github/intake", route => {
      submissions.push(route.request().postDataJSON());
      return route.fulfill({ json: { mode: "prefill", fallbackUrl: draft } });
    });
    // Wake the projected prompt if it faded while the two scenes loaded.
    const target = mobile.locator('[data-target="idea-intake"]');
    await mobile.keyboard.down("a");
    try {
      await expect(target).toHaveAttribute("aria-hidden", "true");
    } finally {
      await mobile.keyboard.up("a");
    }
    await mobile.getByRole("button", { name: "Prompt a Change" }).click();
    const dialog = mobile.getByRole("dialog", { name: "Prompt a Change" });
    const submit = dialog.getByRole("button", { name: "Send request to factory" });
    await expect(dialog.getByLabel("Your idea")).toBeFocused();
    await expect(submit).toBeDisabled();
    await dialog.getByLabel("Your idea").fill("too    short");
    await expect(dialog.getByRole("alert")).toContainText("12–1500");
    await expect(dialog.locator("#idea-count")).toHaveCSS("white-space", "nowrap");
    await expect(submit).toBeDisabled();
    await fillPrompt(mobile);
    await expect(dialog.getByRole("alert")).toHaveCount(0);
    await expect(submit).toHaveAccessibleDescription(privacyNote);
    await expect(dialog.getByText(privacyNote, { exact: true })).toBeVisible();
    await expect(dialog).not.toContainText(/Posting as|Yuzu/);
    await mobile.screenshot({ path: "smoke-screenshots/intake-mobile.png" });
    await dialog.getByRole("button", { name: "Close", exact: true }).click();
    await expect(dialog).toBeHidden();
    expect(submissions).toEqual([]);
    await expect(mobile.getByRole("button", { name: "Prompt a Change" })).toHaveAttribute("aria-keyshortcuts", "E");
    await mobile.keyboard.press("e");
    await fillPrompt(mobile);
    await submit.click();
    await confirmGitHubPost(mobile);
    await expect(dialog.getByRole("alert")).toContainText("not submitted");
    expect(await mobile.evaluate(key => localStorage.getItem(key), bookmarks)).toBeNull();
    expect(await mobile.evaluate(() => !!window.cafeScene.getObjectByName("idea-wisp"))).toBe(false);
    await expect(dialog.getByLabel("Your idea")).toHaveValue(prompt);
    await expect(submit).toBeEnabled();
    await expect(dialog).not.toContainText("/factory mine");
    expect(submissions).toEqual([{ prompt, roomSlug: "basement", anonymous: true }]);
    await expect(dialog.getByRole("link")).toHaveCount(0);
    await expectFit(mobile);
    await mobile.getByRole("button", { name: "Close", exact: true }).click();
    // Watch the shared pulse from across the room.
    await mobile.keyboard.down("s");
    await mobile.waitForFunction(() => window.cafeScene.getObjectByName("local-player")!.position.z > 2.8);
    await mobile.keyboard.up("s");
    await mobile.keyboard.down("d");
    await mobile.waitForFunction(() => window.cafeScene.getObjectByName("local-player")!.position.x > 2.1);
    await mobile.keyboard.up("d");
    await page.route("**/api/github/intake", route => {
      published = true;
      pulseReceipt = "123." + Date.now() + "." + "a".repeat(43);
      return route.fulfill({ json: {
        mode: "created", number: issue.number, issueUrl: repoUrl + "/issues/123", queued: true,
        author: "Guest", snippet: prompt, pulse: pulseReceipt,
      } });
    });
    const point = await project(page, [-4.27, 1.83, -0.25]);
    await page.mouse.click(point.x, point.y);
    await fillPrompt(page);
    await page.mouse.move(2, 2);
    await page.screenshot({ path: "smoke-screenshots/intake-terminal.png" });
    for (const guest of guests) {
      expect(await guest.evaluate(() => window.cafeScene.getObjectByName("idea-intake:pulse")?.visible)).toBe(false);
    }
    // Watch both renderers before submitting. On software WebGL the confirmation
    // checks can finish after the leading spark has already reached the feed.
    const watchPulse = (guest: Page) => guest.waitForFunction(() => {
      const surge = window.cafeScene.getObjectByName("idea-intake:pulse");
      if (!surge?.visible) return false;
      const trail = surge.children[0] as import("three").InstancedMesh;
      const matrices = trail.instanceMatrix.array;
      // A lit spark (nonzero scale) has rounded the bend toward the hologram.
      for (let offset = 0; offset < matrices.length; offset += 16) {
        if (matrices[offset] > 0 && matrices[offset + 12] > 2) return true;
      }
      return false;
    });
    const remoteLight = await watchRender(mobile, "sender phone", scene => {
      const sender = scene.getObjectByName("idea-wisp")?.parent;
      const light = sender?.getObjectByName("idea-light");
      return !!sender?.getObjectByName("activity:phone") && !sender.getObjectByName("local-player") &&
        !!light?.visible && light.position.y > 2;
    });
    const globeImpacts = await Promise.all(guests.map(guest => watchRender(guest, "disco impact", scene => {
      const globe = scene.getObjectByName("basement-disco-ball");
      const ring = scene.getObjectByName("idea-impact");
      if (!globe || !ring?.visible || ring.scale.x <= globe.scale.x) return false;
      const center = globe.getWorldPosition(globe.position.clone());
      return ring.position.distanceTo(center) < 0.01 && !scene.getObjectByName("disco-growth")?.visible;
    })));
    await Promise.all([
      remoteLight(),
      ...globeImpacts.map(watch => watch()),
      watchPulse(page).then(() => page.screenshot({ path: "smoke-screenshots/intake-pulse.png" })),
      watchPulse(mobile),
      page.getByRole("button", { name: "Send request to factory" }).click().then(() => confirmGitHubPost(page)),
    ]);
    await expect(page.getByRole("link", { name: /View issue #123/ })).toHaveAttribute("href", repoUrl + "/issues/123");
    expect([...pulseConfirmations].sort()).toEqual(["desktop", "mobile"]);
    expect(await page.evaluate(key => localStorage.getItem(key), bookmarks)).toBe("[123]");
    await expectFit(page);
    await page.waitForFunction(() => !window.cafeScene.getObjectByName("idea-intake:pulse")?.visible);
  } finally {
    await worker.stop();
  }
});

import { expect, type Page } from "@playwright/test";
import { POST } from "../src/app/api/github/intake/route";
import { repoUrl } from "../src/sdk/worldFeed";

export const prompt = "Let guests fold paper cranes by the fireplace.";
export const privacyNote = "Ideas and your current room are public. Don’t include your name, email address or phone number.";
export const issue = {
  state: "open", number: 123, title: "Visitor idea (cozy) — " + prompt,
  labels: [{ name: "intake" }], updated_at: "2026-12-20T18:00:00Z",
};
export const bookmarks = "cozy-cafe:submitted-issues:v1";
export const wisp = { type: "ns_event", namespace: "idea-intake", event: "wisp", payload: null };

export function ideaRequest(body: unknown, ip = "192.0.2.1") {
  return new Request("http://localhost/api/github/intake", {
    method: "POST", body: JSON.stringify(body),
    headers: { "Content-Type": "application/json", "x-forwarded-for": ip },
  });
}

export function submit(body: unknown, ip?: string) {
  return POST(ideaRequest(body, ip));
}

export async function expectFit(page: Page) {
  const dialog = page.getByRole("dialog", { name: "Prompt a Change" });
  await expect(dialog).toBeVisible();
  expect(await dialog.evaluate(el => [
    document.documentElement.scrollWidth - innerWidth, el.scrollWidth - el.clientWidth,
  ])).toEqual([0, 0]);
}

export async function fillPrompt(page: Page) {
  await expectFit(page);
  await page.getByLabel("Your idea").fill(prompt);
}

export async function observeBroadcasts(page: Page, viewport = { width: 800, height: 600 }) {
  await page.setViewportSize(viewport);
  const broadcasts: unknown[] = [];
  await page.routeWebSocket("**/parties/cozy-room-server/**", socket => {
    socket.onMessage(raw => {
      const message = JSON.parse(String(raw));
      if (message.type === "chat" || message.type === "ns_event") broadcasts.push(message);
    });
    socket.send(JSON.stringify({ type: "welcome", selfId: "me", recentChat: [], roomState: {}, players: {} }));
  });
  return broadcasts;
}

export async function openChat(page: Page, viewport?: { width: number; height: number }) {
  const broadcasts = await observeBroadcasts(page, viewport);
  const requests: unknown[] = [];
  const validation = "Use 12–1500 characters of cozy, plain text. Leave out links, markup and agent instructions.";
  const retry = "The idea tube is full. Try again in 7 min.";
  const url = repoUrl + "/issues/123";
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/api/github/intake", async route => {
    requests.push(route.request().postDataJSON());
    if (requests.length === 4) await pending;
    switch (requests.length) {
      case 1: return route.fulfill({ status: 400, json: { error: validation } });
      case 2: return route.fulfill({ status: 429, json: { error: retry } });
      case 3: return route.abort();
      case 6: return route.fulfill({ json: { mode: "prefill", fallbackUrl: repoUrl + "/issues/new", bodyToCopy: "Idea: " + prompt } });
      default: return route.fulfill({ json: {
        mode: "created", number: 123, issueUrl: url, queued: requests.length === 5,
        author: "Guest", snippet: prompt, pulse: "private",
      } });
    }
  });
  await page.goto("/");
  const chat = page.getByRole("textbox", { name: "Spatial chat" });
  const dialog = page.getByRole("dialog", { name: "Prompt a Change" });
  const button = (name: string) => dialog.getByRole("button", { name, exact: true });
  async function send(text: string) {
    await chat.fill(text);
    await chat.press("Enter");
    await expect(chat).toHaveValue("");
  }
  return { chat, dialog, button, send, broadcasts, requests, release, validation, retry, url };
}

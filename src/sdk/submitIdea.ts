"use client";

import { useSyncExternalStore } from "react";
import { clearCachedGitHubSession, trackGitHubAuthRequest } from "./githubAuth";
import { publicHandle, type Idea, type Receipt } from "./intake";
import { uploadIntakeScreenshot } from "./intakeScreenshot";

const bookmarkKey = "cozy-cafe:submitted-issues:v1";
export const GITHUB_HANDLE_KEY = "cozy-cafe:github-handle:v1";
const listeners = new Set<() => void>();
const handleListeners = new Set<() => void>();
type IdeaListener = (receipt: Pick<Extract<Receipt, { mode: "created" }>, "number" | "snippet" | "postedAs" | "roomSlug"> & { fullText?: string }) => void;
const ideaListeners = new Set<IdeaListener>();

export function onIdeaCreated(listener: IdeaListener) {
  ideaListeners.add(listener);
  return () => { ideaListeners.delete(listener); };
}

function readBookmarks() {
  try {
    return localStorage.getItem(bookmarkKey);
  } catch {
    return null;
  }
}

export function issueNumbers(raw: string | null): number[] {
  try {
    const value: unknown = JSON.parse(raw ?? "[]");
    if (Array.isArray(value)) {
      return [...new Set(value.filter(n => Number.isSafeInteger(n) && n > 0))];
    }
  } catch {
    // Ignore malformed browser data.
  }
  return [];
}

function subscribe(notify: () => void) {
  listeners.add(notify);
  window.addEventListener("storage", notify);
  return () => {
    listeners.delete(notify);
    window.removeEventListener("storage", notify);
  };
}

export function useSubmittedIssues() {
  return issueNumbers(useSyncExternalStore(subscribe, readBookmarks, () => null));
}

export function getSubmittedIssues() {
  return issueNumbers(readBookmarks());
}

function readGithubHandleRaw(): string {
  try {
    const raw = (localStorage.getItem(GITHUB_HANDLE_KEY) ?? "").trim();
    return raw && publicHandle.test(raw) ? raw : "";
  } catch {
    return "";
  }
}

function subscribeHandle(notify: () => void) {
  handleListeners.add(notify);
  window.addEventListener("storage", notify);
  return () => {
    handleListeners.delete(notify);
    window.removeEventListener("storage", notify);
  };
}

export function useGithubHandle(): string {
  return useSyncExternalStore(subscribeHandle, readGithubHandleRaw, () => "");
}

export function getGithubHandle(): string {
  return readGithubHandleRaw();
}

export function saveGithubHandle(handle: string) {
  const clean = handle.trim();
  if (!clean || !publicHandle.test(clean)) return;
  try {
    localStorage.setItem(GITHUB_HANDLE_KEY, clean);
  } catch {
    return;
  }
  handleListeners.forEach(notify => notify());
}

async function bookmark(number: number) {
  if (!Number.isSafeInteger(number) || number <= 0) return;
  function save() {
    const saved = issueNumbers(localStorage.getItem(bookmarkKey)).filter(n => n !== number);
    localStorage.setItem(bookmarkKey, JSON.stringify([number, ...saved].slice(0, 100)));
  }
  try {
    // Serialize the whole read-modify-write across tabs on secure origins.
    if (navigator.locks) await navigator.locks.request(bookmarkKey, { signal: AbortSignal.timeout(3000) }, save);
    else save();
  } catch {
    // Storage restrictions must not turn a confirmed creation into a retry.
    return;
  }
  listeners.forEach(notify => notify());
}

export async function submitIdea(
  idea: Idea,
  screenshot?: { image: Blob; onUploaded: (url: string) => void },
): Promise<Receipt> {
  // Only the scene where the submission started can receive its local preview.
  const sceneListeners = [...ideaListeners];
  // Keep the posting session until both the attachment and the idea have been sent.
  const response = await trackGitHubAuthRequest((async () => {
    let screenshotUrl = idea.screenshotUrl;
    if (screenshot && !screenshotUrl) {
      screenshotUrl = await uploadIntakeScreenshot(screenshot.image);
      screenshot.onUploaded(screenshotUrl);
    }
    return fetch("/api/github/intake", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...idea, screenshotUrl }),
      signal: AbortSignal.timeout(12_000),
    });
  })());
  if (response.headers.get("x-github-session-cleared") === "1") {
    clearCachedGitHubSession();
  }
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  if (result.mode === "created") {
    await bookmark(result.number);
    if (idea.handle) saveGithubHandle(idea.handle);
    const { number, snippet, postedAs } = result;
    const roomSlug = typeof result.roomSlug === "string" ? result.roomSlug : idea.roomSlug;
    const fullText = idea.prompt.trim().replace(/\s+/g, " ") || snippet;
    if (!result.hideIdeaPreview && Number.isSafeInteger(number) && number > 0 && typeof snippet === "string" && snippet) {
      for (const notify of sceneListeners) {
        if (ideaListeners.has(notify)) notify({ number, snippet, fullText, postedAs, roomSlug });
      }
    }
  }
  return result;
}

"use client";

import { useSyncExternalStore } from "react";
import { clearCachedGitHubSession, trackGitHubAuthRequest } from "./githubAuth";
import type { Idea, Receipt } from "./intake";

const bookmarkKey = "cozy-cafe:submitted-issues:v1";
const listeners = new Set<() => void>();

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

export async function submitIdea(idea: Idea): Promise<Receipt> {
  const response = await trackGitHubAuthRequest(
    fetch("/api/github/intake", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(idea),
      signal: AbortSignal.timeout(12_000),
    }),
  );
  if (response.headers.get("x-github-session-cleared") === "1") {
    clearCachedGitHubSession();
  }
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  if (result.mode === "created") await bookmark(result.number);
  return result;
}

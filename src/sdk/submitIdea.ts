"use client";

import { useSyncExternalStore } from "react";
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

function bookmark(number: number) {
  if (!Number.isSafeInteger(number) || number <= 0) return;
  const saved = issueNumbers(readBookmarks()).filter(n => n !== number);
  try {
    localStorage.setItem(bookmarkKey, JSON.stringify([number, ...saved].slice(0, 100)));
  } catch {
    // Storage restrictions must not turn a confirmed creation into a retry.
    return;
  }
  listeners.forEach(notify => notify());
}

export async function submitIdea(idea: Idea): Promise<Receipt> {
  const response = await fetch("/api/github/intake", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(idea),
    signal: AbortSignal.timeout(12_000),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  if (result.mode === "created") bookmark(result.number);
  return result;
}

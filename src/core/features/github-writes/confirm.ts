"use client";

import { useSyncExternalStore } from "react";

/** What the visitor approves; the runner sends exactly this payload. */
export type GitHubWriteDetails =
  | { kind: "comment"; number: number; text: string }
  | {
    kind: "idea";
    text: string;
    anonymous: boolean;
    handle?: string;
    authorName?: string;
    roomSlug?: string;
    category?: string;
    screenshot?: Blob | string;
  };

export interface PendingGitHubWrite {
  id: number;
  details: GitHubWriteDetails;
  settle: (confirmed: boolean) => void;
}

export class GitHubWriteCancelled extends Error {
  constructor() {
    super("GitHub post cancelled.");
    this.name = "GitHubWriteCancelled";
  }
}

let pending: PendingGitHubWrite | null = null;
let nextId = 1;
let hosts = 0;
const listeners = new Set<() => void>();

function notify() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function usePendingGitHubWrite() {
  return useSyncExternalStore(subscribe, () => pending, () => null);
}

/** Core confirmation host registration; without a host every write is refused. */
export function registerGitHubWriteHost() {
  hosts += 1;
  return () => {
    hosts -= 1;
    if (hosts === 0) settlePendingGitHubWrite(pending?.id ?? 0, false);
  };
}

export function settlePendingGitHubWrite(id: number, confirmed: boolean) {
  if (!pending || pending.id !== id) return;
  const { settle } = pending;
  pending = null;
  notify();
  settle(confirmed);
}

/**
 * Runs a GitHub write only after the visitor approves it in the core-rendered
 * confirmation sheet. Rejects with GitHubWriteCancelled when they decline.
 */
export async function withGitHubWriteConfirmation<T>(details: GitHubWriteDetails, run: () => Promise<T>): Promise<T> {
  if (hosts === 0) throw new Error("GitHub posting is unavailable right now.");
  if (pending) throw new Error("Finish the open GitHub confirmation first.");
  const confirmed = await new Promise<boolean>(settle => {
    pending = { id: nextId++, details, settle };
    notify();
  });
  if (!confirmed) throw new GitHubWriteCancelled();
  return run();
}

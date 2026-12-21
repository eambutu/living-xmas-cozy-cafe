"use client";

import { useEffect, useSyncExternalStore } from "react";

export const MAX_GITHUB_COMMENT_LENGTH = 1000;

export interface GitHubUser {
  login: string;
  avatarUrl: string;
}

export interface GitHubAuthSnapshot {
  loading: boolean;
  configured: boolean;
  signedIn: boolean;
  user?: GitHubUser;
}

export interface GitHubCommentReceipt {
  ok: true;
  id: number;
  url: string;
  author: string;
}

let snapshot: GitHubAuthSnapshot = {
  loading: true,
  configured: false,
  signedIn: false,
};
let loaded = false;
let inflight: Promise<GitHubAuthSnapshot> | null = null;
const listeners = new Set<() => void>();

function emit(next: GitHubAuthSnapshot) {
  snapshot = next;
  listeners.forEach(listener => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot() {
  return snapshot;
}

const serverSnapshot: GitHubAuthSnapshot = {
  loading: true,
  configured: false,
  signedIn: false,
};

export async function refreshGitHubSession(force = false): Promise<GitHubAuthSnapshot> {
  if (loaded && !force) return snapshot;
  if (inflight) return inflight;
  inflight = (async () => {
    try {
      const response = await fetch("/api/auth/github/session", {
        cache: "no-store",
        signal: AbortSignal.timeout(8_000),
      });
      if (!response.ok) {
        const next: GitHubAuthSnapshot = { loading: false, configured: false, signedIn: false };
        loaded = true;
        emit(next);
        return next;
      }
      const data = (await response.json()) as {
        configured?: boolean;
        signedIn?: boolean;
        user?: { login?: string; avatarUrl?: string };
      };
      const configured = Boolean(data?.configured);
      const signedIn = configured && Boolean(data?.signedIn) && typeof data?.user?.login === "string";
      const next: GitHubAuthSnapshot = {
        loading: false,
        configured,
        signedIn,
        user: signedIn && data.user?.login
          ? { login: data.user.login, avatarUrl: data.user.avatarUrl ?? "" }
          : undefined,
      };
      loaded = true;
      emit(next);
      return next;
    } catch {
      const next: GitHubAuthSnapshot = { loading: false, configured: false, signedIn: false };
      loaded = true;
      emit(next);
      return next;
    } finally {
      inflight = null;
    }
  })();
  return inflight;
}

export function signInWithGitHub(returnTo?: string) {
  const path = returnTo
    ? `/api/auth/github/login?returnTo=${encodeURIComponent(returnTo)}`
    : "/api/auth/github/login";
  window.location.assign(path);
}

export async function signOutOfGitHub(): Promise<void> {
  try {
    await fetch("/api/auth/github/logout", {
      method: "POST",
      cache: "no-store",
      signal: AbortSignal.timeout(8_000),
    });
  } finally {
    loaded = true;
    emit({
      loading: false,
      configured: snapshot.configured,
      signedIn: false,
      user: undefined,
    });
  }
}

export async function postGitHubComment(
  number: number,
  body: string,
): Promise<GitHubCommentReceipt> {
  const response = await fetch("/api/github/comment", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ number, body }),
    signal: AbortSignal.timeout(12_000),
  });
  const data = (await response.json()) as Partial<GitHubCommentReceipt> & { error?: string };
  if (response.status === 401) {
    loaded = true;
    emit({
      loading: false,
      configured: snapshot.configured,
      signedIn: false,
      user: undefined,
    });
  }
  if (!response.ok || !data.ok || typeof data.url !== "string" || typeof data.author !== "string") {
    throw new Error(data.error || "Unable to post comment right now.");
  }
  return {
    ok: true,
    id: typeof data.id === "number" ? data.id : 0,
    url: data.url,
    author: data.author,
  };
}

export function useGitHubAuth() {
  const state = useSyncExternalStore(subscribe, getSnapshot, () => serverSnapshot);
  useEffect(() => {
    void refreshGitHubSession();
  }, []);
  return {
    ...state,
    signIn: signInWithGitHub,
    signOut: signOutOfGitHub,
    refresh: () => refreshGitHubSession(true),
  };
}

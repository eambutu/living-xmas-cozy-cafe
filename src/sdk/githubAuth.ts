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
  botIntakeConfigured?: boolean;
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
let signingOut: Promise<boolean> | null = null;
const inflightAuth = new Set<Promise<unknown>>();
const listeners = new Set<() => void>();

export function trackGitHubAuthRequest<T>(promise: Promise<T>): Promise<T> {
  inflightAuth.add(promise);
  return promise.finally(() => {
    inflightAuth.delete(promise);
  });
}

export function clearCachedGitHubSession() {
  loaded = true;
  emit({
    loading: false,
    configured: snapshot.configured,
    signedIn: false,
    botIntakeConfigured: snapshot.botIntakeConfigured,
    user: undefined,
  });
}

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
  if (signingOut) await signingOut;
  if (loaded && !force) return snapshot;
  if (inflight) return inflight;
  inflight = trackGitHubAuthRequest((async () => {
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
        botIntakeConfigured?: boolean;
        user?: { login?: string; avatarUrl?: string };
      };
      const configured = Boolean(data?.configured);
      const signedIn = configured && Boolean(data?.signedIn) && typeof data?.user?.login === "string";
      const next: GitHubAuthSnapshot = {
        loading: false,
        configured,
        signedIn,
        botIntakeConfigured: typeof data?.botIntakeConfigured === "boolean" ? data.botIntakeConfigured : true,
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
  })());
  return inflight;
}

export function signInWithGitHub(returnTo?: string) {
  const path = returnTo
    ? `/api/auth/github/login?returnTo=${encodeURIComponent(returnTo)}`
    : "/api/auth/github/login";
  window.location.assign(path);
}

export async function signOutOfGitHub(): Promise<boolean> {
  if (signingOut) return signingOut;
  signingOut = (async () => {
    // Wait for any in-flight authenticated request that could refresh the session cookie
    // before clearing it on the server, so an older response cannot reinstall the cookie.
    while (inflightAuth.size > 0) {
      await Promise.allSettled([...inflightAuth]);
    }
    try {
      const response = await fetch("/api/auth/github/logout", {
        method: "POST",
        cache: "no-store",
        signal: AbortSignal.timeout(8_000),
      });
      if (!response.ok) return false;
      clearCachedGitHubSession();
      return true;
    } catch {
      return false;
    } finally {
      signingOut = null;
    }
  })();
  return signingOut;
}

export async function postGitHubComment(
  number: number,
  body: string,
  review?: { headSha: string; updatedAt: string },
): Promise<GitHubCommentReceipt> {
  const run = async (): Promise<GitHubCommentReceipt> => {
    const response = await fetch("/api/github/comment", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ number, body, headSha: review?.headSha, alertUpdatedAt: review?.updatedAt }),
      signal: AbortSignal.timeout(12_000),
    });
    const data = (await response.json()) as Partial<GitHubCommentReceipt> & { error?: string };
    if (response.status === 401) {
      clearCachedGitHubSession();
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
  };
  return trackGitHubAuthRequest(run());
}

const REVIEW_DRAFT_KEY = "cozy-cafe:github-signin-review-draft:v1";

interface ReviewDraft {
  number: number;
  headSha: string;
  alertUpdatedAt: string;
  choice: "approve" | "object";
  note: string;
}

export function saveReviewDraftForSignIn(draft: ReviewDraft) {
  try {
    window.sessionStorage.setItem(REVIEW_DRAFT_KEY, JSON.stringify(draft));
  } catch {
    // Sign-in still works when browser storage is unavailable.
  }
}

export function consumeReviewDraftForSignIn(number: number, headSha: string, alertUpdatedAt: string): ReviewDraft | undefined {
  try {
    const raw = window.sessionStorage.getItem(REVIEW_DRAFT_KEY);
    if (!raw) return;
    window.sessionStorage.removeItem(REVIEW_DRAFT_KEY);
    const draft = JSON.parse(raw) as ReviewDraft;
    if (draft.number === number && draft.headSha === headSha && draft.alertUpdatedAt === alertUpdatedAt
      && (draft.choice === "approve" || draft.choice === "object")
      && typeof draft.note === "string" && draft.note.length <= MAX_GITHUB_COMMENT_LENGTH) return draft;
  } catch {
    // Ignore inaccessible or malformed drafts.
  }
}

const IDEA_DRAFT_STORAGE_KEY = "cozy-cafe:github-signin-idea-draft:v1";

export interface SavedIdeaDraft {
  prompt: string;
  handle: string;
  anonymous: boolean;
}

export function saveIdeaDraftForSignIn(draft: SavedIdeaDraft) {
  try {
    if (!draft.prompt.trim() && !draft.handle.trim() && !draft.anonymous) {
      window.sessionStorage.removeItem(IDEA_DRAFT_STORAGE_KEY);
      return;
    }
    window.sessionStorage.setItem(IDEA_DRAFT_STORAGE_KEY, JSON.stringify(draft));
  } catch {
    // Ignore storage quota or private-mode errors.
  }
}

export function consumeIdeaDraftForSignIn(): SavedIdeaDraft | null {
  try {
    const raw = window.sessionStorage.getItem(IDEA_DRAFT_STORAGE_KEY);
    if (!raw) return null;
    window.sessionStorage.removeItem(IDEA_DRAFT_STORAGE_KEY);
    const parsed = JSON.parse(raw) as Partial<SavedIdeaDraft>;
    return {
      prompt: typeof parsed.prompt === "string" ? parsed.prompt : "",
      handle: typeof parsed.handle === "string" ? parsed.handle : "",
      anonymous: Boolean(parsed.anonymous),
    };
  } catch {
    return null;
  }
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

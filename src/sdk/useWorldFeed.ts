import { useSyncExternalStore } from "react";
import { sampleFeed, type CommentPage, type Prompter, type WorldFeed } from "./worldFeed";

let feed = sampleFeed;
let timer: number | undefined;
const listeners = new Set<() => void>();
let recentPulses: { sender: string; receipt: string; time: number }[] = [];
let lastApplied = -Infinity;

// A room event alone cannot prove that GitHub accepted an idea.
export async function confirmIntake(pulse: string, sender: string) {
  if (typeof pulse !== "string" || !/^\d{1,16}\.\d{13}\.[\w-]{43}$/.test(pulse)) return false;
  // Only charge the sender identified by the room server. A guest can
  // legitimately submit three distinct ideas within one receipt lifetime.
  const now = performance.now();
  recentPulses = recentPulses.filter(entry => now - entry.time < 30_000);
  if (recentPulses.some(entry => entry.receipt === pulse)) return false;
  if (recentPulses.filter(entry => entry.sender === sender).length >= 3) return false;
  recentPulses.push({ sender, receipt: pulse, time: now });
  const confirmed = await refresh(pulse);
  if (confirmed && rankingListeners.size) void refreshRanking();
  return confirmed;
}

async function refresh(pulse?: string) {
  const started = performance.now();
  let next = sampleFeed;
  try {
    const response = await fetch("/api/github/feed", {
      headers: pulse ? { "x-intake-pulse": pulse } : undefined,
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw new Error("Feed unavailable");
    next = await response.json() as WorldFeed;
  } catch {
    if (pulse) return false;
    // Use the local archive while GitHub is unavailable.
  }
  // A later fetch owns the displayed list. Each verified receipt still
  // confirms its own issue, even if the GitHub list is temporarily offline.
  if (started < lastApplied) return !!pulse;
  lastApplied = started;
  feed = next;
  listeners.forEach(notify => notify());
  return true;
}

function subscribe(notify: () => void) {
  listeners.add(notify);
  if (listeners.size === 1) {
    void refresh();
    timer = window.setInterval(refresh, 60_000);
  }
  return () => {
    listeners.delete(notify);
    if (!listeners.size) window.clearInterval(timer);
  };
}

const skipSubscription = () => () => {};
const archive = () => sampleFeed;

export function useWorldFeed(enabled = true) {
  return useSyncExternalStore(enabled ? subscribe : skipSubscription, enabled ? () => feed : archive, archive);
}

export async function readFeedComments(number: number, page: number, signal: AbortSignal): Promise<CommentPage> {
  const response = await fetch(`/api/github/feed?comments=${number}&page=${page}`, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(12_000)]),
  });
  if (!response.ok) throw new Error("Comments unavailable");
  const data = await response.json() as CommentPage;
  if (!Array.isArray(data?.comments)) throw new Error("Invalid comments");
  return data;
}

// The room display and its menu share the same five-minute intake window.
let people: Prompter[] | null | undefined;
let rankingTimer: number | undefined;
let rankingRequest: AbortController | undefined;
const rankingListeners = new Set<() => void>();

async function refreshRanking() {
  rankingRequest?.abort();
  const controller = new AbortController();
  rankingRequest = controller;
  const timeout = window.setTimeout(() => controller.abort(), 8000);
  let next: Prompter[] | null = null;
  try {
    const response = await fetch("/api/github/feed?prompters=1", { signal: controller.signal });
    const data = response.ok ? await response.json() : null;
    if (Array.isArray(data)) next = data;
  } catch {
    // Never substitute sample rankings.
  } finally {
    window.clearTimeout(timeout);
  }
  if (rankingRequest !== controller) return;
  rankingRequest = undefined;
  people = next;
  rankingListeners.forEach(notify => notify());
}

function subscribeRanking(notify: () => void) {
  rankingListeners.add(notify);
  if (rankingListeners.size === 1) {
    void refreshRanking();
    rankingTimer = window.setInterval(refreshRanking, 300_000);
  }
  return () => {
    rankingListeners.delete(notify);
    if (!rankingListeners.size) {
      window.clearInterval(rankingTimer);
      rankingRequest?.abort();
      rankingRequest = undefined;
      people = undefined;
    }
  };
}

export function usePrompters() {
  return useSyncExternalStore(subscribeRanking, () => people, () => undefined);
}

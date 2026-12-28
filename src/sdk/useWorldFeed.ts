import { useSyncExternalStore } from "react";
import { sampleFeed, type CommentPage, type FactoryNetwork, type Prompter, type WorldFeed } from "./worldFeed";

let feed = sampleFeed;
let timer: number | undefined;
let retryTimer: ReturnType<typeof setTimeout> | undefined;
let retryAttempts = 0;
let inFlight = 0;
let lastFailed = false;
const listeners = new Set<() => void>();
let recentPulses: { sender: string; receipt: string; time: number }[] = [];
let lastApplied = -Infinity;

function clearRetryTimer() {
  if (retryTimer !== undefined) {
    clearTimeout(retryTimer);
    retryTimer = undefined;
  }
}

function scheduleRetry() {
  if (!listeners.size || !lastFailed || retryTimer !== undefined) return;
  const delay = 2000 * 2 ** retryAttempts;
  if (delay >= 60_000) return;
  retryAttempts++;
  retryTimer = setTimeout(() => {
    retryTimer = undefined;
    if (listeners.size && lastFailed && !inFlight) void refresh();
  }, delay);
}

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
  if (confirmed) {
    ranking.invalidate(pulse);
    network.invalidate(pulse);
  }
  return confirmed;
}

async function refresh(pulse?: string) {
  const started = performance.now();
  let next = sampleFeed;
  let ok = false;
  inFlight++;
  try {
    const response = await fetch("/api/github/feed", {
      headers: pulse ? { "x-intake-pulse": pulse } : undefined,
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw new Error("Feed unavailable");
    next = await response.json() as WorldFeed;
    ok = true;
  } catch {
    if (pulse) {
      if (lastFailed) scheduleRetry();
      return false;
    }
    // Use the local archive while GitHub is unavailable.
  } finally {
    inFlight--;
  }
  // A later fetch owns the displayed list. Each verified receipt still
  // confirms its own issue, even if the GitHub list is temporarily offline.
  if (started < lastApplied) {
    if (lastFailed && !inFlight) scheduleRetry();
    return !!pulse;
  }
  lastApplied = started;
  feed = next;
  if (ok) {
    lastFailed = false;
    retryAttempts = 0;
    clearRetryTimer();
  } else {
    lastFailed = true;
    scheduleRetry();
  }
  listeners.forEach(notify => notify());
  return true;
}

function subscribe(notify: () => void) {
  listeners.add(notify);
  if (listeners.size === 1) {
    void refresh();
    timer = window.setInterval(refresh, 60_000);
  } else if (lastFailed && !inFlight) {
    clearRetryTimer();
    void refresh();
  }
  return () => {
    listeners.delete(notify);
    if (!listeners.size) {
      window.clearInterval(timer);
      clearRetryTimer();
      retryAttempts = 0;
    }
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

// Both summaries have a separate five-minute window and only poll while visible.
function summary<T>(query: string, valid: (value: T) => boolean) {
  let value: T | null | undefined;
  let interval: number | undefined;
  let request: AbortController | undefined;
  const subscribers = new Set<() => void>();

  async function refreshSummary(pulse?: string) {
    request?.abort();
    const controller = new AbortController();
    request = controller;
    const timeout = window.setTimeout(() => controller.abort(), 10_000);
    let next: T | null = null;
    try {
      const response = await fetch("/api/github/feed?" + query, {
        headers: pulse ? { "x-intake-pulse": pulse } : undefined,
        signal: controller.signal,
      });
      const data = response.ok ? await response.json() : null;
      if (data && valid(data)) next = data;
    } catch {
      // Don't invent rankings or attribute fictional work to real people.
    } finally {
      window.clearTimeout(timeout);
    }
    if (request !== controller) return;
    request = undefined;
    value = next;
    subscribers.forEach(notify => notify());
  }

  function listen(notify: () => void) {
    subscribers.add(notify);
    if (subscribers.size === 1) {
      void refreshSummary();
      interval = window.setInterval(refreshSummary, 300_000);
    }
    return () => {
      subscribers.delete(notify);
      if (!subscribers.size) {
        window.clearInterval(interval);
        request?.abort();
        request = undefined;
        value = undefined;
      }
    };
  }

  return {
    listen, read: () => value,
    invalidate(pulse: string) { if (subscribers.size) void refreshSummary(pulse); },
  };
}

const ranking = summary<Prompter[]>("prompters=1", Array.isArray);
const network = summary<FactoryNetwork>("network=1", data =>
  Array.isArray(data.humans) && Array.isArray(data.nodes) && Array.isArray(data.edges) && !!data.totals);

export function usePrompters() {
  return useSyncExternalStore(ranking.listen, ranking.read, () => undefined);
}

export function useFactoryNetwork(enabled = true) {
  return useSyncExternalStore(enabled ? network.listen : skipSubscription, network.read, () => undefined);
}

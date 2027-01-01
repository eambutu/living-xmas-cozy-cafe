import { useSyncExternalStore } from "react";
import { sampleFeed, type CommentPage, type FactoryNetwork, type Prompter, type WorldFeed } from "./worldFeed";

export const FEED_POLL_MS = 20_000;
export const SUMMARY_POLL_MS = 90_000;
export const MANUAL_REFRESH_THROTTLE_MS = 5_000;
export const VISIBILITY_DEBOUNCE_MS = 300;
const VISIBILITY_MIN_GAP_MS = 1_500;

export type WorldFeedScope = "feed" | "prompters" | "network";

export type WorldFeedStatus = {
  updatedAt: number | null;
  refreshing: boolean;
};

let feed = sampleFeed;
let timer: number | undefined;
let visibilityTimer: number | undefined;
let retryTimer: ReturnType<typeof setTimeout> | undefined;
let retryAttempts = 0;
let inFlight = 0;
let lastFailed = false;
const listeners = new Set<() => void>();
const statusListeners = new Set<() => void>();
let recentPulses: { sender: string; receipt: string; time: number }[] = [];
let lastApplied = -Infinity;
let lastManualRefreshAt = -Infinity;
let lastVisibilityRefreshAt = -Infinity;
const scopeStatus: Record<WorldFeedScope, WorldFeedStatus> = {
  feed: { updatedAt: null, refreshing: false },
  prompters: { updatedAt: null, refreshing: false },
  network: { updatedAt: null, refreshing: false },
};

function isDocumentHidden() {
  return typeof document !== "undefined" && document.visibilityState === "hidden";
}

function updateStatus(scope: WorldFeedScope, patch: Partial<WorldFeedStatus>) {
  const current = scopeStatus[scope];
  const nextUpdatedAt = patch.updatedAt !== undefined ? patch.updatedAt : current.updatedAt;
  const nextRefreshing = patch.refreshing !== undefined ? patch.refreshing : current.refreshing;
  if (nextUpdatedAt === current.updatedAt && nextRefreshing === current.refreshing) return;
  scopeStatus[scope] = { updatedAt: nextUpdatedAt, refreshing: nextRefreshing };
  statusListeners.forEach(notify => notify());
}

function clearRetryTimer() {
  if (retryTimer !== undefined) {
    clearTimeout(retryTimer);
    retryTimer = undefined;
  }
}

function clearVisibilityTimer() {
  if (visibilityTimer !== undefined) {
    window.clearTimeout(visibilityTimer);
    visibilityTimer = undefined;
  }
}

function startPolling() {
  if (timer === undefined && listeners.size && !isDocumentHidden()) {
    timer = window.setInterval(() => { void refresh(); }, FEED_POLL_MS);
  }
}

function stopPolling() {
  if (timer !== undefined) {
    window.clearInterval(timer);
    timer = undefined;
  }
}

function scheduleRetry() {
  if (!listeners.size || !lastFailed || retryTimer !== undefined || isDocumentHidden()) return;
  const delay = 2000 * 2 ** retryAttempts;
  if (delay >= FEED_POLL_MS) return;
  retryAttempts++;
  retryTimer = setTimeout(() => {
    retryTimer = undefined;
    if (listeners.size && lastFailed && !inFlight && !isDocumentHidden()) void refresh();
  }, delay);
}

function onVisibilityChange() {
  if (!listeners.size) return;
  if (isDocumentHidden()) {
    stopPolling();
    clearVisibilityTimer();
    clearRetryTimer();
    return;
  }
  startPolling();
  clearVisibilityTimer();
  visibilityTimer = window.setTimeout(() => {
    visibilityTimer = undefined;
    if (!listeners.size || isDocumentHidden()) return;
    const now = Date.now();
    if (now - lastVisibilityRefreshAt < VISIBILITY_MIN_GAP_MS) return;
    lastVisibilityRefreshAt = now;
    void refresh();
  }, VISIBILITY_DEBOUNCE_MS);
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

async function refresh(pulse?: string, bypassBrowserCache = false) {
  const started = performance.now();
  let next = sampleFeed;
  let ok = false;
  inFlight++;
  updateStatus("feed", { refreshing: true });
  try {
    const response = await fetch(pulse ? "/api/github/feed?pulse=1" : "/api/github/feed", {
      headers: pulse ? { "x-intake-pulse": pulse } : undefined,
      signal: AbortSignal.timeout(8000),
      ...(pulse || bypassBrowserCache ? { cache: "no-store" as const } : {}),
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
    updateStatus("feed", {
      refreshing: inFlight > 0,
      ...(ok ? { updatedAt: Date.now() } : {}),
    });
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
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVisibilityChange);
    }
    if (!isDocumentHidden()) {
      void refresh();
      startPolling();
    }
  } else if (lastFailed && !inFlight && !isDocumentHidden()) {
    clearRetryTimer();
    void refresh();
  }
  return () => {
    listeners.delete(notify);
    if (!listeners.size) {
      stopPolling();
      clearVisibilityTimer();
      clearRetryTimer();
      retryAttempts = 0;
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisibilityChange);
      }
    }
  };
}

function subscribeStatus(notify: () => void) {
  statusListeners.add(notify);
  return () => {
    statusListeners.delete(notify);
  };
}

const skipSubscription = () => () => {};
const archive = () => sampleFeed;
const emptyStatus: WorldFeedStatus = { updatedAt: null, refreshing: false };

export function useWorldFeed(enabled = true) {
  return useSyncExternalStore(enabled ? subscribe : skipSubscription, enabled ? () => feed : archive, archive);
}

export function useWorldFeedStatus(scope: WorldFeedScope = "feed") {
  return useSyncExternalStore(subscribeStatus, () => scopeStatus[scope], () => emptyStatus);
}

export async function readFeedComments(number: number, page: number, signal: AbortSignal): Promise<CommentPage> {
  const response = await fetch(`/api/github/feed?comments=${number}&page=${page}`, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(12_000)]),
    cache: "no-store",
  });
  if (!response.ok) throw new Error("Comments unavailable");
  const data = await response.json() as CommentPage;
  if (!Array.isArray(data?.comments)) throw new Error("Invalid comments");
  return data;
}

// Both summaries have a separate window and only poll while visible.
function summary<T>(scope: Exclude<WorldFeedScope, "feed">, query: string, valid: (value: T) => boolean) {
  let value: T | null | undefined;
  let interval: number | undefined;
  let visTimer: number | undefined;
  let lastVisRefreshAt = -Infinity;
  let request: AbortController | undefined;
  let activeRequests = 0;
  const subscribers = new Set<() => void>();

  function clearVisTimer() {
    if (visTimer !== undefined) {
      window.clearTimeout(visTimer);
      visTimer = undefined;
    }
  }

  function startSummaryPolling() {
    if (interval === undefined && subscribers.size && !isDocumentHidden()) {
      interval = window.setInterval(() => { void refreshSummary(); }, SUMMARY_POLL_MS);
    }
  }

  function stopSummaryPolling() {
    if (interval !== undefined) {
      window.clearInterval(interval);
      interval = undefined;
    }
  }

  function onSummaryVisibilityChange() {
    if (!subscribers.size) return;
    if (isDocumentHidden()) {
      stopSummaryPolling();
      clearVisTimer();
      return;
    }
    startSummaryPolling();
    clearVisTimer();
    visTimer = window.setTimeout(() => {
      visTimer = undefined;
      if (!subscribers.size || isDocumentHidden()) return;
      const now = Date.now();
      if (now - lastVisRefreshAt < VISIBILITY_MIN_GAP_MS) return;
      lastVisRefreshAt = now;
      void refreshSummary();
    }, VISIBILITY_DEBOUNCE_MS);
  }

  async function refreshSummary(pulse?: string, bypassBrowserCache = false) {
    request?.abort();
    const controller = new AbortController();
    request = controller;
    const timeout = window.setTimeout(() => controller.abort(), 10_000);
    let next: T | null = null;
    let ok = false;
    activeRequests++;
    updateStatus(scope, { refreshing: true });
    try {
      const response = await fetch("/api/github/feed?" + query + (pulse ? "&pulse=1" : ""), {
        headers: pulse ? { "x-intake-pulse": pulse } : undefined,
        signal: controller.signal,
        ...(pulse || bypassBrowserCache ? { cache: "no-store" as const } : {}),
      });
      const data = response.ok ? await response.json() : null;
      if (data && valid(data)) {
        next = data;
        ok = true;
      }
    } catch {
      // Don't invent rankings or attribute fictional work to real people.
    } finally {
      window.clearTimeout(timeout);
      activeRequests--;
      updateStatus(scope, { refreshing: activeRequests > 0 });
    }
    if (request !== controller) return;
    request = undefined;
    value = next;
    updateStatus(scope, { updatedAt: ok ? Date.now() : null });
    subscribers.forEach(notify => notify());
  }

  function listen(notify: () => void) {
    subscribers.add(notify);
    if (subscribers.size === 1) {
      if (typeof document !== "undefined") {
        document.addEventListener("visibilitychange", onSummaryVisibilityChange);
      }
      if (!isDocumentHidden()) {
        void refreshSummary();
        startSummaryPolling();
      }
    }
    return () => {
      subscribers.delete(notify);
      if (!subscribers.size) {
        stopSummaryPolling();
        clearVisTimer();
        request?.abort();
        request = undefined;
        value = undefined;
        updateStatus(scope, { updatedAt: null, refreshing: false });
        if (typeof document !== "undefined") {
          document.removeEventListener("visibilitychange", onSummaryVisibilityChange);
        }
      }
    };
  }

  return {
    listen,
    read: () => value,
    hasSubscribers: () => subscribers.size > 0,
    refresh(bypassBrowserCache = false) {
      return subscribers.size ? refreshSummary(undefined, bypassBrowserCache) : Promise.resolve();
    },
    invalidate(pulse: string) { if (subscribers.size) void refreshSummary(pulse); },
  };
}

const ranking = summary<Prompter[]>("prompters", "prompters=1", Array.isArray);
const network = summary<FactoryNetwork>("network", "network=1", data =>
  Array.isArray(data.humans) && Array.isArray(data.nodes) && Array.isArray(data.edges) && !!data.totals);

/** Trigger an immediate refresh of the World Feed and any active summary views, throttled to once per 5s. */
export function refreshNow(): Promise<boolean> {
  const now = Date.now();
  if (now - lastManualRefreshAt < MANUAL_REFRESH_THROTTLE_MS) {
    return Promise.resolve(false);
  }
  lastManualRefreshAt = now;
  const tasks: Promise<unknown>[] = [refresh(undefined, true)];
  if (ranking.hasSubscribers()) tasks.push(ranking.refresh(true));
  if (network.hasSubscribers()) tasks.push(network.refresh(true));
  return Promise.all(tasks).then(() => true);
}

export function usePrompters() {
  return useSyncExternalStore(ranking.listen, ranking.read, () => undefined);
}

export function useFactoryNetwork(enabled = true) {
  return useSyncExternalStore(enabled ? network.listen : skipSubscription, network.read, () => undefined);
}

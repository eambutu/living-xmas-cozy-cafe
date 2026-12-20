import { useSyncExternalStore } from "react";
import { sampleFeed, type WorldFeed } from "./worldFeed";

let feed = sampleFeed;
let timer: number | undefined;
const listeners = new Set<() => void>();
let lastPulse = -Infinity;
let revision = 0;

// Room events can request a refresh, but never supply feed content.
export function refreshWorldFeed() {
  if (performance.now() - lastPulse < 5000) return;
  lastPulse = performance.now();
  void refresh();
}

async function refresh() {
  const request = ++revision;
  let next = sampleFeed;
  try {
    const response = await fetch("/api/github/feed", { signal: AbortSignal.timeout(8000) });
    if (!response.ok) throw new Error("Feed unavailable");
    next = await response.json() as WorldFeed;
  } catch {
    // Use the local archive while GitHub is unavailable.
  }
  if (request !== revision) return;
  feed = next;
  listeners.forEach(notify => notify());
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

export function useWorldFeed() {
  return useSyncExternalStore(subscribe, () => feed, () => sampleFeed);
}

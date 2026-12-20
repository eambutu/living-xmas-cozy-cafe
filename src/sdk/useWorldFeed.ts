import { useSyncExternalStore } from "react";
import { sampleFeed, type WorldFeed } from "./worldFeed";

let feed = sampleFeed;
let timer: number | undefined;
const listeners = new Set<() => void>();

async function refresh() {
  try {
    const response = await fetch("/api/github/feed", { signal: AbortSignal.timeout(8000) });
    if (!response.ok) throw new Error("Feed unavailable");
    feed = await response.json() as WorldFeed;
  } catch {
    feed = sampleFeed;
  }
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

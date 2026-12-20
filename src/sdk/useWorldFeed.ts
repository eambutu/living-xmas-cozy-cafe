import { useSyncExternalStore } from "react";
import { sampleFeed, type WorldFeed } from "./worldFeed";

let feed = sampleFeed;
let timer: number | undefined;
const listeners = new Set<() => void>();
let lastPulse = -Infinity;
let revision = 0;

// A room event alone cannot prove that GitHub accepted an idea.
export async function confirmIntake(pulse: string) {
  if (typeof pulse !== "string" || !/^\d{1,16}\.\d{13}\.[\w-]{43}$/.test(pulse)) return false;
  const number = Number(pulse.split(".")[0]);
  if (performance.now() - lastPulse < 5000) return false;
  if (!feed.sampleIssues && feed.issues.some(item => item.number === number)) return false;
  lastPulse = performance.now();
  return refresh(pulse);
}

async function refresh(pulse?: string) {
  const request = revision;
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
  if (!pulse && request !== revision) return false;
  revision++;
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

export function useWorldFeed() {
  return useSyncExternalStore(subscribe, () => feed, () => sampleFeed);
}

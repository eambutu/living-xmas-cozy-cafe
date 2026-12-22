import { useEffect, useState, useSyncExternalStore } from "react";
import { sampleFeed, type Prompter, type WorldFeed } from "./worldFeed";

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
  return refresh(pulse);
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

export function usePrompters() {
  const [people, setPeople] = useState<Prompter[] | null>();
  useEffect(() => {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => {
      controller.abort();
      setPeople(null);
    }, 8000);
    async function load() {
      try {
        const response = await fetch("/api/github/feed?prompters=1", { signal: controller.signal });
        if (!response.ok) throw new Error("Leaderboard unavailable");
        const data = await response.json();
        if (!controller.signal.aborted) setPeople(Array.isArray(data) ? data : null);
      } catch {
        if (!controller.signal.aborted) setPeople(null);
      } finally {
        window.clearTimeout(timeout);
      }
    }
    void load();
    return () => {
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, []);
  return people;
}

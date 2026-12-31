import { useMemo, useSyncExternalStore } from "react";
import { outcomeKey, type RecentIdea } from "./ideas";

// Orb reads are independent of bookmarks and Factory notification dismissals.
const storageKey = "cozy-cafe:idea-orb-outcomes:v1";
const listeners = new Set<() => void>();
let fallback: string | undefined;

function read() {
  if (fallback !== undefined) return fallback;
  try {
    return localStorage.getItem(storageKey) ?? "";
  } catch {
    return "";
  }
}

function subscribe(notify: () => void) {
  listeners.add(notify);
  function sync(event: StorageEvent) {
    if (event.key === storageKey || event.key === null) notify();
  }
  window.addEventListener("storage", sync);
  return () => {
    window.removeEventListener("storage", sync);
    listeners.delete(notify);
  };
}

// Bare issue numbers are unread. A final read replaces the number with its
// outcome key, so a reopening or a different closure is visible again.
export function useOrbHistory() {
  const raw = useSyncExternalStore(subscribe, read, () => "");
  return useMemo(() => {
    const seen = new Set(raw.split("\n"));
    const pending = [...seen].map(Number).filter(n => Number.isSafeInteger(n) && n > 0);
    return { seen, pending };
  }, [raw]);
}

export function trackUnread(ideas: RecentIdea[], removed: number[]) {
  const entries = new Set(read().split("\n").filter(Boolean));
  let changed = false;
  for (const id of removed) {
    if (entries.delete(String(id))) changed = true;
  }
  const size = entries.size;
  for (const idea of ideas) {
    const key = outcomeKey(idea);
    if (!key || !entries.has(key)) entries.add(String(idea.number));
  }
  if (changed || entries.size !== size) write(entries);
}

export function markOutcomeSeen(key: string) {
  const entries = new Set(read().split("\n").filter(Boolean));
  entries.delete(key.split(":")[0]);
  entries.add(key);
  write(entries);
}

function write(entries: Set<string>) {
  const next = [...entries].join("\n");
  try {
    localStorage.setItem(storageKey, next);
    fallback = undefined;
  } catch {
    fallback = next;
  }
  listeners.forEach(notify => notify());
}

import { useMemo, useSyncExternalStore } from "react";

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

export function useSeenOutcomes() {
  const raw = useSyncExternalStore(subscribe, read, () => "");
  return useMemo(() => new Set(raw.split("\n")), [raw]);
}

export function markOutcomeSeen(key: string) {
  const entries = read().split("\n").filter(Boolean);
  if (entries.includes(key)) return;
  const next = [key, ...entries].slice(0, 256).join("\n");
  try {
    localStorage.setItem(storageKey, next);
    fallback = undefined;
  } catch {
    fallback = next;
  }
  listeners.forEach(notify => notify());
}

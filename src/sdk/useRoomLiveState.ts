"use client";

import { useCallback } from "react";
import { useWorldContext } from "@/core/WorldContext";

/** Real-time per-room state. PartyServer persists ordinary keys in Durable Object SQLite and restores them best-effort. */
export function useRoomLiveState<T>(
  namespace: string,
  key: string,
  initialValue: T,
): [T, (next: T) => void] {
  const { roomState, setNamespaceState } = useWorldContext();
  const value = (roomState[namespace]?.[key] as T | undefined) ?? initialValue;
  const setValue = useCallback(
    (next: T) => setNamespaceState(namespace, key, next),
    [setNamespaceState, namespace, key],
  );
  return [value, setValue];
}

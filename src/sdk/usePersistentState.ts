"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

type Snapshot<T> = { value: T; version: string | null };
type Update<T> = (current: T) => T;

async function read<T>(url: string, initial: T): Promise<Snapshot<T>> {
  const response = await fetch(url, { cache: "no-store" });
  if (!response.ok) throw new Error("Failed to load state");
  const { value, version } = await response.json();
  return { value: value ?? initial, version: version ?? null };
}

/** Save a replacement against its displayed version, or replay a pure update on conflict. */
export function usePersistentState<T>(namespace: string, key: string, initialValue: T) {
  const url = `/api/state/${encodeURIComponent(namespace)}/${encodeURIComponent(key)}`;
  const initial = useRef(initialValue);
  initial.current = initialValue;
  // Serialize operations for one key. A refresh started before a write must
  // never publish its response after the write, including on a fast reopen.
  const store = useMemo(() => ({
    url, initial: initial.current, active: false, current: undefined as Snapshot<T> | undefined,
    queue: { done: Promise.resolve(true), refreshPending: false },
  }), [url]);
  const [state, setState] = useState({
    store, snapshot: store.current, loading: true, saving: false, error: null as string | null,
  });
  useLayoutEffect(() => {
    store.active = true;
    return () => { store.active = false; };
  }, [store]);

  const enqueue = useCallback((saving: boolean, operation: () => Promise<void>) => {
    // A burst during a slow read needs just one trailing refresh. A save
    // always gets its own turn and separates reads on either side of it.
    if (!saving && store.queue.refreshPending) return store.queue.done;
    const next = { done: store.queue.done, refreshPending: !saving };
    const run = async () => {
      next.refreshPending = false;
      if (!saving && !store.active) return false;
      if (store.active) setState({ store, snapshot: store.current, saving, loading: !saving, error: null });
      try {
        await operation();
        if (store.active) setState({ store, snapshot: store.current, saving: false, loading: false, error: null });
        return true;
      } catch (error) {
        if (store.active) setState({
          store, snapshot: store.current, saving: false, loading: false,
          error: error instanceof Error ? error.message : "State request failed",
        });
        return false;
      }
    };
    next.done = store.queue.done.then(run);
    store.queue = next;
    return next.done;
  }, [store]);

  const refresh = useCallback(async () => {
    await enqueue(false, async () => { store.current = await read(url, store.initial); });
  }, [enqueue, store, url]);

  useEffect(() => { void refresh(); }, [refresh]);

  const displayed = state.store === store ? state.snapshot : undefined;
  const save = useCallback((next: T | Update<T>) => enqueue(true, async () => {
    const update = typeof next === "function" ? next as Update<T> : undefined;
    let base = update ? store.current : displayed;
    if (!base) {
      if (!update) throw new Error("Load state before replacing it");
      base = await read(url, store.initial);
    }
    for (let attempt = 0; attempt < 5; attempt++) {
      const value = update ? update(base.value) : next;
      const response = await fetch(url, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ value, version: base.version }),
      });
      if (response.status === 409) {
        base = await read(url, store.initial);
        store.current = base;
        if (update) continue;
        break;
      }
      if (!response.ok) throw new Error("Failed to save state");
      store.current = await response.json() as Snapshot<T>;
      return;
    }
    throw new Error("State changed. Please retry.");
  }), [displayed, enqueue, store, url]);

  return {
    value: displayed?.value ?? store.initial,
    loading: state.store !== store || state.loading,
    saving: state.store === store && state.saving,
    error: state.store === store ? state.error : null,
    save, refresh,
  };
}

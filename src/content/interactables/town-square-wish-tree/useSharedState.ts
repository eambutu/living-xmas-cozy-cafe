import { useEffect, useRef } from "react";
import { useEmitRoomEvent, usePersistentState, useRoomEvent, useWorld } from "@sdk";

export function useSharedState<T>(slug: string, key: string, initial: T) {
  const state = usePersistentState(slug, key, initial);
  const { refresh } = state;
  const { selfId } = useWorld();
  const emit = useEmitRoomEvent(slug);
  const active = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Treat room events only as invalidations. Coalesce bursts into one KV read.
  useRoomEvent(slug, "changed", (_, { senderId }) => {
    if (senderId === selfId || timer.current !== null) return;
    timer.current = setTimeout(() => {
      timer.current = null;
      void refresh();
    }, 1000);
  });
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      if (timer.current !== null) clearTimeout(timer.current);
      timer.current = null;
    };
  }, [refresh]);

  async function save(update: (current: T) => T) {
    const saved = await state.save(update);
    if (!active.current) return false;
    if (saved) emit("changed", {});
    return saved;
  }

  return { ...state, busy: state.loading || state.saving, save };
}

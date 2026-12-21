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
  useRoomEvent<{ closed?: boolean }>(slug, "changed", (event, { senderId }) => {
    if ((senderId === selfId && !event?.closed) || timer.current !== null) return;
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
    // A write can outlive its sheet. Notify other readers, including a fast reopen.
    if (saved) emit("changed", { closed: !active.current });
    return saved && active.current;
  }

  return { ...state, busy: state.loading || state.saving, save };
}

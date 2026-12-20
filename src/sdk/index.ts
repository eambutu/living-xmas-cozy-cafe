"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useWorldContext } from "@/core/WorldProvider";
import type {
  InteractableDefinition,
  RoomDefinition,
  SpatialChatEntry,
} from "./types";

export * from "./types";
export { isConsoleCommand, type ConsoleCommand } from "../../party/protocol";
export { useWorldFeed } from "./useWorldFeed";
export { areas, repoUrl, type Change, type RoadmapItem } from "./worldFeed";
export { RoomPropTarget, type RoomPropTargetProps } from "@/core/WorldTargets";
export { useRoomLighting } from "./RoomLighting";
export { WallLightSwitch } from "./WallLightSwitch";
export { useRoomLiveState } from "./useRoomLiveState";
export { MenuSheet, MenuRule, MenuAction, MenuTabs } from "./Menu";

export function defineRoom(def: RoomDefinition): RoomDefinition {
  return def;
}

export function defineInteractable(
  def: InteractableDefinition,
): InteractableDefinition {
  return def;
}

export function useWorld() {
  const ctx = useWorldContext();
  return {
    roomSlug: ctx.roomSlug,
    selfId: ctx.selfId,
    selfPlayer: ctx.selfPlayer,
    players: ctx.players,
    connected: ctx.connected,
    switchRoom: ctx.switchRoom,
    updateProfile: ctx.updateProfile,
    canCollect: ctx.canCollect,
    collectOrder: ctx.collectOrder,
  };
}

export function useSpatialChat(): {
  messages: SpatialChatEntry[];
  sendChat: (text: string) => void;
  hearingRadius: number;
} {
  const ctx = useWorldContext();
  return {
    messages: ctx.spatialChat,
    sendChat: ctx.sendChat,
    hearingRadius: ctx.hearingRadius,
  };
}

/** Local feedback through the cafe's gesture-unlocked, mute-aware audio engine. */
export function useCozySfx() {
  const { playSfx } = useWorldContext();
  return useMemo(() => ({
    playSwitchClick: (on = true) => playSfx(on ? "switchOn" : "switchOff"),
    playSoftChime: () => playSfx("brass"),
    playWoodTap: () => playSfx("wood"),
    playCoinBeep: () => playSfx("coin"),
    playConsoleClick: () => playSfx("console"),
    playHologram: () => playSfx("hologram"),
    playVaultChime: () => playSfx("vault"),
  }), [playSfx]);
}

/**
 * Subscribe to and emit namespaced real-time room events via PartyKit.
 */
export function useRoomEvent<T = unknown>(
  namespace: string,
  event: string,
  handler: (payload: T, meta: { senderId: string; timestamp: number }) => void,
) {
  const ctx = useWorldContext();
  useEffect(() => {
    return ctx.subscribeNamespaceEvent(namespace, event, (payload, meta) => {
      handler(payload as T, meta);
    });
  }, [ctx, namespace, event, handler]);
}

export function useEmitRoomEvent(namespace: string) {
  const ctx = useWorldContext();
  return useCallback(
    (event: string, payload: unknown) => {
      ctx.emitNamespaceEvent(namespace, event, payload);
    },
    [ctx, namespace],
  );
}

/**
 * Durable state persisted in Supabase (with automatic in-memory fallback in local dev).
 * Great for guestbooks, tip jars, and arcade high scores.
 */
export function usePersistentState<T>(
  namespace: string,
  key: string,
  initialValue: T,
): {
  value: T;
  loading: boolean;
  saving: boolean;
  error: string | null;
  save: (next: T) => Promise<void>;
  refresh: () => Promise<void>;
} {
  const [value, setValue] = useState<T>(initialValue);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/state/${encodeURIComponent(namespace)}/${encodeURIComponent(key)}`,
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { value: T | null };
      if (data.value !== null && data.value !== undefined) {
        setValue(data.value);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load state");
    } finally {
      setLoading(false);
    }
  }, [namespace, key]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const save = useCallback(
    async (next: T) => {
      setSaving(true);
      setError(null);
      setValue(next);
      try {
        const res = await fetch(
          `/api/state/${encodeURIComponent(namespace)}/${encodeURIComponent(key)}`,
          {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ value: next }),
          },
        );
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to save state");
      } finally {
        setSaving(false);
      }
    },
    [namespace, key],
  );

  return { value, loading, saving, error, save, refresh };
}

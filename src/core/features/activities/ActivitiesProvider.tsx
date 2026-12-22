"use client";

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { hasSnowballs, SNOWBALL_COOLDOWN_MS, type Activity, type Snowball } from "../../../../party/protocol";
import { prepareActivity } from "../../../../party/servings";
import { useRoomTransport } from "../../transport/RoomTransportContext";
import { usePresence } from "../presence/PresenceProvider";
import { useServingsStore } from "../servings/ServingsProvider";
import { useTavernProps } from "../tavern-props/TavernPropsProvider";

export interface ActivitiesContextValue {
  snowballs: Snowball[];
  setActivity: (activity: Activity | null) => void;
  workspaceFull: boolean;
}

const ActivitiesContext = createContext<ActivitiesContextValue | null>(null);

export function useActivities(): ActivitiesContextValue {
  const ctx = useContext(ActivitiesContext);
  if (!ctx) {
    throw new Error("useActivities must be used inside <ActivitiesProvider>");
  }
  return ctx;
}

function useSnowballs() {
  const { roomSlug, subscribeMessage, serverNow, connected } = useRoomTransport();
  const [throws, setThrows] = useState<Snowball[]>([]);

  useEffect(() => {
    if (!connected || !hasSnowballs(roomSlug)) return;
    const timers = new Set<number>();
    const unsubscribe = subscribeMessage("snowball", (ball) => {
      const remaining = SNOWBALL_COOLDOWN_MS - Math.max(0, serverNow() - ball.at);
      if (remaining <= 0) return;
      setThrows((prev) => [...prev, ball]);
      const timer = window.setTimeout(() => {
        timers.delete(timer);
        setThrows((prev) => prev.filter((item) => item !== ball));
      }, remaining);
      timers.add(timer);
    });
    return () => {
      unsubscribe();
      timers.forEach((timer) => window.clearTimeout(timer));
      setThrows([]);
    };
  }, [connected, roomSlug, serverNow, subscribeMessage]);
  return throws;
}

export function ActivitiesProvider({ children }: { children: React.ReactNode }) {
  const { send: sendSocket } = useRoomTransport();
  const snowballs = useSnowballs();
  const { selfPlayer, localPlayer, patchLocal, savePreferredActivity } = usePresence();
  const { settings, pending, slideCoaster } = useServingsStore();
  const { candles } = useTavernProps();

  const workspaceFull =
    !!selfPlayer.seatId &&
    !selfPlayer.heldItem &&
    !prepareActivity(settings, selfPlayer, "journal");

  const setActivity = useCallback(
    (activity: Activity | null) => {
      const player = localPlayer.current;
      const seatId = player.seatId;
      if (!seatId || pending.current || candles?.holder === player.id) return;
      const result = prepareActivity(settings, player, activity);
      if (!result) return;
      if (activity) savePreferredActivity(activity);
      if (!sendSocket({ type: "set_activity", activity, seatId })) {
        if (result.slide) slideCoaster({ ...result.slide, settings: result.settings });
        patchLocal({ activity });
      }
    },
    [
      candles,
      localPlayer,
      patchLocal,
      pending,
      savePreferredActivity,
      sendSocket,
      settings,
      slideCoaster,
    ],
  );

  const value = useMemo<ActivitiesContextValue>(
    () => ({
      snowballs,
      setActivity,
      workspaceFull,
    }),
    [snowballs, setActivity, workspaceFull],
  );

  return (
    <ActivitiesContext.Provider value={value}>
      {children}
    </ActivitiesContext.Provider>
  );
}

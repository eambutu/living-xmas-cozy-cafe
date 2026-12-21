"use client";

import React, { createContext, useCallback, useContext, useMemo } from "react";
import type { Activity } from "../../../../party/protocol";
import { prepareActivity } from "../../../../party/servings";
import { useRoomTransport } from "../../transport/RoomTransportContext";
import { usePresence } from "../presence/PresenceProvider";
import { useServingsStore } from "../servings/ServingsProvider";
import { useTavernProps } from "../tavern-props/TavernPropsProvider";

export interface ActivitiesContextValue {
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

export function ActivitiesProvider({ children }: { children: React.ReactNode }) {
  const { send: sendSocket } = useRoomTransport();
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
      setActivity,
      workspaceFull,
    }),
    [setActivity, workspaceFull],
  );

  return (
    <ActivitiesContext.Provider value={value}>
      {children}
    </ActivitiesContext.Provider>
  );
}

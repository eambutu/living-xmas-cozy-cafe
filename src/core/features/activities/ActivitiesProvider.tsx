"use client";

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { inSnowballRange, SNOWBALL_COOLDOWN_MS, type Activity, type Snowball } from "../../../../party/protocol";
import { prepareActivity } from "../../../../party/servings";
import { useRoomTransport } from "../../transport/RoomTransportContext";
import { useModeration } from "../moderation/ModerationProvider";
import { usePresence } from "../presence/PresenceProvider";
import { useServingsStore } from "../servings/ServingsProvider";
import { useTavernProps } from "../tavern-props/TavernPropsProvider";

export interface ActivitiesContextValue {
  snowballs: Snowball[];
  activeSnowball?: "held" | "aiming";
  hasSnowballTarget: boolean;
  snowballTarget?: string;
  nextSnowballTarget?: () => void;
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
  const { presentRef, localPlayer } = usePresence();
  const { isBlockedRef } = useModeration();
  const [throws, setThrows] = useState<Snowball[]>([]);

  useEffect(() => {
    if (!connected) return;
    const timers = new Set<number>();
    const unsubscribe = subscribeMessage("snowball", (ball) => {
      if (
        ball.senderId !== localPlayer.current.id &&
        isBlockedRef.current(presentRef.current.get(ball.senderId) ?? ball.senderId)
      ) {
        return;
      }
      const remaining = SNOWBALL_COOLDOWN_MS - Math.max(0, serverNow() - ball.at);
      if (remaining <= 0) return;
      setThrows((prev) => [...prev, ball]);
      const schedule = (delay: number) => {
        const timer = window.setTimeout(() => {
          timers.delete(timer);
          const left = SNOWBALL_COOLDOWN_MS - Math.max(0, serverNow() - ball.at);
          if (left > 0) {
            schedule(left);
            return;
          }
          setThrows((prev) => prev.filter((item) => item !== ball));
        }, delay);
        timers.add(timer);
      };
      schedule(remaining);
    });
    return () => {
      unsubscribe();
      timers.forEach((timer) => window.clearTimeout(timer));
      setThrows([]);
    };
  }, [connected, roomSlug, serverNow, subscribeMessage, presentRef, localPlayer, isBlockedRef]);
  return throws;
}

export function ActivitiesProvider({ children }: { children: React.ReactNode }) {
  const { send: sendSocket, serverNow } = useRoomTransport();
  const rawSnowballs = useSnowballs();
  const { selfPlayer, players, localPlayer, patchLocal, savePreferredActivity } = usePresence();
  const { isBlocked } = useModeration();
  const [expiredMeltsAt, setExpiredMeltsAt] = useState<number>();
  const meltsAt = selfPlayer.snowball ? selfPlayer.snowballMeltsAt : undefined;
  useEffect(() => {
    if (meltsAt === undefined) return;
    let timer = 0;
    const check = () => {
      const remaining = meltsAt - serverNow();
      if (remaining <= 0) {
        setExpiredMeltsAt(meltsAt);
        return;
      }
      timer = window.setTimeout(check, remaining);
    };
    check();
    return () => window.clearTimeout(timer);
  }, [meltsAt, serverNow]);
  const activeSnowball =
    selfPlayer.snowball &&
    (meltsAt === undefined || (expiredMeltsAt !== meltsAt && serverNow() < meltsAt))
      ? selfPlayer.snowball
      : undefined;
  const snowballs = useMemo(
    () =>
      rawSnowballs.filter(
        (ball) => ball.senderId === selfPlayer.id || !isBlocked(players[ball.senderId] ?? ball.senderId),
      ),
    [rawSnowballs, selfPlayer.id, players, isBlocked],
  );
  const [chosen, setChosen] = useState<string>();
  const aim = useMemo(() => {
    if (!activeSnowball || selfPlayer.snowballsOff || selfPlayer.away) return;
    const targets = Object.values(players).filter((guest) =>
      guest.id !== selfPlayer.id && !guest.away && !guest.snowballsOff && !isBlocked(guest) &&
      inSnowballRange(selfPlayer.position, guest.position)
    );
    const hasSnowballTarget = targets.length > 0;
    if (activeSnowball !== "aiming") return { hasSnowballTarget };
    const index = Math.max(0, targets.findIndex((guest) => guest.id === chosen));
    return {
      hasSnowballTarget,
      snowballTarget: targets[index]?.id,
      nextSnowballTarget: targets.length > 1
        ? () => setChosen(targets[(index + 1) % targets.length].id)
        : undefined,
    };
  }, [activeSnowball, selfPlayer, players, chosen, isBlocked]);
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
      activeSnowball,
      hasSnowballTarget: aim?.hasSnowballTarget ?? false,
      snowballTarget: aim?.snowballTarget,
      nextSnowballTarget: aim?.nextSnowballTarget,
      setActivity,
      workspaceFull,
    }),
    [snowballs, activeSnowball, aim, setActivity, workspaceFull],
  );

  return (
    <ActivitiesContext.Provider value={value}>
      {children}
    </ActivitiesContext.Provider>
  );
}

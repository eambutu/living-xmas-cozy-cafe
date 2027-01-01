"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  changeCandles,
  initialCandles,
  type CandleAction,
  type CandleState,
} from "../../../../party/candles";
import { fireLevel, initialHearth, LANDING_MS, stoke, type Hearth } from "../../../../party/hearth";
import { sharedCounter } from "../../../../party/servings";
import { HearthContext } from "@/sdk/style";
import { useRoomTransport } from "../../transport/RoomTransportContext";
import { useTavernAudio } from "../notifications/useTavernAudio";
import type { BlockTarget } from "../moderation/blockList";
import { useModeration } from "../moderation/ModerationProvider";
import { useNotifications } from "../notifications/NotificationsProvider";
import { usePresence } from "../presence/PresenceProvider";
import { useServingsStore } from "../servings/ServingsProvider";
import { FirewoodPose } from "./firewoodPose";

export interface TavernPropsContextValue {
  fireplace: boolean;
  firewood?: FirewoodPose;
  candles: CandleState | undefined;
  candleTimes: Record<string, number>;
  addFirewood: () => void;
  interactCandle: (action: CandleAction) => void;
}

const TavernPropsContext = createContext<TavernPropsContextValue | null>(null);

export function useTavernProps(): TavernPropsContextValue {
  const ctx = useContext(TavernPropsContext);
  if (!ctx) {
    throw new Error("useTavernProps must be used inside <TavernPropsProvider>");
  }
  return ctx;
}

export function TavernPropsProvider({
  children,
  fireplace,
}: {
  children: React.ReactNode;
  fireplace: boolean;
}) {
  const {
    room,
    activeRoom,
    roomInteractables,
    roomState,
    setRoomState,
    send: sendSocket,
    subscribeMessage,
    subscribeOpen,
    subscribeClose,
    subscribeRoomEnter,
    subscribeNamespaceEvent,
  } = useRoomTransport();
  const { soundMuted, soundsRef } = useNotifications();
  const { isBlocked, isBlockedRef } = useModeration();
  const {
    selfId,
    selfPlayer,
    others,
    presentRef,
    localPlayer,
    patchLocal,
    tasting,
    floor,
    tutorial: { complete },
    completeRef,
    roomReady,
  } = usePresence();
  const { consumables } = useServingsStore();

  const audibleOthers = useMemo(
    () =>
      Object.fromEntries(
        Object.entries(others).filter(([, guest]) => !isBlocked(guest)),
      ),
    [others, isBlocked],
  );
  const isAudioSenderBlockedRef = useRef<(target: BlockTarget) => boolean>((target) => {
    if (typeof target === "string") {
      return isBlockedRef.current(presentRef.current.get(target) ?? target);
    }
    return isBlockedRef.current(target);
  });
  isAudioSenderBlockedRef.current = (target) => {
    if (typeof target === "string") {
      return isBlockedRef.current(presentRef.current.get(target) ?? target);
    }
    return isBlockedRef.current(target);
  };

  // Only live, accepted stokes have an actor. Never replay one from a welcome.
  const [hearth, setHearth] = useState<Hearth & { stokerId?: string }>(initialHearth);
  const firewood = useMemo(() => fireplace && room?.hearth && hearth.stokerId
    ? new FirewoodPose(hearth.stokerId, hearth.stokedAt, room.hearth.position)
    : undefined, [fireplace, room, hearth]);
  const [candleTimes, setCandleTimes] = useState<Record<string, number>>({});

  const candles =
    activeRoom.slug === "tavern"
      ? (roomState.tavern?.candles as CandleState | undefined) ?? initialCandles
      : undefined;

  const readFire = useCallback(() => {
    const now = Date.now();
    const age = now - hearth.stokedAt;
    return {
      level: fireLevel(hearth, now),
      flight: Math.min(1, Math.max(0, age / LANDING_MS)),
      grip: age < LANDING_MS && firewood?.gripping ? firewood.grip : undefined,
      sinceLanding: (age - LANDING_MS) / 1000,
    };
  }, [hearth, firewood]);

  const sounds = useTavernAudio({
    roomSlug: room?.slug,
    seats: floor.seats,
    fireplace: fireplace ? room?.hearth?.position : undefined,
    counter: roomInteractables.find((item) => item.slug === sharedCounter)?.position,
    hearth,
    soundMuted,
    selfPlayer,
    others: audibleOthers,
    isBlockedRef: isAudioSenderBlockedRef,
    tasting,
    consumables,
    subscribeNamespaceEvent,
  });

  useLayoutEffect(() => {
    soundsRef.current = sounds.current;
    return () => {
      soundsRef.current = null;
    };
  }, [sounds, soundsRef]);

  useLayoutEffect(() => {
    return subscribeRoomEnter(() => {
      setCandleTimes({});
      setHearth((prev) => prev.stokerId ? { ...prev, stokerId: undefined } : prev);
    });
  }, [subscribeRoomEnter]);

  // Time effects from receipt, independent of server clock and latency.
  // Welcome snapshots restore the wicks silently, without replaying smoke.
  const candleEffect = useCallback(
    (action: CandleAction, sender: string) => {
      const now = performance.now();
      if (action.kind === "light" || action.kind === "blow") {
        setCandleTimes((prev) => ({
          ...prev,
          [action.id]: now,
          spark: action.kind === "light" ? now : prev.spark,
        }));
      } else {
        setCandleTimes((prev) => ({ ...prev, spark: -Infinity }));
      }
      if (sender === localPlayer.current.id) {
        if (action.kind === "take") patchLocal({ activity: null });
        soundsRef.current?.play(
          action.kind === "light" || action.kind === "blow" ? action.kind : "brass",
        );
      }
    },
    [localPlayer, patchLocal, soundsRef],
  );

  useEffect(() => {
    if (!roomReady || !room) return;
    let welcomed = false;
    let hearthOffset: number | undefined;
    let joinSentAt = 0;

    const unsubOpen = subscribeOpen(() => {
      joinSentAt = Date.now();
    });

    const unsubClose = subscribeClose((wasWelcomed) => {
      hearthOffset = undefined;
      if (!wasWelcomed) return;
      welcomed = false;
      if (room.slug === "tavern") {
        setRoomState((prev) => {
          const state = prev.tavern?.candles as CandleState | undefined;
          if (!state?.holder) return prev;
          return { ...prev, tavern: { ...prev.tavern, candles: { ...state, holder: null } } };
        });
      }
    });

    const unsubWelcome = subscribeMessage("welcome", (msg) => {
      welcomed = true;
      if (msg.serverTime !== undefined && msg.hearth) {
        hearthOffset = Date.now() - msg.serverTime;
        setHearth({ ...msg.hearth, stokedAt: msg.hearth.stokedAt + hearthOffset });
      }
      setCandleTimes({});
    });

    const unsubHearth = subscribeMessage("hearth_stoked", (msg) => {
      if (!welcomed || hearthOffset === undefined) return;
      const now = Date.now();
      const stokedAt = Math.min(now, msg.hearth.stokedAt + hearthOffset);
      setHearth({ ...msg.hearth, stokedAt, stokerId: msg.byYou ? localPlayer.current.id : msg.senderId });
      if (msg.byYou) completeRef.current("interact");
      soundsRef.current?.play("stoke", now - stokedAt);
    });

    const unsubJoined = subscribeMessage("player_joined", (msg) => {
      if (welcomed && msg.player.id === localPlayer.current.id && hearthOffset !== undefined) {
        const offset = (joinSentAt + Date.now()) / 2 - msg.player.joinedAt;
        const correction = offset - hearthOffset;
        hearthOffset = offset;
        setHearth((prev) => ({ ...prev, stokedAt: prev.stokedAt + correction }));
      }
    });

    const unsubNsState = subscribeMessage("ns_state_updated", (msg) => {
      if (msg.candleAction) candleEffect(msg.candleAction, msg.senderId);
    });

    return () => {
      unsubOpen();
      unsubClose();
      unsubWelcome();
      unsubHearth();
      unsubJoined();
      unsubNsState();
    };
  }, [
    roomReady,
    room,
    subscribeOpen,
    subscribeClose,
    subscribeMessage,
    setRoomState,
    localPlayer,
    completeRef,
    soundsRef,
    candleEffect,
  ]);

  const addFirewood = useCallback(() => {
    if (sendSocket({ type: "stoke" })) {
      return;
    }
    const next = stoke(hearth, Date.now());
    if (next) {
      setHearth({ ...next, stokerId: localPlayer.current.id });
      soundsRef.current?.play("stoke");
      complete("interact");
    }
  }, [hearth, sendSocket, soundsRef, complete, localPlayer]);

  const interactCandle = useCallback(
    (action: CandleAction) => {
      if (!candles) return;
      if (!sendSocket({ type: "candle", action })) {
        // A solo, offline visit uses the same rules until the next welcome.
        const next = changeCandles(candles, selfId, action);
        if (next === candles) return;
        setRoomState((prev) => ({ ...prev, tavern: { ...prev.tavern, candles: next } }));
        candleEffect(action, selfId);
      }
      complete("interact");
    },
    [candles, selfId, sendSocket, setRoomState, candleEffect, complete],
  );

  const value = useMemo<TavernPropsContextValue>(
    () => ({
      fireplace,
      firewood,
      candles,
      candleTimes,
      addFirewood,
      interactCandle,
    }),
    [fireplace, firewood, candles, candleTimes, addFirewood, interactCandle],
  );

  return (
    <TavernPropsContext.Provider value={value}>
      <HearthContext.Provider value={readFire}>{children}</HearthContext.Provider>
    </TavernPropsContext.Provider>
  );
}

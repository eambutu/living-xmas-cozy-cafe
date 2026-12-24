"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
} from "react";
import type { Vec3 } from "../../../../party/protocol";
import { sharedCounter, type Settings, type Transfer } from "../../../../party/servings";
import type { Consumable } from "@/sdk/types";
import { useRoomTransport } from "../../transport/RoomTransportContext";
import { useServings } from "./useServings";
import { guestDistance } from "../notifications/useTavernAudio";
import { useNotifications } from "../notifications/NotificationsProvider";
import { usePresence } from "../presence/PresenceProvider";

function distance3D(a: Vec3, b: Vec3): number {
  const dx = a[0] - b[0];
  const dy = a[1] - b[1];
  const dz = a[2] - b[2];
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

export interface ServingsContextValue {
  settings: Settings;
  slides: ReturnType<typeof useServings>["slides"];
  slideCoaster: (slide: Parameters<ReturnType<typeof useServings>["applySlide"]>[0], remote?: boolean) => void;
  moveServing: (action: Transfer) => void;
  pending: React.RefObject<string | null>;
  recoveringServing: boolean;
  abandonServing: () => void;
  consumables: Map<string, Consumable>;
  heldConsumable: Consumable | undefined;
  canCollect: boolean;
  canServeClosedBar: boolean;
  collectOrder: () => void;
}

const ServingsContext = createContext<ServingsContextValue | null>(null);

export function useServingsStore(): ServingsContextValue {
  const ctx = useContext(ServingsContext);
  if (!ctx) {
    throw new Error("useServingsStore must be used inside <ServingsProvider>");
  }
  return ctx;
}

export function ServingsProvider({ children }: { children: React.ReactNode }) {
  const {
    room,
    activeRoom,
    allInteractables,
    roomInteractables,
    disabledSlugs,
    connected,
    roomState,
    send: sendSocket,
    subscribeMessage,
    subscribeClose,
    subscribeRoomEnter,
  } = useRoomTransport();
  const { soundsRef } = useNotifications();
  const {
    selfId,
    selfPlayer,
    localPlayer,
    players,
    presentRef,
    patchLocal,
    applyProfile,
    updateProfile,
    registerServingBridge,
    roomReady,
  } = usePresence();

  const consumables = useMemo(() => {
    const items = new Map<string, Consumable>();
    // Treats can travel through a portal with their owner.
    for (const source of allInteractables) {
      if (disabledSlugs.has(source.slug)) continue;
      for (const item of source.consumables ?? []) items.set(item.name, item);
    }
    return items;
  }, [allInteractables, disabledSlugs]);

  const {
    settings,
    slides,
    applySlide,
    resetSettings,
    disconnectServings,
    receiveServing,
    moveServing,
    pending,
    recoveringServing,
    abandonServing,
  } = useServings(localPlayer, patchLocal, applyProfile, sendSocket, activeRoom);

  useLayoutEffect(() => {
    registerServingBridge({ pending, onWelcome: resetSettings });
  }, [registerServingBridge, pending, resetSettings]);

  useLayoutEffect(() => {
    return subscribeRoomEnter((destination) => {
      resetSettings(undefined, undefined, destination.slug);
    });
  }, [subscribeRoomEnter, resetSettings]);

  const slideCoaster = useCallback(
    (slide: Parameters<typeof applySlide>[0], remote = false) => {
      const motion = applySlide(slide);
      if (!motion) return;
      if (remote) {
        soundsRef.current?.playGuest("slide", guestDistance(localPlayer.current.position, motion.origin));
      } else {
        soundsRef.current?.play("slide");
      }
    },
    [applySlide, localPlayer, soundsRef],
  );

  useEffect(() => {
    if (!roomReady || !room) return;

    const unsubClose = subscribeClose((wasWelcomed) => {
      if (!wasWelcomed) return;
      disconnectServings();
    });

    const unsubServingDenied = subscribeMessage("serving_denied", (msg) => {
      receiveServing(msg);
    });

    const unsubServingChanged = subscribeMessage("serving_changed", (msg) => {
      receiveServing(msg);
      if (msg.guestId) {
        const guest = presentRef.current.get(msg.guestId);
        if (guest) {
          soundsRef.current?.playGuest("saucer", guestDistance(localPlayer.current.position, guest.position));
        }
      }
    });

    const unsubUpdated = subscribeMessage("player_updated", (msg) => {
      if (msg.slide) slideCoaster(msg.slide, msg.player.id !== localPlayer.current.id);
    });

    return () => {
      unsubClose();
      unsubServingDenied();
      unsubServingChanged();
      unsubUpdated();
    };
  }, [
    roomReady,
    room,
    subscribeClose,
    subscribeMessage,
    disconnectServings,
    receiveServing,
    slideCoaster,
    localPlayer,
    presentRef,
    soundsRef,
  ]);

  const order = selfPlayer.order;
  // A closed counter loses its mesh and ordering UI, but accepted tickets
  // still use the same collection radius and server-side transfer checks.
  const barDisabled = disabledSlugs.has(sharedCounter);
  const closedMenu = barDisabled
    ? allInteractables.find((item) => item.slug === sharedCounter)
    : undefined;
  // Only use already-loaded recipe metadata for the action. Disabled models stay unmounted.
  const heldConsumable = selfPlayer.heldItem
    ? consumables.get(selfPlayer.heldItem) ??
      closedMenu?.consumables?.find((recipe) => recipe.name === selfPlayer.heldItem)
    : undefined;
  const closedBar = order?.source === sharedCounter && barDisabled;
  const counter =
    closedBar && closedMenu?.roomSlug === activeRoom.slug
      ? closedMenu
      : roomInteractables.find((item) => item.slug === order?.source);
  const claim = roomState[sharedCounter]?.bartender as { playerId: string } | null | undefined;
  const bartender = claim && players[claim.playerId];
  const staffed = !!bartender && !bartender.away;
  const canServeClosedBar =
    connected &&
    barDisabled &&
    activeRoom.slug === "tavern" &&
    staffed &&
    bartender.id === selfId;

  useEffect(() => {
    if (!order || !disabledSlugs.has(order.source)) return;
    if (!closedBar) {
      updateProfile({ order: null });
    } else if (connected && order.phase === "queued" && !staffed) {
      // The unmounted counter normally starts the queue when the barista leaves.
      updateProfile({ order: { ...order, phase: "preparing" } });
    }
  }, [closedBar, connected, disabledSlugs, order, staffed, updateProfile]);

  const canCollect = !!(
    counter &&
    (!closedBar || connected) &&
    order?.phase === "ready" &&
    !order.direct &&
    !selfPlayer.heldItem &&
    counter.consumables?.some((recipe) => recipe.name === order.item) &&
    distance3D(selfPlayer.position, counter.position) <= (counter.interactionRadius ?? 2.8)
  );

  const collectOrder = useCallback(() => {
    if (!canCollect || !order || localPlayer.current.order !== order) return;
    if (order.source === sharedCounter) {
      moveServing({ type: "take_order", owner: selfId, id: order.id });
    } else {
      // Personal tickets have no shared plate to reserve in the room inventory.
      updateProfile({ heldItem: order.item, order: null });
    }
  }, [canCollect, localPlayer, order, selfId, moveServing, updateProfile]);

  const value = useMemo<ServingsContextValue>(
    () => ({
      settings,
      slides,
      slideCoaster,
      moveServing,
      pending,
      recoveringServing,
      abandonServing,
      consumables,
      heldConsumable,
      canCollect,
      canServeClosedBar,
      collectOrder,
    }),
    [
      settings,
      slides,
      slideCoaster,
      moveServing,
      pending,
      recoveringServing,
      abandonServing,
      consumables,
      heldConsumable,
      canCollect,
      canServeClosedBar,
      collectOrder,
    ],
  );

  return (
    <ServingsContext.Provider value={value}>
      {children}
    </ServingsContext.Provider>
  );
}

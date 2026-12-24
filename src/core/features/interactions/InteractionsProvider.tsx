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
import type { InteractableDefinition, PortalDefinition, Station } from "@/sdk/types";
import { sharedCounter } from "../../../../party/servings";
import { seatRoute, stationRoute } from "../../floor";
import { interactionTargets, portalAccess, type RoomProp, type Target } from "../../interactions";
import { useCatClock } from "../../useCafeCat";
import { useRoomTransport } from "../../transport/RoomTransportContext";
import { useFollow } from "../follow/FollowProvider";
import { useMovement } from "../movement/MovementProvider";
import { usePresence } from "../presence/PresenceProvider";
import { useServingsStore } from "../servings/ServingsProvider";
import { useTavernProps } from "../tavern-props/TavernPropsProvider";

export interface InteractionsContextValue {
  catClock: ReturnType<typeof useCatClock>;
  ideaIntake?: InteractableDefinition;
  worldFeed?: InteractableDefinition;
  activeInteractableSlug: string | null;
  overlaySection?: string;
  overlayStationId?: string;
  panelOnLeft: boolean;
  setActiveInteractableSlug: (slug: string | null, selection?: string | Station) => void;
  activePortalPrompt: PortalDefinition | null;
  setActivePortalPrompt: (portal: PortalDefinition | null) => void;
  nearestInteractable: InteractableDefinition | null;
  targets: Target[];
  registerRoomProp: (prop: RoomProp) => () => void;
  primary: Target | null;
  hint: Target | null;
  interact: (target: Target, fromSheet?: boolean) => void;
}

const InteractionsContext = createContext<InteractionsContextValue | null>(null);

export function useInteractions(): InteractionsContextValue {
  const ctx = useContext(InteractionsContext);
  if (!ctx) {
    throw new Error("useInteractions must be used inside <InteractionsProvider>");
  }
  return ctx;
}

export function InteractionsProvider({ children }: { children: React.ReactNode }) {
  const {
    activeRoom,
    rooms,
    allInteractables,
    roomInteractables,
    disabledSlugs,
    serverNow,
    subscribeRoomEnter,
  } = useRoomTransport();
  const {
    selfId,
    selfPlayer,
    others,
    localPlayer,
    floor,
    sit,
    stand,
    standingPosition,
    moveLocalPlayer,
    tasting,
    tutorial: { complete },
    registerInitialOverlay,
  } = usePresence();
  const { settings, canCollect, collectOrder, moveServing } = useServingsStore();
  const { fireplace, candles, addFirewood, interactCandle } = useTavernProps();
  const {
    autoWalk,
    departing,
    switchRoom,
    travelToRoom,
    cancelTransition,
    registerOverlayBridge,
  } = useMovement();
  const { followingGuest, stopFollowing } = useFollow();

  const catClock = useCatClock(
    roomInteractables.some((item) => item.slug === "cafe-cat"),
    serverNow,
    selfId === "local-guest",
  );
  const catAway = catClock.start !== null;

  const [roomProps, setRoomProps] = useState<(RoomProp & { roomSlug: string })[]>([]);
  const registerRoomProp = useCallback(
    (prop: RoomProp) => {
      const entry = { ...prop, roomSlug: activeRoom.slug };
      setRoomProps((prev) => [...prev, entry]);
      return () => setRoomProps((prev) => prev.filter((item) => item !== entry));
    },
    [activeRoom.slug],
  );

  const [interaction, setInteraction] = useState<string | null>(null);
  // Hide a just-disabled overlay in the same render, before the effect below clears it.
  const activeInteractableSlug =
    interaction && disabledSlugs.has(interaction) ? null : interaction;
  const [selection, setSelection] = useState<string | Station>();
  const overlaySection = typeof selection === "string" ? selection : selection?.section;
  const overlayStationId = typeof selection === "object" ? selection.id : undefined;

  const setActiveInteractableSlug = useCallback(
    (slug: string | null, nextSelection?: string | Station) => {
      if (slug === "idea-intake") complete("idea");
      if (slug && roomInteractables.some((item) => item.slug === slug)) complete("interact");
      setSelection(nextSelection);
      setInteraction(slug);
    },
    [complete, roomInteractables],
  );

  // Idea Drop is a tab-local sheet, not tied to a room. Keep its single
  // submission and receipt mounted when a trip commits.
  const closeRoomOverlay = useCallback(() => {
    setInteraction((slug) => (slug === "idea-intake" ? slug : null));
  }, []);

  const [activePortalPrompt, setActivePortalPrompt] = useState<PortalDefinition | null>(null);

  useEffect(() => {
    setInteraction((slug) => (slug && disabledSlugs.has(slug) ? null : slug));
  }, [disabledSlugs]);

  const overlayOpenRef = useRef(false);
  overlayOpenRef.current = !!(activeInteractableSlug || activePortalPrompt);

  useLayoutEffect(() => {
    registerOverlayBridge({
      isOverlayOpen: () => overlayOpenRef.current,
      closeOverlays: () => {
        closeRoomOverlay();
        setActivePortalPrompt(null);
      },
    });
  }, [registerOverlayBridge, closeRoomOverlay]);

  useLayoutEffect(() => {
    return registerInitialOverlay((slug, station) => {
      setActiveInteractableSlug(slug, station);
    });
  }, [registerInitialOverlay, setActiveInteractableSlug]);

  useLayoutEffect(() => {
    return subscribeRoomEnter(() => {
      closeRoomOverlay();
      setActivePortalPrompt(null);
    });
  }, [subscribeRoomEnter, closeRoomOverlay]);

  const order = selfPlayer.order;

  // Gaze and other guests' updates don't affect the path to a door.
  const approachFrom = standingPosition();
  const portals = useMemo(
    () => portalAccess(floor, approachFrom, activeRoom.portals ?? [], rooms),
    [floor, approachFrom, activeRoom.portals, rooms],
  );
  const { targets, primary, hint, nearestInteractable } = useMemo(
    () =>
      interactionTargets(
        selfPlayer,
        others,
        floor,
        portals,
        roomInteractables,
        canCollect,
        settings,
        tasting,
        candles,
        fireplace,
        roomProps.filter((prop) => prop.roomSlug === activeRoom.slug),
        catAway,
        activeRoom.servingSpots && !disabledSlugs.has(sharedCounter)
          ? allInteractables.find(item => item.slug === sharedCounter && item.roomSlug !== activeRoom.slug)
          : undefined,
      ),
    [
      selfPlayer,
      others,
      floor,
      portals,
      activeRoom,
      allInteractables,
      disabledSlugs,
      roomInteractables,
      canCollect,
      settings,
      tasting,
      candles,
      fireplace,
      roomProps,
      catAway,
    ],
  );

  const interact = useCallback(
    (target: Target, fromSheet = false) => {
      if (activePortalPrompt || departing) return;
      if (activeInteractableSlug) {
        if (!fromSheet || target.kind !== "station" || target.item.slug !== activeInteractableSlug) return;
        setActiveInteractableSlug(null);
      }
      if (
        target.kind === "portal" &&
        target.built &&
        followingGuest &&
        target.portal.targetRoomSlug === followingGuest.roomSlug
      ) {
        cancelTransition(true);
        autoWalk.current = null;
        travelToRoom(target.portal.targetRoomSlug, target.portal, true, false);
        return;
      }
      if (target.kind !== "prop" || !target.secondary) {
        stopFollowing();
        cancelTransition(true);
        autoWalk.current = null;
      }
      switch (target.kind) {
        case "prop":
          if (target.onInteract() !== false) complete("interact");
          break;
        case "firewood":
          addFirewood();
          break;
        case "candle":
        case "lighter": {
          const { action } = target;
          if (!action) return;
          interactCandle(action);
          break;
        }
        case "seat":
        case "station": {
          if (target.kind === "seat" && target.occupied) return;
          if (localPlayer.current.seatId) stand();
          const { position } = localPlayer.current;
          const route =
            target.kind === "seat"
              ? seatRoute(position, target.seat, floor)
              : stationRoute(position, target.spot, floor);
          if (!route) return;
          if (route.length) {
            autoWalk.current = { startedAt: performance.now(), targetId: target.id, route, floor };
          } else if (target.kind === "seat") {
            sit(target.seat);
            complete("interact");
          } else {
            const facing = Math.atan2(
              target.position[0] - position[0],
              target.position[2] - position[2],
            );
            moveLocalPlayer(position, facing, null);
            setActiveInteractableSlug(target.item.slug, target.station);
          }
          break;
        }
        case "portal":
          if (target.built) switchRoom(target.portal.targetRoomSlug, target.portal);
          else setActivePortalPrompt(target.portal);
          break;
        case "object":
          if (target.inactive) return;
          setActiveInteractableSlug(target.item.slug);
          break;
        case "serving":
          if (target.action?.type === "take_order" && target.action.owner === selfId) {
            if (target.action.id === order?.id) collectOrder();
          } else if (target.action) {
            moveServing(target.action);
          }
          break;
      }
    },
    [
      activeInteractableSlug,
      activePortalPrompt,
      addFirewood,
      interactCandle,
      moveServing,
      floor,
      localPlayer,
      setActiveInteractableSlug,
      sit,
      stand,
      switchRoom,
      travelToRoom,
      followingGuest,
      selfId,
      moveLocalPlayer,
      departing,
      cancelTransition,
      collectOrder,
      order,
      stopFollowing,
      complete,
      autoWalk,
    ],
  );

  const ideaIntake = useMemo(
    () => allInteractables.find((item) => item.slug === "idea-intake" && !disabledSlugs.has(item.slug)),
    [allInteractables, disabledSlugs],
  );
  const worldFeed = useMemo(
    () => allInteractables.find((item) => item.slug === "world-feed" && !disabledSlugs.has(item.slug)),
    [allInteractables, disabledSlugs],
  );
  const panelOnLeft = selfPlayer.position[0] > (floor.bounds.minX + floor.bounds.maxX) / 2;

  const value = useMemo<InteractionsContextValue>(
    () => ({
      catClock,
      ideaIntake,
      worldFeed,
      activeInteractableSlug,
      overlaySection: activeInteractableSlug ? overlaySection : undefined,
      overlayStationId: activeInteractableSlug ? overlayStationId : undefined,
      panelOnLeft,
      setActiveInteractableSlug,
      activePortalPrompt,
      setActivePortalPrompt,
      nearestInteractable,
      targets,
      registerRoomProp,
      primary,
      hint,
      interact,
    }),
    [
      catClock,
      ideaIntake,
      worldFeed,
      activeInteractableSlug,
      overlaySection,
      overlayStationId,
      panelOnLeft,
      setActiveInteractableSlug,
      activePortalPrompt,
      nearestInteractable,
      targets,
      registerRoomProp,
      primary,
      hint,
      interact,
    ],
  );

  return (
    <InteractionsContext.Provider value={value}>
      {children}
    </InteractionsContext.Provider>
  );
}

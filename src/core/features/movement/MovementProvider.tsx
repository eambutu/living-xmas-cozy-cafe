"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import { ROOM_JOIN_TIMEOUT_MS, type Gait, type Vec3, type WorldGuest } from "../../../../party/protocol";
import type { PortalDefinition, Seat } from "@/sdk/types";
import { CourtPose } from "../../avatars/courtPose";
import { floorRoute, type Floor } from "../../floor";
import { useRoomTransport } from "../../transport/RoomTransportContext";
import { useRoomTransition, type Passage } from "../../useRoomTransition";
import { useDirectoryStore } from "../directory/DirectoryProvider";
import { useNotifications } from "../notifications/NotificationsProvider";
import { usePresence } from "../presence/PresenceProvider";
import { useServingsStore } from "../servings/ServingsProvider";

export type AutoWalk = { startedAt: number } & (
  | { targetId: string; route: Vec3[]; floor: Floor }
  | { destination: Vec3; route: Vec3[]; floor: Floor }
  | { playerId: string; roomSlug: string; route?: Vec3[]; floor?: Floor; expires: number; replanAt: number }
);

export interface FollowBridge {
  stopFollowing?: () => void;
}

export interface OverlayBridge {
  isOverlayOpen?: () => boolean;
  closeOverlays?: () => void;
}

export interface MovementContextValue {
  firstPerson: boolean;
  localCourt: CourtPose | undefined;
  toggleFirstPerson: () => void;
  touchSprint: boolean;
  toggleTouchSprint: () => void;
  clearTouchSprint: () => void;
  pendingHeadTurns: React.RefObject<number>;
  floor: Floor;
  walkInput: React.RefObject<{
    x: number;
    z: number;
    startedAt?: number;
    legs?: { x: number; z: number; until: number }[];
  }>;
  autoWalk: React.RefObject<AutoWalk | null>;
  followCrossingRef: React.RefObject<boolean>;
  departing: boolean;
  moveLocalPlayer: (position: Vec3, rotationY: number, seatId?: null, coasting?: boolean, sprinting?: boolean) => void;
  setGait: (gait: Gait) => void;
  lookAround: (yaw: number, pitch: number) => void;
  sit: (seat: Seat) => void;
  stand: () => void;
  standForFollow: () => void;
  switchRoom: (slug: string, portal?: PortalDefinition) => boolean;
  followRoom: (slug: string, portal?: PortalDefinition) => boolean;
  travelToRoom: (slug: string, portal?: PortalDefinition, keepFollow?: boolean, automatic?: boolean) => boolean;
  driveTransition: ReturnType<typeof useRoomTransition>["drive"];
  cancelTransition: (arrivalOnly?: boolean) => void;
  cancelRoomTransition: ReturnType<typeof useRoomTransition>["cancel"];
  walkToFloor: (spot: Vec3) => boolean;
  locateGuest: (guest: WorldGuest) => void;
  closeOverlays: () => void;
  registerFollowBridge: (bridge: FollowBridge) => void;
  registerOverlayBridge: (bridge: OverlayBridge) => void;
}

const MovementContext = createContext<MovementContextValue | null>(null);

export function useMovement(): MovementContextValue {
  const ctx = useContext(MovementContext);
  if (!ctx) {
    throw new Error("useMovement must be used inside <MovementProvider>");
  }
  return ctx;
}

export function MovementProvider({ children }: { children: React.ReactNode }) {
  const { room, activeRoom, rooms, subscribeRoomEnter } = useRoomTransport();
  const { soundsRef } = useNotifications();
  const { setSelectedGuestId } = useDirectoryStore();
  const {
    floor,
    localPlayer,
    moveLocalPlayer,
    setGait,
    lookAround,
    sit,
    stand,
    standingPosition,
    enterRoom,
    tutorial: { complete },
  } = usePresence();
  const { pending } = useServingsStore();
  const [firstPerson, toggleFirstPerson] = useReducer((on: boolean) => !on, false);
  const localCourt = useMemo(() => activeRoom.slug === "beach" ? new CourtPose() : undefined, [activeRoom.slug]);
  const [touchSprint, setTouchSprint] = useState(false);
  const toggleTouchSprint = useCallback(() => setTouchSprint((on) => !on), []);
  const clearTouchSprint = useCallback(() => setTouchSprint(false), []);
  const pendingHeadTurns = useRef(0);

  const walkInput = useRef<{
    x: number;
    z: number;
    startedAt?: number;
    legs?: { x: number; z: number; until: number }[];
  }>({ x: 0, z: 0 });
  const autoWalk = useRef<AutoWalk | null>(null);
  const followCrossingRef = useRef(false);
  const followBridgeRef = useRef<FollowBridge>({});
  const overlayBridgeRef = useRef<OverlayBridge>({});

  const registerFollowBridge = useCallback((bridge: FollowBridge) => {
    followBridgeRef.current = bridge;
  }, []);

  const registerOverlayBridge = useCallback((bridge: OverlayBridge) => {
    overlayBridgeRef.current = bridge;
  }, []);

  const closeOverlays = useCallback(() => {
    overlayBridgeRef.current.closeOverlays?.();
  }, []);

  useLayoutEffect(() => {
    return subscribeRoomEnter((destination) => {
      const trip = autoWalk.current;
      if (trip && (!("roomSlug" in trip) || trip.roomSlug !== destination.slug)) {
        autoWalk.current = null;
      }
      walkInput.current = { x: 0, z: 0 };
    });
  }, [subscribeRoomEnter]);

  const commitPassage = useCallback(
    ({ from, to, throughDoor }: Passage) => {
      if (room !== from || !rooms.includes(to) || pending.current) return false;
      const arrival = enterRoom(to, null, from.slug);
      if (throughDoor && !followCrossingRef.current) complete("door");
      // A reload in place must not follow a stale deep link back to the
      // first room. Preserve unrelated parameters such as the cafe style.
      const url = new URL(window.location.href);
      if (
        url.searchParams.has("room") ||
        url.searchParams.has("interactable") ||
        url.searchParams.has("open")
      ) {
        url.searchParams.delete("open");
        url.searchParams.delete("station");
        url.searchParams.delete("interactable");
        url.searchParams.set("room", to.slug);
        window.history.replaceState(window.history.state, "", url);
      }
      followCrossingRef.current = false;
      return arrival;
    },
    [rooms, room, enterRoom, pending, complete],
  );

  const { start, drive: driveTransition, cancel, veil, departing } = useRoomTransition(
    activeRoom,
    localPlayer,
    floor,
    commitPassage,
    moveLocalPlayer,
  );

  const cancelTransition = useCallback(
    (arrivalOnly = false) => {
      const trip = autoWalk.current;
      const cancelAll =
        !arrivalOnly || !!(trip && "playerId" in trip) || followCrossingRef.current;
      if (cancelAll) followCrossingRef.current = false;
      cancel(!cancelAll);
    },
    [cancel],
  );

  const travelToRoom = useCallback(
    (slug: string, portal?: PortalDefinition, keepFollow = false, automatic = keepFollow) => {
      const destination = rooms.find((candidate) => candidate.slug === slug);
      if (!destination || destination === room || departing || pending.current) return false;
      if (!keepFollow) followBridgeRef.current.stopFollowing?.();
      autoWalk.current = null;
      // Menu travel has no approach. Keep the seat until the switch commits
      // so Escape during the fade leaves the guest seated.
      const exit = portal && localPlayer.current.seatId ? standingPosition() : undefined;
      if (!start(destination, exit, portal)) return false;
      followCrossingRef.current = automatic;
      if (exit) stand();
      soundsRef.current?.play("door");
      return true;
    },
    [rooms, room, departing, pending, localPlayer, standingPosition, stand, soundsRef, start],
  );

  const switchRoom = useCallback(
    (slug: string, portal?: PortalDefinition) => travelToRoom(slug, portal, false),
    [travelToRoom],
  );

  const followRoom = useCallback(
    (slug: string, portal?: PortalDefinition) => travelToRoom(slug, portal, true),
    [travelToRoom],
  );

  const standGuest = useCallback(() => {
    followBridgeRef.current.stopFollowing?.();
    stand();
  }, [stand]);

  const locateGuest = useCallback(
    ({ playerId, roomSlug }: WorldGuest) => {
      if (departing || pending.current) return;
      followBridgeRef.current.stopFollowing?.();
      if (roomSlug !== room?.slug) {
        if (!switchRoom(roomSlug)) return;
      } else {
        cancel(true);
        if (localPlayer.current.seatId) stand();
      }
      overlayBridgeRef.current.closeOverlays?.();
      setSelectedGuestId(null);
      autoWalk.current = {
        startedAt: performance.now(),
        playerId,
        roomSlug,
        expires: performance.now() + ROOM_JOIN_TIMEOUT_MS,
        replanAt: 0,
      };
    },
    [departing, pending, room, switchRoom, cancel, localPlayer, stand, setSelectedGuestId],
  );

  const walkToFloor = useCallback(
    (spot: Vec3) => {
      if (overlayBridgeRef.current.isOverlayOpen?.() || departing || localPlayer.current.seatId) {
        return false;
      }
      const route = floorRoute(localPlayer.current.position, spot, floor);
      if (!route?.length) return false;
      followBridgeRef.current.stopFollowing?.();
      cancelTransition(true);
      autoWalk.current = {
        startedAt: performance.now(),
        destination: spot,
        route,
        floor,
      };
      return true;
    },
    [departing, localPlayer, floor, cancelTransition],
  );

  const value = useMemo<MovementContextValue>(
    () => ({
      firstPerson,
      localCourt,
      toggleFirstPerson,
      touchSprint,
      toggleTouchSprint,
      clearTouchSprint,
      pendingHeadTurns,
      floor,
      walkInput,
      autoWalk,
      followCrossingRef,
      departing,
      moveLocalPlayer,
      setGait,
      lookAround,
      sit,
      stand: standGuest,
      standForFollow: stand,
      switchRoom,
      followRoom,
      travelToRoom,
      driveTransition,
      cancelTransition,
      cancelRoomTransition: cancel,
      walkToFloor,
      locateGuest,
      closeOverlays,
      registerFollowBridge,
      registerOverlayBridge,
    }),
    [
      firstPerson,
      localCourt,
      touchSprint,
      toggleTouchSprint,
      clearTouchSprint,
      floor,
      departing,
      moveLocalPlayer,
      setGait,
      lookAround,
      sit,
      standGuest,
      stand,
      switchRoom,
      followRoom,
      travelToRoom,
      driveTransition,
      cancelTransition,
      cancel,
      walkToFloor,
      locateGuest,
      closeOverlays,
      registerFollowBridge,
      registerOverlayBridge,
    ],
  );

  return (
    <MovementContext.Provider value={value}>
      {children}
      {veil}
    </MovementContext.Provider>
  );
}

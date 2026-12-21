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
import type { WorldGuest } from "../../../../party/protocol";
import type { PortalDefinition } from "@/sdk/types";
import { useRoomTransport } from "../../transport/RoomTransportContext";
import { useDirectoryStore } from "../directory/DirectoryProvider";
import { useMovement } from "../movement/MovementProvider";
import { usePresence } from "../presence/PresenceProvider";

export interface FollowContextValue {
  followingGuest: WorldGuest | null;
  followGuest: (guest: WorldGuest) => void;
  stopFollowing: () => void;
  followRoom: (slug: string, portal?: PortalDefinition) => boolean;
}

const FollowContext = createContext<FollowContextValue | null>(null);

export function useFollow(): FollowContextValue {
  const ctx = useContext(FollowContext);
  if (!ctx) {
    throw new Error("useFollow must be used inside <FollowProvider>");
  }
  return ctx;
}

export function FollowProvider({ children }: { children: React.ReactNode }) {
  const { room } = useRoomTransport();
  const { directory, setSelectedGuestId } = useDirectoryStore();
  const { selfId, players } = usePresence();
  const {
    autoWalk,
    followCrossingRef,
    followRoom,
    cancelRoomTransition,
    closeOverlays,
    registerFollowBridge,
  } = useMovement();

  const [followingId, setFollowingId] = useState<string | null>(null);
  const followingIdRef = useRef<string | null>(null);

  const setDirectoryFollowing = directory.setFollowing;
  const stopFollowing = useCallback(() => {
    if (followCrossingRef.current) {
      followCrossingRef.current = false;
      cancelRoomTransition(false);
    }
    if (!followingIdRef.current) return;
    followingIdRef.current = null;
    setFollowingId(null);
    setDirectoryFollowing(null);
  }, [followCrossingRef, cancelRoomTransition, setDirectoryFollowing]);

  useLayoutEffect(() => {
    registerFollowBridge({ stopFollowing });
  }, [registerFollowBridge, stopFollowing]);

  const followingGuest: WorldGuest | null = useMemo(() => {
    if (!followingId) return null;
    if (directory.selfId) return directory.guests.find((g) => g.id === followingId) ?? null;
    const peer = players[followingId];
    return peer && room ? { ...peer, roomSlug: room.slug, playerId: peer.id } : null;
  }, [followingId, directory.selfId, directory.guests, players, room]);

  useEffect(() => {
    if (followingId && !followingGuest) {
      if (followCrossingRef.current) {
        followCrossingRef.current = false;
        cancelRoomTransition(false);
      }
      followingIdRef.current = null;
      setFollowingId(null);
      setDirectoryFollowing(null);
    }
  }, [followingId, followingGuest, followCrossingRef, cancelRoomTransition, setDirectoryFollowing]);

  const followGuest = useCallback(
    (guest: WorldGuest) => {
      if (guest.id === (directory.selfId ?? selfId)) return;
      autoWalk.current = null;
      closeOverlays();
      setSelectedGuestId(null);
      followingIdRef.current = guest.id;
      setFollowingId(guest.id);
      setDirectoryFollowing(guest.id);
    },
    [directory.selfId, selfId, autoWalk, closeOverlays, setSelectedGuestId, setDirectoryFollowing],
  );

  const value = useMemo<FollowContextValue>(
    () => ({
      followingGuest,
      followGuest,
      stopFollowing,
      followRoom,
    }),
    [followingGuest, followGuest, stopFollowing, followRoom],
  );

  return <FollowContext.Provider value={value}>{children}</FollowContext.Provider>;
}

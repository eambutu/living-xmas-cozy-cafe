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
import { useModeration } from "../moderation/ModerationProvider";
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
  const { isBlocked } = useModeration();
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
  const followingWorldRef = useRef(false);

  const setDirectoryFollowing = directory.setFollowing;
  const stopFollowing = useCallback(() => {
    if (followCrossingRef.current) {
      followCrossingRef.current = false;
      cancelRoomTransition(false);
    }
    if (!followingIdRef.current) return;
    followingWorldRef.current = false;
    followingIdRef.current = null;
    setFollowingId(null);
    setDirectoryFollowing(null);
  }, [followCrossingRef, cancelRoomTransition, setDirectoryFollowing]);

  useLayoutEffect(() => {
    registerFollowBridge({ stopFollowing });
  }, [registerFollowBridge, stopFollowing]);

  const directoryFollowingGuest = useMemo(() => {
    if (!followingId || !directory.selfId) return null;
    return (
      directory.guests.find((g) => g.id === followingId) ??
      (!followingWorldRef.current && room
        ? directory.guests.find((g) => g.roomSlug === room.slug && g.playerId === followingId) ?? null
        : null)
    );
  }, [followingId, directory.selfId, directory.guests, room]);

  const followingGuest: WorldGuest | null = useMemo(() => {
    if (!followingId) return null;
    if (directoryFollowingGuest) return directoryFollowingGuest;
    if (!directory.selfId || !followingWorldRef.current) {
      const peer = players[followingId];
      return peer && room ? { ...peer, roomSlug: room.slug, playerId: peer.id } : null;
    }
    return null;
  }, [followingId, directoryFollowingGuest, directory.selfId, players, room]);

  const directoryFollowingId = directoryFollowingGuest?.id ?? null;
  const hasFollowingGuest = !!followingGuest;

  useEffect(() => {
    if (followingId && directory.selfId && directoryFollowingId) {
      if (directoryFollowingId !== followingId) {
        followingWorldRef.current = true;
        followingIdRef.current = directoryFollowingId;
        setFollowingId(directoryFollowingId);
        return;
      }
      setDirectoryFollowing(directoryFollowingId);
      return;
    }
    if (followingId && !hasFollowingGuest) {
      // Keep world follow across transient world-directory reconnects.
      if (followingWorldRef.current && !directory.selfId) return;
      if (followCrossingRef.current) {
        followCrossingRef.current = false;
        cancelRoomTransition(false);
      }
      followingWorldRef.current = false;
      followingIdRef.current = null;
      setFollowingId(null);
      setDirectoryFollowing(null);
    }
  }, [
    followingId,
    directoryFollowingId,
    hasFollowingGuest,
    directory.selfId,
    followCrossingRef,
    cancelRoomTransition,
    setDirectoryFollowing,
  ]);

  useEffect(() => {
    if (followingGuest && isBlocked(followingGuest)) {
      stopFollowing();
    }
  }, [followingGuest, isBlocked, stopFollowing]);

  const followGuest = useCallback(
    (guest: WorldGuest) => {
      if (guest.id === (directory.selfId ?? selfId) || isBlocked(guest)) return;
      autoWalk.current = null;
      closeOverlays();
      setSelectedGuestId(null);
      followingWorldRef.current = !!directory.selfId;
      followingIdRef.current = guest.id;
      setFollowingId(guest.id);
    },
    [directory.selfId, selfId, autoWalk, closeOverlays, setSelectedGuestId, isBlocked],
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

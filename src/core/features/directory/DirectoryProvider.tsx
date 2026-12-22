"use client";

import React, {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { KICKED_CLOSE_CODE } from "../../../../party/protocol";
import { getPartyHost, useRoomTransport } from "../../transport/RoomTransportContext";
import { useDirectory } from "./useDirectory";
import { useModeration } from "../moderation/ModerationProvider";
import { useNotifications } from "../notifications/NotificationsProvider";

export interface DirectoryContextValue {
  directory: ReturnType<typeof useDirectory>;
  selectedGuestId: string | null;
  setSelectedGuestId: (guestId: string | null) => void;
}

const DirectoryContext = createContext<DirectoryContextValue | null>(null);

export function useDirectoryStore(): DirectoryContextValue {
  const ctx = useContext(DirectoryContext);
  if (!ctx) {
    throw new Error("useDirectoryStore must be used inside <DirectoryProvider>");
  }
  return ctx;
}

export function DirectoryProvider({ children }: { children: React.ReactNode }) {
  const { ticket, subscribeClose, subscribeRoomEnter } = useRoomTransport();
  const { ping, notice } = useNotifications();
  const lastKickNoticeRef = useRef(0);
  const {
    isBlocked,
    isBlockedRef,
    syncCommunityMuted,
    handleModActionResult,
    registerWorldModerationSender,
  } = useModeration();
  const directory = useDirectory(
    getPartyHost(),
    ticket,
    ping,
    notice,
    isBlockedRef,
    syncCommunityMuted,
    handleModActionResult,
  );
  const [selectedGuestId, setSelectedGuestId] = useState<string | null>(null);

  useEffect(() => {
    return subscribeClose((_welcomed, code) => {
      if (code !== KICKED_CLOSE_CODE) return;
      const now = Date.now();
      if (now - lastKickNoticeRef.current < 2_000) return;
      lastKickNoticeRef.current = now;
      notice("You were removed from the café by a maintainer. Please wait a few minutes before rejoining.");
    });
  }, [notice, subscribeClose]);

  useEffect(() => {
    registerWorldModerationSender(directory.sendModeration);
    return () => registerWorldModerationSender(null);
  }, [directory.sendModeration, registerWorldModerationSender]);

  useEffect(() => {
    if (!selectedGuestId) return;
    const guest = directory.guests.find((g) => g.id === selectedGuestId);
    if (isBlocked(guest ?? selectedGuestId)) setSelectedGuestId(null);
  }, [directory.guests, isBlocked, selectedGuestId]);

  useLayoutEffect(() => {
    return subscribeRoomEnter(() => {
      setSelectedGuestId(null);
    });
  }, [subscribeRoomEnter]);

  const value = useMemo<DirectoryContextValue>(
    () => ({
      directory,
      selectedGuestId,
      setSelectedGuestId,
    }),
    [directory, selectedGuestId],
  );

  return (
    <DirectoryContext.Provider value={value}>
      {children}
    </DirectoryContext.Provider>
  );
}

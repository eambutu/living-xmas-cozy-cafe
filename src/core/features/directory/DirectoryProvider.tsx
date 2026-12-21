"use client";

import React, {
  createContext,
  useContext,
  useLayoutEffect,
  useMemo,
  useState,
} from "react";
import { getPartyHost, useRoomTransport } from "../../transport/RoomTransportContext";
import { useDirectory } from "../../useDirectory";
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
  const { ticket, subscribeRoomEnter } = useRoomTransport();
  const { ping, notice } = useNotifications();
  const directory = useDirectory(getPartyHost(), ticket, ping, notice);
  const [selectedGuestId, setSelectedGuestId] = useState<string | null>(null);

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

"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useNotifications } from "../notifications/NotificationsProvider";
import {
  BLOCKED_GUESTS_STORAGE_KEY,
  MAX_BLOCKED_GUESTS,
  addBlockedGuest,
  isKeyBlocked,
  loadBlockedGuests,
  removeBlockedGuest,
  saveBlockedGuests,
  type BlockTarget,
  type BlockedGuestEntry,
} from "./blockList";

export interface ModerationContextValue {
  blockedGuests: readonly BlockedGuestEntry[];
  blockedIds: ReadonlySet<string>;
  blockGuest: (visitorId: string, name?: string) => void;
  unblockGuest: (visitorId: string) => void;
  isBlocked: (target: BlockTarget) => boolean;
  isBlockedRef: React.RefObject<(target: BlockTarget) => boolean>;
}

const ModerationContext = createContext<ModerationContextValue | null>(null);

export function useModeration(): ModerationContextValue {
  const ctx = useContext(ModerationContext);
  if (!ctx) {
    throw new Error("useModeration must be used inside <ModerationProvider>");
  }
  return ctx;
}

export function ModerationProvider({ children }: { children: React.ReactNode }) {
  const { notice } = useNotifications();
  const [blockedGuests, setBlockedGuests] = useState<BlockedGuestEntry[]>(() => loadBlockedGuests());

  // Hydrate on mount in case SSR rendered before localStorage was readable.
  useEffect(() => {
    setBlockedGuests(loadBlockedGuests());
    function onStorage(event: StorageEvent) {
      if (event.key === BLOCKED_GUESTS_STORAGE_KEY) {
        setBlockedGuests(loadBlockedGuests());
      }
    }
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const blockedIds = useMemo<ReadonlySet<string>>(
    () => new Set(blockedGuests.map((entry) => entry.id)),
    [blockedGuests],
  );

  const isBlocked = useCallback(
    (target: BlockTarget) => isKeyBlocked(blockedIds, target),
    [blockedIds],
  );

  const blockedGuestsRef = useRef(blockedGuests);
  blockedGuestsRef.current = blockedGuests;

  const isBlockedRef = useRef(isBlocked);
  isBlockedRef.current = isBlocked;

  const blockGuest = useCallback(
    (visitorId: string, name?: string) => {
      const trimmed = visitorId.trim();
      if (!trimmed) return;
      const current = blockedGuestsRef.current;
      const evictedName =
        current.length >= MAX_BLOCKED_GUESTS && !current.some((entry) => entry.id === trimmed)
          ? current[current.length - 1]?.name
          : undefined;
      setBlockedGuests((prev) => {
        const next = addBlockedGuest(prev, trimmed, name);
        saveBlockedGuests(next);
        return next;
      });
      const label = name?.trim() ? `Blocked ${name.trim()}` : "Blocked guest";
      notice(
        evictedName
          ? `${label} (limit ${MAX_BLOCKED_GUESTS} reached; unblocked oldest entry ${evictedName})`
          : label,
      );
    },
    [notice],
  );

  const unblockGuest = useCallback(
    (visitorId: string) => {
      const trimmed = visitorId.trim();
      if (!trimmed) return;
      let removedName: string | undefined;
      setBlockedGuests((prev) => {
        removedName = prev.find((entry) => entry.id === trimmed)?.name;
        const next = removeBlockedGuest(prev, trimmed);
        saveBlockedGuests(next);
        return next;
      });
      notice(removedName && removedName !== "Guest" ? `Unblocked ${removedName}` : "Unblocked guest");
    },
    [notice],
  );

  const value = useMemo<ModerationContextValue>(
    () => ({
      blockedGuests,
      blockedIds,
      blockGuest,
      unblockGuest,
      isBlocked,
      isBlockedRef,
    }),
    [blockedGuests, blockedIds, blockGuest, unblockGuest, isBlocked],
  );

  return (
    <ModerationContext.Provider value={value}>
      {children}
    </ModerationContext.Provider>
  );
}

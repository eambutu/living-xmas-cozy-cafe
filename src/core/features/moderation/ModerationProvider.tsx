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
import type { ModerationWorldRequest } from "../../../../party/protocol";
import { useNotifications } from "../notifications/NotificationsProvider";
import {
  BLOCKED_GUESTS_STORAGE_KEY,
  MAX_BLOCKED_GUESTS,
  MAX_COMMUNITY_MUTED_IDS,
  OPTED_IN_GUESTS_STORAGE_KEY,
  addBlockedGuest,
  addOptedInId,
  isKeyBlocked,
  isTargetEffectivelyBlocked,
  loadBlockedGuests,
  loadOptedInIds,
  removeBlockedGuest,
  removeOptedInId,
  sanitizeIdList,
  saveBlockedGuests,
  saveOptedInIds,
  type BlockTarget,
  type BlockedGuestEntry,
} from "./blockList";

export type WorldModerationSender = (request: ModerationWorldRequest) => void;

export interface ModerationContextValue {
  blockedGuests: readonly BlockedGuestEntry[];
  /** Effective blocked IDs: personal blocks plus community-muted IDs not locally opted in. */
  blockedIds: ReadonlySet<string>;
  personalBlockedIds: ReadonlySet<string>;
  communityMutedIds: ReadonlySet<string>;
  optedInIds: ReadonlySet<string>;
  blockGuest: (visitorId: string, name?: string) => void;
  unblockGuest: (visitorId: string) => void;
  optInGuest: (visitorId: string, name?: string) => void;
  optOutGuest: (visitorId: string, name?: string) => void;
  isBlocked: (target: BlockTarget) => boolean;
  isPersonallyBlocked: (target: BlockTarget) => boolean;
  isCommunityMuted: (target: BlockTarget) => boolean;
  isOptedIn: (target: BlockTarget) => boolean;
  isBlockedRef: React.RefObject<(target: BlockTarget) => boolean>;
  syncCommunityMuted: (visitorIds: readonly string[], selfVisitorId?: string) => void;
  registerWorldModerationSender: (sender: WorldModerationSender | null) => void;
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
  const [optedInList, setOptedInList] = useState<string[]>(() => loadOptedInIds());
  const [communityMutedList, setCommunityMutedList] = useState<string[]>([]);
  const worldSenderRef = useRef<WorldModerationSender | null>(null);

  // Hydrate on mount in case SSR rendered before localStorage was readable.
  useEffect(() => {
    setBlockedGuests(loadBlockedGuests());
    setOptedInList(loadOptedInIds());
    function onStorage(event: StorageEvent) {
      if (event.key === BLOCKED_GUESTS_STORAGE_KEY) {
        setBlockedGuests(loadBlockedGuests());
      } else if (event.key === OPTED_IN_GUESTS_STORAGE_KEY) {
        setOptedInList(loadOptedInIds());
      }
    }
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const personalBlockedIds = useMemo<ReadonlySet<string>>(
    () => new Set(blockedGuests.map((entry) => entry.id)),
    [blockedGuests],
  );

  const communityMutedIds = useMemo<ReadonlySet<string>>(
    () => new Set(communityMutedList),
    [communityMutedList],
  );

  const optedInIds = useMemo<ReadonlySet<string>>(
    () => new Set(optedInList),
    [optedInList],
  );

  const blockedIds = useMemo<ReadonlySet<string>>(() => {
    const effective = new Set<string>(personalBlockedIds);
    for (const id of communityMutedIds) {
      if (!optedInIds.has(id)) effective.add(id);
    }
    return effective;
  }, [personalBlockedIds, communityMutedIds, optedInIds]);

  const isPersonallyBlocked = useCallback(
    (target: BlockTarget) => isKeyBlocked(personalBlockedIds, target),
    [personalBlockedIds],
  );

  const isCommunityMuted = useCallback(
    (target: BlockTarget) => isKeyBlocked(communityMutedIds, target),
    [communityMutedIds],
  );

  const isOptedIn = useCallback(
    (target: BlockTarget) => isKeyBlocked(optedInIds, target),
    [optedInIds],
  );

  const isBlocked = useCallback(
    (target: BlockTarget) =>
      isTargetEffectivelyBlocked(personalBlockedIds, communityMutedIds, optedInIds, target),
    [personalBlockedIds, communityMutedIds, optedInIds],
  );

  const blockedGuestsRef = useRef(blockedGuests);
  blockedGuestsRef.current = blockedGuests;

  const isBlockedRef = useRef(isBlocked);
  isBlockedRef.current = isBlocked;

  const registerWorldModerationSender = useCallback((sender: WorldModerationSender | null) => {
    worldSenderRef.current = sender;
  }, []);

  const syncCommunityMuted = useCallback(
    (visitorIds: readonly string[], selfVisitorId?: string) => {
      const cleaned = sanitizeIdList(visitorIds, MAX_COMMUNITY_MUTED_IDS)
        .filter((id) => !selfVisitorId || id !== selfVisitorId)
        .sort();
      setCommunityMutedList((prev) => {
        if (prev.length === cleaned.length && prev.every((id, index) => id === cleaned[index])) {
          return prev;
        }
        return cleaned;
      });
    },
    [],
  );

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
      setOptedInList((prev) => {
        const next = removeOptedInId(prev, trimmed);
        if (next.length !== prev.length) saveOptedInIds(next);
        return next;
      });
      worldSenderRef.current?.({ type: "block_guest", visitorId: trimmed });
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
      worldSenderRef.current?.({ type: "unblock_guest", visitorId: trimmed });
      notice(removedName && removedName !== "Guest" ? `Unblocked ${removedName}` : "Unblocked guest");
    },
    [notice],
  );

  const optInGuest = useCallback(
    (visitorId: string, name?: string) => {
      const trimmed = visitorId.trim();
      if (!trimmed) return;
      setOptedInList((prev) => {
        const next = addOptedInId(prev, trimmed);
        saveOptedInIds(next);
        return next;
      });
      notice(name?.trim() ? `Showing ${name.trim()} locally` : "Showing muted guest locally");
    },
    [notice],
  );

  const optOutGuest = useCallback(
    (visitorId: string, name?: string) => {
      const trimmed = visitorId.trim();
      if (!trimmed) return;
      setOptedInList((prev) => {
        const next = removeOptedInId(prev, trimmed);
        saveOptedInIds(next);
        return next;
      });
      notice(name?.trim() ? `Muted ${name.trim()} again` : "Hidden muted guest again");
    },
    [notice],
  );

  const value = useMemo<ModerationContextValue>(
    () => ({
      blockedGuests,
      blockedIds,
      personalBlockedIds,
      communityMutedIds,
      optedInIds,
      blockGuest,
      unblockGuest,
      optInGuest,
      optOutGuest,
      isBlocked,
      isPersonallyBlocked,
      isCommunityMuted,
      isOptedIn,
      isBlockedRef,
      syncCommunityMuted,
      registerWorldModerationSender,
    }),
    [
      blockedGuests,
      blockedIds,
      personalBlockedIds,
      communityMutedIds,
      optedInIds,
      blockGuest,
      unblockGuest,
      optInGuest,
      optOutGuest,
      isBlocked,
      isPersonallyBlocked,
      isCommunityMuted,
      isOptedIn,
      syncCommunityMuted,
      registerWorldModerationSender,
    ],
  );

  return (
    <ModerationContext.Provider value={value}>
      {children}
    </ModerationContext.Provider>
  );
}

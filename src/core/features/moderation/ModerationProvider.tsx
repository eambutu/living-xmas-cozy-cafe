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
import { trackGitHubAuthRequest, useGitHubAuth } from "@/sdk/githubAuth";
import { isMaintainerLogin } from "../../../../party/moderation-token";
import type {
  MaintainerAction,
  ModerationWorldEvent,
  ModerationWorldRequest,
} from "../../../../party/protocol";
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
export type ModActionResultEvent = Extract<ModerationWorldEvent, { type: "mod_action_result" }>;

interface ModTokenState {
  token: string;
  expiresAt: number;
}

const TOKEN_REFRESH_LEAD_MS = 30_000;

async function fetchModerationToken(signal?: AbortSignal): Promise<ModTokenState | null> {
  return trackGitHubAuthRequest(
    (async () => {
      try {
        const response = await fetch("/api/auth/github/mod-token", {
          method: "POST",
          cache: "no-store",
          signal: signal ?? AbortSignal.timeout(8_000),
        });
        if (!response.ok) return null;
        const data = (await response.json()) as { token?: unknown; expiresAt?: unknown };
        if (
          typeof data?.token === "string" &&
          data.token.length > 0 &&
          typeof data?.expiresAt === "number" &&
          Number.isFinite(data.expiresAt) &&
          data.expiresAt > Date.now()
        ) {
          return { token: data.token, expiresAt: data.expiresAt };
        }
        return null;
      } catch {
        return null;
      }
    })(),
  );
}

export interface ModerationContextValue {
  blockedGuests: readonly BlockedGuestEntry[];
  /** Effective blocked IDs: personal blocks plus community-muted IDs not locally opted in. */
  blockedIds: ReadonlySet<string>;
  personalBlockedIds: ReadonlySet<string>;
  communityMutedIds: ReadonlySet<string>;
  optedInIds: ReadonlySet<string>;
  isMaintainer: boolean;
  blockGuest: (visitorId: string, name?: string) => void;
  unblockGuest: (visitorId: string) => void;
  optInGuest: (visitorId: string, name?: string) => void;
  optOutGuest: (visitorId: string, name?: string) => void;
  shadowMuteGuest: (visitorId: string, name?: string, guestId?: string) => void;
  unmuteGuest: (visitorId: string, name?: string) => void;
  kickGuest: (visitorId: string, name?: string, guestId?: string) => void;
  isBlocked: (target: BlockTarget) => boolean;
  isPersonallyBlocked: (target: BlockTarget) => boolean;
  isCommunityMuted: (target: BlockTarget) => boolean;
  isOptedIn: (target: BlockTarget) => boolean;
  isBlockedRef: React.RefObject<(target: BlockTarget) => boolean>;
  syncCommunityMuted: (visitorIds: readonly string[], selfVisitorId?: string) => void;
  handleModActionResult: (result: ModActionResultEvent) => void;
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
  const auth = useGitHubAuth();
  const [blockedGuests, setBlockedGuests] = useState<BlockedGuestEntry[]>(() => loadBlockedGuests());
  const [optedInList, setOptedInList] = useState<string[]>(() => loadOptedInIds());
  const [communityMutedList, setCommunityMutedList] = useState<string[]>([]);
  const [modToken, setModToken] = useState<ModTokenState | null>(null);
  const worldSenderRef = useRef<WorldModerationSender | null>(null);
  const modTokenRef = useRef<ModTokenState | null>(null);
  modTokenRef.current = modToken;
  const pendingActionNamesRef = useRef<Map<string, string>>(new Map());

  const signedInAsMaintainer = Boolean(auth.signedIn && isMaintainerLogin(auth.user?.login));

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

  // Mint and refresh short-lived HMAC moderation token only when signed in as the configured maintainer.
  useEffect(() => {
    if (!signedInAsMaintainer) {
      setModToken(null);
      return;
    }
    let cancelled = false;
    let refreshTimer: number | undefined;
    let controller: AbortController | undefined;

    async function loadToken() {
      controller?.abort();
      const nextController = (controller = new AbortController());
      const minted = await fetchModerationToken(nextController.signal);
      if (cancelled || nextController.signal.aborted) return;
      setModToken(minted);
      if (minted) {
        const delay = Math.max(15_000, minted.expiresAt - Date.now() - TOKEN_REFRESH_LEAD_MS);
        refreshTimer = window.setTimeout(() => {
          void loadToken();
        }, delay);
      }
    }

    void loadToken();
    return () => {
      cancelled = true;
      controller?.abort();
      window.clearTimeout(refreshTimer);
    };
  }, [signedInAsMaintainer]);

  const isMaintainer = signedInAsMaintainer && modToken !== null;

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

  const handleModActionResult = useCallback(
    (result: ModActionResultEvent) => {
      const key = `${result.action}:${result.visitorId}`;
      const name = pendingActionNamesRef.current.get(key);
      pendingActionNamesRef.current.delete(key);
      const label = name && name !== "Guest" ? name : "guest";
      if (result.ok) {
        if (result.action === "shadow_mute") notice(`Shadow-muted ${label}`);
        else if (result.action === "unmute") notice(`Unmuted ${label}`);
        else if (result.action === "kick") notice(`Kicked ${label}`);
        return;
      }
      if (
        result.error === "expired" ||
        result.error === "invalid_signature" ||
        result.error === "unauthorized_actor"
      ) {
        void fetchModerationToken().then((refreshed) => {
          setModToken(refreshed);
        });
      }
      notice("Moderation action could not be verified");
    },
    [notice],
  );

  const sendMaintainerAction = useCallback(
    (action: MaintainerAction, visitorId: string, name?: string, guestId?: string) => {
      const trimmed = visitorId.trim();
      if (!trimmed || !signedInAsMaintainer) return;
      const run = async () => {
        let active = modTokenRef.current;
        if (!active || active.expiresAt - Date.now() <= TOKEN_REFRESH_LEAD_MS) {
          active = await fetchModerationToken();
          setModToken(active);
        }
        if (!active) {
          notice("Maintainer session unavailable. Sign in again to moderate.");
          return;
        }
        if (name?.trim()) {
          pendingActionNamesRef.current.set(`${action}:${trimmed}`, name.trim());
        }
        worldSenderRef.current?.({
          type: "mod_action",
          action,
          visitorId: trimmed,
          ...(guestId ? { guestId } : {}),
          token: active.token,
        });
      };
      void run();
    },
    [notice, signedInAsMaintainer],
  );

  const shadowMuteGuest = useCallback(
    (visitorId: string, name?: string, guestId?: string) =>
      sendMaintainerAction("shadow_mute", visitorId, name, guestId),
    [sendMaintainerAction],
  );

  const unmuteGuest = useCallback(
    (visitorId: string, name?: string) => sendMaintainerAction("unmute", visitorId, name),
    [sendMaintainerAction],
  );

  const kickGuest = useCallback(
    (visitorId: string, name?: string, guestId?: string) =>
      sendMaintainerAction("kick", visitorId, name, guestId),
    [sendMaintainerAction],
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
      isMaintainer,
      blockGuest,
      unblockGuest,
      optInGuest,
      optOutGuest,
      shadowMuteGuest,
      unmuteGuest,
      kickGuest,
      isBlocked,
      isPersonallyBlocked,
      isCommunityMuted,
      isOptedIn,
      isBlockedRef,
      syncCommunityMuted,
      handleModActionResult,
      registerWorldModerationSender,
    }),
    [
      blockedGuests,
      blockedIds,
      personalBlockedIds,
      communityMutedIds,
      optedInIds,
      isMaintainer,
      blockGuest,
      unblockGuest,
      optInGuest,
      optOutGuest,
      shadowMuteGuest,
      unmuteGuest,
      kickGuest,
      isBlocked,
      isPersonallyBlocked,
      isCommunityMuted,
      isOptedIn,
      syncCommunityMuted,
      handleModActionResult,
      registerWorldModerationSender,
    ],
  );

  return (
    <ModerationContext.Provider value={value}>
      {children}
    </ModerationContext.Provider>
  );
}

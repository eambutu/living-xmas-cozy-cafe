"use client";

import React, { createContext, useCallback, useContext, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { InteractableDefinition } from "@/sdk/types";
import { useVinyl } from "@/sdk/vinyl/player";
import { useLiveVersion } from "../features/live-update/useLiveVersion";
import { useDirectoryStore } from "../features/directory/DirectoryProvider";
import { useInteractions } from "../features/interactions/InteractionsProvider";
import { useRoomTransport } from "../transport/RoomTransportContext";

type LiveVersionState = ReturnType<typeof useLiveVersion>;

export interface HudUiContextValue {
  activeInteractable: InteractableDefinition | undefined;
  overlayOpen: boolean;
  overlayGeneration: number;
  bumpOverlayGeneration: () => void;
  spinning: boolean;
  participantsOpen: boolean;
  setParticipantsOpen: React.Dispatch<React.SetStateAction<boolean>>;
  talkSlot: HTMLSpanElement | null;
  setTalkSlot: (node: HTMLSpanElement | null) => void;
  dmThread: string | undefined;
  setDmThread: React.Dispatch<React.SetStateAction<string | undefined>>;
  openGuestDm: (guestId: string) => void;
  updateNotice: LiveVersionState["updateNotice"];
  dismissUpdate: LiveVersionState["dismissUpdate"];
  chatInput: string;
  setChatInput: React.Dispatch<React.SetStateAction<string>>;
  chatFieldRef: React.RefObject<HTMLInputElement | null>;
  focusChat: (commands?: boolean) => void;
}

const HudUiContext = createContext<HudUiContextValue | null>(null);

export function HudUiProvider({ children }: { children: React.ReactNode }) {
  const { roomInteractables } = useRoomTransport();
  const {
    ideaIntake,
    worldFeed,
    activeInteractableSlug,
    activePortalPrompt,
  } = useInteractions();
  const { setSelectedGuestId } = useDirectoryStore();

  const [participantsOpen, setParticipantsOpen] = useState(false);
  const [talkSlot, setTalkSlot] = useState<HTMLSpanElement | null>(null);
  const [dmThread, setDmThread] = useState<string>();
  const [overlayGeneration, setOverlayGeneration] = useState(0);
  const [chatInput, setChatInput] = useState("");
  const chatFieldRef = useRef<HTMLInputElement>(null);

  const bumpOverlayGeneration = useCallback(() => {
    setOverlayGeneration((count) => count + 1);
  }, []);

  const { updateNotice, dismissUpdate } = useLiveVersion();
  const { enabled, playback } = useVinyl();
  const spinning = enabled && playback.isPlaying;

  const focusChat = useCallback((commands = false) => {
    const input = chatFieldRef.current;
    if (!input) return;
    if (commands && !input.value) {
      flushSync(() => setChatInput("/"));
    }
    input.focus();
  }, []);

  const openGuestDm = useCallback((guestId: string) => {
    setSelectedGuestId(null);
    setDmThread(guestId);
    setParticipantsOpen(true);
  }, [setSelectedGuestId]);

  const activeInteractable = useMemo(
    () =>
      [ideaIntake, worldFeed].find(item => item?.slug === activeInteractableSlug)
      ?? roomInteractables.find(item => item.slug === activeInteractableSlug),
    [ideaIntake, worldFeed, roomInteractables, activeInteractableSlug],
  );
  const overlayOpen = !!(activeInteractable?.Overlay || activePortalPrompt);

  const value = useMemo<HudUiContextValue>(
    () => ({
      activeInteractable,
      overlayOpen,
      overlayGeneration,
      bumpOverlayGeneration,
      spinning,
      participantsOpen,
      setParticipantsOpen,
      talkSlot,
      setTalkSlot,
      dmThread,
      setDmThread,
      openGuestDm,
      updateNotice,
      dismissUpdate,
      chatInput,
      setChatInput,
      chatFieldRef,
      focusChat,
    }),
    [
      activeInteractable,
      overlayOpen,
      overlayGeneration,
      bumpOverlayGeneration,
      spinning,
      participantsOpen,
      talkSlot,
      dmThread,
      openGuestDm,
      updateNotice,
      dismissUpdate,
      chatInput,
      focusChat,
    ],
  );

  return <HudUiContext.Provider value={value}>{children}</HudUiContext.Provider>;
}

export function useHudUi(): HudUiContextValue {
  const ctx = useContext(HudUiContext);
  if (!ctx) {
    throw new Error("useHudUi must be used inside HudUiProvider");
  }
  return ctx;
}

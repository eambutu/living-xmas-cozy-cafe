"use client";

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { InteractableDefinition } from "@/sdk/types";
import { useVinyl } from "@/sdk/vinyl/player";
import { useLiveVersion } from "../useLiveVersion";
import { chatCommand } from "../Mentions";
import { useDirectoryStore } from "../features/directory/DirectoryProvider";
import { useInteractions } from "../features/interactions/InteractionsProvider";
import { usePresence } from "../features/presence/PresenceProvider";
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
  setEditingChat: (editing: boolean) => void;
  setEditingIdea: (editing: boolean) => void;
  focusChat: (commands?: boolean) => void;
}

const HudUiContext = createContext<HudUiContextValue | null>(null);

export function HudUiProvider({ children }: { children: React.ReactNode }) {
  const { roomInteractables, send } = useRoomTransport();
  const { localPlayer, patchLocal } = usePresence();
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
  const [editingChat, setEditingChat] = useState(false);
  const [editingIdea, setEditingIdea] = useState(false);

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

  const command = useMemo(() => chatCommand(chatInput), [chatInput]);
  const typingIdea = ideaIntake?.Overlay && (
    (activeInteractable === ideaIntake && editingIdea) || (editingChat && !!command?.draft)
  );
  const typingChat = editingChat && !!chatInput.trim() && !command && !chatInput.trimStart().startsWith("/");
  const viewingFactory = worldFeed?.Overlay && activeInteractable === worldFeed;
  const status = typingIdea ? "typing_idea" : typingChat ? "typing_chat" : viewingFactory ? "viewing_factory" : null;

  useEffect(() => {
    if (!typingChat) return;
    const timer = window.setTimeout(() => setEditingChat(false), 5000);
    return () => window.clearTimeout(timer);
  }, [chatInput, typingChat]);

  useEffect(() => {
    // Share transitions only, never draft text or individual keystrokes.
    if ((localPlayer.current.nametagStatus ?? null) === status) return;
    patchLocal({ nametagStatus: status });
    send({ type: "nametag_status", status });
  }, [localPlayer, patchLocal, send, status]);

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
      setEditingChat,
      setEditingIdea,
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

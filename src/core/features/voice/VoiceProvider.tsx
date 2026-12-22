"use client";

import React, { createContext, useCallback, useContext } from "react";
import type { ServerMessage } from "../../../../party/protocol";
import { useRoomTransport } from "../../transport/RoomTransportContext";
import { useNotifications } from "../notifications/NotificationsProvider";
import { usePresence } from "../presence/PresenceProvider";
import { useProximityVoice, type ProximityVoiceState } from "./useProximityVoice";

const VoiceContext = createContext<ProximityVoiceState | null>(null);

export function useVoice(): ProximityVoiceState {
  const ctx = useContext(VoiceContext);
  if (!ctx) {
    throw new Error("useVoice must be used inside <VoiceProvider>");
  }
  return ctx;
}

export function VoiceProvider({ children }: { children: React.ReactNode }) {
  const transport = useRoomTransport();
  const presence = usePresence();
  const notifications = useNotifications();

  const subscribeVoiceSignal = useCallback(
    (handler: (from: string, signal: Extract<ServerMessage, { type: "voice_signal" }>["signal"]) => void) =>
      transport.subscribeMessage("voice_signal", (msg) => handler(msg.from, msg.signal)),
    [transport],
  );

  const voice = useProximityVoice({
    roomSlug: transport.activeRoom.slug,
    selfId: presence.selfId,
    selfPlayer: presence.selfPlayer,
    players: presence.players,
    connected: transport.connected,
    globalSoundMuted: notifications.soundMuted,
    sendMessage: transport.send,
    subscribeSignal: subscribeVoiceSignal,
  });

  return <VoiceContext.Provider value={voice}>{children}</VoiceContext.Provider>;
}

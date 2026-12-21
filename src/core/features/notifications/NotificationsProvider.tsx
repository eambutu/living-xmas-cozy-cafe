"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
} from "react";
import type { CozySound, createSoundEffects } from "../../soundEffects";
import { useBrowserNotifications } from "../../useBrowserNotifications";
import { usePings } from "../../usePings";

export type SoundEffectsRef = React.RefObject<ReturnType<typeof createSoundEffects> | null>;

export interface NotificationsContextValue {
  soundMuted: boolean;
  setSoundMuted: (muted: boolean) => void;
  soundsRef: SoundEffectsRef;
  playSfx: (sound: CozySound) => void;
  stopEmoteSound: (senderId: string) => void;
  notify: ReturnType<typeof useBrowserNotifications>["notify"];
  notifications: ReturnType<typeof useBrowserNotifications>["notifications"];
  ping: ReturnType<typeof usePings>["ping"];
  notice: ReturnType<typeof usePings>["notice"];
  toast?: string;
}

const NotificationsContext = createContext<NotificationsContextValue | null>(null);

export function useNotifications(): NotificationsContextValue {
  const ctx = useContext(NotificationsContext);
  if (!ctx) {
    throw new Error("useNotifications must be used inside <NotificationsProvider>");
  }
  return ctx;
}

export function NotificationsProvider({ children }: { children: React.ReactNode }) {
  const [soundMuted, setSoundMuted] = useState(false);
  const soundsRef = useRef<ReturnType<typeof createSoundEffects> | null>(null);
  const { notify, notifications } = useBrowserNotifications();
  const { ping, notice, toast } = usePings(soundsRef, notify);

  const playSfx = useCallback((sound: CozySound) => {
    soundsRef.current?.play(sound);
  }, []);

  const stopEmoteSound = useCallback((senderId: string) => {
    soundsRef.current?.stopEmote(senderId);
  }, []);

  const value = useMemo<NotificationsContextValue>(
    () => ({
      soundMuted,
      setSoundMuted,
      soundsRef,
      playSfx,
      stopEmoteSound,
      notify,
      notifications,
      ping,
      notice,
      toast,
    }),
    [
      soundMuted,
      playSfx,
      stopEmoteSound,
      notify,
      notifications,
      ping,
      notice,
      toast,
    ],
  );

  return (
    <NotificationsContext.Provider value={value}>
      {children}
    </NotificationsContext.Provider>
  );
}

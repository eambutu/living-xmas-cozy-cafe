import { useCallback, useEffect, useRef, useState } from "react";
import type { useTavernAudio } from "./useTavernAudio";
import type { Notify } from "./useBrowserNotifications";

const labels = { tap: "Tap", mention: "@mention", dm: "DM", chat: "Chat" };

function isVisible() {
  return !document.hidden && document.visibilityState === "visible";
}

export function usePings(sounds: ReturnType<typeof useTavernAudio>, notify: Notify) {
  const [toast, setToast] = useState<string>();
  const unread = useRef<{ title: string; count: number } | null>(null);
  const timing = useRef<{ dismiss?: number; nextMention: number }>({ nextMention: 0 });

  const dismissLater = useCallback(() => {
    window.clearTimeout(timing.current.dismiss);
    timing.current.dismiss = window.setTimeout(() => setToast(undefined), 4500);
  }, []);

  useEffect(() => {
    const timers = timing.current;
    function restore() {
      if (!unread.current) return;
      document.title = unread.current.title;
      unread.current = null;
    }
    function checkVisibility() {
      if (!unread.current || !isVisible()) return;
      if (document.hasFocus()) restore();
      if (timers.dismiss === undefined) dismissLater();
    }
    document.addEventListener("visibilitychange", checkVisibility);
    window.addEventListener("focus", checkVisibility);
    return () => {
      document.removeEventListener("visibilitychange", checkVisibility);
      window.removeEventListener("focus", checkVisibility);
      restore();
      window.clearTimeout(timers.dismiss);
    };
  }, [dismissLater]);

  const ping = useCallback((kind: keyof typeof labels, sender: string) => {
    const visible = isVisible();
    if (!visible || !document.hasFocus()) {
      const badge = unread.current ??= { title: document.title, count: 0 };
      badge.count++;
      document.title = `(${badge.count}) ${labels[kind]} from ${sender} — ${badge.title}`;
    }
    if (kind === "chat" || kind === "dm") {
      sounds.current?.play(kind);
      if (kind === "dm") notify("dm", `DM from ${sender}`);
      return;
    }
    notify(kind, kind === "tap" ? `${sender} tapped you on the shoulder` : `${sender} mentioned you`);
    // Group bursts into one alert without losing any highlighted chat entries.
    if (kind === "mention") {
      const now = performance.now();
      if (now < timing.current.nextMention) return;
      timing.current.nextMention = now + 5000;
    }
    sounds.current?.play(kind);
    setToast(kind === "tap" ? `${sender} tapped your shoulder!` : `${sender} mentioned you in chat`);
    if (visible) {
      dismissLater();
      return;
    }
    // Keep the latest toast for the guest to see when they come back.
    window.clearTimeout(timing.current.dismiss);
    timing.current.dismiss = undefined;
  }, [dismissLater, sounds, notify]);

  const notice = useCallback((text: string) => {
    setToast(text);
    dismissLater();
  }, [dismissLater]);

  return { ping, notice, toast };
}

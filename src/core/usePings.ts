import { useCallback, useEffect, useRef, useState } from "react";
import type { useTavernAudio } from "./useTavernAudio";
import type { Notify } from "./useBrowserNotifications";

export function usePings(sounds: ReturnType<typeof useTavernAudio>, notify: Notify) {
  const [toast, setToast] = useState<string>();
  const unread = useRef(0);
  const title = useRef("");
  const timing = useRef<{ dismiss?: number; nextMention: number }>({ nextMention: 0 });

  const dismissLater = useCallback(() => {
    window.clearTimeout(timing.current.dismiss);
    timing.current.dismiss = window.setTimeout(() => setToast(undefined), 4500);
  }, []);

  useEffect(() => {
    const timers = timing.current;
    function restore() {
      if (!unread.current) return;
      document.title = title.current;
      unread.current = 0;
      dismissLater();
    }
    function checkVisibility() {
      if (!document.hidden && document.visibilityState === "visible") restore();
    }
    document.addEventListener("visibilitychange", checkVisibility);
    window.addEventListener("focus", checkVisibility);
    return () => {
      document.removeEventListener("visibilitychange", checkVisibility);
      window.removeEventListener("focus", checkVisibility);
      if (unread.current) document.title = title.current;
      window.clearTimeout(timers.dismiss);
    };
  }, [dismissLater]);

  const ping = useCallback((kind: "tap" | "mention", sender: string) => {
    notify(kind, kind === "tap" ? `${sender} tapped you on the shoulder` : `${sender} mentioned you`);
    // Group bursts into one alert without losing any highlighted chat entries.
    if (kind === "mention") {
      const now = performance.now();
      if (now < timing.current.nextMention) return;
      timing.current.nextMention = now + 5000;
    }
    sounds.current?.play(kind);
    setToast(kind === "tap" ? `${sender} tapped your shoulder!` : `${sender} mentioned you in chat`);
    if (!document.hidden && document.visibilityState === "visible") {
      dismissLater();
      return;
    }
    // Keep the latest toast for the guest to see when they come back.
    window.clearTimeout(timing.current.dismiss);
    if (!unread.current) title.current = document.title;
    unread.current++;
    const label = kind === "tap" ? "Tap" : "@mention";
    document.title = `(${unread.current}) ${label} from ${sender} — ${title.current}`;
  }, [dismissLater, sounds, notify]);

  const notice = useCallback((text: string) => {
    setToast(text);
    dismissLater();
  }, [dismissLater]);

  return { ping, notice, toast };
}

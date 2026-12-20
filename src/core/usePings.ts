import { useCallback, useEffect, useRef, useState } from "react";
import type { useTavernAudio } from "./useTavernAudio";

export function usePings(sounds: ReturnType<typeof useTavernAudio>) {
  const [toast, setToast] = useState<string>();
  const unread = useRef(0);
  const title = useRef("");
  const timer = useRef<number | undefined>(undefined);

  const dismissLater = useCallback(() => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setToast(undefined), 4500);
  }, []);

  useEffect(() => {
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
      window.clearTimeout(timer.current);
    };
  }, [dismissLater]);

  const ping = useCallback((kind: "tap" | "mention", sender: string) => {
    sounds.current?.play(kind);
    setToast(kind === "tap" ? `${sender} tapped your shoulder!` : `${sender} mentioned you in chat`);
    if (!document.hidden && document.visibilityState === "visible") {
      dismissLater();
      return;
    }
    // Keep the latest toast for the guest to see when they come back.
    window.clearTimeout(timer.current);
    if (!unread.current) title.current = document.title;
    unread.current++;
    const label = kind === "tap" ? "Tap" : "@mention";
    document.title = `(${unread.current}) ${label} from ${sender} — ${title.current}`;
  }, [dismissLater, sounds]);

  return { ping, toast };
}

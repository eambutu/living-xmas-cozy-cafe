"use client";

import { useEffect, useState, type ReactNode } from "react";
import { getTrackById } from "@/content/interactables/record-player/audio";
import {
  RecordPlayerAudio, VinylContext, useTurntable, type ListeningPrefs,
} from "@/content/interactables/record-player/player";
import { useWorldContext } from "./WorldProvider";

const preferenceKey = "cozy-cafe:vinyl:v1";

function readPreferences(): ListeningPrefs {
  try {
    const saved = JSON.parse(localStorage.getItem(preferenceKey) ?? "{}");
    return {
      muted: saved.muted !== false,
      source: saved.source === "music-box" ? "music-box" : "youtube",
      musicBoxTrackId: getTrackById(saved.musicBoxTrackId).id,
      volume: Number.isFinite(saved.volume) ? Math.max(0, Math.min(1, saved.volume)) : 0.25,
    };
  } catch {
    return { muted: true, source: "youtube", musicBoxTrackId: "silent-night", volume: 0.25 };
  }
}

export function VinylPlayer({ children }: { children: ReactNode }) {
  const { roomInteractables, soundMuted } = useWorldContext();
  const enabled = roomInteractables.some(item => item.slug === "record-player");
  const turntable = useTurntable();
  const [prefs, setPrefs] = useState(readPreferences);
  const [unlocked, setUnlocked] = useState(false);

  // Returning listeners still need a gesture in this document.
  useEffect(() => {
    if (unlocked || prefs.muted) return;
    function unlock(event: Event) {
      if (!event.isTrusted || navigator.userActivation?.isActive === false) return;
      if (event instanceof KeyboardEvent && event.key === "Escape") return;
      // A button's click handles the gesture. Don't flip its action between
      // touchend (or Space) and click.
      if (event.type !== "click" && event.target instanceof Element && event.target.closest("button")) return;
      setUnlocked(true);
    }
    window.addEventListener("click", unlock);
    window.addEventListener("keydown", unlock);
    window.addEventListener("touchend", unlock);
    return () => {
      window.removeEventListener("click", unlock);
      window.removeEventListener("keydown", unlock);
      window.removeEventListener("touchend", unlock);
    };
  }, [unlocked, prefs.muted]);

  function updatePrefs(patch: Partial<ListeningPrefs>) {
    const next = { ...prefs, ...patch };
    setPrefs(next);
    if (patch.muted === false) setUnlocked(true);
    try {
      localStorage.setItem(preferenceKey, JSON.stringify(next));
    } catch {
      // Keep the in-memory choice when storage is unavailable.
    }
  }

  const listening = enabled && unlocked && !prefs.muted && !soundMuted;
  return (
    <VinylContext.Provider value={{ ...turntable, ...prefs, enabled, listening, soundMuted, updatePrefs }}>
      {enabled && <RecordPlayerAudio />}
      {children}
    </VinylContext.Provider>
  );
}

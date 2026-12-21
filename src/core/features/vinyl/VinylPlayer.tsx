"use client";

import { useEffect, useState, type ReactNode } from "react";
import { getTrackById } from "@/sdk/vinyl/audio";
import { discoSong } from "@/sdk/vinyl/disco";
import {
  VinylContext, useTurntable, type ListeningPrefs, type YouTubeStop,
} from "@/sdk/vinyl/player";
import { useWorldContext } from "../../WorldProvider";

const preferenceKey = "cozy-cafe:vinyl:v1";
const volumeKey = "cozy-cafe:music-volume";

function readMusicVolume(): number {
  try {
    const stored = localStorage.getItem(volumeKey);
    // Older listeners saved their music-box level alongside their source.
    const volume = stored?.trim()
      ? Number(stored)
      : JSON.parse(localStorage.getItem(preferenceKey) ?? "{}").volume;
    if (Number.isFinite(volume)) return Math.max(0, Math.min(1, volume));
  } catch {
    // Storage may be unavailable or contain malformed preferences.
  }
  return 0.7;
}

function readPreferences(): ListeningPrefs {
  try {
    const saved = JSON.parse(localStorage.getItem(preferenceKey) ?? "{}");
    return {
      muted: saved.muted !== false,
      source: saved.source === "music-box" ? "music-box" : "youtube",
      musicBoxTrackId: getTrackById(saved.musicBoxTrackId).id,
    };
  } catch {
    return { muted: true, source: "youtube", musicBoxTrackId: "silent-night" };
  }
}

export function VinylPlayer({ children }: { children: ReactNode }) {
  const { roomInteractables, roomState, soundMuted, serverNow } = useWorldContext();
  const disco = roomInteractables.some(item => item.slug === "arcade-disco")
    ? discoSong(roomState["arcade-disco"]?.song, serverNow()) : null;
  const enabled = !!disco || roomInteractables.some(item => item.slug === "record-player");
  const turntable = useTurntable();
  const [discoMuted, setDiscoMuted] = useState(true);
  const [discoVolume, setDiscoVolume] = useState(0.7);
  const [prefs, setPrefs] = useState(readPreferences);
  const [musicVolume, setMusicVolume] = useState(readMusicVolume);
  const [unlocked, setUnlocked] = useState(false);
  const [stopped, setStopped] = useState<"dismissed" | { id: string; videoId: string } | null>(null);
  const { id, videoId } = turntable.currentTrack;
  const youtubeStop = stopped && (stopped === "dismissed" ? "dismissed" : "failed");

  function stopYouTube(reason: YouTubeStop) {
    setStopped(reason === "failed" ? { id, videoId } : "dismissed");
  }

  // An error belongs to one record; a guest's dismissal survives a skip.
  useEffect(() => {
    if (!stopped || stopped === "dismissed") return;
    if (stopped.id === id && stopped.videoId === videoId) return;
    // A room skip shouldn't start the local music box.
    setStopped(prefs.source === "youtube" ? null : "dismissed");
  }, [id, videoId, prefs.source, stopped]);

  // A new visit starts silently, even before the room sends its song.
  const inDisco = !!disco;
  useEffect(() => {
    if (!inDisco) setDiscoMuted(true);
  }, [inDisco]);

  useEffect(() => {
    try {
      localStorage.setItem(volumeKey, String(musicVolume));
    } catch {
      // Keep the in-memory choice when storage is unavailable.
    }
  }, [musicVolume]);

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
    if (disco) {
      if (patch.muted !== undefined) setDiscoMuted(patch.muted);
      return;
    }
    const next = { ...prefs, ...patch };
    setPrefs(next);
    if (patch.muted !== undefined) setStopped(null);
    if (patch.muted === false) setUnlocked(true);
    try {
      localStorage.setItem(preferenceKey, JSON.stringify(next));
    } catch {
      // Keep the in-memory choice when storage is unavailable.
    }
  }

  const listening = enabled && !soundMuted && (disco ? !discoMuted : unlocked && !prefs.muted && !youtubeStop);
  const playback = disco ? { ...turntable.playback, isPlaying: true } : turntable.playback;
  const volumeLevel = disco ? discoVolume : musicVolume;

  function changeMusicVolume(volume: number) {
    if (disco) setDiscoVolume(volume);
    else setMusicVolume(volume);
    if (!disco && !youtubeStop && volume > volumeLevel && enabled && playback.isPlaying && !soundMuted && !listening) {
      updatePrefs({ muted: false });
    }
  }

  return (
    <VinylContext.Provider value={{
      ...turntable, ...prefs, playback, disco, enabled, listening, soundMuted, updatePrefs,
      musicVolume: volumeLevel, changeMusicVolume, youtubeStop, stopYouTube,
      ...(disco && { source: "music-box", musicBoxTrackId: disco.track.id, muted: discoMuted }),
    }}>
      {children}
    </VinylContext.Provider>
  );
}

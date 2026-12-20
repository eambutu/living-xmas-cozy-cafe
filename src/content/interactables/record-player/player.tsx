"use client";

import { createContext, useCallback, useContext, useLayoutEffect, useRef, useState } from "react";
import { useRoomLiveState } from "@sdk";
import { CozyVinylAudioEngine, getTrackById, type TrackId } from "./audio";
import {
  INITIAL_PLAYBACK_STATE,
  INITIAL_QUEUE_TRACKS,
  buildYouTubeEmbedUrl,
  resolveCurrentTrack,
  sanitizePlaybackState,
  sanitizeQueueTracks,
} from "./playlist";

export interface ListeningPrefs {
  muted: boolean;
  source: "youtube" | "music-box";
  musicBoxTrackId: TrackId;
  volume: number;
}

export function useTurntable() {
  const [rawTracks, setRoomTracks] = useRoomLiveState("record-player", "queue", INITIAL_QUEUE_TRACKS);
  const [rawPlayback, setRoomPlayback] = useRoomLiveState("record-player", "playback", INITIAL_PLAYBACK_STATE);
  const tracks = sanitizeQueueTracks(rawTracks);
  const playback = sanitizePlaybackState(rawPlayback, tracks);
  const { track: currentTrack, index: currentIndex } = resolveCurrentTrack(tracks, playback.currentTrackId);

  // Moving the same connected node preserves the iframe browsing context.
  // Older browsers keep the audio in the room host while the sheet is open.
  const video = useRef<HTMLDivElement>(null);
  const dockVideo = useCallback((slot: HTMLDivElement | null) => {
    const player = video.current;
    const host = player?.parentElement;
    if (!slot || !player || !host || !canMovePlayer(slot) || !canMovePlayer(host)) return;
    slot.moveBefore(player, null);
    return () => {
      if (host.isConnected) host.moveBefore(player, null);
    };
  }, []);

  return { tracks, playback, currentTrack, currentIndex, setRoomTracks, setRoomPlayback, video, dockVideo };
}

function canMovePlayer(element: HTMLElement): element is HTMLElement & {
  moveBefore(node: Node, before: Node | null): void;
} {
  return typeof (element as { moveBefore?: unknown }).moveBefore === "function";
}

interface VinylState extends ReturnType<typeof useTurntable>, ListeningPrefs {
  enabled: boolean;
  listening: boolean;
  soundMuted: boolean;
  updatePrefs: (patch: Partial<ListeningPrefs>) => void;
}

export const VinylContext = createContext<VinylState | null>(null);

export function useVinyl() {
  const state = useContext(VinylContext);
  if (!state) throw new Error("Missing vinyl player");
  const activeMusicBoxTrack = getTrackById(state.musicBoxTrackId);
  const record = state.source === "music-box" ? activeMusicBoxTrack : state.currentTrack;
  return { ...state, activeMusicBoxTrack, record };
}

export function RecordPlayerAudio() {
  const { listening, source, playback, activeMusicBoxTrack, volume, currentTrack, video } = useVinyl();
  const playing = listening && playback.isPlaying;
  const musicBox = playing && source === "music-box";
  const [engine] = useState(() => new CozyVinylAudioEngine());

  useLayoutEffect(() => {
    if (musicBox) engine.start(activeMusicBoxTrack, volume);
    else engine.dispose();
  }, [engine, musicBox, activeMusicBoxTrack, volume]);

  useLayoutEffect(() => () => engine.dispose(), [engine]);

  const url = playing && source === "youtube" ? buildYouTubeEmbedUrl(currentTrack.videoId, true) : null;
  return (
    <div hidden>
      <div ref={video}>
        {url && (
          <iframe
            src={url}
            title={currentTrack.title}
            className="mt-3 aspect-video w-full bg-black"
            allow="autoplay; encrypted-media; picture-in-picture"
            referrerPolicy="strict-origin-when-cross-origin"
            allowFullScreen
          />
        )}
      </div>
    </div>
  );
}

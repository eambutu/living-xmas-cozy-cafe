"use client";

import { createContext, useCallback, useContext, useLayoutEffect, useRef, useState } from "react";
import { useRoomLiveState } from "../useRoomLiveState";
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
  // On older browsers we can open the host itself for manual playback.
  const videoHost = useRef<HTMLDialogElement>(null);
  const video = useRef<HTMLDivElement>(null);
  const dockVideo = useCallback((slot: HTMLDivElement | null) => {
    const player = video.current;
    const host = videoHost.current;
    if (!slot || !player || !host) return;
    if (!canMovePlayer(slot) || !canMovePlayer(host)) return () => host.close();
    slot.moveBefore(player, null);
    return () => {
      if (host.isConnected) host.moveBefore(player, null);
    };
  }, []);

  return { tracks, playback, currentTrack, currentIndex, setRoomTracks, setRoomPlayback, video, videoHost, dockVideo };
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

export function YouTubeControls() {
  const { dockVideo, videoHost } = useVinyl();
  return (
    <div ref={dockVideo}>
      {!canMovePlayer(document.documentElement) && (
        <button type="button" className="menu-key mt-2" onClick={() => videoHost.current?.showModal()}>
          Show YouTube controls
        </button>
      )}
    </div>
  );
}

export function RecordPlayerAudio() {
  const { listening, source, playback, activeMusicBoxTrack, volume, currentTrack, video, videoHost } = useVinyl();
  const playing = listening && playback.isPlaying;
  const musicBox = listening && source === "music-box";
  const [engine] = useState(() => new CozyVinylAudioEngine());

  useLayoutEffect(() => {
    if (!musicBox) engine.dispose();
    else if (playing) engine.start(activeMusicBoxTrack, volume);
    else engine.stop(); // Keep the unlocked context for a remote Spin.
  }, [engine, musicBox, playing, activeMusicBoxTrack, volume]);

  useLayoutEffect(() => () => engine.dispose(), [engine]);

  const url = playing && source === "youtube" ? buildYouTubeEmbedUrl(currentTrack.videoId, true) : null;
  return (
    <dialog
      ref={videoHost}
      aria-label="YouTube controls"
      className="m-auto w-[min(90vw,32rem)] rounded-lg bg-[#fff6e4] p-3 backdrop:bg-black/40"
      onKeyDown={event => event.stopPropagation()}
    >
      <button
        type="button"
        className="cursor-pointer rounded-full bg-[#325545] px-4 py-2 text-sm text-[#fff4d9]"
        onClick={() => videoHost.current?.close()}
      >
        Close
      </button>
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
    </dialog>
  );
}

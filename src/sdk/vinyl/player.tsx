"use client";

import { createContext, useCallback, useContext, useLayoutEffect, useRef, useState } from "react";
import { useRoomLiveState } from "../useRoomLiveState";
import { useWorldContext } from "@/core/WorldContext";
import { MenuAction } from "../Menu";
import { audioBeat, type DiscoSong } from "./disco";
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
}

export function useTurntable() {
  const [rawTracks, setRoomTracks] = useRoomLiveState("record-player", "queue", INITIAL_QUEUE_TRACKS);
  const [rawPlayback, setRoomPlayback] = useRoomLiveState("record-player", "playback", INITIAL_PLAYBACK_STATE);
  const tracks = sanitizeQueueTracks(rawTracks);
  const playback = sanitizePlaybackState(rawPlayback, tracks);
  const { track: currentTrack, index: currentIndex } = resolveCurrentTrack(tracks, playback.currentTrackId);

  return { tracks, playback, currentTrack, currentIndex, setRoomTracks, setRoomPlayback };
}

interface VinylState extends ReturnType<typeof useTurntable>, ListeningPrefs {
  disco: DiscoSong | null;
  enabled: boolean;
  listening: boolean;
  soundMuted: boolean;
  musicVolume: number;
  changeMusicVolume: (volume: number) => void;
  updatePrefs: (patch: Partial<ListeningPrefs>) => void;
}

export const VinylContext = createContext<VinylState | null>(null);

export function useDiscoSong() {
  return useContext(VinylContext)?.disco ?? null;
}

export function DiscoListeningControls() {
  const { disco, listening, soundMuted, updatePrefs } = useVinyl();
  if (!disco) return null;
  return (
    <>
      <div className="menu-row">
        <span className="menu-note flex-1">
          {soundMuted ? "Turn on Cafe sound in Your character to listen." : "Only changes what you hear."}
        </span>
        <MenuAction disabled={soundMuted} onClick={() => updatePrefs({ muted: listening })}>
          {listening ? "Mute" : "Listen"}
        </MenuAction>
      </div>
      <MusicVolumeSlider />
    </>
  );
}

export function useVinyl() {
  const state = useContext(VinylContext);
  if (!state) throw new Error("Missing vinyl player");
  const activeMusicBoxTrack = getTrackById(state.musicBoxTrackId);
  const record = state.source === "music-box" ? activeMusicBoxTrack : state.currentTrack;
  return { ...state, activeMusicBoxTrack, record };
}

export function MusicVolumeSlider() {
  const { musicVolume, changeMusicVolume } = useVinyl();
  const percent = Math.round(musicVolume * 100);
  return (
    <label className="menu-row music-volume">
      Music volume
      <input
        type="range"
        aria-label="Music volume"
        aria-valuetext={`${percent}%`}
        min={0}
        max={100}
        value={percent}
        onChange={event => changeMusicVolume(event.currentTarget.valueAsNumber / 100)}
        style={{ backgroundSize: `${percent}% 6px, 100% 6px` }}
      />
      <span className="w-10 text-right font-mono text-[13px] font-semibold text-[var(--pine)]">{percent}%</span>
    </label>
  );
}

function YouTubeFrame({ url, title }: { url: string; title: string }) {
  const { musicVolume, changeMusicVolume } = useVinyl();
  const percent = Math.round(musicVolume * 100);
  const frame = useRef<HTMLIFrameElement>(null);
  const playerLevel = useRef<number | null>(null);
  const [ready, setReady] = useState(false);
  const origin = new URL(url).origin;

  const send = useCallback((message: object) => {
    frame.current?.contentWindow?.postMessage(JSON.stringify({
      ...message, id: 1, channel: "widget",
    }), origin);
  }, [origin]);

  useLayoutEffect(() => {
    function onMessage(event: MessageEvent) {
      if (event.origin !== origin || event.source !== frame.current?.contentWindow) return;
      try {
        const data = typeof event.data === "string" ? JSON.parse(event.data) : event.data;
        if (data?.event === "onReady" || data?.event === "initialDelivery") setReady(true);
        // Accept changes from the focused YouTube controls, never a stale
        // report while a cafe slider is moving.
        if (!ready || data?.event !== "infoDelivery" || document.activeElement !== frame.current) return;
        const level = data.info?.volume;
        if (!Number.isInteger(level) || level < 0 || level > 100 || level === percent) return;
        playerLevel.current = level;
        changeMusicVolume(level / 100);
      } catch {
        // Ignore non-API messages from the embed.
      }
    }
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [changeMusicVolume, origin, percent, ready]);

  useLayoutEffect(() => {
    if (ready) return;
    // Allow for delayed widget initialization, but stop polling a blocked embed.
    let attempts = 0;
    const timer = window.setInterval(() => {
      send({ event: "listening" });
      if (++attempts === 30) window.clearInterval(timer);
    }, 500);
    return () => window.clearInterval(timer);
  }, [ready, send]);

  useLayoutEffect(() => {
    // Echoing a native drag back to YouTube can move its thumb backwards.
    if (!ready || playerLevel.current === percent) return;
    const previous = playerLevel.current ?? 0;
    playerLevel.current = percent;
    send({ event: "command", func: "setVolume", args: [percent] });
    if (percent === 0) send({ event: "command", func: "mute", args: [] });
    else if (percent > previous) send({ event: "command", func: "unMute", args: [] });
  }, [ready, send, percent]);

  // Start muted until the iframe accepts our personal volume setting.
  const src = `${url}&enablejsapi=1&mute=1&origin=${encodeURIComponent(window.location.origin)}`;
  return (
    <iframe
      ref={frame}
      src={src}
      onLoad={() => send({ event: "listening" })}
      title={title}
      className="pointer-events-auto h-[200px] w-[min(100%,356px)] min-w-[200px] shrink-0 self-center bg-black shadow-lg lg:w-[min(26vw,356px)] [@media(min-width:480px)_and_(max-height:500px)]:w-[25vw]"
      allow="autoplay; encrypted-media; picture-in-picture"
      referrerPolicy="strict-origin-when-cross-origin"
      allowFullScreen
    />
  );
}

export function RecordPlayerAudio() {
  const { listening, source, playback, activeMusicBoxTrack, musicVolume, currentTrack, disco } = useVinyl();
  const { serverNow } = useWorldContext();
  const startedAt = disco?.startedAt;
  const playing = listening && playback.isPlaying;
  const musicBox = listening && source === "music-box";
  const [engine] = useState(() => new CozyVinylAudioEngine());

  useLayoutEffect(() => engine.setVolume(musicVolume), [engine, musicVolume]);

  useLayoutEffect(() => {
    if (!musicBox) engine.dispose();
    else if (playing) engine.start(activeMusicBoxTrack, startedAt === undefined ? undefined :
      () => audioBeat({ track: activeMusicBoxTrack, startedAt }, serverNow()) % activeMusicBoxTrack.loopBeats);
    else engine.stop(); // Keep the unlocked context for a remote Spin.
  }, [engine, musicBox, playing, activeMusicBoxTrack, startedAt, serverNow]);

  useLayoutEffect(() => () => engine.dispose(), [engine]);

  const url = playing && source === "youtube" ? buildYouTubeEmbedUrl(currentTrack.videoId, true) : null;
  return url ? <YouTubeFrame key={url} url={url} title={currentTrack.title} /> : null;
}

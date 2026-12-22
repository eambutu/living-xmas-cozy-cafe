"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useRoomLiveState } from "../useRoomLiveState";
import { useWorldContext } from "@/core/WorldContext";
import { MenuAction } from "../Menu";
import { audioBeat, type DiscoSong } from "./disco";
import { CozyVinylAudioEngine, getTrackById, type TrackId } from "./audio";
import {
  INITIAL_PLAYBACK_STATE,
  INITIAL_QUEUE_TRACKS,
  resolveCurrentTrack,
  resolveSyncedPlayback,
  resolveTrackAudioUrl,
  sanitizePlaybackState,
  sanitizeQueueTracks,
  type QueueTrack,
} from "./playlist";

const SYNC_DRIFT_TOLERANCE_SEC = 1.5;
const RETRY_DELAY_MS = 600;
const MAX_TRACK_RETRIES = 1;

export interface ListeningPrefs {
  muted: boolean;
  source: "ambient" | "music-box";
  musicBoxTrackId: TrackId;
}

export type AmbientAudioStatus =
  | "idle"
  | "playing"
  | "retrying"
  | "unavailable"
  | "awaiting-gesture";

export function useTurntable() {
  const [rawTracks, setRoomTracks] = useRoomLiveState(
    "record-player",
    "queue",
    INITIAL_QUEUE_TRACKS,
  );
  const [rawPlayback, setRoomPlayback] = useRoomLiveState(
    "record-player",
    "playback",
    INITIAL_PLAYBACK_STATE,
  );
  const tracks = sanitizeQueueTracks(rawTracks);
  const playback = sanitizePlaybackState(rawPlayback, tracks);
  const { track: currentTrack, index: currentIndex } = resolveCurrentTrack(
    tracks,
    playback.currentTrackId,
  );

  return {
    tracks,
    playback,
    currentTrack,
    currentIndex,
    setRoomTracks,
    setRoomPlayback,
  };
}

interface VinylState extends ReturnType<typeof useTurntable>, ListeningPrefs {
  disco: DiscoSong | null;
  syncedTrack: QueueTrack;
  syncedIndex: number;
  audioStatus: AmbientAudioStatus;
  setAudioStatus: (status: AmbientAudioStatus) => void;
  activeAmbientTrack: QueueTrack;
  setActiveAmbientTrackId: (trackId: string | null) => void;
  retryToken: number;
  retryAudio: () => void;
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
          {soundMuted
            ? "Turn on Cafe sound in Your character to listen."
            : "Only changes what you hear."}
        </span>
        <MenuAction
          disabled={soundMuted}
          onClick={() => updatePrefs({ muted: listening })}
        >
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
  const record =
    state.source === "music-box" ? activeMusicBoxTrack : state.activeAmbientTrack;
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
        onChange={(event) =>
          changeMusicVolume(event.currentTarget.valueAsNumber / 100)
        }
        style={{ backgroundSize: `${percent}% 6px, 100% 6px` }}
      />
      <span className="w-10 text-right font-mono text-[13px] font-semibold text-[var(--pine)]">
        {percent}%
      </span>
    </label>
  );
}

function isCrossOriginUrl(url: string): boolean {
  if (typeof window === "undefined") return false;
  try {
    return new URL(url, window.location.origin).origin !== window.location.origin;
  } catch {
    return false;
  }
}

function NativeAmbientAudio() {
  const {
    listening,
    source,
    playback,
    tracks,
    syncedTrack,
    musicVolume,
    audioStatus,
    setAudioStatus,
    setActiveAmbientTrackId,
    retryToken,
  } = useVinyl();
  const { serverNow, connected } = useWorldContext();
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const loadedTrackIdRef = useRef<string | null>(null);
  const loadedAttemptKeyRef = useRef<string | null>(null);
  const failedIdsRef = useRef<Set<string>>(new Set());
  const retryCountsRef = useRef<Map<string, number>>(new Map());
  const handledFailureRef = useRef<string | null>(null);
  const pendingSeekRef = useRef<boolean>(false);
  const retryTimerRef = useRef<number | null>(null);
  const wasConnectedRef = useRef(connected);
  const audioStatusRef = useRef(audioStatus);
  audioStatusRef.current = audioStatus;
  const [overrideTrackId, setOverrideTrackId] = useState<string | null>(null);
  const [attemptNonce, setAttemptNonce] = useState(0);

  const shouldPlay =
    listening &&
    playback.isPlaying &&
    source === "ambient" &&
    audioStatus !== "unavailable";

  // Clear local failure/skip state whenever the room playback changes or the user retries.
  useEffect(() => {
    failedIdsRef.current.clear();
    retryCountsRef.current.clear();
    handledFailureRef.current = null;
    pendingSeekRef.current = true;
    setOverrideTrackId(null);
    setActiveAmbientTrackId(null);
    if (retryTimerRef.current !== null) {
      window.clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
  }, [
    playback.currentTrackId,
    playback.startedAt,
    playback.isPlaying,
    retryToken,
    setActiveAmbientTrackId,
  ]);

  const effectiveTrack =
    (overrideTrackId && tracks.find((t) => t.id === overrideTrackId)) ||
    syncedTrack;

  useEffect(() => {
    setActiveAmbientTrackId(overrideTrackId);
  }, [overrideTrackId, setActiveAmbientTrackId]);

  // Rejoin the shared playlist whenever it advances to a track that has not failed locally.
  useEffect(() => {
    if (overrideTrackId && !failedIdsRef.current.has(syncedTrack.id)) {
      setOverrideTrackId(null);
    }
  }, [syncedTrack.id, overrideTrackId]);

  const isLocalFallback = Boolean(
    overrideTrackId && overrideTrackId !== syncedTrack.id,
  );

  const expectedPositionSec = useCallback(() => {
    if (isLocalFallback) {
      return 0;
    }
    return resolveSyncedPlayback(tracks, playback, serverNow()).positionSec;
  }, [isLocalFallback, tracks, playback, serverNow]);

  const seekIfDrifted = useCallback(
    (audio: HTMLAudioElement, force = false) => {
      if (isLocalFallback && !force) {
        pendingSeekRef.current = false;
        return;
      }
      if (audio.readyState < 1) {
        if (force) pendingSeekRef.current = true;
        return;
      }
      const target = expectedPositionSec();
      const duration =
        Number.isFinite(audio.duration) && audio.duration > 0
          ? audio.duration
          : effectiveTrack.durationSec;
      const clamped = Math.min(Math.max(0, target), Math.max(0, duration - 0.05));
      if (
        force ||
        pendingSeekRef.current ||
        Math.abs(audio.currentTime - clamped) > SYNC_DRIFT_TOLERANCE_SEC
      ) {
        try {
          audio.currentTime = clamped;
          if (Math.abs(audio.currentTime - clamped) <= SYNC_DRIFT_TOLERANCE_SEC) {
            pendingSeekRef.current = false;
          }
        } catch {
          pendingSeekRef.current = true;
        }
      } else {
        pendingSeekRef.current = false;
      }
    },
    [isLocalFallback, expectedPositionSec, effectiveTrack.durationSec],
  );

  const handleTrackFailure = useCallback(
    (failedTrackId: string, failureKey: string) => {
      if (!shouldPlay) return;
      // Both <audio onError> and audio.play() rejection can fire for the same failed load.
      if (handledFailureRef.current === failureKey) return;
      handledFailureRef.current = failureKey;

      const retries = retryCountsRef.current.get(failedTrackId) ?? 0;
      if (retries < MAX_TRACK_RETRIES) {
        retryCountsRef.current.set(failedTrackId, retries + 1);
        setAudioStatus("retrying");
        if (retryTimerRef.current !== null) {
          window.clearTimeout(retryTimerRef.current);
        }
        retryTimerRef.current = window.setTimeout(() => {
          retryTimerRef.current = null;
          setAttemptNonce((n) => n + 1);
        }, RETRY_DELAY_MS);
        return;
      }

      failedIdsRef.current.add(failedTrackId);
      const currentIdx = Math.max(
        0,
        tracks.findIndex((t) => t.id === failedTrackId),
      );
      let nextPlayable: QueueTrack | null = null;
      for (let step = 1; step < tracks.length; step++) {
        const candidate = tracks[(currentIdx + step) % tracks.length];
        if (candidate && !failedIdsRef.current.has(candidate.id)) {
          nextPlayable = candidate;
          break;
        }
      }

      if (nextPlayable) {
        setAudioStatus("retrying");
        setOverrideTrackId(nextPlayable.id);
        setAttemptNonce((n) => n + 1);
      } else {
        setAudioStatus("unavailable");
      }
    },
    [shouldPlay, tracks, setAudioStatus],
  );

  const startPlayback = useCallback(
    (
      audio: HTMLAudioElement,
      trackId: string,
      failureKey: string,
      forceSeek = false,
    ) => {
      seekIfDrifted(audio, forceSeek);
      const playPromise = audio.play();
      if (playPromise && typeof playPromise.then === "function") {
        playPromise
          .then(() => {
            setAudioStatus("playing");
            seekIfDrifted(audio);
          })
          .catch((err: unknown) => {
            const name =
              err && typeof err === "object" && "name" in err
                ? String((err as { name: unknown }).name)
                : "";
            if (name === "AbortError") return;
            if (name === "NotAllowedError") {
              setAudioStatus("awaiting-gesture");
              return;
            }
            handleTrackFailure(trackId, failureKey);
          });
      } else {
        setAudioStatus("playing");
      }
    },
    [seekIfDrifted, setAudioStatus, handleTrackFailure],
  );

  // Sync guest-specific volume to the single native audio element.
  // Setting muted at 0% also silences playback on iOS Safari where audio.volume is read-only.
  useLayoutEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    const clamped = Math.max(0, Math.min(1, musicVolume));
    audio.volume = clamped;
    audio.muted = clamped === 0;
  }, [musicVolume]);

  // Load, seek, and play/pause the native audio element when state changes.
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    if (!shouldPlay) {
      audio.pause();
      if (retryTimerRef.current !== null) {
        window.clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
      if (audioStatusRef.current !== "unavailable") {
        setAudioStatus("idle");
      }
      return;
    }

    const baseUrl = resolveTrackAudioUrl(effectiveTrack);
    const attemptKey = `${retryToken}:${attemptNonce}`;
    const failureKey = `${effectiveTrack.id}:${attemptKey}`;
    if (!baseUrl) {
      handleTrackFailure(effectiveTrack.id, failureKey);
      return;
    }
    const retryCount = retryCountsRef.current.get(effectiveTrack.id) ?? 0;
    const src =
      retryCount > 0 ? `${baseUrl}?retry=${retryCount}-${attemptNonce}` : baseUrl;

    const changed =
      loadedTrackIdRef.current !== effectiveTrack.id ||
      loadedAttemptKeyRef.current !== attemptKey;
    if (changed) {
      pendingSeekRef.current = true;
      loadedTrackIdRef.current = effectiveTrack.id;
      loadedAttemptKeyRef.current = attemptKey;
      audio.crossOrigin = isCrossOriginUrl(src) ? "anonymous" : null;
      audio.dataset.trackSrc = src;
      audio.dataset.failureKey = failureKey;
      audio.src = src;
      audio.load();
    } else {
      audio.dataset.failureKey = failureKey;
    }

    startPlayback(audio, effectiveTrack.id, failureKey, changed);
  }, [
    shouldPlay,
    effectiveTrack,
    attemptNonce,
    retryToken,
    playback.startedAt,
    setAudioStatus,
    handleTrackFailure,
    startPlayback,
  ]);

  // Resync after a WebSocket reconnect or tab returning to the foreground.
  useEffect(() => {
    const reconnected = connected && !wasConnectedRef.current;
    wasConnectedRef.current = connected;
    const audio = audioRef.current;
    if (reconnected && shouldPlay && audio) {
      const synced = resolveSyncedPlayback(tracks, playback, serverNow());
      if (
        synced.track.id !== effectiveTrack.id &&
        !failedIdsRef.current.has(synced.track.id)
      ) {
        setOverrideTrackId(null);
      } else {
        seekIfDrifted(audio, true);
      }
    }
  }, [
    connected,
    shouldPlay,
    tracks,
    playback,
    serverNow,
    effectiveTrack.id,
    seekIfDrifted,
  ]);

  useEffect(() => {
    if (!shouldPlay) return;
    function onVisibilityChange() {
      const audio = audioRef.current;
      if (document.visibilityState === "visible" && audio) {
        seekIfDrifted(audio);
      }
    }
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () =>
      document.removeEventListener("visibilitychange", onVisibilityChange);
  }, [shouldPlay, seekIfDrifted]);

  // If browser autoplay policy blocked play(), resume on the next trusted user gesture.
  useEffect(() => {
    if (audioStatus !== "awaiting-gesture" || !shouldPlay) return;
    function onGesture(event: Event) {
      if (!event.isTrusted) return;
      const audio = audioRef.current;
      if (audio) {
        const key =
          audio.dataset.failureKey ??
          `${effectiveTrack.id}:${retryToken}:${attemptNonce}`;
        startPlayback(audio, effectiveTrack.id, key);
      }
    }
    window.addEventListener("click", onGesture);
    window.addEventListener("keydown", onGesture);
    window.addEventListener("touchend", onGesture);
    return () => {
      window.removeEventListener("click", onGesture);
      window.removeEventListener("keydown", onGesture);
      window.removeEventListener("touchend", onGesture);
    };
  }, [
    audioStatus,
    shouldPlay,
    effectiveTrack.id,
    retryToken,
    attemptNonce,
    startPlayback,
  ]);

  // Cleanup retry timer and pause audio on unmount.
  useEffect(() => {
    const audio = audioRef.current;
    return () => {
      if (retryTimerRef.current !== null) {
        window.clearTimeout(retryTimerRef.current);
      }
      audio?.pause();
    };
  }, []);

  const handleMediaReady = () => {
    const audio = audioRef.current;
    if (!audio || !shouldPlay) return;
    seekIfDrifted(audio, pendingSeekRef.current);
  };

  const handleTimeUpdate = () => {
    const audio = audioRef.current;
    if (!audio || !shouldPlay || !pendingSeekRef.current) return;
    seekIfDrifted(audio, true);
  };

  const handleEnded = () => {
    const audio = audioRef.current;
    if (!audio || !shouldPlay) return;
    const key =
      audio.dataset.failureKey ??
      `${effectiveTrack.id}:${retryToken}:${attemptNonce}`;
    const syncedNow = resolveSyncedPlayback(tracks, playback, serverNow());
    if (overrideTrackId && !failedIdsRef.current.has(syncedNow.track.id)) {
      setOverrideTrackId(null);
      if (syncedNow.track.id === effectiveTrack.id) {
        seekIfDrifted(audio, true);
        startPlayback(audio, effectiveTrack.id, key, true);
      }
      return;
    }
    if (tracks.length <= 1) {
      audio.currentTime = 0;
      startPlayback(audio, effectiveTrack.id, key, false);
      return;
    }
    const currentIdx = Math.max(
      0,
      tracks.findIndex((t) => t.id === effectiveTrack.id),
    );
    const nextTrack = tracks[(currentIdx + 1) % tracks.length];
    if (nextTrack && nextTrack.id !== syncedTrack.id) {
      setOverrideTrackId(nextTrack.id);
    } else {
      setOverrideTrackId(null);
      audio.currentTime = 0;
      startPlayback(audio, effectiveTrack.id, key, false);
    }
  };

  const handleError = () => {
    const audio = audioRef.current;
    if (!shouldPlay || !audio) return;
    const key =
      audio.dataset.failureKey ??
      `${effectiveTrack.id}:${retryToken}:${attemptNonce}`;
    handleTrackFailure(effectiveTrack.id, key);
  };

  return (
    <audio
      ref={audioRef}
      data-ambient-audio
      data-track-id={effectiveTrack.id}
      preload="auto"
      onLoadedMetadata={handleMediaReady}
      onLoadedData={handleMediaReady}
      onCanPlay={handleMediaReady}
      onPlaying={handleMediaReady}
      onTimeUpdate={handleTimeUpdate}
      onEnded={handleEnded}
      onError={handleError}
    />
  );
}

export function RecordPlayerAudio() {
  const {
    listening,
    source,
    playback,
    activeMusicBoxTrack,
    musicVolume,
    disco,
  } = useVinyl();
  const { serverNow } = useWorldContext();
  const startedAt = disco?.startedAt;
  const playing = listening && playback.isPlaying;
  const musicBox = listening && source === "music-box";
  const [engine] = useState(() => new CozyVinylAudioEngine());

  useLayoutEffect(() => engine.setVolume(musicVolume), [engine, musicVolume]);

  useLayoutEffect(() => {
    if (!musicBox) engine.dispose();
    else if (playing)
      engine.start(
        activeMusicBoxTrack,
        startedAt === undefined
          ? undefined
          : () =>
              audioBeat({ track: activeMusicBoxTrack, startedAt }, serverNow()) %
              activeMusicBoxTrack.loopBeats,
      );
    else engine.stop(); // Keep the unlocked context for a remote Spin.
  }, [engine, musicBox, playing, activeMusicBoxTrack, startedAt, serverNow]);

  useLayoutEffect(() => () => engine.dispose(), [engine]);

  return source === "ambient" ? <NativeAmbientAudio /> : null;
}

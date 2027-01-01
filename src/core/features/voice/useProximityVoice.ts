"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  ClientMessage,
  PlayerState,
  VoiceIceCandidate,
  VoiceSignalPayload,
} from "../../../../party/protocol";
import { isWithinVoiceRange } from "../../../../party/protocol/voice";
import {
  VOICE_HEARING_RADIUS,
  VOICE_SILENCE_THRESHOLD,
  type VoiceInputMode,
  type VoiceMuteTarget,
  avatarDistance,
  clampVoiceVolume,
  computeVoiceGain,
  isVoiceTargetMuted,
  loadMutedVoiceIds,
  loadVoiceSettings,
  saveMutedVoiceIds,
  saveVoiceSettings,
  toggleMutedVoiceId,
  upgradeLegacyMutedVoiceIds,
} from "./proximityVoice";
import {
  type AudioOutputDevice,
  applyAudioContextSinkId,
  applyAudioElementSinkId,
  computeAudioInputLevel,
  computeRms,
  isOutputDeviceSelectionSupported,
  listAudioOutputDevices,
  loadPreferredOutputDeviceId,
  playSpeakerTestTone,
  sanitizeOutputDeviceId,
  savePreferredOutputDeviceId,
} from "./voiceAudioTest";

export type { VoiceInputMode };

export interface ProximityVoiceState {
  enabled: boolean;
  joining: boolean;
  mode: VoiceInputMode;
  pttActive: boolean;
  micMuted: boolean;
  muteAll: boolean;
  volume: number;
  speaking: boolean;
  error: string | null;
  hearingRadius: number;
  mutedIds: ReadonlySet<string>;
  micTestActive: boolean;
  micTestError: string | null;
  subscribeMicLevel: (listener: (level: number) => void) => () => void;
  outputDevices: AudioOutputDevice[];
  outputDeviceId: string;
  outputSelectionSupported: boolean;
  outputRoutingWarning: string | null;
  testingSpeaker: boolean;
  joinVoice: () => Promise<void>;
  leaveVoice: () => void;
  setMode: (mode: VoiceInputMode) => void;
  setMicMuted: (muted: boolean) => void;
  setMuteAll: (muted: boolean) => void;
  setVolume: (volume: number) => void;
  setPttActive: (active: boolean) => void;
  toggleMutePeer: (target: VoiceMuteTarget) => void;
  isPeerMuted: (target: VoiceMuteTarget) => boolean;
  startMicTest: () => Promise<void>;
  stopMicTest: () => void;
  setOutputDeviceId: (deviceId: string) => void;
  refreshOutputDevices: () => Promise<void>;
  testSpeaker: () => Promise<void>;
}

interface PeerAudio {
  pc: RTCPeerConnection;
  gain?: GainNode;
  source?: MediaStreamAudioSourceNode;
  audioEl?: HTMLAudioElement;
  pendingIce: VoiceIceCandidate[];
  fallbackAudio?: boolean;
  micSender?: RTCRtpSender;
  micPaused?: boolean;
}

const ICE_SERVERS: RTCIceServer[] = [
  { urls: "stun:stun.l.google.com:19302" },
];

const SPEAKING_THRESHOLD = 0.025;
const MAX_PEER_RETRIES = 3;
const MAX_PENDING_OFFERS = 16;

interface UseProximityVoiceOptions {
  roomSlug: string;
  selfId: string;
  selfPlayer: PlayerState;
  players: Record<string, PlayerState>;
  connected: boolean;
  globalSoundMuted: boolean;
  blockedIds?: ReadonlySet<string>;
  isPeerBlocked?: (target: VoiceMuteTarget) => boolean;
  sendMessage: (msg: ClientMessage) => void;
  subscribeSignal: (handler: (from: string, signal: VoiceSignalPayload) => void) => () => void;
}

function enrichVoiceMuteTarget(
  target: VoiceMuteTarget,
  players: Record<string, PlayerState>,
): VoiceMuteTarget {
  if (!target) return target;
  if (typeof target === "string") {
    const peer = players[target];
    return peer ? { visitorId: peer.visitorId, playerId: target, id: peer.id } : target;
  }
  if (target.visitorId?.trim()) return target;
  const lookupId = target.playerId ?? target.id;
  if (!lookupId) return target;
  const peer = players[lookupId];
  return peer?.visitorId ? { ...target, visitorId: peer.visitorId } : target;
}

export function useProximityVoice({
  roomSlug,
  selfId,
  selfPlayer,
  players,
  connected,
  globalSoundMuted,
  blockedIds,
  isPeerBlocked,
  sendMessage,
  subscribeSignal,
}: UseProximityVoiceOptions): ProximityVoiceState {
  const [initialSettings] = useState(() => loadVoiceSettings());
  const [enabled, setEnabled] = useState(false);
  const [joining, setJoining] = useState(false);
  const [mode, setModeState] = useState<VoiceInputMode>(initialSettings.mode);
  const [pttActive, setPttActiveState] = useState(false);
  const [micMuted, setMicMutedState] = useState(initialSettings.micMuted);
  const [muteAll, setMuteAllState] = useState(initialSettings.muteAll);
  const [volume, setVolumeState] = useState(initialSettings.volume);
  const [speaking, setSpeaking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mutedList, setMutedList] = useState<string[]>(() => loadMutedVoiceIds());
  const [reconnectTick, setReconnectTick] = useState(0);

  // Mic test & output speaker state
  const [micTestActive, setMicTestActive] = useState(false);
  const [micTestError, setMicTestError] = useState<string | null>(null);
  const [outputDevices, setOutputDevices] = useState<AudioOutputDevice[]>([]);
  const [outputDeviceId, setOutputDeviceIdState] = useState<string>(() => loadPreferredOutputDeviceId());
  const [outputSelectionSupported, setOutputSelectionSupported] = useState(false);
  const [outputRoutingWarning, setOutputRoutingWarning] = useState<string | null>(null);
  const [testingSpeaker, setTestingSpeaker] = useState(false);

  const playersRef = useRef(players);
  playersRef.current = players;
  const mutedIds = useMemo(() => new Set(mutedList), [mutedList]);
  const mutedIdsRef = useRef(mutedIds);
  mutedIdsRef.current = mutedIds;
  const isPeerBlockedRef = useRef(isPeerBlocked);
  isPeerBlockedRef.current = isPeerBlocked;
  const isPeerSilencedRef = useCallback(
    (peerId: string) => {
      const target = enrichVoiceMuteTarget(peerId, playersRef.current);
      return isVoiceTargetMuted(mutedIdsRef.current, target) || Boolean(isPeerBlockedRef.current?.(target));
    },
    [],
  );

  const selfPlayerRef = useRef(selfPlayer);
  selfPlayerRef.current = selfPlayer;
  const globalMutedRef = useRef(globalSoundMuted);
  globalMutedRef.current = globalSoundMuted;
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const micMutedRef = useRef(micMuted);
  micMutedRef.current = micMuted;
  const muteAllRef = useRef(muteAll);
  muteAllRef.current = muteAll;
  const volumeRef = useRef(volume);
  volumeRef.current = volume;
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  const announcedKeyRef = useRef<string | null>(null);
  const outputDeviceIdRef = useRef(outputDeviceId);
  outputDeviceIdRef.current = outputDeviceId;
  const micTestActiveRef = useRef(micTestActive);
  micTestActiveRef.current = micTestActive;

  const joinSeqRef = useRef(0);
  const micTestSeqRef = useRef(0);
  const outputRoutingSeqRef = useRef(0);
  const mountedRef = useRef(true);
  const peerRetryCountRef = useRef<Map<string, number>>(new Map());
  const peerRetryTimersRef = useRef<Map<string, number>>(new Map());
  const retryOfferPeersRef = useRef<Set<string>>(new Set());
  const wasBlockedPeersRef = useRef<Set<string>>(new Set());
  const inRangePeersRef = useRef<Set<string>>(new Set());
  // Offers that arrive before the sender's presence renders wait here until their range is known.
  const pendingOffersRef = useRef<Map<string, VoiceSignalPayload>>(new Map());
  const replaySignalRef = useRef<((from: string, signal: VoiceSignalPayload) => void) | null>(null);

  const localStreamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const masterGainRef = useRef<GainNode | null>(null);
  const outputStreamDestRef = useRef<MediaStreamAudioDestinationNode | null>(null);
  const outputAudioElRef = useRef<HTMLAudioElement | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const peersRef = useRef<Map<string, PeerAudio>>(new Map());
  const earlyIceRef = useRef<Map<string, VoiceIceCandidate[]>>(new Map());
  const speakingRef = useRef(false);

  // Dedicated refs for mic test so it works before or during voice without leaking tracks.
  const micTestStreamRef = useRef<MediaStream | null>(null);
  const micTestCtxRef = useRef<AudioContext | null>(null);
  const micTestSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const micTestAnalyserRef = useRef<AnalyserNode | null>(null);
  const micTestTimerRef = useRef<number | null>(null);
  const micLevelRef = useRef(0);
  const micLevelListenersRef = useRef<Set<(level: number) => void>>(new Set());
  const speakerTestAbortRef = useRef<AbortController | null>(null);

  const publishMicLevel = useCallback((level: number) => {
    micLevelRef.current = level;
    for (const listener of micLevelListenersRef.current) {
      listener(level);
    }
  }, []);

  const subscribeMicLevel = useCallback((listener: (level: number) => void) => {
    micLevelListenersRef.current.add(listener);
    listener(micLevelRef.current);
    return () => {
      micLevelListenersRef.current.delete(listener);
    };
  }, []);

  const persistSettings = useCallback((patch?: {
    mode?: VoiceInputMode;
    micMuted?: boolean;
    muteAll?: boolean;
    volume?: number;
  }) => {
    const next = {
      mode: patch?.mode ?? modeRef.current,
      micMuted: patch?.micMuted ?? micMutedRef.current,
      muteAll: patch?.muteAll ?? muteAllRef.current,
      volume: patch?.volume ?? volumeRef.current,
    };
    saveVoiceSettings(next);
  }, []);

  const applyOutputRouting = useCallback(async (deviceId: string) => {
    const seq = ++outputRoutingSeqRef.current;
    const isStale = () => outputRoutingSeqRef.current !== seq || !mountedRef.current;
    const cleanId = sanitizeOutputDeviceId(deviceId);
    const ctx = audioCtxRef.current;
    const masterGain = masterGainRef.current;
    let routingFailed = false;
    if (ctx && masterGain) {
      let routedViaCtx = false;
      if (!cleanId) {
        await applyAudioContextSinkId(ctx, "");
        if (isStale() || audioCtxRef.current !== ctx || masterGainRef.current !== masterGain) return;
        routedViaCtx = true;
      } else {
        routedViaCtx = await applyAudioContextSinkId(ctx, cleanId);
        if (isStale() || audioCtxRef.current !== ctx || masterGainRef.current !== masterGain) return;
      }

      if (routedViaCtx) {
        try { masterGain.disconnect(); } catch { /* ignore */ }
        masterGain.connect(ctx.destination);
        if (outputAudioElRef.current) {
          outputAudioElRef.current.pause();
          outputAudioElRef.current.srcObject = null;
          outputAudioElRef.current = null;
        }
        outputStreamDestRef.current = null;
      } else if (typeof document !== "undefined" && typeof ctx.createMediaStreamDestination === "function") {
        if (!outputStreamDestRef.current) {
          outputStreamDestRef.current = ctx.createMediaStreamDestination();
        }
        if (!outputAudioElRef.current) {
          const el = document.createElement("audio");
          el.autoplay = true;
          el.setAttribute("playsinline", "");
          el.srcObject = outputStreamDestRef.current.stream;
          outputAudioElRef.current = el;
        }
        const routedViaEl = await applyAudioElementSinkId(outputAudioElRef.current, cleanId);
        if (isStale() || audioCtxRef.current !== ctx || masterGainRef.current !== masterGain) return;
        if (routedViaEl && outputStreamDestRef.current && outputAudioElRef.current) {
          try { masterGain.disconnect(); } catch { /* ignore */ }
          masterGain.connect(outputStreamDestRef.current);
          void outputAudioElRef.current.play().catch(() => {});
        } else {
          routingFailed = true;
          await applyAudioContextSinkId(ctx, "");
          if (isStale() || audioCtxRef.current !== ctx || masterGainRef.current !== masterGain) return;
          try { masterGain.disconnect(); } catch { /* ignore */ }
          masterGain.connect(ctx.destination);
          if (outputAudioElRef.current) {
            outputAudioElRef.current.pause();
            outputAudioElRef.current.srcObject = null;
            outputAudioElRef.current = null;
          }
          outputStreamDestRef.current = null;
        }
      } else if (cleanId) {
        routingFailed = true;
        await applyAudioContextSinkId(ctx, "");
        if (isStale() || audioCtxRef.current !== ctx || masterGainRef.current !== masterGain) return;
        try { masterGain.disconnect(); } catch { /* ignore */ }
        masterGain.connect(ctx.destination);
      }
    }

    for (const entry of peersRef.current.values()) {
      if (isStale()) return;
      if (entry.fallbackAudio && entry.audioEl) {
        const applied = await applyAudioElementSinkId(entry.audioEl, cleanId);
        if (isStale()) return;
        if (cleanId && !applied) {
          routingFailed = true;
          await applyAudioElementSinkId(entry.audioEl, "");
          if (isStale()) return;
        }
      }
    }

    if (mountedRef.current) {
      setOutputRoutingWarning(
        routingFailed ? "Could not route to selected speaker; using system default." : null,
      );
    }
  }, []);

  const refreshOutputDevices = useCallback(async () => {
    const devices = await listAudioOutputDevices();
    if (!mountedRef.current) return;
    setOutputDevices(devices);
    const currentId = outputDeviceIdRef.current;
    // Before microphone permission, browsers may only expose an unlabeled default placeholder;
    // once labels or concrete output IDs are enumerated, treat missing saved speakers as unplugged.
    const hasEnumeratedOutputs = devices.some(
      (d) => d.hasLabel || (d.deviceId !== "" && d.deviceId !== "default"),
    );
    if (currentId && hasEnumeratedOutputs && !devices.some((d) => d.deviceId === currentId)) {
      outputDeviceIdRef.current = "";
      setOutputDeviceIdState("");
      savePreferredOutputDeviceId("");
      await applyOutputRouting("");
      if (mountedRef.current) {
        setOutputRoutingWarning("Selected speaker was disconnected; switched to system default.");
      }
    }
  }, [applyOutputRouting]);

  useEffect(() => {
    setOutputSelectionSupported(isOutputDeviceSelectionSupported());
    void refreshOutputDevices();
    const mediaDevices = typeof navigator !== "undefined" ? navigator.mediaDevices : undefined;
    if (!mediaDevices?.addEventListener) return;
    const onDeviceChange = () => {
      void refreshOutputDevices();
    };
    mediaDevices.addEventListener("devicechange", onDeviceChange);
    return () => {
      mediaDevices.removeEventListener("devicechange", onDeviceChange);
    };
  }, [refreshOutputDevices]);

  const stopMicTest = useCallback(() => {
    micTestSeqRef.current += 1;
    if (micTestTimerRef.current !== null) {
      window.clearInterval(micTestTimerRef.current);
      micTestTimerRef.current = null;
    }
    try { micTestSourceRef.current?.disconnect(); } catch { /* ignore */ }
    micTestSourceRef.current = null;
    micTestAnalyserRef.current = null;
    if (micTestStreamRef.current) {
      for (const track of micTestStreamRef.current.getTracks()) {
        track.stop();
      }
      micTestStreamRef.current = null;
    }
    if (micTestCtxRef.current) {
      void micTestCtxRef.current.close().catch(() => {});
      micTestCtxRef.current = null;
    }
    micTestActiveRef.current = false;
    setMicTestActive(false);
    publishMicLevel(0);
  }, [publishMicLevel]);

  const ensureAudioContext = useCallback(() => {
    if (!audioCtxRef.current && typeof window !== "undefined") {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (Ctx) {
        const ctx = new Ctx();
        audioCtxRef.current = ctx;
        const master = ctx.createGain();
        master.gain.value = 1;
        masterGainRef.current = master;
        if (outputDeviceIdRef.current) {
          void applyOutputRouting(outputDeviceIdRef.current);
        } else {
          master.connect(ctx.destination);
        }
      }
    }
    if (audioCtxRef.current && audioCtxRef.current.state === "suspended") {
      void audioCtxRef.current.resume().catch(() => {});
    }
    return audioCtxRef.current;
  }, [applyOutputRouting]);

  const resumePlayback = useCallback(() => {
    ensureAudioContext();
    if (outputAudioElRef.current) {
      void outputAudioElRef.current.play().catch(() => {});
    }
    for (const entry of peersRef.current.values()) {
      if (entry.audioEl) {
        void entry.audioEl.play().catch(() => {});
      }
    }
  }, [ensureAudioContext]);

  const setMode = useCallback((nextMode: VoiceInputMode) => {
    const normalized: VoiceInputMode = nextMode === "open" ? "open" : "ptt";
    modeRef.current = normalized;
    setModeState(normalized);
    if (normalized === "open") {
      setPttActiveState(false);
    }
    persistSettings({ mode: normalized });
    resumePlayback();
  }, [persistSettings, resumePlayback]);

  const setMicMuted = useCallback((muted: boolean) => {
    const normalized = Boolean(muted);
    micMutedRef.current = normalized;
    setMicMutedState(normalized);
    persistSettings({ micMuted: normalized });
  }, [persistSettings]);

  const setMuteAll = useCallback((muted: boolean) => {
    const normalized = Boolean(muted);
    muteAllRef.current = normalized;
    setMuteAllState(normalized);
    persistSettings({ muteAll: normalized });
  }, [persistSettings]);

  const setVolume = useCallback((nextVolume: number) => {
    const normalized = clampVoiceVolume(nextVolume);
    volumeRef.current = normalized;
    setVolumeState(normalized);
    persistSettings({ volume: normalized });
  }, [persistSettings]);

  const setPttActive = useCallback((active: boolean) => {
    setPttActiveState(active);
    const stream = localStreamRef.current;
    if (stream && enabledRef.current && modeRef.current === "ptt") {
      const shouldSend = active && !micMutedRef.current && !micTestActiveRef.current;
      for (const track of stream.getAudioTracks()) {
        track.enabled = shouldSend;
      }
    }
    if (active) {
      resumePlayback();
    }
  }, [resumePlayback]);

  const setOutputDeviceId = useCallback((deviceId: string) => {
    const clean = sanitizeOutputDeviceId(deviceId);
    outputDeviceIdRef.current = clean;
    setOutputDeviceIdState(clean);
    savePreferredOutputDeviceId(clean);
    void applyOutputRouting(clean);
  }, [applyOutputRouting]);

  const closePeer = useCallback((peerId: string) => {
    earlyIceRef.current.delete(peerId);
    // A closed peer must re-qualify at VOICE_HEARING_RADIUS before it can be offered again.
    inRangePeersRef.current.delete(peerId);
    const entry = peersRef.current.get(peerId);
    if (!entry) return;
    peersRef.current.delete(peerId);
    entry.pendingIce.length = 0;
    try { entry.source?.disconnect(); } catch { /* ignore */ }
    try { entry.gain?.disconnect(); } catch { /* ignore */ }
    if (entry.audioEl) {
      entry.audioEl.pause();
      entry.audioEl.srcObject = null;
    }
    try { entry.pc.close(); } catch { /* ignore */ }
  }, []);

  const closeAllPeers = useCallback(() => {
    for (const timer of peerRetryTimersRef.current.values()) {
      window.clearTimeout(timer);
    }
    peerRetryTimersRef.current.clear();
    peerRetryCountRef.current.clear();
    retryOfferPeersRef.current.clear();
    wasBlockedPeersRef.current.clear();
    inRangePeersRef.current.clear();
    pendingOffersRef.current.clear();
    earlyIceRef.current.clear();
    for (const peerId of Array.from(peersRef.current.keys())) {
      closePeer(peerId);
    }
  }, [closePeer]);

  const teardownAll = useCallback((notifyServer: boolean) => {
    joinSeqRef.current += 1;
    announcedKeyRef.current = null;
    closeAllPeers();
    if (localStreamRef.current) {
      for (const track of localStreamRef.current.getTracks()) {
        track.stop();
      }
      localStreamRef.current = null;
    }
    analyserRef.current = null;
    if (outputAudioElRef.current) {
      outputAudioElRef.current.pause();
      outputAudioElRef.current.srcObject = null;
      outputAudioElRef.current = null;
    }
    outputStreamDestRef.current = null;
    try { masterGainRef.current?.disconnect(); } catch { /* ignore */ }
    masterGainRef.current = null;
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    speakingRef.current = false;
    enabledRef.current = false;
    setSpeaking(false);
    setPttActiveState(false);
    setEnabled(false);
    setJoining(false);
    if (notifyServer && connected) {
      sendMessage({ type: "voice_state", enabled: false, speaking: false });
    }
  }, [closeAllPeers, connected, sendMessage]);

  const leaveVoice = useCallback(() => {
    setError(null);
    stopMicTest();
    teardownAll(true);
  }, [stopMicTest, teardownAll]);

  // Close peer connections from the previous room while keeping the user's
  // voice opt-in, mic stream, and preferences active across room switches.
  useEffect(() => {
    announcedKeyRef.current = null;
    closeAllPeers();
    speakingRef.current = false;
    setSpeaking(false);
    setPttActiveState(false);
  }, [roomSlug, closeAllPeers]);

  // Clean up room-scoped peers when disconnected so reconnects negotiate cleanly.
  useEffect(() => {
    if (!connected) {
      announcedKeyRef.current = null;
      closeAllPeers();
      speakingRef.current = false;
      setSpeaking(false);
    }
  }, [connected, closeAllPeers]);

  // Release mic and audio resources only on unmount without clearing saved settings.
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      speakerTestAbortRef.current?.abort();
      speakerTestAbortRef.current = null;
      stopMicTest();
      joinSeqRef.current += 1;
      announcedKeyRef.current = null;
      closeAllPeers();
      if (localStreamRef.current) {
        for (const track of localStreamRef.current.getTracks()) {
          track.stop();
        }
        localStreamRef.current = null;
      }
      analyserRef.current = null;
      if (outputAudioElRef.current) {
        outputAudioElRef.current.pause();
        outputAudioElRef.current.srcObject = null;
        outputAudioElRef.current = null;
      }
      outputStreamDestRef.current = null;
      try { masterGainRef.current?.disconnect(); } catch { /* ignore */ }
      masterGainRef.current = null;
      if (audioCtxRef.current) {
        void audioCtxRef.current.close().catch(() => {});
        audioCtxRef.current = null;
      }
    };
  }, [closeAllPeers, stopMicTest]);

  const flushPendingIce = useCallback((entry: PeerAudio) => {
    if (!entry.pc.remoteDescription || entry.pendingIce.length === 0) return;
    const queued = entry.pendingIce.splice(0, entry.pendingIce.length);
    for (const candidate of queued) {
      void entry.pc.addIceCandidate(candidate).catch(() => {});
    }
  }, []);

  const attachRemoteStream = useCallback((peerId: string, entry: PeerAudio, stream: MediaStream) => {
    const peer = playersRef.current[peerId];
    const dist = peer ? avatarDistance(selfPlayerRef.current.position, peer.position) : Infinity;
    const initialGain = computeVoiceGain(
      dist,
      isPeerSilencedRef(peerId),
      globalMutedRef.current,
      muteAllRef.current,
      volumeRef.current,
    );

    // Chrome requires an audio element attached to the WebRTC stream for MediaStreamAudioSourceNode to pull audio.
    if (typeof document !== "undefined") {
      if (!entry.audioEl) {
        const el = document.createElement("audio");
        el.autoplay = true;
        el.setAttribute("playsinline", "");
        el.muted = true;
        entry.audioEl = el;
      }
      if (entry.audioEl.srcObject !== stream) {
        entry.audioEl.srcObject = stream;
      }
      void entry.audioEl.play().catch(() => {});
    }

    const ctx = ensureAudioContext();
    const masterGain = masterGainRef.current;
    if (ctx && masterGain) {
      try {
        try { entry.source?.disconnect(); } catch { /* ignore */ }
        try { entry.gain?.disconnect(); } catch { /* ignore */ }
        const source = ctx.createMediaStreamSource(stream);
        const gain = ctx.createGain();
        gain.gain.value = initialGain;
        source.connect(gain);
        gain.connect(masterGain);
        entry.source = source;
        entry.gain = gain;
        entry.fallbackAudio = false;
        if (entry.audioEl) {
          entry.audioEl.muted = true;
        }
        return;
      } catch {
        // Clear any stale Web Audio nodes before falling back to direct HTMLAudioElement playback.
        try { entry.source?.disconnect(); } catch { /* ignore */ }
        try { entry.gain?.disconnect(); } catch { /* ignore */ }
        entry.source = undefined;
        entry.gain = undefined;
      }
    }

    if (entry.audioEl) {
      const audioEl = entry.audioEl;
      entry.source = undefined;
      entry.gain = undefined;
      audioEl.volume = initialGain;
      if (outputDeviceIdRef.current) {
        const requestedDeviceId = outputDeviceIdRef.current;
        entry.fallbackAudio = false;
        audioEl.muted = true;
        const routeFallback = (targetDeviceId: string) => {
          void applyAudioElementSinkId(audioEl, targetDeviceId).then((applied) => {
            if (peersRef.current.get(peerId) !== entry || entry.gain) return;
            if (outputDeviceIdRef.current !== targetDeviceId) {
              routeFallback(outputDeviceIdRef.current);
              return;
            }
            if (!applied && targetDeviceId && mountedRef.current) {
              setOutputRoutingWarning("Could not route to selected speaker; using system default.");
            }
            entry.fallbackAudio = true;
            const latestPeer = playersRef.current[peerId];
            const latestDist = latestPeer ? avatarDistance(selfPlayerRef.current.position, latestPeer.position) : Infinity;
            const latestGain = computeVoiceGain(
              latestDist,
              isPeerSilencedRef(peerId),
              globalMutedRef.current,
              muteAllRef.current,
              volumeRef.current,
            );
            audioEl.volume = latestGain;
            audioEl.muted = latestGain <= VOICE_SILENCE_THRESHOLD;
            void audioEl.play().catch(() => {});
          });
        };
        routeFallback(requestedDeviceId);
      } else {
        entry.fallbackAudio = true;
        audioEl.muted = initialGain <= VOICE_SILENCE_THRESHOLD;
        void audioEl.play().catch(() => {});
      }
    }
  }, [ensureAudioContext, isPeerSilencedRef]);

  // Proximity is enforced on the sending side: peers (and the mic track they carry) only exist
  // for voice guests within range, with hysteresis so guests at the edge do not flap.
  const refreshVoiceRange = useCallback((): boolean => {
    const selfPos = selfPlayerRef.current.position;
    const prev = inRangePeersRef.current;
    const next = new Set<string>();
    for (const [id, peer] of Object.entries(playersRef.current)) {
      if (id === selfId || !peer.voiceEnabled) continue;
      if (isWithinVoiceRange(avatarDistance(selfPos, peer.position), prev.has(id))) next.add(id);
    }
    inRangePeersRef.current = next;
    if (next.size !== prev.size) return true;
    for (const id of next) {
      if (!prev.has(id)) return true;
    }
    return false;
  }, [selfId]);

  // Inside the hysteresis band a peer stays connected but our mic is detached from it,
  // so nobody beyond VOICE_HEARING_RADIUS receives audio even with a modified client.
  const syncPeerMic = useCallback((peerId: string, entry: PeerAudio) => {
    const sender = entry.micSender;
    if (!sender) return;
    const peer = playersRef.current[peerId];
    const dist = peer ? avatarDistance(selfPlayerRef.current.position, peer.position) : Infinity;
    const shouldSend = isWithinVoiceRange(dist);
    if (shouldSend === !entry.micPaused) return;
    entry.micPaused = !shouldSend;
    const track = shouldSend ? localStreamRef.current?.getAudioTracks()[0] ?? null : null;
    void Promise.resolve(sender.replaceTrack(track)).catch(() => {});
  }, []);

  const getOrCreatePeer = useCallback((peerId: string): PeerAudio | null => {
    const existing = peersRef.current.get(peerId);
    if (existing) return existing;
    if (typeof RTCPeerConnection === "undefined") return null;

    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    const bufferedIce = earlyIceRef.current.get(peerId);
    if (bufferedIce) {
      earlyIceRef.current.delete(peerId);
    }
    const entry: PeerAudio = { pc, pendingIce: bufferedIce ?? [] };
    peersRef.current.set(peerId, entry);

    const localStream = localStreamRef.current;
    if (localStream) {
      for (const track of localStream.getAudioTracks()) {
        const sender = pc.addTrack(track, localStream);
        if (sender && typeof sender.replaceTrack === "function") entry.micSender ??= sender;
      }
      syncPeerMic(peerId, entry);
    }

    pc.onicecandidate = (event) => {
      if (!event.candidate || !enabledRef.current) return;
      sendMessage({
        type: "voice_signal",
        to: peerId,
        signal: {
          type: "ice",
          candidate: {
            candidate: event.candidate.candidate,
            sdpMid: event.candidate.sdpMid,
            sdpMLineIndex: event.candidate.sdpMLineIndex,
          },
        },
      });
    };

    pc.ontrack = (event) => {
      const stream = event.streams[0] ?? new MediaStream([event.track]);
      attachRemoteStream(peerId, entry, stream);
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "connected") {
        peerRetryCountRef.current.delete(peerId);
        retryOfferPeersRef.current.delete(peerId);
        return;
      }
      if (pc.connectionState === "failed" || pc.connectionState === "closed") {
        const shouldRetry = pc.connectionState === "failed" && enabledRef.current && mountedRef.current;
        closePeer(peerId);
        if (shouldRetry && !peerRetryTimersRef.current.has(peerId)) {
          const attempts = peerRetryCountRef.current.get(peerId) ?? 0;
          if (attempts < MAX_PEER_RETRIES) {
            peerRetryCountRef.current.set(peerId, attempts + 1);
            const delayMs = 500 * Math.pow(2, attempts);
            const timer = window.setTimeout(() => {
              peerRetryTimersRef.current.delete(peerId);
              if (mountedRef.current && enabledRef.current) {
                retryOfferPeersRef.current.add(peerId);
                setReconnectTick((n) => n + 1);
              }
            }, delayMs);
            peerRetryTimersRef.current.set(peerId, timer);
          }
        }
      }
    };

    return entry;
  }, [attachRemoteStream, closePeer, sendMessage, syncPeerMic]);

  const joinVoice = useCallback(async () => {
    if (enabledRef.current || joining) return;
    if (!connected) {
      setError("Connect to a room before joining proximity voice.");
      return;
    }
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setError("Microphone access is not available in this browser.");
      return;
    }
    const seq = ++joinSeqRef.current;
    setJoining(true);
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: false,
      });
      if (!mountedRef.current || joinSeqRef.current !== seq) {
        for (const track of stream.getTracks()) {
          track.stop();
        }
        setJoining(false);
        return;
      }
      localStreamRef.current = stream;
      const shouldTransmit = modeRef.current === "open" ? !micMutedRef.current : false;
      for (const track of stream.getAudioTracks()) {
        track.enabled = shouldTransmit;
      }

      const ctx = ensureAudioContext();
      if (ctx) {
        try {
          const source = ctx.createMediaStreamSource(stream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 256;
          source.connect(analyser);
          analyserRef.current = analyser;
        } catch {
          analyserRef.current = null;
        }
      }

      enabledRef.current = true;
      setEnabled(true);
      setJoining(false);
      void refreshOutputDevices();
    } catch (err) {
      setJoining(false);
      const message = err instanceof Error ? err.message : "Microphone permission denied.";
      setError(message);
    }
  }, [connected, ensureAudioContext, joining, refreshOutputDevices]);

  const startMicTest = useCallback(async () => {
    if (micTestActiveRef.current) return;
    setMicTestError(null);
    const seq = ++micTestSeqRef.current;

    try {
      let testStream: MediaStream | null = null;
      const existingTracks = localStreamRef.current?.getAudioTracks() ?? [];
      const liveTrack = existingTracks.find((t) => t.readyState !== "ended");
      if (liveTrack && typeof liveTrack.clone === "function") {
        const cloned = liveTrack.clone();
        cloned.enabled = true;
        testStream = new MediaStream([cloned]);
      } else {
        if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
          setMicTestError("Microphone access is not available in this browser.");
          return;
        }
        testStream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
          video: false,
        });
      }

      if (!mountedRef.current || micTestSeqRef.current !== seq) {
        for (const track of testStream.getTracks()) {
          track.stop();
        }
        return;
      }

      const Ctx = typeof window !== "undefined"
        ? (window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext)
        : undefined;
      if (!Ctx) {
        for (const track of testStream.getTracks()) {
          track.stop();
        }
        throw new Error("Microphone level meter is unavailable in this browser.");
      }
      micTestStreamRef.current = testStream;
      const ctx = new Ctx();
      micTestCtxRef.current = ctx;
      if (ctx.state === "suspended") {
        void ctx.resume().catch(() => {});
      }
      const source = ctx.createMediaStreamSource(testStream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      micTestSourceRef.current = source;
      micTestAnalyserRef.current = analyser;

      micTestActiveRef.current = true;
      // Pause live transmission only after meter setup succeeds so a synchronous failure never strands Open Mic muted.
      if (localStreamRef.current) {
        for (const track of localStreamRef.current.getAudioTracks()) {
          track.enabled = false;
        }
      }
      setMicTestActive(true);
      void refreshOutputDevices();

      const samples = new Uint8Array(128);
      micTestTimerRef.current = window.setInterval(() => {
        if (!micTestActiveRef.current) return;
        const analyser = micTestAnalyserRef.current;
        if (!analyser) {
          publishMicLevel(0);
          return;
        }
        analyser.getByteTimeDomainData(samples);
        publishMicLevel(computeAudioInputLevel(samples));
      }, 50);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Microphone permission denied.";
      setMicTestError(message);
      stopMicTest();
    }
  }, [publishMicLevel, refreshOutputDevices, stopMicTest]);

  const testSpeaker = useCallback(async () => {
    if (testingSpeaker || globalMutedRef.current) return;
    setTestingSpeaker(true);
    setOutputRoutingWarning(null);
    const controller = new AbortController();
    speakerTestAbortRef.current = controller;
    try {
      const result = await playSpeakerTestTone(outputDeviceIdRef.current, controller.signal);
      if (!controller.signal.aborted && mountedRef.current) {
        if (!result.routed) {
          setOutputRoutingWarning("Could not route to selected speaker; switch to System default.");
        } else if (!result.played) {
          setOutputRoutingWarning("Browser blocked speaker test playback; click Test speaker again.");
        }
      }
    } finally {
      if (speakerTestAbortRef.current === controller) {
        speakerTestAbortRef.current = null;
      }
      if (mountedRef.current) {
        setTestingSpeaker(false);
      }
    }
  }, [testingSpeaker]);

  // Immediately stop any in-flight speaker test chime if global cafe sound is muted.
  useEffect(() => {
    if (globalSoundMuted) {
      speakerTestAbortRef.current?.abort();
    }
  }, [globalSoundMuted]);

  // Re-announce opt-in to the active room server whenever welcomed into a room.
  useEffect(() => {
    if (!enabled || !connected || selfId === "local-guest") return;
    const key = `${roomSlug}:${selfId}`;
    if (announcedKeyRef.current === key) return;
    announcedKeyRef.current = key;
    sendMessage({ type: "voice_state", enabled: true, speaking: false });
  }, [connected, enabled, roomSlug, selfId, sendMessage]);

  // If a rapid leave-then-rejoin hit the server's 150ms opt-in cooldown, re-sync once after it expires.
  useEffect(() => {
    if (!enabled || !connected || selfId === "local-guest" || selfPlayer.voiceEnabled) return;
    const timer = window.setTimeout(() => {
      if (mountedRef.current && enabledRef.current && !selfPlayerRef.current.voiceEnabled) {
        sendMessage({ type: "voice_state", enabled: true, speaking: false });
      }
    }, 200);
    return () => window.clearTimeout(timer);
  }, [connected, enabled, roomSlug, selfId, selfPlayer.voiceEnabled, sendMessage]);

  // Sync local audio track enabled state with PTT / open-mic / micMuted / micTestActive.
  const canTransmit = enabled && !micMuted && !micTestActive && (mode === "open" || pttActive);
  useEffect(() => {
    const stream = localStreamRef.current;
    if (!stream) return;
    for (const track of stream.getAudioTracks()) {
      track.enabled = canTransmit;
    }
    if (!canTransmit && speakingRef.current) {
      speakingRef.current = false;
      setSpeaking(false);
      if (connected && enabled) {
        sendMessage({ type: "voice_state", enabled: true, speaking: false });
      }
    }
  }, [canTransmit, connected, enabled, sendMessage]);

  // Push-to-Talk hotkey: hold V when not typing in an input.
  useEffect(() => {
    if (!enabled || mode !== "ptt") return;
    const isPttKey = (event: KeyboardEvent) => event.key.toLowerCase() === "v";

    function onKeyDown(event: KeyboardEvent) {
      if (event.repeat || event.ctrlKey || event.altKey || event.metaKey) return;
      if (!isPttKey(event)) return;
      const target = event.target as HTMLElement | null;
      if (target && target.closest("input,textarea,select,[contenteditable]")) return;
      setPttActive(true);
    }
    function onKeyUp(event: KeyboardEvent) {
      if (isPttKey(event)) setPttActive(false);
    }
    function onBlur() {
      setPttActive(false);
    }
    function onVisibilityChange() {
      if (document.hidden) setPttActive(false);
    }
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      setPttActive(false);
    };
  }, [enabled, mode, setPttActive]);

  // Replay offers that arrived before their sender's presence, now that its range is known.
  useEffect(() => {
    if (!enabled) return;
    for (const [from, signal] of Array.from(pendingOffersRef.current)) {
      if (!players[from]) continue;
      pendingOffersRef.current.delete(from);
      replaySignalRef.current?.(from, signal);
    }
  }, [enabled, players]);

  // Reconcile WebRTC peers whenever opted-in room players change.
  useEffect(() => {
    if (!enabled || !connected || selfId === "local-guest" || !selfPlayer.voiceEnabled) return;
    refreshVoiceRange();
    const inRangeIds = inRangePeersRef.current;
    const optedInIds = new Set<string>();
    for (const [id, peer] of Object.entries(players)) {
      if (id === selfId || !peer.voiceEnabled) {
        wasBlockedPeersRef.current.delete(id);
        continue;
      }
      if (isPeerBlockedRef.current?.(id)) {
        wasBlockedPeersRef.current.add(id);
        continue;
      }
      if (!inRangeIds.has(id)) continue;
      optedInIds.add(id);
      const wasUnblocked = wasBlockedPeersRef.current.delete(id);
      const hasFailedBefore = (peerRetryCountRef.current.get(id) ?? 0) > 0;
      const shouldOffer = wasUnblocked || (!hasFailedBefore && selfId < id) || retryOfferPeersRef.current.has(id);
      if (!peersRef.current.has(id) && shouldOffer) {
        retryOfferPeersRef.current.delete(id);
        const entry = getOrCreatePeer(id);
        if (entry) {
          void entry.pc
            .createOffer()
            .then(async (offer) => {
              await entry.pc.setLocalDescription(offer);
              if (offer.sdp && enabledRef.current) {
                sendMessage({
                  type: "voice_signal",
                  to: id,
                  signal: { type: "offer", sdp: offer.sdp },
                });
              }
            })
            .catch(() => {
              closePeer(id);
            });
        }
      }
    }
    const trackedIds = new Set<string>([
      ...peersRef.current.keys(),
      ...earlyIceRef.current.keys(),
      ...peerRetryCountRef.current.keys(),
      ...peerRetryTimersRef.current.keys(),
      ...retryOfferPeersRef.current.keys(),
    ]);
    for (const peerId of trackedIds) {
      if (!optedInIds.has(peerId)) {
        closePeer(peerId);
        peerRetryCountRef.current.delete(peerId);
        retryOfferPeersRef.current.delete(peerId);
        const timer = peerRetryTimersRef.current.get(peerId);
        if (timer !== undefined) {
          window.clearTimeout(timer);
          peerRetryTimersRef.current.delete(peerId);
        }
      }
    }
    for (const peerId of Array.from(wasBlockedPeersRef.current)) {
      if (!players[peerId]?.voiceEnabled) {
        wasBlockedPeersRef.current.delete(peerId);
      }
    }
  }, [blockedIds, closePeer, connected, enabled, getOrCreatePeer, players, reconnectTick, refreshVoiceRange, selfId, selfPlayer.voiceEnabled, sendMessage]);

  // Handle incoming unicast WebRTC signals from PartyServer.
  useEffect(() => {
    const onSignal = (from: string, signal: VoiceSignalPayload) => {
      if (!enabledRef.current || from === selfId || isPeerBlockedRef.current?.(from)) return;
      if (signal.type === "offer" && signal.sdp) {
        const sender = playersRef.current[from];
        if (!sender) {
          const pending = pendingOffersRef.current;
          pending.delete(from);
          if (pending.size >= MAX_PENDING_OFFERS) {
            const oldest = pending.keys().next().value;
            if (oldest !== undefined) pending.delete(oldest);
          }
          pending.set(from, signal);
          return;
        }
        // Never answer (and attach our mic to) an offer from a guest outside voice range.
        if (!isWithinVoiceRange(avatarDistance(selfPlayerRef.current.position, sender.position), true)) return;
        const existing = peersRef.current.get(from);
        let preservedIce: VoiceIceCandidate[] = [];
        if (existing) {
          const connState = existing.pc.connectionState;
          if (connState === "connected") {
            // Do not let an unsolicited offer interrupt an already-healthy live connection.
            return;
          }
          const polite = selfId > from;
          const offerCollision =
            existing.pc.signalingState === "have-local-offer" ||
            (Boolean(existing.pc.localDescription) && !existing.pc.remoteDescription);
          if (offerCollision) {
            if (!polite) {
              // Impolite peer keeps its own outgoing offer so crossed retries do not cancel each other.
              return;
            }
            preservedIce = existing.pendingIce.slice();
            closePeer(from);
          } else if (connState === "failed" || connState === "disconnected" || connState === "closed") {
            preservedIce = existing.pendingIce.slice();
            closePeer(from);
          } else if (existing.pc.remoteDescription) {
            // Ignore duplicate offers while an initial non-failed negotiation is already underway.
            return;
          }
        }
        // Keep an accepted peer under hysteresis so range disagreement cannot strand the offerer.
        inRangePeersRef.current.add(from);
        const entry = getOrCreatePeer(from);
        if (!entry) return;
        for (const candidate of preservedIce) {
          if (entry.pendingIce.length < 64) {
            entry.pendingIce.push(candidate);
          }
        }
        void entry.pc
          .setRemoteDescription({ type: "offer", sdp: signal.sdp })
          .then(() => {
            flushPendingIce(entry);
            return entry.pc.createAnswer();
          })
          .then(async (answer) => {
            await entry.pc.setLocalDescription(answer);
            if (answer.sdp && enabledRef.current) {
              sendMessage({
                type: "voice_signal",
                to: from,
                signal: { type: "answer", sdp: answer.sdp },
              });
            }
          })
          .catch(() => closePeer(from));
        return;
      }
      if (signal.type === "answer" && signal.sdp) {
        const entry = peersRef.current.get(from);
        if (!entry) return;
        if (entry.pc.signalingState && entry.pc.signalingState !== "have-local-offer") {
          return;
        }
        void entry.pc
          .setRemoteDescription({ type: "answer", sdp: signal.sdp })
          .then(() => {
            flushPendingIce(entry);
          })
          .catch(() => closePeer(from));
      } else if (signal.type === "ice" && signal.candidate) {
        const entry = peersRef.current.get(from);
        if (!entry) {
          // Buffer early ICE without creating an idle peer entry that would block outgoing offers.
          const queue = earlyIceRef.current.get(from) ?? [];
          if (queue.length < 64) {
            queue.push(signal.candidate);
            earlyIceRef.current.set(from, queue);
          }
          return;
        }
        if (!entry.pc.remoteDescription) {
          if (entry.pendingIce.length < 64) {
            entry.pendingIce.push(signal.candidate);
          }
        } else {
          void entry.pc
            .addIceCandidate(signal.candidate)
            .catch(() => {});
        }
      }
    };
    replaySignalRef.current = onSignal;
    const unsubscribe = subscribeSignal(onSignal);
    return () => {
      unsubscribe();
      if (replaySignalRef.current === onSignal) replaySignalRef.current = null;
    };
  }, [closePeer, flushPendingIce, getOrCreatePeer, selfId, sendMessage, subscribeSignal]);

  // Update spatial gain (10 Hz) and local speaking detector (~4 Hz).
  useEffect(() => {
    if (!enabled) return;
    let tick = 0;
    const samples = new Uint8Array(128);
    const timer = window.setInterval(() => {
      tick++;
      if (refreshVoiceRange()) setReconnectTick((n) => n + 1);
      const selfPos = selfPlayerRef.current.position;
      for (const [peerId, entry] of peersRef.current.entries()) {
        syncPeerMic(peerId, entry);
        const peer = playersRef.current[peerId];
        const dist = peer ? avatarDistance(selfPos, peer.position) : Infinity;
        const targetGain = computeVoiceGain(
          dist,
          isPeerSilencedRef(peerId),
          globalMutedRef.current,
          muteAllRef.current,
          volumeRef.current,
        );
        if (entry.gain) {
          entry.gain.gain.value = targetGain;
        } else if (entry.fallbackAudio && entry.audioEl) {
          entry.audioEl.volume = targetGain;
          entry.audioEl.muted = targetGain <= VOICE_SILENCE_THRESHOLD;
        }
      }

      if (tick % 2 === 0) {
        let nowSpeaking = false;
        if (canTransmit && analyserRef.current) {
          analyserRef.current.getByteTimeDomainData(samples);
          const rms = computeRms(samples);
          nowSpeaking = rms > SPEAKING_THRESHOLD;
          if (!micTestActiveRef.current && micLevelListenersRef.current.size > 0) {
            publishMicLevel(computeAudioInputLevel(samples));
          }
        } else if (canTransmit && mode === "ptt" && pttActive) {
          nowSpeaking = true;
        } else if (!micTestActiveRef.current && micLevelListenersRef.current.size > 0) {
          publishMicLevel(0);
        }
        if (nowSpeaking !== speakingRef.current) {
          speakingRef.current = nowSpeaking;
          setSpeaking(nowSpeaking);
          if (connected) {
            sendMessage({ type: "voice_state", enabled: true, speaking: nowSpeaking });
          }
        }
      }
    }, 100);
    return () => window.clearInterval(timer);
  }, [canTransmit, connected, enabled, isPeerSilencedRef, mode, pttActive, publishMicLevel, refreshVoiceRange, sendMessage, syncPeerMic]);

  // Apply volume and mute changes to active peers immediately.
  useEffect(() => {
    const selfPos = selfPlayerRef.current.position;
    for (const [peerId, entry] of peersRef.current.entries()) {
      const peer = playersRef.current[peerId];
      const dist = peer ? avatarDistance(selfPos, peer.position) : Infinity;
      const target = enrichVoiceMuteTarget(peerId, playersRef.current);
      const targetGain = computeVoiceGain(
        dist,
        isVoiceTargetMuted(mutedIds, target) || Boolean(isPeerBlocked?.(target)),
        globalSoundMuted,
        muteAll,
        volume,
      );
      if (entry.gain) {
        entry.gain.gain.value = targetGain;
      } else if (entry.fallbackAudio && entry.audioEl) {
        entry.audioEl.volume = targetGain;
        entry.audioEl.muted = targetGain <= VOICE_SILENCE_THRESHOLD;
      }
    }
  }, [blockedIds, globalSoundMuted, isPeerBlocked, muteAll, mutedIds, volume]);

  // Upgrade any legacy connection-id mutes for currently visible peers to their durable visitorId.
  useEffect(() => {
    const peers = Object.values(players);
    if (peers.length === 0) return;
    setMutedList((prev) => {
      const upgraded = upgradeLegacyMutedVoiceIds(prev, peers);
      if (upgraded.length === prev.length && upgraded.every((id, i) => id === prev[i])) {
        return prev;
      }
      saveMutedVoiceIds(upgraded);
      return upgraded;
    });
  }, [players]);

  const toggleMutePeer = useCallback((target: VoiceMuteTarget) => {
    const enriched = enrichVoiceMuteTarget(target, playersRef.current);
    setMutedList((prev) => {
      const next = toggleMutedVoiceId(prev, enriched);
      saveMutedVoiceIds(next);
      return next;
    });
  }, []);

  const isPeerMuted = useCallback(
    (target: VoiceMuteTarget) => {
      const enriched = enrichVoiceMuteTarget(target, players);
      return isVoiceTargetMuted(mutedIds, enriched) || Boolean(isPeerBlocked?.(enriched));
    },
    [mutedIds, isPeerBlocked, players],
  );

  return {
    enabled,
    joining,
    mode,
    pttActive,
    micMuted,
    muteAll,
    volume,
    speaking,
    error,
    hearingRadius: VOICE_HEARING_RADIUS,
    mutedIds,
    micTestActive,
    micTestError,
    subscribeMicLevel,
    outputDevices,
    outputDeviceId,
    outputSelectionSupported,
    outputRoutingWarning,
    testingSpeaker,
    joinVoice,
    leaveVoice,
    setMode,
    setMicMuted,
    setMuteAll,
    setVolume,
    setPttActive,
    toggleMutePeer,
    isPeerMuted,
    startMicTest,
    stopMicTest,
    setOutputDeviceId,
    refreshOutputDevices,
    testSpeaker,
  };
}

"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ClientMessage, PlayerState, VoiceSignalPayload } from "../../../party/protocol";
import {
  VOICE_HEARING_RADIUS,
  avatarDistance,
  computeVoiceGain,
  loadMutedVoiceIds,
  saveMutedVoiceIds,
  toggleMutedVoiceId,
} from "./proximityVoice";

export type VoiceInputMode = "ptt" | "open";

export interface ProximityVoiceState {
  enabled: boolean;
  joining: boolean;
  mode: VoiceInputMode;
  pttActive: boolean;
  micMuted: boolean;
  muteAll: boolean;
  speaking: boolean;
  error: string | null;
  hearingRadius: number;
  mutedIds: ReadonlySet<string>;
  joinVoice: () => Promise<void>;
  leaveVoice: () => void;
  setMode: (mode: VoiceInputMode) => void;
  setMicMuted: (muted: boolean) => void;
  setMuteAll: (muted: boolean) => void;
  setPttActive: (active: boolean) => void;
  toggleMutePeer: (peerId: string) => void;
  isPeerMuted: (peerId: string) => boolean;
}

interface PeerAudio {
  pc: RTCPeerConnection;
  gain?: GainNode;
  source?: MediaStreamAudioSourceNode;
  audioEl?: HTMLAudioElement;
}

const ICE_SERVERS: RTCIceServer[] = [
  { urls: "stun:stun.l.google.com:19302" },
];

const SPEAKING_THRESHOLD = 0.025;

interface UseProximityVoiceOptions {
  roomSlug: string;
  selfId: string;
  selfPlayer: PlayerState;
  players: Record<string, PlayerState>;
  connected: boolean;
  globalSoundMuted: boolean;
  sendMessage: (msg: ClientMessage) => void;
  subscribeSignal: (handler: (from: string, signal: VoiceSignalPayload) => void) => () => void;
}

export function useProximityVoice({
  roomSlug,
  selfId,
  selfPlayer,
  players,
  connected,
  globalSoundMuted,
  sendMessage,
  subscribeSignal,
}: UseProximityVoiceOptions): ProximityVoiceState {
  const [enabled, setEnabled] = useState(false);
  const [joining, setJoining] = useState(false);
  const [mode, setMode] = useState<VoiceInputMode>("ptt");
  const [pttActive, setPttActive] = useState(false);
  const [micMuted, setMicMuted] = useState(false);
  const [muteAll, setMuteAll] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mutedList, setMutedList] = useState<string[]>(() => loadMutedVoiceIds());

  const mutedIds = useMemo(() => new Set(mutedList), [mutedList]);
  const mutedIdsRef = useRef(mutedIds);
  mutedIdsRef.current = mutedIds;

  const playersRef = useRef(players);
  playersRef.current = players;
  const selfPlayerRef = useRef(selfPlayer);
  selfPlayerRef.current = selfPlayer;
  const globalMutedRef = useRef(globalSoundMuted);
  globalMutedRef.current = globalSoundMuted;
  const muteAllRef = useRef(muteAll);
  muteAllRef.current = muteAll;
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  const roomSlugRef = useRef(roomSlug);
  roomSlugRef.current = roomSlug;
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const localStreamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const peersRef = useRef<Map<string, PeerAudio>>(new Map());
  const speakingRef = useRef(false);

  const closePeer = useCallback((peerId: string) => {
    const entry = peersRef.current.get(peerId);
    if (!entry) return;
    peersRef.current.delete(peerId);
    try { entry.source?.disconnect(); } catch { /* ignore */ }
    try { entry.gain?.disconnect(); } catch { /* ignore */ }
    if (entry.audioEl) {
      entry.audioEl.srcObject = null;
    }
    try { entry.pc.close(); } catch { /* ignore */ }
  }, []);

  const teardownAll = useCallback((notifyServer: boolean) => {
    for (const peerId of Array.from(peersRef.current.keys())) {
      closePeer(peerId);
    }
    if (localStreamRef.current) {
      for (const track of localStreamRef.current.getTracks()) {
        track.stop();
      }
      localStreamRef.current = null;
    }
    analyserRef.current = null;
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    speakingRef.current = false;
    setSpeaking(false);
    setPttActive(false);
    setEnabled(false);
    setJoining(false);
    if (notifyServer && connected) {
      sendMessage({ type: "voice_state", enabled: false, speaking: false });
    }
  }, [closePeer, connected, sendMessage]);

  const leaveVoice = useCallback(() => {
    setError(null);
    teardownAll(true);
  }, [teardownAll]);

  // Reset voice cleanly on room switch or unmount (strict opt-in per room).
  useEffect(() => {
    return () => {
      teardownAll(false);
    };
  }, [roomSlug, teardownAll]);

  const ensureAudioContext = useCallback(() => {
    if (!audioCtxRef.current && typeof window !== "undefined") {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (Ctx) audioCtxRef.current = new Ctx();
    }
    if (audioCtxRef.current && audioCtxRef.current.state === "suspended") {
      void audioCtxRef.current.resume().catch(() => {});
    }
    return audioCtxRef.current;
  }, []);

  const attachRemoteStream = useCallback((peerId: string, entry: PeerAudio, stream: MediaStream) => {
    const ctx = ensureAudioContext();
    if (!ctx) return;
    try {
      // Chrome requires an audio element attached to the WebRTC stream for MediaStreamAudioSourceNode to pull audio.
      if (typeof document !== "undefined" && !entry.audioEl) {
        const el = document.createElement("audio");
        el.srcObject = stream;
        el.muted = true;
        el.autoplay = true;
        void el.play().catch(() => {});
        entry.audioEl = el;
      }
      try { entry.source?.disconnect(); } catch { /* ignore */ }
      try { entry.gain?.disconnect(); } catch { /* ignore */ }
      const source = ctx.createMediaStreamSource(stream);
      const gain = ctx.createGain();
      const peer = playersRef.current[peerId];
      const dist = peer ? avatarDistance(selfPlayerRef.current.position, peer.position) : Infinity;
      gain.gain.value = computeVoiceGain(
        dist,
        mutedIdsRef.current.has(peerId),
        globalMutedRef.current,
        muteAllRef.current,
      );
      source.connect(gain);
      gain.connect(ctx.destination);
      entry.source = source;
      entry.gain = gain;
    } catch {
      // Fallback safely if Web Audio graph fails in restricted environments
    }
  }, [ensureAudioContext]);

  const getOrCreatePeer = useCallback((peerId: string): PeerAudio | null => {
    const existing = peersRef.current.get(peerId);
    if (existing) return existing;
    if (typeof RTCPeerConnection === "undefined") return null;

    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    const entry: PeerAudio = { pc };
    peersRef.current.set(peerId, entry);

    const localStream = localStreamRef.current;
    if (localStream) {
      for (const track of localStream.getAudioTracks()) {
        pc.addTrack(track, localStream);
      }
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
      if (pc.connectionState === "failed" || pc.connectionState === "closed") {
        closePeer(peerId);
      }
    };

    return entry;
  }, [attachRemoteStream, closePeer, sendMessage]);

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
    const startRoom = roomSlugRef.current;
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
      if (!mountedRef.current || roomSlugRef.current !== startRoom) {
        for (const track of stream.getTracks()) {
          track.stop();
        }
        setJoining(false);
        return;
      }
      localStreamRef.current = stream;
      const shouldTransmit = mode === "open" ? !micMuted : false;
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
      if (connected) {
        sendMessage({ type: "voice_state", enabled: true, speaking: false });
      }
    } catch (err) {
      setJoining(false);
      const message = err instanceof Error ? err.message : "Microphone permission denied.";
      setError(message);
    }
  }, [connected, ensureAudioContext, joining, micMuted, mode, sendMessage]);

  // Sync local audio track enabled state with PTT / open-mic / micMuted.
  const canTransmit = enabled && !micMuted && (mode === "open" || pttActive);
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
    function onKeyDown(event: KeyboardEvent) {
      if (event.repeat || event.ctrlKey || event.altKey || event.metaKey) return;
      if (event.key.toLowerCase() !== "v") return;
      const target = event.target as HTMLElement | null;
      if (target && target.closest("input,textarea,select,[contenteditable]")) return;
      setPttActive(true);
    }
    function onKeyUp(event: KeyboardEvent) {
      if (event.key.toLowerCase() === "v") setPttActive(false);
    }
    function onBlur() {
      setPttActive(false);
    }
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
      setPttActive(false);
    };
  }, [enabled, mode]);

  // Reconcile WebRTC peers whenever opted-in room players change.
  useEffect(() => {
    if (!enabled || !connected) return;
    const optedInIds = new Set<string>();
    for (const [id, peer] of Object.entries(players)) {
      if (id === selfId || !peer.voiceEnabled) continue;
      optedInIds.add(id);
      if (!peersRef.current.has(id) && selfId < id) {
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
    for (const peerId of Array.from(peersRef.current.keys())) {
      if (!optedInIds.has(peerId)) closePeer(peerId);
    }
  }, [closePeer, connected, enabled, getOrCreatePeer, players, selfId, sendMessage]);

  // Handle incoming unicast WebRTC signals from PartyServer.
  useEffect(() => {
    return subscribeSignal((from, signal) => {
      if (!enabledRef.current || from === selfId) return;
      const entry = getOrCreatePeer(from);
      if (!entry) return;
      if (signal.type === "offer" && signal.sdp) {
        void entry.pc
          .setRemoteDescription({ type: "offer", sdp: signal.sdp })
          .then(() => entry.pc.createAnswer())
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
      } else if (signal.type === "answer" && signal.sdp) {
        void entry.pc
          .setRemoteDescription({ type: "answer", sdp: signal.sdp })
          .catch(() => closePeer(from));
      } else if (signal.type === "ice" && signal.candidate) {
        void entry.pc
          .addIceCandidate(signal.candidate)
          .catch(() => {});
      }
    });
  }, [closePeer, getOrCreatePeer, selfId, sendMessage, subscribeSignal]);

  // Update spatial gain (10 Hz) and local speaking detector (~4 Hz).
  useEffect(() => {
    if (!enabled) return;
    let tick = 0;
    const samples = new Uint8Array(128);
    const timer = window.setInterval(() => {
      tick++;
      const selfPos = selfPlayerRef.current.position;
      for (const [peerId, entry] of peersRef.current.entries()) {
        if (!entry.gain) continue;
        const peer = playersRef.current[peerId];
        const dist = peer ? avatarDistance(selfPos, peer.position) : Infinity;
        entry.gain.gain.value = computeVoiceGain(
          dist,
          mutedIdsRef.current.has(peerId),
          globalMutedRef.current,
          muteAllRef.current,
        );
      }

      if (tick % 2 === 0) {
        let nowSpeaking = false;
        if (canTransmit && analyserRef.current) {
          analyserRef.current.getByteTimeDomainData(samples);
          let sumSq = 0;
          for (let i = 0; i < samples.length; i++) {
            const norm = (samples[i] - 128) / 128;
            sumSq += norm * norm;
          }
          const rms = Math.sqrt(sumSq / samples.length);
          nowSpeaking = rms > SPEAKING_THRESHOLD;
        } else if (canTransmit && mode === "ptt" && pttActive) {
          nowSpeaking = true;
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
  }, [canTransmit, connected, enabled, mode, pttActive, sendMessage]);

  const toggleMutePeer = useCallback((peerId: string) => {
    setMutedList((prev) => {
      const next = toggleMutedVoiceId(prev, peerId);
      saveMutedVoiceIds(next);
      return next;
    });
  }, []);

  const isPeerMuted = useCallback((peerId: string) => mutedIds.has(peerId), [mutedIds]);

  return {
    enabled,
    joining,
    mode,
    pttActive,
    micMuted,
    muteAll,
    speaking,
    error,
    hearingRadius: VOICE_HEARING_RADIUS,
    mutedIds,
    joinVoice,
    leaveVoice,
    setMode,
    setMicMuted,
    setMuteAll,
    setPttActive,
    toggleMutePeer,
    isPeerMuted,
  };
}

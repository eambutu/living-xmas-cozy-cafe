"use client";

import React, { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useFrame } from "@react-three/fiber";
import { Html } from "@react-three/drei";
import * as THREE from "three";
import {
  defineInteractable,
  useRoomLiveState,
  useWorld,
  type InteractableComponentProps,
  type InteractableOverlayProps,
} from "@sdk";
import {
  CozyVinylAudioEngine,
  TRACKS as MUSIC_BOX_TRACKS,
  getTrackById,
  type TrackDefinition,
  type TrackId,
} from "./audio";
import {
  INITIAL_PLAYBACK_STATE,
  INITIAL_QUEUE_TRACKS,
  MAX_QUEUE_LENGTH,
  MAX_TITLE_LENGTH,
  buildYouTubeEmbedUrl,
  fitsQueuePayloadBudget,
  parseYouTubeVideoId,
  pickPaletteForIndex,
  resolveCurrentTrack,
  sanitizePlaybackState,
  sanitizeQueueTracks,
  type QueueTrack,
  type RecordPlaybackState,
} from "./playlist";

const NAMESPACE = "record-player";
const QUEUE_KEY = "queue";
const PLAYBACK_KEY = "playback";
const DEFAULT_VOLUME = 0.25;

type AudioSourceMode = "youtube" | "music-box";

// Pure in-memory local audio preferences (never auto-plays on load; no localStorage).
interface LocalAudioPrefs {
  listening: boolean;
  source: AudioSourceMode;
  musicBoxTrackId: TrackId;
  volume: number;
}

let localAudioPrefs: LocalAudioPrefs = {
  listening: false,
  source: "youtube",
  musicBoxTrackId: "silent-night",
  volume: DEFAULT_VOLUME,
};
const localAudioListeners = new Set<() => void>();
let sharedAudioEngine: CozyVinylAudioEngine | null = null;

function notifyLocalAudioListeners(): void {
  for (const listener of localAudioListeners) {
    listener();
  }
}

function subscribeLocalAudio(listener: () => void): () => void {
  localAudioListeners.add(listener);
  return () => {
    localAudioListeners.delete(listener);
  };
}

function getLocalAudioSnapshot(): LocalAudioPrefs {
  return localAudioPrefs;
}

function getOrCreateAudioEngine(): CozyVinylAudioEngine {
  if (!sharedAudioEngine) {
    sharedAudioEngine = new CozyVinylAudioEngine();
  }
  return sharedAudioEngine;
}

function updateLocalAudioPrefs(
  patch: Partial<LocalAudioPrefs>,
  turntablePlaying = false,
): void {
  localAudioPrefs = { ...localAudioPrefs, ...patch };
  const activeMusicBox = getTrackById(localAudioPrefs.musicBoxTrackId);
  if (
    turntablePlaying &&
    localAudioPrefs.listening &&
    localAudioPrefs.source === "music-box"
  ) {
    getOrCreateAudioEngine().start(activeMusicBox, localAudioPrefs.volume);
  } else if (!localAudioPrefs.listening || localAudioPrefs.source !== "music-box") {
    sharedAudioEngine?.dispose();
    sharedAudioEngine = null;
  } else {
    sharedAudioEngine?.stop();
  }
  notifyLocalAudioListeners();
}

function setLocalVolume(nextVolume: number): void {
  const clamped = Math.max(0, Math.min(1, nextVolume));
  localAudioPrefs = { ...localAudioPrefs, volume: clamped };
  sharedAudioEngine?.setVolume(clamped);
  notifyLocalAudioListeners();
}

function disposeSharedAudioEngine(): void {
  sharedAudioEngine?.dispose();
  sharedAudioEngine = null;
  if (localAudioPrefs.listening) {
    localAudioPrefs = { ...localAudioPrefs, listening: false };
    notifyLocalAudioListeners();
  }
}

function useLocalAudioPrefs(): LocalAudioPrefs {
  return useSyncExternalStore(
    subscribeLocalAudio,
    getLocalAudioSnapshot,
    getLocalAudioSnapshot,
  );
}

const CUBBY_SLEEVE_COLORS = [
  "#7e2b27",
  "#345042",
  "#c98c3a",
  "#324752",
  "#965334",
  "#b13d35",
  "#4c6b53",
  "#d9a452",
];

function FloatingMusicalNote({
  groupRef,
  color,
}: {
  groupRef: React.RefObject<THREE.Group | null>;
  color: string;
}) {
  return (
    <group ref={groupRef} visible={false}>
      {/* Note head */}
      <mesh rotation={[0, 0, 0.35]} scale={[1.25, 0.9, 0.8]}>
        <sphereGeometry args={[0.026, 8, 8]} />
        <meshStandardMaterial
          color={color}
          emissive={color}
          emissiveIntensity={0.65}
          roughness={0.35}
        />
      </mesh>
      {/* Note stem */}
      <mesh position={[0.024, 0.055, 0]}>
        <cylinderGeometry args={[0.0055, 0.0055, 0.11, 6]} />
        <meshStandardMaterial
          color={color}
          emissive={color}
          emissiveIntensity={0.65}
          roughness={0.35}
        />
      </mesh>
      {/* Note flag */}
      <mesh position={[0.045, 0.095, 0]} rotation={[0, 0, -0.45]}>
        <boxGeometry args={[0.044, 0.015, 0.008]} />
        <meshStandardMaterial
          color={color}
          emissive={color}
          emissiveIntensity={0.65}
          roughness={0.35}
        />
      </mesh>
    </group>
  );
}

function animateFloatingNote(
  note: THREE.Group | null,
  playing: boolean,
  t: number,
  index: number,
): void {
  if (!note) return;
  note.visible = playing;
  if (!playing) return;
  const phase = (t * 0.34 + index / 3) % 1;
  const envelope = Math.sin(phase * Math.PI);
  const scale = Math.max(0.01, envelope * 0.95);
  note.position.set(
    -0.14 + Math.sin(t * 1.7 + index * 2.1) * 0.11 + (index - 1) * 0.06,
    0.95 + phase * 0.56,
    Math.cos(t * 1.3 + index * 1.7) * 0.07,
  );
  note.rotation.y = t * 0.9 + index * 1.2;
  note.scale.setScalar(scale);
}

function RecordPlayerMesh({
  isNear,
  openOverlay,
}: InteractableComponentProps) {
  const [rawTracks] = useRoomLiveState<QueueTrack[]>(
    NAMESPACE,
    QUEUE_KEY,
    INITIAL_QUEUE_TRACKS,
  );
  const [rawPlayback] = useRoomLiveState<RecordPlaybackState>(
    NAMESPACE,
    PLAYBACK_KEY,
    INITIAL_PLAYBACK_STATE,
  );
  const tracks = sanitizeQueueTracks(rawTracks);
  const playback = sanitizePlaybackState(rawPlayback, tracks);
  const { track: currentQueueTrack } = resolveCurrentTrack(
    tracks,
    playback.currentTrackId,
  );
  const { listening, source, musicBoxTrackId, volume } = useLocalAudioPrefs();
  const activeMusicBoxTrack = getTrackById(musicBoxTrackId);

  const activeColors =
    source === "music-box" && listening
      ? {
          labelColor: activeMusicBoxTrack.labelColor,
          accentColor: activeMusicBoxTrack.accentColor,
          sleeveColor: activeMusicBoxTrack.sleeveColor,
        }
      : {
          labelColor: currentQueueTrack.labelColor,
          accentColor: currentQueueTrack.accentColor,
          sleeveColor: currentQueueTrack.sleeveColor,
        };

  const vinylRef = useRef<THREE.Group>(null);
  const tonearmRef = useRef<THREE.Group>(null);
  const ledMatRef = useRef<THREE.MeshStandardMaterial>(null);
  const note0Ref = useRef<THREE.Group>(null);
  const note1Ref = useRef<THREE.Group>(null);
  const note2Ref = useRef<THREE.Group>(null);
  const isPlayingRef = useRef(playback.isPlaying);
  isPlayingRef.current = playback.isPlaying;

  // Keep local Built-in Music Box Web Audio synchronized with room state when opted in.
  useEffect(() => {
    if (listening && source === "music-box" && playback.isPlaying) {
      getOrCreateAudioEngine().start(activeMusicBoxTrack, volume);
    } else if (!listening || source !== "music-box") {
      sharedAudioEngine?.dispose();
      sharedAudioEngine = null;
    } else {
      sharedAudioEngine?.stop();
    }
  }, [listening, source, playback.isPlaying, activeMusicBoxTrack, volume]);

  // Dispose Web Audio cleanly when leaving the tavern room or unmounting.
  useEffect(() => {
    return () => {
      disposeSharedAudioEngine();
    };
  }, []);

  useFrame(({ clock }, delta) => {
    const t = clock.getElapsedTime();
    const playing = isPlayingRef.current;

    // Spin the vinyl record smoothly at ~33 RPM feel when playing
    if (vinylRef.current && playing) {
      vinylRef.current.rotation.y -= Math.min(delta, 0.1) * 1.9;
    }

    // Swing the brass tonearm smoothly onto the record when playing, or back to rest
    if (tonearmRef.current) {
      const targetAngle = playing ? 0.44 : 0.04;
      const lerpAlpha = Math.min(1, delta * 5.5);
      tonearmRef.current.rotation.y +=
        (targetAngle - tonearmRef.current.rotation.y) * lerpAlpha;
    }

    // Gentle warm amber power LED pulse (emissive only, zero extra pointLights)
    if (ledMatRef.current) {
      ledMatRef.current.emissiveIntensity = playing
        ? 1.35 + Math.sin(t * 2.8) * 0.25
        : 0.15;
    }

    // Animate 3 gentle floating musical notes above the turntable while playing
    animateFloatingNote(note0Ref.current, playing, t, 0);
    animateFloatingNote(note1Ref.current, playing, t, 1);
    animateFloatingNote(note2Ref.current, playing, t, 2);
  });

  const displayTitle =
    source === "music-box" && listening
      ? activeMusicBoxTrack.title
      : currentQueueTrack.title;
  const shortLabelTitle =
    displayTitle.length > 26
      ? `${displayTitle.slice(0, 25)}…`
      : displayTitle;

  return (
    <group rotation={[0, 0.34, 0]}>
      {/* Soft grounded floor contact shadow */}
      <mesh position={[0, 0.008, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <circleGeometry args={[0.78, 22]} />
        <meshBasicMaterial
          color="#3c2218"
          transparent
          opacity={0.24}
          depthWrite={false}
        />
      </mesh>

      <group
        onClick={(e) => {
          e.stopPropagation();
          openOverlay();
        }}
      >
        {/* Four tapered mid-century walnut legs with brass ferrules */}
        {[
          [-0.49, -0.21, 0.08, 0.06],
          [0.49, -0.21, -0.08, 0.06],
          [-0.49, 0.21, 0.08, -0.06],
          [0.49, 0.21, -0.08, -0.06],
        ].map(([x, z, rotZ, rotX], idx) => (
          <group key={idx} position={[x, 0.16, z]} rotation={[rotX, 0, rotZ]}>
            <mesh castShadow receiveShadow>
              <cylinderGeometry args={[0.024, 0.015, 0.32, 8]} />
              <meshStandardMaterial color="#532e1f" roughness={0.8} />
            </mesh>
            <mesh position={[0, -0.14, 0]}>
              <cylinderGeometry args={[0.016, 0.014, 0.045, 8]} />
              <meshStandardMaterial
                color="#ddaa58"
                roughness={0.38}
                metalness={0.55}
              />
            </mesh>
          </group>
        ))}

        {/* Mid-century walnut sideboard cabinet body */}
        <mesh position={[0, 0.33, 0]} castShadow receiveShadow>
          <boxGeometry args={[1.14, 0.045, 0.54]} />
          <meshStandardMaterial color="#633827" roughness={0.82} />
        </mesh>
        <mesh position={[0, 0.545, -0.25]} castShadow receiveShadow>
          <boxGeometry args={[1.12, 0.42, 0.03]} />
          <meshStandardMaterial color="#4e2a1d" roughness={0.86} />
        </mesh>
        {[-0.55, 0.04, 0.55].map((x, idx) => (
          <mesh key={idx} position={[x, 0.545, 0]} castShadow receiveShadow>
            <boxGeometry args={[0.04, 0.42, 0.54]} />
            <meshStandardMaterial color="#633827" roughness={0.8} />
          </mesh>
        ))}
        {/* Honey-chestnut tabletop */}
        <mesh position={[0, 0.77, 0]} castShadow receiveShadow>
          <boxGeometry args={[1.2, 0.045, 0.58]} />
          <meshStandardMaterial color="#cb8b51" roughness={0.62} />
        </mesh>
        {/* Warm brass front edge trim */}
        <mesh position={[0, 0.75, 0.292]}>
          <boxGeometry args={[1.18, 0.012, 0.008]} />
          <meshStandardMaterial
            color="#ddaa58"
            roughness={0.36}
            metalness={0.55}
          />
        </mesh>

        {/* Left cubby: woven-warm slatted speaker cabinet */}
        <mesh position={[-0.255, 0.545, 0.21]} castShadow>
          <boxGeometry args={[0.53, 0.36, 0.04]} />
          <meshStandardMaterial color="#422419" roughness={0.9} />
        </mesh>
        {[-0.45, -0.37, -0.29, -0.21, -0.13, -0.05].map((x, idx) => (
          <mesh key={idx} position={[x, 0.545, 0.24]} castShadow>
            <boxGeometry args={[0.022, 0.35, 0.018]} />
            <meshStandardMaterial color="#965334" roughness={0.72} />
          </mesh>
        ))}
        {/* Small brass speaker badge */}
        <mesh position={[-0.255, 0.545, 0.252]}>
          <boxGeometry args={[0.075, 0.028, 0.008]} />
          <meshStandardMaterial
            color="#ddaa58"
            roughness={0.35}
            metalness={0.55}
          />
        </mesh>

        {/* Right cubby: upright vinyl record collection */}
        {CUBBY_SLEEVE_COLORS.map((color, idx) => (
          <mesh
            key={idx}
            position={[0.11 + idx * 0.05, 0.525, 0.04]}
            rotation={[0, 0, idx === 7 ? -0.12 : 0]}
            castShadow
          >
            <boxGeometry args={[0.026, 0.33, 0.34]} />
            <meshStandardMaterial color={color} roughness={0.74} />
          </mesh>
        ))}

        {/* Turntable Plinth on left-center of tabletop */}
        <group position={[-0.16, 0.793, 0.01]}>
          {[
            [-0.22, -0.17],
            [0.22, -0.17],
            [-0.22, 0.17],
            [0.22, 0.17],
          ].map(([fx, fz], idx) => (
            <mesh key={idx} position={[fx, 0.01, fz]}>
              <cylinderGeometry args={[0.018, 0.02, 0.02, 8]} />
              <meshStandardMaterial
                color="#ddaa58"
                roughness={0.38}
                metalness={0.55}
              />
            </mesh>
          ))}

          {/* Walnut turntable plinth body */}
          <mesh position={[0, 0.05, 0]} castShadow receiveShadow>
            <boxGeometry args={[0.56, 0.068, 0.44]} />
            <meshStandardMaterial color="#7b4630" roughness={0.68} />
          </mesh>
          {/* Brushed cream/champagne top plate */}
          <mesh position={[0, 0.086, 0]} receiveShadow>
            <boxGeometry args={[0.52, 0.008, 0.4]} />
            <meshStandardMaterial color="#f5d9af" roughness={0.55} />
          </mesh>

          {/* Heavy metal platter */}
          <mesh position={[-0.045, 0.098, 0]} castShadow receiveShadow>
            <cylinderGeometry args={[0.174, 0.178, 0.018, 28]} />
            <meshStandardMaterial
              color="#3d3533"
              roughness={0.42}
              metalness={0.45}
            />
          </mesh>

          {/* Spinning Vinyl Record */}
          <group ref={vinylRef} position={[-0.045, 0.111, 0]}>
            <mesh castShadow receiveShadow>
              <cylinderGeometry args={[0.166, 0.166, 0.006, 28]} />
              <meshStandardMaterial
                color="#1c191b"
                roughness={0.28}
                metalness={0.22}
              />
            </mesh>
            {[0.095, 0.125, 0.15].map((radius, idx) => (
              <mesh
                key={idx}
                position={[0, 0.0035, 0]}
                rotation={[Math.PI / 2, 0, 0]}
              >
                <torusGeometry args={[radius, 0.0018, 6, 28]} />
                <meshStandardMaterial
                  color="#332d31"
                  roughness={0.25}
                  metalness={0.35}
                />
              </mesh>
            ))}
            {/* Track-colored center label */}
            <mesh position={[0, 0.0038, 0]}>
              <cylinderGeometry args={[0.056, 0.056, 0.003, 20]} />
              <meshStandardMaterial
                color={activeColors.labelColor}
                roughness={0.62}
              />
            </mesh>
            <mesh
              position={[0, 0.0056, 0]}
              rotation={[Math.PI / 2, 0, 0]}
            >
              <torusGeometry args={[0.036, 0.003, 6, 18]} />
              <meshStandardMaterial
                color={activeColors.accentColor}
                roughness={0.55}
              />
            </mesh>
            <mesh position={[0.036, 0.0065, 0]}>
              <cylinderGeometry args={[0.007, 0.007, 0.002, 8]} />
              <meshStandardMaterial color="#fff6e4" roughness={0.5} />
            </mesh>
            <mesh position={[0, 0.012, 0]}>
              <cylinderGeometry args={[0.006, 0.006, 0.022, 8]} />
              <meshStandardMaterial
                color="#ddaa58"
                roughness={0.3}
                metalness={0.65}
              />
            </mesh>
          </group>

          {/* Pivoting Brass Tonearm */}
          <group ref={tonearmRef} position={[0.195, 0.112, -0.135]}>
            <mesh position={[0, -0.01, 0]} castShadow>
              <cylinderGeometry args={[0.032, 0.036, 0.028, 12]} />
              <meshStandardMaterial
                color="#c48a34"
                roughness={0.36}
                metalness={0.6}
              />
            </mesh>
            <mesh position={[0, 0.008, -0.04]} rotation={[Math.PI / 2, 0, 0]}>
              <cylinderGeometry args={[0.014, 0.014, 0.028, 10]} />
              <meshStandardMaterial
                color="#342021"
                roughness={0.4}
                metalness={0.4}
              />
            </mesh>
            <mesh position={[0, 0.008, 0.105]} rotation={[Math.PI / 2, 0, 0]}>
              <cylinderGeometry args={[0.0055, 0.0055, 0.23, 8]} />
              <meshStandardMaterial
                color="#ddaa58"
                roughness={0.3}
                metalness={0.7}
              />
            </mesh>
            <mesh position={[-0.012, 0.006, 0.228]} rotation={[0, 0.35, 0]}>
              <boxGeometry args={[0.022, 0.012, 0.042]} />
              <meshStandardMaterial
                color="#342021"
                roughness={0.45}
                metalness={0.35}
              />
            </mesh>
          </group>

          {/* Brass control knob & warm amber power LED */}
          <mesh position={[0.205, 0.098, 0.135]}>
            <cylinderGeometry args={[0.016, 0.018, 0.016, 12]} />
            <meshStandardMaterial
              color="#ddaa58"
              roughness={0.35}
              metalness={0.6}
            />
          </mesh>
          <mesh position={[0.155, 0.096, 0.145]}>
            <sphereGeometry args={[0.01, 10, 10]} />
            <meshStandardMaterial
              ref={ledMatRef}
              color="#ffd68a"
              emissive="#ff9f33"
              emissiveIntensity={playback.isPlaying ? 1.4 : 0.15}
              roughness={0.25}
            />
          </mesh>
        </group>

        {/* "Now Playing" festive sleeve stand + leaning records on right of tabletop */}
        <group position={[0.37, 0.793, -0.02]}>
          <mesh position={[0, 0.018, 0]} castShadow>
            <boxGeometry args={[0.24, 0.036, 0.14]} />
            <meshStandardMaterial color="#633827" roughness={0.78} />
          </mesh>
          <group position={[0, 0.175, -0.01]} rotation={[-0.18, -0.14, 0]}>
            <mesh castShadow receiveShadow>
              <boxGeometry args={[0.28, 0.28, 0.016]} />
              <meshStandardMaterial
                color={activeColors.sleeveColor}
                roughness={0.72}
              />
            </mesh>
            <mesh position={[0, 0.02, 0.009]}>
              <boxGeometry args={[0.22, 0.13, 0.003]} />
              <meshStandardMaterial color="#fff3d7" roughness={0.78} />
            </mesh>
            <mesh position={[0, 0.02, 0.012]} rotation={[Math.PI / 2, 0, 0]}>
              <cylinderGeometry args={[0.042, 0.042, 0.003, 16]} />
              <meshStandardMaterial
                color={activeColors.labelColor}
                roughness={0.6}
              />
            </mesh>
          </group>
          <mesh
            position={[0.02, 0.165, -0.055]}
            rotation={[-0.26, -0.06, 0.04]}
            castShadow
          >
            <boxGeometry args={[0.27, 0.27, 0.014]} />
            <meshStandardMaterial color="#305944" roughness={0.76} />
          </mesh>
          <mesh
            position={[-0.015, 0.16, -0.095]}
            rotation={[-0.32, 0.04, -0.04]}
            castShadow
          >
            <boxGeometry args={[0.27, 0.27, 0.014]} />
            <meshStandardMaterial color="#c98c3a" roughness={0.76} />
          </mesh>
        </group>

        {/* Gentle floating musical notes while spinning */}
        <FloatingMusicalNote groupRef={note0Ref} color="#ffcf77" />
        <FloatingMusicalNote groupRef={note1Ref} color="#f5a87a" />
        <FloatingMusicalNote groupRef={note2Ref} color="#fff0c2" />

        {/* Cafe-styled floating interaction badge */}
        <Html position={[0, 1.52, 0]} center zIndexRange={[4, 3]}>
          <button
            type="button"
            onClick={openOverlay}
            className={`cursor-pointer whitespace-nowrap rounded-lg border px-3 py-1.5 font-serif text-sm font-semibold shadow-md transition ${
              isNear
                ? "border-white bg-[#fff3d6] text-[#513526]"
                : "border-[#dbaa76] bg-[#345042] text-[#fff3da] hover:bg-[#45674f]"
            }`}
          >
            Vinyl Record Player
            {playback.isPlaying
              ? ` · ${shortLabelTitle}${listening ? " (Listening)" : ""}`
              : " · Paused"}
          </button>
        </Html>
      </group>
    </group>
  );
}

function RecordPlayerOverlay({ onClose }: InteractableOverlayProps) {
  const { selfPlayer } = useWorld();
  const [rawTracks, setRoomTracks] = useRoomLiveState<QueueTrack[]>(
    NAMESPACE,
    QUEUE_KEY,
    INITIAL_QUEUE_TRACKS,
  );
  const [rawPlayback, setRoomPlayback] = useRoomLiveState<RecordPlaybackState>(
    NAMESPACE,
    PLAYBACK_KEY,
    INITIAL_PLAYBACK_STATE,
  );
  const tracks = sanitizeQueueTracks(rawTracks);
  const playback = sanitizePlaybackState(rawPlayback, tracks);
  const { track: currentTrack, index: currentIndex } = resolveCurrentTrack(
    tracks,
    playback.currentTrackId,
  );
  const { listening, source, musicBoxTrackId, volume } = useLocalAudioPrefs();
  const activeMusicBoxTrack = getTrackById(musicBoxTrackId);

  const [urlInput, setUrlInput] = useState("");
  const [titleInput, setTitleInput] = useState("");
  const [queueError, setQueueError] = useState<string | null>(null);

  const actorName = selfPlayer.name.slice(0, 32) || "Cafe Guest";

  const handleTogglePlay = () => {
    const nextPlaying = !playback.isPlaying;
    setRoomPlayback({
      ...playback,
      currentTrackId: currentTrack.id,
      isPlaying: nextPlaying,
      updatedBy: actorName,
    });
    if (!nextPlaying) {
      sharedAudioEngine?.stop();
    } else if (listening && source === "music-box") {
      getOrCreateAudioEngine().start(activeMusicBoxTrack, volume);
    }
  };

  const handleStepTrack = (delta: number) => {
    if (tracks.length === 0) return;
    const nextIndex = (currentIndex + delta + tracks.length) % tracks.length;
    const nextTrack = tracks[nextIndex] ?? currentTrack;
    setRoomPlayback({
      currentTrackId: nextTrack.id,
      isPlaying: true,
      replayNonce: playback.replayNonce + 1,
      updatedBy: actorName,
    });
  };

  const handleSelectQueueTrack = (index: number) => {
    const target = tracks[index];
    if (!target) return;
    setRoomPlayback({
      currentTrackId: target.id,
      isPlaying: true,
      replayNonce: playback.replayNonce + 1,
      updatedBy: actorName,
    });
  };

  const handleRemoveQueueTrack = (index: number) => {
    if (tracks.length <= 1) return;
    const removed = tracks[index];
    const nextTracks = tracks.filter((_, i) => i !== index);
    setRoomTracks(nextTracks);
    if (removed && removed.id === currentTrack.id) {
      const nextTrack = nextTracks[Math.min(index, nextTracks.length - 1)] ?? nextTracks[0];
      setRoomPlayback({
        ...playback,
        currentTrackId: nextTrack.id,
        replayNonce: playback.replayNonce + 1,
        updatedBy: actorName,
      });
    }
  };

  const handleAddYouTube = (e: React.FormEvent) => {
    e.preventDefault();
    setQueueError(null);

    if (tracks.length >= MAX_QUEUE_LENGTH) {
      setQueueError(
        `The record crate is full (${MAX_QUEUE_LENGTH} tracks). Remove one to add another.`,
      );
      return;
    }

    const videoId = parseYouTubeVideoId(urlInput);
    if (!videoId) {
      setQueueError(
        "Please paste a valid YouTube link (youtube.com/watch?v=..., youtu.be/..., or youtube.com/embed/...).",
      );
      return;
    }

    if (tracks.some((t) => t.videoId === videoId)) {
      setQueueError("That YouTube record is already in the room queue.");
      return;
    }

    const cleanTitle =
      titleInput.trim().slice(0, MAX_TITLE_LENGTH) ||
      `YouTube Vinyl #${tracks.length + 1}`;
    const palette = pickPaletteForIndex(tracks.length);

    const newTrack: QueueTrack = {
      id: `yt-${videoId}-${Date.now()}`,
      videoId,
      title: cleanTitle,
      addedBy: actorName,
      ...palette,
    };

    const nextTracks = [...tracks, newTrack];
    if (!fitsQueuePayloadBudget(nextTracks)) {
      setQueueError(
        "Queue size limit reached—remove an older record or use a shorter title.",
      );
      return;
    }

    setRoomTracks(nextTracks);
    setUrlInput("");
    setTitleInput("");
  };

  const handleToggleListen = () => {
    if (listening) {
      updateLocalAudioPrefs({ listening: false }, false);
      return;
    }
    if (!playback.isPlaying) {
      setRoomPlayback({
        ...playback,
        currentTrackId: currentTrack.id,
        isPlaying: true,
        updatedBy: actorName,
      });
    }
    updateLocalAudioPrefs({ listening: true }, true);
  };

  const handleSwitchSource = (nextSource: AudioSourceMode) => {
    updateLocalAudioPrefs({ source: nextSource }, playback.isPlaying);
  };

  const handleSelectMusicBoxTrack = (track: TrackDefinition) => {
    updateLocalAudioPrefs(
      {
        source: "music-box",
        musicBoxTrackId: track.id,
      },
      playback.isPlaying,
    );
  };

  const embedUrl =
    source === "youtube" && listening && playback.isPlaying
      ? buildYouTubeEmbedUrl(currentTrack.videoId, true)
      : null;

  const volumePercent = Math.round(volume * 100);

  return (
    <div className="max-h-[82vh] overflow-y-auto rounded-3xl border border-[#efd4af] bg-[#fff6e4] p-5 text-[#432b21] shadow-2xl backdrop-blur">
      {/* Header */}
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 className="font-serif text-xl font-bold">Vinyl Record Player</h2>
          <p className="text-xs text-[#755d4d]">
            Room-synced YouTube vinyl jukebox &amp; built-in winter music box
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="cursor-pointer rounded-lg px-2 py-0.5 text-xs text-[#755d4d] hover:bg-[#ebdcc4]"
        >
          Close
        </button>
      </div>

      {/* Mode tabs */}
      <div className="mt-3 flex gap-1.5 rounded-xl border border-[#dfc79f] bg-[#f3e2c8] p-1">
        <button
          type="button"
          onClick={() => handleSwitchSource("youtube")}
          className={`flex-1 cursor-pointer rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${
            source === "youtube"
              ? "bg-[#345042] text-[#fff3da] shadow-sm"
              : "text-[#5c3c28] hover:bg-[#e8d2b1]"
          }`}
        >
          YouTube Jukebox ({tracks.length})
        </button>
        <button
          type="button"
          onClick={() => handleSwitchSource("music-box")}
          className={`flex-1 cursor-pointer rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${
            source === "music-box"
              ? "bg-[#345042] text-[#fff3da] shadow-sm"
              : "text-[#5c3c28] hover:bg-[#e8d2b1]"
          }`}
        >
          Cozy Music Box (Built-in)
        </button>
      </div>

      {/* Shared Now Spinning status + controls */}
      <div className="mt-3 flex flex-col gap-2.5 rounded-xl border border-[#dfc79f] bg-[#f3e2c8] p-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2.5">
            <span
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-2 border-[#1c191b] shadow-inner"
              style={{
                backgroundColor:
                  source === "music-box"
                    ? activeMusicBoxTrack.labelColor
                    : currentTrack.labelColor,
              }}
              aria-hidden="true"
            >
              <span className="h-2 w-2 rounded-full bg-[#fff6e4]" />
            </span>
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold text-[#432b21]">
                {playback.isPlaying ? "Now spinning: " : "On the platter: "}
                <span className="text-[#b13d35]">
                  {source === "music-box"
                    ? activeMusicBoxTrack.title
                    : currentTrack.title}
                </span>
              </div>
              <div className="truncate text-[11px] text-[#6e5342]">
                {source === "music-box"
                  ? `${activeMusicBoxTrack.subtitle} · offline Web Audio`
                  : `Added by ${currentTrack.addedBy}${
                      playback.updatedBy
                        ? ` · last updated by ${playback.updatedBy}`
                        : ""
                    }`}
              </div>
            </div>
          </div>
        </div>

        {/* Transport & local opt-in listening bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#e2caa5] pt-2.5">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleToggleListen}
              className={`cursor-pointer rounded-lg px-3 py-1.5 text-xs font-semibold shadow-sm transition ${
                listening
                  ? "bg-[#b13d35] text-[#fff6e4] hover:bg-[#99332c]"
                  : "bg-[#345042] text-[#fff3da] hover:bg-[#45674f]"
              }`}
            >
              {listening
                ? "Mute Local Audio"
                : playback.isPlaying
                  ? "Listen Locally"
                  : "Play & Listen"}
            </button>

            <button
              type="button"
              onClick={handleTogglePlay}
              className="cursor-pointer rounded-lg border border-[#c9ab80] bg-[#fffdf6] px-2.5 py-1.5 text-xs font-semibold text-[#513526] transition hover:bg-[#f9e6cc]"
            >
              {playback.isPlaying ? "Pause" : "Spin"}
            </button>
          </div>

          {source === "youtube" ? (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => handleStepTrack(-1)}
                disabled={tracks.length <= 1}
                className="cursor-pointer rounded-lg border border-[#c9ab80] bg-[#fffdf6] px-2.5 py-1.5 text-xs font-semibold text-[#513526] transition hover:bg-[#f9e6cc] disabled:cursor-not-allowed disabled:opacity-50"
              >
                Prev
              </button>
              <button
                type="button"
                onClick={() => handleStepTrack(1)}
                disabled={tracks.length <= 1}
                className="cursor-pointer rounded-lg border border-[#c9ab80] bg-[#fffdf6] px-2.5 py-1.5 text-xs font-semibold text-[#513526] transition hover:bg-[#f9e6cc] disabled:cursor-not-allowed disabled:opacity-50"
              >
                Skip / Next
              </button>
            </div>
          ) : (
            <label className="flex items-center gap-2 text-xs text-[#5c3c28]">
              <span className="font-medium">Volume</span>
              <input
                type="range"
                min={0}
                max={100}
                step={1}
                value={volumePercent}
                onChange={(e) => setLocalVolume(Number(e.target.value) / 100)}
                aria-label="Music box volume"
                className="h-1.5 w-24 cursor-pointer accent-[#345042]"
              />
              <span className="w-8 text-right text-[11px] tabular-nums text-[#755d4d]">
                {volumePercent}%
              </span>
            </label>
          )}
        </div>
      </div>

      {source === "youtube" ? (
        <>
          {/* Safe opt-in YouTube nocookie embed (never rendered until visitor clicks Listen) */}
          {embedUrl ? (
            <div className="mt-3 overflow-hidden rounded-xl border border-[#dfc79f] bg-[#1c191b] shadow-inner">
              <iframe
                key={`${currentTrack.videoId}-${playback.replayNonce}`}
                src={embedUrl}
                title={currentTrack.title}
                className="h-44 w-full border-0"
                allow="autoplay; encrypted-media; picture-in-picture"
                referrerPolicy="strict-origin-when-cross-origin"
                allowFullScreen
              />
            </div>
          ) : (
            <div className="mt-3 rounded-xl border border-dashed border-[#d8bd94] bg-[#fbf0db] px-3 py-2.5 text-xs text-[#634838]">
              {listening && !playback.isPlaying
                ? "Turntable is paused—click Spin or pick a record below to resume."
                : "Audio starts muted for every guest. Click Listen Locally to load the YouTube player, or switch to Cozy Music Box for instant built-in winter tunes."}
            </div>
          )}

          {/* Queue a YouTube URL form */}
          <form
            onSubmit={handleAddYouTube}
            className="mt-3 flex flex-col gap-2 rounded-xl border border-[#dfc79f] bg-[#f3e2c8] p-3"
          >
            <p className="text-[11px] font-semibold uppercase tracking-wider text-[#396049]">
              Queue a YouTube Record
            </p>
            <div className="flex flex-col gap-1.5 sm:flex-row">
              <input
                type="url"
                value={urlInput}
                onChange={(e) => {
                  setUrlInput(e.target.value);
                  if (queueError) setQueueError(null);
                }}
                placeholder="Paste YouTube URL (youtube.com/watch?v=... or youtu.be/...)"
                aria-label="YouTube URL"
                className="flex-1 rounded-lg border border-[#dfc79f] bg-[#fffdf6] px-2.5 py-1.5 text-xs text-[#432b21] placeholder-[#9b8270] outline-none focus:border-[#396049]"
              />
              <input
                type="text"
                value={titleInput}
                onChange={(e) => setTitleInput(e.target.value)}
                maxLength={MAX_TITLE_LENGTH}
                placeholder="Optional title"
                aria-label="Optional track title"
                className="sm:w-36 rounded-lg border border-[#dfc79f] bg-[#fffdf6] px-2.5 py-1.5 text-xs text-[#432b21] placeholder-[#9b8270] outline-none focus:border-[#396049]"
              />
              <button
                type="submit"
                disabled={
                  urlInput.trim().length === 0 ||
                  tracks.length >= MAX_QUEUE_LENGTH
                }
                className="cursor-pointer shrink-0 rounded-lg bg-[#345042] px-3 py-1.5 text-xs font-semibold text-[#fff3da] transition hover:bg-[#45674f] disabled:cursor-not-allowed disabled:opacity-50"
              >
                Queue
              </button>
            </div>
            {queueError && (
              <p className="text-[11px] text-[#a6362e]">{queueError}</p>
            )}
          </form>

          {/* Shared room queue list */}
          <div className="mt-3 border-t border-[#e5cda8] pt-3">
            <div className="mb-1.5 flex items-center justify-between">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-[#396049]">
                Shared Record Crate ({tracks.length}/{MAX_QUEUE_LENGTH})
              </p>
              <span className="text-[10px] text-[#8a705f]">
                Click any record to spin it for the room
              </span>
            </div>
            <div className="flex max-h-40 flex-col gap-1.5 overflow-y-auto pr-1">
              {tracks.map((track, idx) => {
                const isCurrent = idx === currentIndex;
                return (
                  <div
                    key={track.id}
                    className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-xs transition ${
                      isCurrent
                        ? "border-[#345042] bg-[#f5e7ce]"
                        : "border-[#dfc79f] bg-[#fffdf6] hover:border-[#a67d54]"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => handleSelectQueueTrack(idx)}
                      className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left"
                    >
                      <span
                        className="h-3 w-3 shrink-0 rounded-full border border-[#1c191b]"
                        style={{ backgroundColor: track.labelColor }}
                        aria-hidden="true"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-semibold text-[#395b41]">
                          {isCurrent && playback.isPlaying ? "♪ " : ""}
                          {track.title}
                        </span>
                        <span className="block truncate text-[10px] text-[#755d4d]">
                          Queued by {track.addedBy}
                        </span>
                      </span>
                    </button>
                    {tracks.length > 1 && (
                      <button
                        type="button"
                        onClick={() => handleRemoveQueueTrack(idx)}
                        aria-label={`Remove ${track.title}`}
                        className="cursor-pointer shrink-0 rounded px-1.5 py-0.5 text-[10px] text-[#8a705f] hover:bg-[#ebdcc4] hover:text-[#a6362e]"
                      >
                        Remove
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </>
      ) : (
        /* Built-in Cozy Music Box (Web Audio fallback) */
        <div className="mt-3">
          <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#396049]">
            Built-in Winter Music Box (Zero External Audio)
          </p>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {MUSIC_BOX_TRACKS.map((track) => {
              const isSelected = track.id === activeMusicBoxTrack.id;
              return (
                <button
                  key={track.id}
                  type="button"
                  onClick={() => handleSelectMusicBoxTrack(track)}
                  className={`cursor-pointer rounded-xl border p-2.5 text-left transition ${
                    isSelected
                      ? "border-[#345042] bg-[#f5e7ce] ring-1 ring-[#345042]/30"
                      : "border-[#dfc79f] bg-[#fffdf6] hover:border-[#a67d54] hover:bg-[#f9e6cc]"
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <span
                      className="h-3.5 w-3.5 shrink-0 rounded-full border border-[#1c191b]"
                      style={{ backgroundColor: track.labelColor }}
                      aria-hidden="true"
                    />
                    <span className="truncate text-sm font-semibold text-[#395b41]">
                      {track.title}
                    </span>
                  </div>
                  <div className="mt-0.5 text-[11px] font-medium text-[#8a5734]">
                    {track.subtitle}
                  </div>
                  <div className="mt-0.5 text-[11px] leading-snug text-[#755d4d]">
                    {track.description}
                  </div>
                </button>
              );
            })}
          </div>
          <p className="mt-2.5 text-[11px] text-[#755d4d]">
            {listening
              ? "Built-in Music Box keeps playing softly as you stroll around the cafe."
              : "Works offline even if YouTube is blocked—click Play & Listen to hear gentle winter melodies."}
          </p>
        </div>
      )}
    </div>
  );
}

export default defineInteractable({
  slug: "record-player",
  roomSlug: "tavern",
  title: "Vinyl Record Player",
  promptLabel: "Spin a winter record",
  position: [-2.05, 0, 2.25],
  interactionRadius: 2.2,
  Component: RecordPlayerMesh,
  Overlay: RecordPlayerOverlay,
});

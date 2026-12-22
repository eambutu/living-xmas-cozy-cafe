"use client";

import React, { useRef, useState } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import {
  AMBIENT_CATALOG,
  defineInteractable,
  MenuSheet,
  MenuRule,
  MenuAction,
  MenuTabs,
  useWorld,
  type InteractableOverlayProps,
  MUSIC_BOX_TRACKS,
  MAX_QUEUE_LENGTH,
  fitsQueuePayloadBudget,
  resolveSyncedPlayback,
  type QueueTrack,
} from "@sdk";
import { MusicVolumeSlider, useVinyl } from "@sdk/vinyl/player";
import "./player.css";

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

function RecordPlayerMesh() {
  const { playback, record: activeColors } = useVinyl();

  const vinylRef = useRef<THREE.Group>(null);
  const tonearmRef = useRef<THREE.Group>(null);
  const ledMatRef = useRef<THREE.MeshStandardMaterial>(null);
  const note0Ref = useRef<THREE.Group>(null);
  const note1Ref = useRef<THREE.Group>(null);
  const note2Ref = useRef<THREE.Group>(null);
  const isPlayingRef = useRef(playback.isPlaying);
  isPlayingRef.current = playback.isPlaying;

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

      <group>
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
      </group>
    </group>
  );
}

function RecordPlayerOverlay({ onClose }: InteractableOverlayProps) {
  const { selfPlayer, serverNow } = useWorld();
  const {
    tracks,
    playback,
    syncedTrack,
    syncedIndex,
    setRoomTracks,
    setRoomPlayback,
    listening,
    soundMuted,
    source,
    activeMusicBoxTrack,
    activeAmbientTrack,
    record,
    updatePrefs,
    audioStatus,
    retryAudio,
  } = useVinyl();

  const addButton = useRef<HTMLButtonElement>(null);
  const [adding, setAdding] = useState(false);

  const actorName = selfPlayer.name.slice(0, 32) || "Cafe Guest";
  const missingCatalogTracks = AMBIENT_CATALOG.filter(
    (item) => !tracks.some((queued) => queued.id === item.id),
  );

  const handleTogglePlay = () => {
    const now = serverNow();
    if (playback.isPlaying) {
      const synced = resolveSyncedPlayback(tracks, playback, now);
      setRoomPlayback({
        currentTrackId: synced.track.id,
        isPlaying: false,
        startedAt: null,
        pausedAtSec: synced.positionSec,
        updatedBy: actorName,
      });
      return;
    }
    const resumeOffset = playback.pausedAtSec || 0;
    setRoomPlayback({
      currentTrackId: syncedTrack.id,
      isPlaying: true,
      startedAt: now - Math.round(resumeOffset * 1000),
      pausedAtSec: resumeOffset,
      updatedBy: actorName,
    });
  };

  const handleStepTrack = (delta: number) => {
    if (tracks.length === 0) return;
    const activeIndex = tracks.findIndex((t) => t.id === activeAmbientTrack.id);
    const baseIndex = activeIndex >= 0 ? activeIndex : syncedIndex;
    const nextIndex = (baseIndex + delta + tracks.length) % tracks.length;
    const nextTrack = tracks[nextIndex] ?? syncedTrack;
    setRoomPlayback({
      currentTrackId: nextTrack.id,
      isPlaying: true,
      startedAt: serverNow(),
      pausedAtSec: 0,
      updatedBy: actorName,
    });
  };

  const handleSelectQueueTrack = (index: number) => {
    const target = tracks[index];
    if (!target) return;
    if (target.id === syncedTrack.id && playback.isPlaying) return;
    setRoomPlayback({
      currentTrackId: target.id,
      isPlaying: true,
      startedAt: serverNow(),
      pausedAtSec: 0,
      updatedBy: actorName,
    });
  };

  const handleRemoveQueueTrack = (index: number) => {
    if (tracks.length <= 1) return;
    const now = serverNow();
    const synced = resolveSyncedPlayback(tracks, playback, now);
    const removed = tracks[index];
    const nextTracks = tracks.filter((_, i) => i !== index);
    setRoomTracks(nextTracks);
    if (removed && removed.id === synced.track.id) {
      const nextTrack = nextTracks[index % nextTracks.length] ?? nextTracks[0];
      setRoomPlayback({
        currentTrackId: nextTrack.id,
        isPlaying: playback.isPlaying,
        startedAt: playback.isPlaying ? now : null,
        pausedAtSec: 0,
        updatedBy: actorName,
      });
    } else if (playback.isPlaying) {
      // Re-anchor to the song currently playing so editing earlier crate entries never jumps playback.
      setRoomPlayback({
        currentTrackId: synced.track.id,
        isPlaying: true,
        startedAt: now - Math.round(synced.positionSec * 1000),
        pausedAtSec: synced.positionSec,
        updatedBy: actorName,
      });
    }
  };

  const handleAddCatalogTrack = (track: QueueTrack) => {
    if (tracks.length >= MAX_QUEUE_LENGTH) return;
    if (tracks.some((t) => t.id === track.id)) return;
    const nextTracks = [...tracks, track];
    if (!fitsQueuePayloadBudget(nextTracks)) return;
    const now = serverNow();
    const synced = resolveSyncedPlayback(tracks, playback, now);
    setRoomTracks(nextTracks);
    if (playback.isPlaying) {
      setRoomPlayback({
        currentTrackId: synced.track.id,
        isPlaying: true,
        startedAt: now - Math.round(synced.positionSec * 1000),
        pausedAtSec: synced.positionSec,
        updatedBy: actorName,
      });
    }
    if (missingCatalogTracks.length <= 1) {
      setAdding(false);
      addButton.current?.focus();
    }
  };

  const handleToggleListen = () => {
    if (listening) {
      updatePrefs({ muted: true });
      return;
    }
    if (!playback.isPlaying) {
      const now = serverNow();
      const resumeOffset = playback.pausedAtSec || 0;
      setRoomPlayback({
        currentTrackId: syncedTrack.id,
        isPlaying: true,
        startedAt: now - Math.round(resumeOffset * 1000),
        pausedAtSec: resumeOffset,
        updatedBy: actorName,
      });
    }
    updatePrefs({ muted: false });
  };

  return (
    <MenuSheet
      className="listening-bar"
      title="Vinyl Record Player"
      eyebrow="Listening bar"
      onClose={onClose}
    >
      <MenuTabs label="Music source">
        <button
          type="button"
          aria-pressed={source === "ambient"}
          onClick={() => updatePrefs({ source: "ambient" })}
        >
          Tavern Radio
        </button>
        <button
          type="button"
          aria-pressed={source === "music-box"}
          onClick={() => updatePrefs({ source: "music-box" })}
        >
          Cozy Music Box<span className="sr-only"> (Built-in)</span>
        </button>
      </MenuTabs>

      <div className="flex items-center gap-3 py-2">
        <div
          className="platter"
          aria-hidden="true"
          data-playing={playback.isPlaying}
        >
          <div className="platter-record">
            <span style={{ backgroundColor: record.labelColor }} />
          </div>
          <svg
            viewBox="0 0 34 80"
            fill="none"
            stroke="#59391e"
            strokeLinejoin="round"
          >
            <circle cx="23" cy="11" r="10" fill="#9e6d3d" />
            <path d="M23 10v39L9 68" strokeWidth="6" />
            <path d="M23 10v39L9 68" stroke="#f2c779" strokeWidth="3.5" />
            <circle cx="23" cy="11" r="6" fill="#f5d590" />
            <path d="m21 13 4-4" strokeWidth="2" />
            <path d="m1 72 9-13 8 5-9 13z" fill="#c88941" />
          </svg>
        </div>
        <div className="min-w-0" aria-live="polite">
          <p className="menu-caption text-[var(--berry)]">
            {playback.isPlaying ? "Now spinning" : "On the platter"}
          </p>
          <h3 className="font-serif text-lg leading-[1.12] font-semibold tracking-tight text-balance">
            {record.title}
          </h3>
          {source === "ambient" && (
            <p className="mt-0.5 truncate text-xs text-[var(--cocoa)]">
              {activeAmbientTrack.artist} · {activeAmbientTrack.license}
            </p>
          )}
        </div>
      </div>

      <div className="transport" role="group" aria-label="Playback controls">
        <MenuAction
          onClick={handleToggleListen}
          aria-pressed={listening}
          disabled={soundMuted}
        >
          {listening
            ? "Mute Local Audio"
            : playback.isPlaying
              ? "Listen Locally"
              : "Play & Listen"}
        </MenuAction>
        {source === "ambient" && (
          <button
            type="button"
            aria-label="Prev"
            title="Prev"
            onClick={() => handleStepTrack(-1)}
            disabled={tracks.length <= 1}
            className="menu-key"
          >
            <svg
              aria-hidden="true"
              width="16"
              height="16"
              viewBox="0 0 16 16"
              fill="currentColor"
            >
              <path d="M2 2h2v12H2zm12 0L5 8l9 6z" />
            </svg>
          </button>
        )}
        <button
          type="button"
          onClick={handleTogglePlay}
          title={
            playback.isPlaying ? "Pause for the room" : "Play for the room"
          }
          className="menu-key gap-1.5"
        >
          <svg
            aria-hidden="true"
            width="12"
            height="12"
            viewBox="0 0 12 12"
            fill="currentColor"
          >
            <path
              d={
                playback.isPlaying
                  ? "M1 1h4v10H1zm6 0h4v10H7z"
                  : "M1 0v12l10-6z"
              }
            />
          </svg>
          {playback.isPlaying ? "Pause" : "Play"}
        </button>
        {source === "ambient" && (
          <button
            type="button"
            aria-label="Skip / Next"
            title="Skip / Next"
            onClick={() => handleStepTrack(1)}
            disabled={tracks.length <= 1}
            className="menu-key"
          >
            <svg
              aria-hidden="true"
              width="16"
              height="16"
              viewBox="0 0 16 16"
              fill="currentColor"
            >
              <path d="M12 2h2v12h-2zM2 2l9 6-9 6z" />
            </svg>
          </button>
        )}
      </div>

      <MusicVolumeSlider />
      {source === "ambient" && audioStatus === "unavailable" && !soundMuted && (
        <div className="mt-2 flex flex-wrap items-center gap-2" role="status">
          <span className="menu-note flex-1">
            Ambient audio couldn&apos;t load right now.
          </span>
          <button type="button" className="menu-key" onClick={retryAudio}>
            Retry audio
          </button>
          <button
            type="button"
            className="menu-key"
            onClick={() => updatePrefs({ muted: true })}
          >
            Keep music muted
          </button>
        </div>
      )}
      {soundMuted && (
        <p className="menu-note mt-2">
          Enable Cafe sound in Your character to listen.
        </p>
      )}
      {source === "ambient" ? (
        <>
          <div className="flex items-center justify-between gap-2 border-t border-[var(--hairline)]">
            <h3 className="menu-caption text-[var(--pine)]">
              Shared crate · {tracks.length}/{MAX_QUEUE_LENGTH}
            </h3>
            {missingCatalogTracks.length > 0 && (
              <button
                ref={addButton}
                type="button"
                aria-expanded={adding}
                aria-controls="restore-crate-tracks"
                className="min-h-10 font-bold text-[var(--berry)]"
                onClick={() => setAdding(!adding)}
              >
                {adding ? "Done" : "+ Add from library"}
              </button>
            )}
          </div>
          {missingCatalogTracks.length > 0 && (
            <div id="restore-crate-tracks" hidden={!adding}>
              <ul aria-label="House crate library" className="mb-2">
                {missingCatalogTracks.map((track) => (
                  <li key={track.id} className="menu-row">
                    <span
                      className="size-3.5 shrink-0 rounded-full border-[3px] border-[#29221e]"
                      style={{ backgroundColor: track.labelColor }}
                      aria-hidden="true"
                    />
                    <span className="min-w-0 flex-1">
                      <strong className="block truncate leading-tight">
                        {track.title}
                      </strong>
                      <span className="block truncate text-xs text-[var(--cocoa)]">
                        {track.artist} · {track.license}
                      </span>
                    </span>
                    <button
                      type="button"
                      className="menu-key"
                      onClick={() => handleAddCatalogTrack(track)}
                    >
                      Add
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <ol aria-label="Shared record crate">
            {tracks.map((track, idx) => (
              <li key={track.id} className="menu-row">
                <button
                  type="button"
                  aria-current={idx === syncedIndex}
                  onClick={() => handleSelectQueueTrack(idx)}
                  className="flex min-w-0 flex-1 items-center gap-2.5 text-left text-[var(--pine)] aria-current:text-[var(--berry)]"
                >
                  <span
                    aria-hidden="true"
                    className="shrink-0 font-mono text-sm"
                  >
                    {String(idx + 1).padStart(2, "0")}
                  </span>
                  <span
                    className="size-3.5 shrink-0 rounded-full border-[3px] border-[#29221e]"
                    style={{ backgroundColor: track.labelColor }}
                    aria-hidden="true"
                  />
                  <span className="min-w-0 flex-1">
                    <strong className="block leading-tight">
                      {idx === syncedIndex && playback.isPlaying ? "♪ " : ""}
                      {track.title}
                    </strong>
                    <span className="block truncate text-[11px] font-normal text-[var(--cocoa)]">
                      {track.artist} · {track.license}
                    </span>
                  </span>
                </button>
                {tracks.length > 1 && (
                  <button
                    type="button"
                    onClick={() => handleRemoveQueueTrack(idx)}
                    aria-label={`Remove ${track.title}`}
                    title={`Remove ${track.title}`}
                    className="grid size-9 shrink-0 place-items-center text-[var(--cocoa)] hover:text-[var(--berry)]"
                  >
                    <svg
                      aria-hidden="true"
                      width="17"
                      height="17"
                      viewBox="0 0 18 18"
                      stroke="currentColor"
                      fill="none"
                      strokeWidth="1.5"
                    >
                      <circle cx="9" cy="9" r="7" />
                      <path d="M5 9h8" />
                    </svg>
                  </button>
                )}
              </li>
            ))}
          </ol>
          <p className="menu-note mt-2">
            {activeAmbientTrack.attribution} ({activeAmbientTrack.license}).
          </p>
        </>
      ) : (
        <>
          <MenuRule>Built-in Winter Music Box</MenuRule>
          {MUSIC_BOX_TRACKS.map((track) => (
            <button
              key={track.id}
              type="button"
              aria-pressed={track.id === activeMusicBoxTrack.id}
              onClick={() => updatePrefs({ musicBoxTrackId: track.id })}
              className="menu-row"
            >
              <span
                className="size-4 shrink-0 rounded-full border-4 border-[#29221e]"
                style={{ backgroundColor: track.labelColor }}
                aria-hidden="true"
              />
              <span>
                <strong className="block font-serif text-base">
                  {track.title}
                </strong>
                <span className="block text-xs font-semibold">
                  {track.subtitle}
                </span>
              </span>
            </button>
          ))}
        </>
      )}
    </MenuSheet>
  );
}

export default defineInteractable({
  slug: "record-player",
  roomSlug: "tavern",
  title: "Vinyl Record Player",
  promptLabel: "Play a record",
  cue: { anchor: [0, 1.73, 0], radii: [0.94, 0.72] },
  position: [-8.05, 0, 9.75],
  interactionRadius: 2.2,
  Component: RecordPlayerMesh,
  Overlay: RecordPlayerOverlay,
});

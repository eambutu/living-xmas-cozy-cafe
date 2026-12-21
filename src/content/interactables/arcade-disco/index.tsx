"use client";

import { useRef, useState } from "react";
import { useFrame } from "@react-three/fiber";
import type { Mesh } from "three";
import {
  defineInteractable, DISCO_FLOOR, DISCO_PARTNERS, discoBeat, DiscoListeningControls, MenuRule, MenuSheet,
  DISCO_COOLDOWN_MS, DISCO_LEAD_MS,
  MUSIC_BOX_TRACKS, paint, useDiscoSong, usePainting, useRoomLiveState, useWorld,
  type InteractableOverlayProps,
} from "@sdk";

function mirrors() {
  return paint(768, 384, ctx => {
    const glass = ["#ffd88a", "#ff9f96", "#a8ebe2", "#99b8e7", "#e3c1ef", "#fff8dc"];
    ctx.fillStyle = "#514161";
    ctx.fillRect(0, 0, 768, 384);
    for (let y = 0; y < 12; y++) {
      for (let x = 0; x < 24; x++) {
        const hue = Math.floor(x / 3 + y + Math.sin(x * 15 + y * 9) * 2 + 6);
        ctx.fillStyle = glass[hue % glass.length];
        ctx.fillRect(x * 32, y * 32, 29, 29);
        ctx.fillStyle = "#ffffff99";
        ctx.fillRect(x * 32, y * 32, 29, 4);
      }
    }
  });
}

function MirrorBall() {
  const map = usePainting(mirrors);
  const ball = useRef<Mesh>(null);
  const song = useDiscoSong();
  const { serverNow } = useWorld();
  const [motion] = useState(() => window.matchMedia("(prefers-reduced-motion: reduce)"));
  useFrame(() => {
    if (ball.current && song && !motion.matches) {
      ball.current.rotation.y = discoBeat(song, serverNow()) * Math.PI / 12;
    }
  });
  return (
    <group position={[0, 3.68, -1.2]}>
      <mesh position-y={1.5}>
        <cylinderGeometry args={[0.018, 0.018, 2.4, 8]} />
        <meshStandardMaterial color="#714432" />
      </mesh>
      <mesh position-y={0.41}>
        <cylinderGeometry args={[0.09, 0.16, 0.16, 12]} />
        <meshStandardMaterial color="#ffc269" />
      </mesh>
      <mesh ref={ball} name="mirror-ball">
        <sphereGeometry args={[0.43, 24, 12]} />
        <meshStandardMaterial map={map} emissiveMap={map} emissive="#ffffff" emissiveIntensity={0.45}
          roughness={0.25} flatShading />
      </mesh>
    </group>
  );
}

function Requests({ onClose }: InteractableOverlayProps) {
  const { serverNow } = useWorld();
  const [, request] = useRoomLiveState<unknown>("arcade-disco", "song", null);
  const song = useDiscoSong();
  const remaining = Math.ceil(((song?.startedAt ?? 0) - DISCO_LEAD_MS + DISCO_COOLDOWN_MS - serverNow()) / 1000);
  return (
    <MenuSheet title="Arcade Disco" eyebrow="Backroom · Music box" onClose={onClose}>
      <p className="menu-aside">Stand on the glowing tiles to dance with the plushies.</p>
      <MenuRule>Pick a song for the arcade</MenuRule>
      <p className="menu-note">{remaining > 0 ? `Next request in ${remaining}s.` :
        "Your pick plays for everyone listening here, not in the Tavern."}</p>
      <div aria-live="polite">
        {MUSIC_BOX_TRACKS.map(track => {
          const current = song?.track.id === track.id;
          return (
            <button key={track.id} type="button" className="menu-row cursor-pointer"
              aria-pressed={current} disabled={current || remaining > 0}
              onClick={() => request({ id: track.id, startedAt: Math.round(serverNow()) + DISCO_LEAD_MS })}>
              <span aria-hidden className="size-5 shrink-0 rounded-full border-[6px] border-[#432b31]"
                style={{ background: track.labelColor }} />
              <span className="flex-1">
                <strong>{track.title}</strong>
                <span className="menu-note block">{track.subtitle} · {track.bpm} BPM</span>
              </span>
              {current && <span className="menu-caption">Playing</span>}
            </button>
          );
        })}
      </div>
      <MenuRule>Your sound</MenuRule>
      <DiscoListeningControls />
    </MenuSheet>
  );
}

export default defineInteractable({
  slug: "arcade-disco",
  roomSlug: "arcade",
  title: "Arcade Disco",
  promptLabel: "Pick a dance song",
  hint: "Stand on the light-up floor to dance. Pick a song under the mirror ball.",
  position: [DISCO_FLOOR.x, 0, DISCO_FLOOR.z],
  interactionRadius: 2.65,
  cue: { anchor: [0, 4.32, -1.2], radii: [2.36, 1.6] },
  colliders: DISCO_PARTNERS,
  Component: MirrorBall,
  Overlay: Requests,
});

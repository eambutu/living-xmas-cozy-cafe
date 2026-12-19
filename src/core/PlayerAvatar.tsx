"use client";

import { useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { Html } from "@react-three/drei";
import * as THREE from "three";
import type { PlayerState, SpatialChatEntry } from "@/sdk/types";
import { CharacterModel } from "./avatars/CharacterModels";
import { resolveAvatar } from "./avatars/catalog";

interface PlayerAvatarProps {
  player: PlayerState;
  isSelf: boolean;
  bubble?: SpatialChatEntry;
}

export function PlayerAvatar({ player, isSelf, bubble }: PlayerAvatarProps) {
  const root = useRef<THREE.Group>(null);
  const body = useRef<THREE.Group>(null);
  const feet = useRef<THREE.Group>(null);
  const start = useRef(player.position);
  const target = useRef(new THREE.Vector3());
  const stride = useRef(0);

  useFrame(({ clock }, delta) => {
    if (!root.current || !body.current || !feet.current) return;
    const actor = root.current;
    target.current.set(...player.position);
    const follow = isSelf ? 1 : 1 - Math.exp(-delta * 12);
    const distance = actor.position.distanceTo(target.current) * follow;
    actor.position.lerp(target.current, follow);
    const angle = player.rotationY - actor.rotation.y;
    actor.rotation.y += Math.atan2(Math.sin(angle), Math.cos(angle)) * follow;
    stride.current += distance * 5;
    const step = distance > 0.002 ? Math.sin(stride.current) : 0;
    body.current.position.y = 0.015 * Math.sin(clock.elapsedTime * 2.4) + Math.abs(step) * 0.065;
    body.current.rotation.z = step * 0.055;
    feet.current.rotation.y = step * 0.7;
  });

  return (
    <group ref={root} position={start.current}>
      <mesh position={[0, 0.028, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <circleGeometry args={[0.456, 32]} />
        <meshBasicMaterial color="#321814" transparent opacity={0.28} depthWrite={false} />
      </mesh>
      <CharacterModel player={player} body={body} feet={feet} />
      <Html position={[0, 2.68, 0]} center zIndexRange={[8, 6]} style={{ pointerEvents: "none" }}>
        <div data-avatar-id={resolveAvatar(player.avatarId)} className="relative flex items-center gap-1 rounded-full bg-[#40281f]/80 px-2.5 py-1 text-[11px] font-semibold text-[#fff4dd] shadow-sm whitespace-nowrap select-none">
          {bubble && (
            <div
              className="absolute bottom-full left-1/2 mb-2 w-max max-w-52 -translate-x-1/2 rounded-2xl bg-[#fff7df] px-3 py-2 text-center text-sm whitespace-normal text-[#472b22] shadow-lg wrap-anywhere"
              style={{ opacity: Math.max(0.25, bubble.clarity) }}
            >
              {bubble.text}
            </div>
          )}
          {player.name}
          {player.role === "bartender" && <span className="text-amber-200"> · Bartender</span>}
          {player.heldItem && <span> · {player.heldItem}</span>}
        </div>
      </Html>
    </group>
  );
}

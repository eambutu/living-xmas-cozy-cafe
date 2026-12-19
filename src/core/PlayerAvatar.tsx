"use client";

import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { Html } from "@react-three/drei";
import * as THREE from "three";
import type { Consumable, PlayerState, Seat, SpatialChatEntry } from "@/sdk/types";
import { CharacterModel } from "./avatars/CharacterModels";
import { resolveAvatar } from "./avatars/catalog";
import { SceneLabels } from "./SceneLabels";

interface PlayerAvatarProps {
  player: PlayerState;
  isSelf: boolean;
  bubble?: SpatialChatEntry;
  seat?: Seat;
  item?: Consumable;
}

export function PlayerAvatar({ player, isSelf, bubble, seat, item }: PlayerAvatarProps) {
  const root = useRef<THREE.Group>(null);
  const figure = useRef<THREE.Group>(null);
  const seated = useRef(seat ? 1 : 0);
  const height = useRef(0);
  const body = useRef<THREE.Group>(null);
  const feet = useRef<THREE.Group>(null);
  const start = useRef(player.position);
  const target = useMemo(() => new THREE.Vector3(), []);
  const stride = useRef(0);

  useFrame(({ clock }, delta) => {
    if (!root.current || !figure.current || !body.current || !feet.current) return;
    const actor = root.current;
    target.set(...player.position);
    const transitioning = seat || seated.current > 0.01;
    // A change of station is a jump across the bar. Interpolating that jump
    // would drag the guest through the counter, especially for other guests.
    const changedStation = actor.position.distanceToSquared(target) > 4;
    const follow = changedStation || (isSelf && !transitioning) ? 1 : 1 - Math.exp(-delta * 11);
    const distance = actor.position.distanceTo(target) * follow;
    actor.position.lerp(target, follow);
    const angle = player.rotationY - actor.rotation.y;
    actor.rotation.y += Math.atan2(Math.sin(angle), Math.cos(angle)) * (1 - Math.exp(-delta * 16));
    if (seat) height.current = seat.height;
    seated.current = THREE.MathUtils.damp(seated.current, seat ? 1 : 0, 10, delta);
    const pose = seated.current;
    figure.current.position.y = pose * (height.current - 0.26) + Math.sin(pose * Math.PI) * 0.18;
    stride.current += distance * 5;
    const step = !transitioning && distance > 0.002 ? Math.sin(stride.current) : 0;
    body.current.position.y = 0.015 * Math.sin(clock.elapsedTime * 2.4) + Math.abs(step) * 0.065;
    body.current.rotation.z = step * 0.055 + Math.sin(clock.elapsedTime * 1.96) * pose * 0.024;
    feet.current.position.set(0, 0.38 + pose * 0.058, pose * 0.108);
    feet.current.rotation.x = -pose * 1.48 + Math.sin(clock.elapsedTime * 2.7) * pose * 0.045;
    feet.current.rotation.y = step * 0.7;
  });

  return (
    <group ref={root} name={isSelf ? "local-player" : player.id} position={start.current}>
      <mesh position={[0, 0.028, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <circleGeometry args={[0.456, 32]} />
        <meshBasicMaterial color="#321814" transparent opacity={0.28} depthWrite={false} />
      </mesh>
      <group ref={figure} name="pose">
        {isSelf && <SceneLabels pose={figure} />}
        <CharacterModel
          body={body}
          feet={feet}
          avatarId={player.avatarId}
          color={player.color}
          hatColor={player.hatColor}
          heldItem={player.heldItem}
          portionsLeft={player.portionsLeft}
          item={item}
        />
        <Html position={[0, 2.68, 0]} center zIndexRange={[8, 6]} style={{ pointerEvents: "none" }}>
          <div data-avatar-id={resolveAvatar(player.avatarId)} className="relative flex items-center gap-1 rounded-full border border-[#ffdda2] bg-[#432619]/95 px-3 py-1 text-[13px] font-bold text-[#fff5df] shadow-lg whitespace-nowrap select-none">
            {bubble && (
              <div
                className="absolute bottom-full left-1/2 mb-2 w-max max-w-52 -translate-x-1/2 rounded-2xl bg-[#fff7df] px-3 py-2 text-center text-sm whitespace-normal text-[#472b22] shadow-lg wrap-anywhere"
                style={{ opacity: Math.max(0.25, bubble.clarity) }}
              >
                {bubble.text}
              </div>
            )}
            <span className="max-w-[28vw] truncate">{player.name}</span>
            {player.role === "bartender" && <span className="text-amber-200"> · Barista</span>}
            {player.heldItem && <span className="max-w-[34vw] truncate"> · {player.heldItem}</span>}
          </div>
        </Html>
      </group>
    </group>
  );
}

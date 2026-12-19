"use client";

import { useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { Html } from "@react-three/drei";
import * as THREE from "three";
import type { PlayerState, SpatialChatEntry, Vec3 } from "@/sdk/types";

interface PlayerAvatarProps {
  player: PlayerState;
  isSelf: boolean;
  bubble?: SpatialChatEntry;
}

const fur = "#e4a460",
  cream = "#fff0cb",
  cocoa = "#402521";
function Oval({
  at,
  size,
  color,
  angle = 0,
  tilt = 0,
}: {
  at: Vec3;
  size: Vec3;
  color: string;
  angle?: number;
  tilt?: number;
}) {
  return (
    <mesh position={at} scale={size} rotation={[0, tilt, angle]} castShadow>
      <sphereGeometry args={[1, 24, 16]} />
      <meshStandardMaterial color={color} roughness={0.93} />
    </mesh>
  );
}

function Bear({ player }: { player: PlayerState }) {
  const eyes = useRef<THREE.Group>(null);
  useFrame(({ clock }) => {
    if (eyes.current) eyes.current.scale.y = clock.elapsedTime % 5.7 > 5.55 ? 0.1 : 1;
  });
  return (
    <>
      <Oval at={[0, 0.646, 0]} size={[0.362, 0.423, 0.324]} color={player.color} />
      <Oval at={[0, 0.405, 0]} size={[0.333, 0.084, 0.289]} color={player.color} />
      <Oval at={[0, 0.918, 0]} size={[0.412, 0.122, 0.376]} color={cream} />
      <Oval at={[-0.183, 0.786, 0.274]} size={[0.098, 0.223, 0.066]} color={cream} angle={-0.3} />
      {[0.504, 0.676].map((y) => (
        <Oval key={y} at={[0, y, 0.319]} size={[0.035, 0.035, 0.026]} color="#ffca68" />
      ))}
      {[-1, 1].map((side) => (
        <group key={side}>
          <Oval
            at={[side * 0.369, 0.681, 0]}
            size={[0.137, 0.228, 0.148]}
            angle={side * 0.45}
            color={player.color}
          />
          <Oval at={[side * 0.446, 0.517, 0.083]} size={[0.116, 0.132, 0.125]} color={fur} />
        </group>
      ))}
      <group position={[0, 1.389, 0]} rotation={[-0.235, 0, 0]}>
        <Oval at={[0, 0, 0]} size={[0.627, 0.551, 0.539]} color={fur} />
        <Oval at={[0, -0.117, 0.501]} size={[0.216, 0.159, 0.096]} color={cream} />
        <Oval at={[0, -0.054, 0.595]} size={[0.081, 0.056, 0.044]} color={cocoa} />
        <group ref={eyes} position={[0, 0.024, 0]}>
          {[-1, 1].map((side) => (
            <group key={side}>
              <Oval
                at={[side * 0.255, 0, 0.497]}
                size={[0.067, 0.087, 0.039]}
                color="#271b18"
                tilt={side * 0.33}
              />
              <Oval at={[side * 0.25 - 0.011, 0.03, 0.531]} size={[0.018, 0.023, 0.016]} color="white" />
            </group>
          ))}
        </group>
        <Oval at={[0, -0.127, 0.592]} size={[0.009, 0.041, 0.009]} color={cocoa} />
        {[-1, 1].map((side) => (
          <group key={side}>
            <Oval
              at={[side * 0.038, -0.162, 0.595]}
              size={[0.044, 0.011, 0.013]}
              color={cocoa}
              angle={side * 0.28}
            />
            <Oval
              at={[side * 0.383, -0.101, 0.417]}
              size={[0.091, 0.044, 0.029]}
              color="#f28971"
              tilt={side * 0.69}
            />
            <Oval at={[side * 0.5, 0.283, 0]} size={[0.212, 0.216, 0.158]} color={fur} />
            <Oval at={[side * 0.521, 0.289, 0.107]} size={[0.135, 0.137, 0.064]} color="#a95736" />
          </group>
        ))}
        <Oval at={[0, 0.372, 0]} size={[0.505, 0.351, 0.491]} color={player.hatColor} />
        <mesh position={[0, 0.324, 0]} rotation={[Math.PI / 2, 0, 0]} castShadow>
          <torusGeometry args={[0.471, 0.09, 10, 32]} />
          <meshStandardMaterial color={player.hatColor} />
        </mesh>
        <Oval at={[0, 0.786, 0]} size={[0.154, 0.154, 0.154]} color={cream} />
        <Oval at={[0.168, 0.335, 0.538]} size={[0.066, 0.055, 0.019]} color={cream} tilt={0.3} />
      </group>
      <Oval at={[0, 0.472, -0.292]} size={[0.134, 0.132, 0.136]} color={fur} />
      {player.heldItem && (
        <group position={[0.453, 0.614, 0.251]}>
          <mesh castShadow>
            <cylinderGeometry args={[0.144, 0.115, 0.223, 20]} />
            <meshStandardMaterial color={cream} />
          </mesh>
          <mesh position={[0, 0.112, 0]}>
            <cylinderGeometry args={[0.124, 0.124, 0.009, 20]} />
            <meshStandardMaterial color={cocoa} />
          </mesh>
        </group>
      )}
    </>
  );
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
      <group ref={feet}>
        {[-1, 1].map((side) => (
          <group key={side}>
            <Oval at={[side * 0.16, 0.295, 0]} size={[0.123, 0.159, 0.129]} color={fur} />
            <Oval at={[side * 0.16, 0.137, 0.056]} size={[0.147, 0.137, 0.198]} color="#74422c" />
          </group>
        ))}
      </group>
      <group ref={body}>
        <Bear player={player} />
      </group>
      <Html position={[0, 2.68, 0]} center zIndexRange={[8, 6]} style={{ pointerEvents: "none" }}>
        <div className="relative flex items-center gap-1 rounded-full bg-[#40281f]/80 px-2.5 py-1 text-[11px] font-semibold text-[#fff4dd] shadow-sm whitespace-nowrap select-none">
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

"use client";

import { useFrame } from "@react-three/fiber";
import { useRef, type RefObject } from "react";
import type { Group } from "three";

// Low garden gate in the Tavern's back wall. Rendered in the portal's local
// space, where +Z faces into the square. It stays about a metre tall so the
// follow camera, which looks north from behind the gate, sees guests over it.

const WALNUT = "#633826";
const CHESTNUT = "#965334";
const STONE = "#a39890";
const SNOW = "#e8f4ff";
const PINE = "#305944";
const BRASS = "#ddaa58";
const CRANBERRY = "#b13d35";

export function TavernGate({ opening }: { opening: RefObject<number> }) {
  const left = useRef<Group>(null);
  const right = useRef<Group>(null);
  useFrame(() => {
    const angle = opening.current * Math.PI / 2;
    if (left.current) left.current.rotation.y = angle;
    if (right.current) right.current.rotation.y = -angle;
  });
  return (
    <group>
      {/* Keep the gap tappable when the pickets swing away. */}
      <mesh position-y={0.48}>
        <boxGeometry args={[1.84, 0.96, 0.04]} />
        <meshBasicMaterial visible={false} />
      </mesh>
      {[-1, 1].map((side) => (
        <group key={side} position={[side * 1.08, 0, 0]}>
          <mesh position-y={0.62} castShadow receiveShadow>
            <boxGeometry args={[0.32, 1.24, 0.32]} />
            <meshLambertMaterial color={STONE} />
          </mesh>
          <mesh position-y={1.29}>
            <boxGeometry args={[0.36, 0.1, 0.36]} />
            <meshLambertMaterial color={SNOW} />
          </mesh>
          <mesh position={[0, 0.9, 0.17]}>
            <torusGeometry args={[0.11, 0.035, 6, 14]} />
            <meshLambertMaterial color={PINE} />
          </mesh>
          <mesh position={[0, 0.78, 0.19]}>
            <boxGeometry args={[0.07, 0.07, 0.03]} />
            <meshLambertMaterial color={CRANBERRY} />
          </mesh>
        </group>
      ))}
      {[-1, 1].map((side) => (
        <group key={side} ref={side < 0 ? left : right} position={[side * 0.92, 0, 0]}>
          {[0.18, 0.62].map((y) => (
            <mesh key={y} position={[-side * 0.42, y + 0.1, 0]} castShadow>
              <boxGeometry args={[0.84, 0.07, 0.04]} />
              <meshLambertMaterial color={WALNUT} />
            </mesh>
          ))}
          {[0.08, 0.28, 0.48, 0.68].map((x) => (
            <mesh key={x} position={[-side * x, 0.48, 0]} castShadow>
              <boxGeometry args={[0.1, 0.9, 0.035]} />
              <meshLambertMaterial color={CHESTNUT} />
            </mesh>
          ))}
          <mesh position={[-side * 0.78, 0.55, 0.03]}>
            <boxGeometry args={[0.05, 0.12, 0.02]} />
            <meshLambertMaterial color={BRASS} />
          </mesh>
        </group>
      ))}
      {/* Wooden signpost pointing back toward the Tavern. */}
      <group position={[-2.3, 0, 0.35]}>
        <mesh position-y={0.55}>
          <cylinderGeometry args={[0.035, 0.04, 1.1, 8]} />
          <meshLambertMaterial color={WALNUT} />
        </mesh>
        <mesh position={[0.08, 0.98, 0]} rotation-y={0.25}>
          <boxGeometry args={[0.46, 0.14, 0.03]} />
          <meshLambertMaterial color={CHESTNUT} />
        </mesh>
      </group>
    </group>
  );
}

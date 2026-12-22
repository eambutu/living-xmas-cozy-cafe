"use client";

import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { defineRoom, falloff, FirstPersonOnly, Scenery, usePainting, WallLightSwitch, WinterSky } from "@sdk";
import { TavernGate } from "../town-square/Gate";
import { SkatingRinkLighting } from "./Lighting";
import { colliders, DOOR, DOOR_YAW, seats, surfaces, SWITCH } from "./layout";
import { SkateHire, SkaterEffects, useSkaters } from "./Rink";
import { skatingRink, skatingRinkAccents, skatingRinkLights, squareLane } from "./scenery";

const FLAKES = 1100;

function Snowfall() {
  const mist = usePainting(falloff);
  const attribute = useRef<THREE.BufferAttribute>(null);
  const positions = useMemo(() => new Float32Array(FLAKES * 3), []);
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    for (let i = 0; i < FLAKES; i++) {
      const k = i * 3;
      const fall = 0.35 + (i % 7) * 0.05;
      positions[k] = ((i * 2.119) % 26) - 13 + 0.25 * Math.sin(t * 0.7 + i);
      positions[k + 1] = 7.5 - ((i * 1.937 + t * fall) % 7.5);
      positions[k + 2] = ((i * 3.271) % 20) - 10 + 0.15 * Math.cos(t * 0.5 + i);
    }
    if (attribute.current) attribute.current.needsUpdate = true;
  });
  return (
    <points frustumCulled={false}>
      <bufferGeometry>
        <bufferAttribute ref={attribute} attach="attributes-position" args={[positions, 3]} />
      </bufferGeometry>
      <pointsMaterial map={mist} transparent opacity={0.9} size={0.14} depthWrite={false} />
    </points>
  );
}

function SkatingRinkRoom() {
  const skating = useSkaters();
  return (
    <>
      <FirstPersonOnly fallback={<group position={[0, -6, -32]}><WinterSky width={150} height={40} /></group>}>
        <WinterSky radius={60} />
        <Scenery build={squareLane} outdoor shadows={false} />
      </FirstPersonOnly>
      <Scenery build={skatingRink} outdoor />
      <Scenery build={skatingRinkLights} overhead shadows={false} />
      <Scenery build={skatingRinkAccents} shadows={false} />
      <WallLightSwitch position={SWITCH} />
      <SkateHire {...skating} />
      <SkaterEffects skaters={skating.skaters} />
      <Snowfall />
    </>
  );
}

export default defineRoom({
  slug: "skating-rink",
  title: "Snowy Skating Rink",
  description:
    "A big outdoor rink past the Town Square: lace up skates at the hire stall, glide around the ice with friends, or watch from the benches.",
  hint:
    "Lace up skates at the hire stall, then glide onto the rink. Skaters carve blade tracks and kick up ice spray on sharp turns and sudden stops.",
  spawnPosition: [0, 0, 5.4],
  bounds: { minX: -10, maxX: 10, minZ: -7.2, maxZ: 7.8 },
  Lighting: SkatingRinkLighting,
  colliders,
  surfaces,
  seats,
  ambientColor: "#ffe6cf",
  skyColor: "#24305e",
  portals: [
    {
      id: "to-town-square",
      label: "Snowy Town Square",
      position: DOOR,
      rotationY: DOOR_YAW,
      targetRoomSlug: "town-square",
      Component: TavernGate,
    },
  ],
  Component: SkatingRinkRoom,
});

"use client";

import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import {
  defineRoom,
  falloff,
  RoomPropTarget,
  Scenery,
  snowman,
  useCozySfx,
  useEmitRoomEvent,
  usePainting,
  WallLightSwitch,
  WinterSky,
} from "@sdk";
import { TavernGate } from "./Gate";
import { TownSquareLighting } from "./Lighting";
import { Smooch } from "./Smooch";
import { colliders, DOOR, DOOR_YAW, RINK_DOOR, RINK_DOOR_YAW, seats, SWITCH } from "./layout";
import { townSquare, townSquareAccents, townSquareLights } from "./scenery";

const SNOW = "#eef7ff";
const COAL = "#2b2730";

function Snowman() {
  const { playSoftChime } = useCozySfx();
  const emit = useEmitRoomEvent("town-square");
  const lastSmooch = useRef(-Infinity);
  const body = useRef<THREE.Group>(null);
  const bumpedAt = useRef(-10);
  const clockTime = useRef(0);

  useFrame(({ clock }) => {
    clockTime.current = clock.elapsedTime;
    if (!body.current) return;
    const since = clock.elapsedTime - bumpedAt.current;
    const wobble = since < 1.6 ? Math.sin(since * 11) * 0.16 * (1 - since / 1.6) : 0;
    body.current.rotation.z = wobble;
  });

  return (
    <RoomPropTarget
      id={snowman.id}
      label="Snowman"
      position={[snowman.x, 0, snowman.z]}
      interactionRadius={snowman.interactionRadius}
      cue={{ anchor: [0, 1.85, 0], radii: [0.6, 0.6] }}
      actions={[
        {
          label: "Boop",
          onInteract: () => {
            bumpedAt.current = clockTime.current;
            playSoftChime();
          },
        },
        {
          label: "Smooch",
          shortcut: "K",
          onInteract: () => {
            const now = performance.now();
            if (now - lastSmooch.current < snowman.cooldownMs) return false;
            lastSmooch.current = now;
            emit("smooch", null);
          },
        },
      ]}
    >
      <Smooch />
      <group ref={body} name="snowman-body" rotation-y={-0.5}>
        <mesh position-y={0.36} castShadow receiveShadow>
          <sphereGeometry args={[0.42, 16, 12]} />
          <meshLambertMaterial color={SNOW} />
        </mesh>
        <mesh position-y={0.92} castShadow>
          <sphereGeometry args={[0.31, 16, 12]} />
          <meshLambertMaterial color={SNOW} />
        </mesh>
        <mesh position-y={1.37} castShadow>
          <sphereGeometry args={[0.22, 16, 12]} />
          <meshLambertMaterial color={SNOW} />
        </mesh>
        {[-0.075, 0.075].map((x) => (
          <mesh key={x} position={[x, 1.43, 0.19]}>
            <sphereGeometry args={[0.028, 8, 6]} />
            <meshLambertMaterial color={COAL} />
          </mesh>
        ))}
        {[0.8, 0.95, 1.1].map((y) => (
          <mesh key={y} position={[0, y, 0.3 - Math.abs(y - 0.95) * 0.35]}>
            <sphereGeometry args={[0.03, 8, 6]} />
            <meshLambertMaterial color={COAL} />
          </mesh>
        ))}
        <mesh position={[0, 1.36, 0.3]} rotation-x={Math.PI / 2}>
          <coneGeometry args={[0.04, 0.2, 10]} />
          <meshLambertMaterial color="#e8742f" />
        </mesh>
        <mesh position-y={1.16}>
          <torusGeometry args={[0.2, 0.055, 8, 18]} />
          <meshLambertMaterial color="#b13d35" />
        </mesh>
        <mesh position={[0.12, 1.02, 0.22]} rotation={[0.2, 0, 0.25]}>
          <boxGeometry args={[0.09, 0.24, 0.04]} />
          <meshLambertMaterial color="#b13d35" />
        </mesh>
        <mesh position-y={1.56}>
          <cylinderGeometry args={[0.24, 0.24, 0.03, 18]} />
          <meshLambertMaterial color="#633826" />
        </mesh>
        <mesh position-y={1.7}>
          <cylinderGeometry args={[0.15, 0.16, 0.26, 18]} />
          <meshLambertMaterial color="#633826" />
        </mesh>
        {[-1, 1].map((side) => (
          <mesh key={side} position={[side * 0.42, 1.0, 0]} rotation-z={side * -0.9}>
            <cylinderGeometry args={[0.016, 0.022, 0.55, 6]} />
            <meshLambertMaterial color="#6b4a32" />
          </mesh>
        ))}
      </group>
      <mesh rotation-x={-Math.PI / 2} position-y={0.012}>
        <circleGeometry args={[0.6, 20]} />
        <meshBasicMaterial color="#301311" transparent opacity={0.18} depthWrite={false} />
      </mesh>
    </RoomPropTarget>
  );
}

const FLAKES = 900;

function Snowfall() {
  const mist = usePainting(falloff);
  const attribute = useRef<THREE.BufferAttribute>(null);
  const positions = useMemo(() => new Float32Array(FLAKES * 3), []);
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    for (let i = 0; i < FLAKES; i++) {
      const k = i * 3;
      const fall = 0.35 + (i % 7) * 0.05;
      positions[k] = ((i * 2.119) % 22) - 11 + 0.25 * Math.sin(t * 0.7 + i);
      positions[k + 1] = 7.5 - ((i * 1.937 + t * fall) % 7.5);
      positions[k + 2] = ((i * 3.271) % 18) - 9 + 0.15 * Math.cos(t * 0.5 + i);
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

function TownSquareRoom() {
  return (
    <>
      <group position={[0, -6, -30]}>
        <WinterSky width={140} height={40} />
      </group>
      <Scenery build={townSquare} outdoor />
      <Scenery build={townSquareLights} overhead shadows={false} />
      <Scenery build={townSquareAccents} shadows={false} />
      <WallLightSwitch position={SWITCH} />
      <Snowman />
      <Snowfall />
    </>
  );
}

export default defineRoom({
  slug: "town-square",
  title: "Snowy Town Square",
  description:
    "A hushed square behind the Tavern: stroll around the frozen pond, warm up on a bench under the streetlamps, boop or smooch the snowman, or head through the east gate to the skating rink.",
  spawnPosition: [-0.9, 0, 1.6],
  bounds: { minX: -8.6, maxX: 8.6, minZ: -6.6, maxZ: 6.8 },
  Lighting: TownSquareLighting,
  colliders,
  seats,
  ambientColor: "#ffe6cf",
  skyColor: "#24305e",
  portals: [
    {
      id: "to-tavern",
      label: "The Hearth & Mug Tavern",
      position: DOOR,
      rotationY: DOOR_YAW,
      targetRoomSlug: "tavern",
      Component: TavernGate,
    },
    {
      id: "to-skating-rink",
      label: "Snowy Skating Rink",
      position: RINK_DOOR,
      rotationY: RINK_DOOR_YAW,
      targetRoomSlug: "skating-rink",
      Component: TavernGate,
    },
  ],
  Component: TownSquareRoom,
});

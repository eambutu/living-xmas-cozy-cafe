"use client";

import { MapEmblem } from "../tavern/MapEmblem";
import React, { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { arcadeServingSpots, defineRoom, Precipitation, snackTable, useRoomLighting, useWorldClock, WallLightSwitch, WinterSky, type Seat } from "@sdk";
import {
  createArcadeFloorTexture,
  createArcadeRugTexture,
  createRunnerTexture,
  createGlowHaloTexture,
  createWarmPlasterBrickTexture,
  createWinterAlleyTexture,
} from "./textures";
import { beanbagColliders, beanbagSeats, Lounge, sofa } from "./lounge";
import { ArcadeWall } from "./wall";
import { DiscoFloor } from "./Disco";
import { bistro } from "./bistro";

const WALNUT = "#633826";
const CHESTNUT = "#965334";
const BRONZE = "#a27342";
const CREAM = "#fff3d9";
const INDIGO = "#324752";
const TERRACOTTA = "#ac5038";
const SAGE = "#496243";
const SAGE_LIGHT = "#708747";

const cabinetXs = [-4.2, -1.6, 1, 3.6];
const stoolOffsets = [[-1.08, 0.1], [1.08, -0.1], [0, 1.08]] as const;
const stools: Seat[] = stoolOffsets.map(([x, z], i) => ({
  id: "bistro-" + i, x: bistro.x + x, z: bistro.z + z, height: 0.705,
  rotationY: Math.atan2(-x, -z), lookTarget: [bistro.x, 1, bistro.z],
}));
const cushions: Seat[] = [-0.56, 0.56].map((offset, i) => ({
  id: "sofa-" + i, x: sofa.x + offset * Math.cos(sofa.rotationY), z: sofa.z - offset * Math.sin(sofa.rotationY),
  height: 0.58, rotationY: sofa.rotationY, lookTarget: [snackTable.x, 0.67, snackTable.z],
}));

function useManagedTexture(factory: () => THREE.CanvasTexture) {
  const texture = useMemo(factory, [factory]);
  useEffect(() => () => texture.dispose(), [texture]);
  return texture;
}

function WinterClawMachine() {
  const clawRef = useRef<THREE.Group>(null);

  useFrame(({ clock }) => {
    if (!clawRef.current) return;
    const t = clock.getElapsedTime();
    clawRef.current.position.x = Math.sin(t * 0.55) * 0.24;
    clawRef.current.position.z = Math.cos(t * 0.42) * 0.18;
  });

  return (
    <group>
      {/* Terracotta & walnut timber base */}
      <mesh position={[0, 0.45, 0]} castShadow receiveShadow>
        <boxGeometry args={[1.16, 0.9, 1.06]} />
        <meshStandardMaterial color={TERRACOTTA} roughness={0.78} />
      </mesh>
      <mesh position={[0, 0.9, 0]} castShadow>
        <boxGeometry args={[1.22, 0.08, 1.12]} />
        <meshStandardMaterial color={WALNUT} roughness={0.8} />
      </mesh>

      {/* Walnut corner pillars */}
      {(
        [
          [-0.52, -0.47],
          [0.52, -0.47],
          [-0.52, 0.47],
          [0.52, 0.47],
        ] as const
      ).map(([px, pz], idx) => (
        <mesh key={idx} position={[px, 1.44, pz]} castShadow>
          <boxGeometry args={[0.09, 1.06, 0.09]} />
          <meshStandardMaterial color={WALNUT} roughness={0.75} />
        </mesh>
      ))}

      {/* Translucent glass enclosure */}
      <mesh position={[0, 1.44, 0]}>
        <boxGeometry args={[1.02, 0.98, 0.92]} />
        <meshStandardMaterial
          color="#e0f2fe"
          transparent
          opacity={0.22}
          roughness={0.15}
        />
      </mesh>

      {/* Glowing lantern-gold canopy */}
      <mesh position={[0, 2.05, 0]} castShadow>
        <boxGeometry args={[1.24, 0.22, 1.14]} />
        <meshStandardMaterial
          color="#ffdc91"
          emissive="#f59e0b"
          emissiveIntensity={0.7}
          roughness={0.35}
        />
      </mesh>
      <mesh position={[0, 2.18, 0]} castShadow>
        <boxGeometry args={[1.28, 0.07, 1.18]} />
        <meshStandardMaterial color={WALNUT} roughness={0.78} />
      </mesh>

      {/* Animated brass claw */}
      <group ref={clawRef} position={[0, 1.7, 0]}>
        <mesh position={[0, 0.12, 0]}>
          <cylinderGeometry args={[0.02, 0.02, 0.24, 6]} />
          <meshStandardMaterial color={BRONZE} metalness={0.5} roughness={0.3} />
        </mesh>
        <mesh position={[0, -0.02, 0]}>
          <coneGeometry args={[0.1, 0.14, 6]} />
          <meshStandardMaterial color="#e7c69a" metalness={0.4} roughness={0.35} />
        </mesh>
      </group>

      {/* Low-poly winter plushies & gifts inside */}
      <mesh position={[-0.24, 1.04, 0.16]}>
        <sphereGeometry args={[0.14, 8, 8]} />
        <meshStandardMaterial color={CREAM} roughness={0.85} />
      </mesh>
      <mesh position={[0.22, 1.06, -0.1]}>
        <boxGeometry args={[0.22, 0.22, 0.22]} />
        <meshStandardMaterial color={SAGE_LIGHT} roughness={0.75} />
      </mesh>
      <mesh position={[0.0, 1.03, -0.22]}>
        <sphereGeometry args={[0.13, 8, 8]} />
        <meshStandardMaterial color="#d97706" roughness={0.8} />
      </mesh>
      <mesh position={[0.26, 1.03, 0.22]}>
        <sphereGeometry args={[0.12, 8, 8]} />
        <meshStandardMaterial color="#c9493b" roughness={0.8} />
      </mesh>
    </group>
  );
}

function TokenDispenser({ position }: { position: [number, number, number] }) {
  return (
    <group position={position} rotation={[0, Math.PI / 2, 0]}>
      <mesh position={[0, 0.74, 0]} castShadow receiveShadow>
        <boxGeometry args={[0.74, 1.48, 0.46]} />
        <meshStandardMaterial color={WALNUT} roughness={0.8} />
      </mesh>
      <mesh position={[0, 1.5, 0]} castShadow>
        <boxGeometry args={[0.8, 0.08, 0.52]} />
        <meshStandardMaterial color={CHESTNUT} roughness={0.75} />
      </mesh>
      <mesh position={[0, 1.26, 0.24]}>
        <boxGeometry args={[0.56, 0.2, 0.04]} />
        <meshStandardMaterial
          color="#ffe2a3"
          emissive="#f59e0b"
          emissiveIntensity={0.85}
        />
      </mesh>
      <mesh position={[0, 0.86, 0.24]}>
        <boxGeometry args={[0.42, 0.34, 0.04]} />
        <meshStandardMaterial color="#2c1d17" metalness={0.35} roughness={0.5} />
      </mesh>
      <mesh position={[0, 0.48, 0.26]}>
        <boxGeometry args={[0.32, 0.14, 0.08]} />
        <meshStandardMaterial color={BRONZE} metalness={0.4} roughness={0.45} />
      </mesh>
    </group>
  );
}

function PaperLanternPendant({
  position,
  scale = 1,
  haloTexture,
}: {
  position: [number, number, number];
  scale?: number;
  haloTexture: THREE.Texture;
}) {
  const { power } = useRoomLighting();
  const shade = useRef<THREE.MeshBasicMaterial>(null!);
  const glow = useRef<THREE.MeshBasicMaterial>(null!);
  useFrame(() => {
    shade.current.color.setHex(0xffdc91).multiplyScalar(0.26 + power.current * 0.74);
    glow.current.opacity = 0.48 * power.current;
  });
  return (
    <group position={position} scale={scale}>
      {/* Suspension cord */}
      <mesh position={[0, 1.8, 0]}>
        <cylinderGeometry args={[0.018, 0.018, 3.6, 8]} />
        <meshStandardMaterial color="#403026" roughness={0.8} />
      </mesh>
      {/* Glowing washi paper globe */}
      <mesh scale={[0.38, 0.48, 0.38]}>
        <sphereGeometry args={[1, 14, 10]} />
        <meshBasicMaterial ref={shade} color="#ffdc91" />
      </mesh>
      <mesh position={[0, -0.04, 0]} scale={[0.37, 0.4, 0.37]}>
        <sphereGeometry args={[1, 12, 8]} />
        <meshBasicMaterial color="#fff5bf" />
      </mesh>
      {/* Bamboo ribs */}
      {([-0.32, -0.16, 0, 0.16, 0.32] as const).map((ry, idx) => {
        const radius = Math.sqrt(Math.max(0.1, 1 - (ry / 0.48) ** 2)) * 0.375;
        return (
          <mesh key={idx} position={[0, ry, 0]} rotation={[Math.PI / 2, 0, 0]}>
            <torusGeometry args={[radius, 0.012, 6, 20]} />
            <meshStandardMaterial color="#d89f55" roughness={0.7} />
          </mesh>
        );
      })}
      {/* Walnut caps */}
      {([-0.46, 0.46] as const).map((cy, idx) => (
        <mesh key={idx} position={[0, cy, 0]}>
          <cylinderGeometry args={[0.16, 0.16, 0.08, 12]} />
          <meshStandardMaterial color={WALNUT} roughness={0.8} />
        </mesh>
      ))}
      {/* Soft warm additive glow halo */}
      <mesh position={[0, 0.12, 0.42]} rotation={[-0.395, 0, 0]}>
        <planeGeometry args={[2.5, 2.5]} />
        <meshBasicMaterial
          map={haloTexture}
          ref={glow}
          color="#ffb24e"
          transparent
          opacity={0.48}
          depthWrite={false}
          blending={THREE.AdditiveBlending}
        />
      </mesh>
    </group>
  );
}

function TavernDoorNoren() {
  return (
    <group position={[-7.28, 0, -1.75]} rotation={[0, Math.PI / 2, 0]}>
      {/* Walnut curtain rod */}
      <mesh position={[0, 3.65, 0]} rotation={[0, 0, Math.PI / 2]}>
        <cylinderGeometry args={[0.04, 0.04, 2.48, 10]} />
        <meshStandardMaterial color={WALNUT} roughness={0.8} />
      </mesh>
      {/* Split indigo noren panels with cream trim & pixel-diamond motifs */}
      {([-0.74, 0, 0.74] as const).map((x, idx) => (
        <group key={idx} position={[x, 3.24, 0]}>
          <mesh castShadow>
            <boxGeometry args={[0.7, 0.84, 0.035]} />
            <meshStandardMaterial color={INDIGO} roughness={0.9} />
          </mesh>
          <mesh position={[0, -0.34, 0.022]}>
            <boxGeometry args={[0.7, 0.025, 0.015]} />
            <meshStandardMaterial color="#edd09a" roughness={0.8} />
          </mesh>
          {/* Retro pixel diamond emblem */}
          <mesh position={[0, 0.04, 0.024]} rotation={[0, 0, Math.PI / 4]}>
            <boxGeometry args={[0.18, 0.18, 0.015]} />
            <meshStandardMaterial color={CREAM} roughness={0.75} />
          </mesh>
        </group>
      ))}
      {/* Slatted wooden entrance mat */}
      <mesh position={[0, 0.02, 0.48]} receiveShadow>
        <boxGeometry args={[2.06, 0.025, 0.88]} />
        <meshStandardMaterial color="#6e3e2a" roughness={0.85} />
      </mesh>
      <mesh position={[0, 0.035, 0.48]} receiveShadow>
        <boxGeometry args={[1.9, 0.016, 0.74]} />
        <meshStandardMaterial color="#bc814f" roughness={0.82} />
      </mesh>
    </group>
  );
}

function ArcadeBistroTable({
  position,
}: {
  position: [number, number, number];
}) {
  return (
    <group position={position}>
      {/* Round honey-wood bistro top */}
      <mesh position={[0, 0.96, 0]} castShadow receiveShadow>
        <cylinderGeometry args={[0.84, 0.84, 0.09, 16]} />
        <meshStandardMaterial color="#d18e57" roughness={0.72} />
      </mesh>
      <mesh position={[0, 0.9, 0]} castShadow>
        <cylinderGeometry args={[0.8, 0.8, 0.08, 16]} />
        <meshStandardMaterial color={WALNUT} roughness={0.85} />
      </mesh>
      <mesh position={[0, 0.48, 0]} castShadow>
        <cylinderGeometry args={[0.1, 0.1, 0.88, 10]} />
        <meshStandardMaterial color={WALNUT} roughness={0.85} />
      </mesh>
      <mesh position={[0, 0.05, 0]} castShadow>
        <cylinderGeometry args={[0.42, 0.46, 0.09, 14]} />
        <meshStandardMaterial color={WALNUT} roughness={0.85} />
      </mesh>
      {/* Table candle & pastry plate */}
      <mesh position={[-0.17, 1.09, -0.67]}>
        <cylinderGeometry args={[0.05, 0.05, 0.17, 8]} />
        <meshStandardMaterial color={CREAM} />
      </mesh>
      <mesh position={[-0.17, 1.2, -0.67]}>
        <sphereGeometry args={[0.042, 8, 8]} />
        <meshStandardMaterial
          color="#fde047"
          emissive="#f59e0b"
          emissiveIntensity={1.5}
        />
      </mesh>
      <mesh position={[0.14, 1.02, -0.68]}>
        <cylinderGeometry args={[0.12, 0.1, 0.03, 12]} />
        <meshStandardMaterial color={CREAM} roughness={0.4} />
      </mesh>
      {/* Warm cafe stools */}
      {stoolOffsets.map(([sx, sz], idx) => (
        <group key={idx} position={[sx, 0, sz]}>
          <mesh position={[0, 0.32, 0]} castShadow>
            <cylinderGeometry args={[0.055, 0.12, 0.64, 8]} />
            <meshStandardMaterial color={WALNUT} roughness={0.85} />
          </mesh>
          <mesh position={[0, 0.66, 0]} castShadow>
            <cylinderGeometry args={[0.24, 0.24, 0.09, 12]} />
            <meshStandardMaterial color={TERRACOTTA} roughness={0.85} />
          </mesh>
        </group>
      ))}
    </group>
  );
}

function FestiveMiniTree({ position }: { position: [number, number, number] }) {
  return (
    <group position={position}>
      {/* Walnut planter crate */}
      <mesh position={[0, 0.3, 0]} castShadow receiveShadow>
        <boxGeometry args={[0.76, 0.6, 0.76]} />
        <meshStandardMaterial color={WALNUT} roughness={0.88} />
      </mesh>
      <mesh position={[0, 0.72, 0]} castShadow>
        <cylinderGeometry args={[0.1, 0.13, 0.26, 8]} />
        <meshStandardMaterial color={WALNUT} roughness={0.9} />
      </mesh>
      <mesh position={[0, 1.24, 0]} castShadow>
        <coneGeometry args={[0.72, 0.96, 10]} />
        <meshStandardMaterial color="#214736" roughness={0.88} />
      </mesh>
      <mesh position={[0, 1.78, 0]} castShadow>
        <coneGeometry args={[0.54, 0.8, 10]} />
        <meshStandardMaterial color="#28533c" roughness={0.88} />
      </mesh>
      <mesh position={[0, 2.24, 0]} castShadow>
        <coneGeometry args={[0.36, 0.58, 10]} />
        <meshStandardMaterial color="#3c6041" roughness={0.88} />
      </mesh>
      <mesh position={[0, 2.6, 0]}>
        <octahedronGeometry args={[0.13, 0]} />
        <meshStandardMaterial
          color="#ffdd75"
          emissive="#f59e0b"
          emissiveIntensity={1.4}
        />
      </mesh>
      {(
        [
          [0.36, 1.18, 0.24, "#ffe19b"],
          [-0.34, 1.32, 0.24, TERRACOTTA],
          [0.22, 1.76, -0.22, BRONZE],
          [-0.22, 1.88, 0.2, "#ffe19b"],
        ] as const
      ).map(([ox, oy, oz, color], idx) => (
        <mesh key={idx} position={[ox, oy, oz]}>
          <sphereGeometry args={[0.065, 8, 8]} />
          <meshStandardMaterial
            color={color}
            emissive={color}
            emissiveIntensity={0.65}
          />
        </mesh>
      ))}
    </group>
  );
}

function BeachDoorNoren() {
  return (
    <group position={[7.28, 0, -1.75]} rotation={[0, -Math.PI / 2, 0]}>
      {/* Walnut curtain rod */}
      <mesh position={[0, 3.65, 0]} rotation={[0, 0, Math.PI / 2]}>
        <cylinderGeometry args={[0.04, 0.04, 2.48, 10]} />
        <meshStandardMaterial color={WALNUT} roughness={0.8} />
      </mesh>
      {/* Coastal sage & cream noren panels hinting at the seaside court */}
      {([-0.74, 0, 0.74] as const).map((x, idx) => (
        <group key={idx} position={[x, 3.24, 0]}>
          <mesh castShadow>
            <boxGeometry args={[0.7, 0.84, 0.035]} />
            <meshStandardMaterial color={SAGE} roughness={0.9} />
          </mesh>
          <mesh position={[0, -0.34, 0.022]}>
            <boxGeometry args={[0.7, 0.025, 0.015]} />
            <meshStandardMaterial color={CREAM} roughness={0.8} />
          </mesh>
          <mesh position={[0, 0.04, 0.024]}>
            <cylinderGeometry args={[0.14, 0.14, 0.018, 12]} />
            <meshStandardMaterial color="#f5cf86" roughness={0.75} />
          </mesh>
        </group>
      ))}
      {/* Slatted boardwalk entrance mat */}
      <mesh position={[0, 0.02, 0.48]} receiveShadow>
        <boxGeometry args={[2.06, 0.025, 0.88]} />
        <meshStandardMaterial color="#6e3e2a" roughness={0.85} />
      </mesh>
      <mesh position={[0, 0.035, 0.48]} receiveShadow>
        <boxGeometry args={[1.9, 0.016, 0.74]} />
        <meshStandardMaterial color="#c89563" roughness={0.82} />
      </mesh>
    </group>
  );
}

function WallPaneling({
  position,
  rotationY = 0,
  width,
}: {
  position: [number, number, number];
  rotationY?: number;
  width: number;
}) {
  return (
    <group position={position} rotation={[0, rotationY, 0]}>
      <mesh position={[0, 0.56, 0]} receiveShadow>
        <boxGeometry args={[width, 1.12, 0.08]} />
        <meshStandardMaterial color={CHESTNUT} roughness={0.82} />
      </mesh>
      <mesh position={[0, 0.12, 0.05]}>
        <boxGeometry args={[width, 0.16, 0.14]} />
        <meshStandardMaterial color={WALNUT} roughness={0.85} />
      </mesh>
      <mesh position={[0, 1.1, 0.05]}>
        <boxGeometry args={[width, 0.14, 0.14]} />
        <meshStandardMaterial color={WALNUT} roughness={0.85} />
      </mesh>
      <mesh position={[0, 1.19, 0.06]}>
        <boxGeometry args={[width, 0.04, 0.16]} />
        <meshStandardMaterial color={BRONZE} roughness={0.5} metalness={0.3} />
      </mesh>
    </group>
  );
}

function BackroomArcadeRoom() {
  const { power } = useRoomLighting();
  const world = useWorldClock();
  const alley = useRef<THREE.MeshBasicMaterial>(null!);
  const lounge = useRef<THREE.PointLight>(null!);
  const cabinets = useRef<THREE.PointLight>(null!);
  useFrame(() => {
    const { daylight, dawn, golden } = world.current;
    const warmth = dawn + golden;
    alley.current.color.setRGB(0.58 + 0.42 * daylight, 0.72 + 0.28 * daylight - 0.2 * warmth, 1 - 0.5 * warmth);
    lounge.current.intensity = 8.8 * power.current;
    cabinets.current.intensity = 9.2 * power.current;
  });
  const floorTexture = useManagedTexture(createArcadeFloorTexture);
  const wallTexture = useManagedTexture(createWarmPlasterBrickTexture);
  const rugTexture = useManagedTexture(createArcadeRugTexture);
  const runner = useManagedTexture(createRunnerTexture);
  const windowTexture = useManagedTexture(createWinterAlleyTexture);
  const haloTexture = useManagedTexture(createGlowHaloTexture);

  return (
    <group>
      {/* Continue the open-front set past wide, panned phone views from
          the sofa. Keep the parquet and brick scale in the playable area. */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, 20]} receiveShadow>
        <planeGeometry args={[18, 54]} />
        <meshStandardMaterial map={floorTexture} map-wrapT={THREE.MirroredRepeatWrapping} map-repeat-y={3} roughness={0.74} />
      </mesh>

      {/* Woven Japanese geometric rug under lounge seating */}
      <mesh
        position={[-3.32, 0.018, 2.2]}
        rotation={[-Math.PI / 2, 0, 0]}
        receiveShadow
      >
        <planeGeometry args={[5.9, 5.35]} />
        <meshStandardMaterial map={rugTexture} roughness={0.92} />
      </mesh>

      {/* Arcade runner rug along cabinet row */}
      <mesh
        position={[-0.3, 0.018, -4.15]}
        rotation={[-Math.PI / 2, 0, 0]}
        receiveShadow
      >
        <planeGeometry args={[10.2, 1.9]} />
        <meshStandardMaterial map={runner} roughness={0.95} />
      </mesh>

      {/* All three walls share one repeating plaster-brick texture. */}
      <mesh position={[0, 12, -7]} receiveShadow>
        <planeGeometry args={[48, 24]} />
        <meshStandardMaterial
          map={wallTexture} map-repeat={[3, 3]}
          map-wrapS={THREE.RepeatWrapping} map-wrapT={THREE.MirroredRepeatWrapping}
          roughness={0.9}
        />
      </mesh>
      <mesh
        position={[-8, 12, 23]}
        rotation={[0, Math.PI / 2, 0]}
        receiveShadow
      >
        <planeGeometry args={[60, 24]} />
        <meshStandardMaterial map={wallTexture} roughness={0.9} />
      </mesh>
      <mesh
        position={[8, 12, 23]}
        rotation={[0, -Math.PI / 2, 0]}
        receiveShadow
      >
        <planeGeometry args={[60, 24]} />
        <meshStandardMaterial map={wallTexture} roughness={0.9} />
      </mesh>

      {/* Chestnut wainscoting & walnut structural pillars */}
      <WallPaneling position={[0, 0, -6.94]} width={16} />
      <WallPaneling
        position={[-7.94, 0, 3]}
        rotationY={Math.PI / 2}
        width={20}
      />
      <WallPaneling
        position={[7.94, 0, 3]}
        rotationY={-Math.PI / 2}
        width={20}
      />
      {([-7.85, -2.9, 2.3, 7.82] as const).map((x, idx) => (
        <mesh key={idx} position={[x, 3, -6.78]} castShadow>
          <boxGeometry args={[0.24, 6, 0.26]} />
          <meshStandardMaterial color={WALNUT} roughness={0.85} />
        </mesh>
      ))}
      <mesh position={[0, 5.25, -6.8]}>
        <boxGeometry args={[16, 0.3, 0.4]} />
        <meshStandardMaterial color={WALNUT} roughness={0.85} />
      </mesh>

      {/* Frosted winter alley window on right wall (shifted south to clear Beach door) */}
      <group position={[7.86, 2.75, 2.0]} rotation={[0, -Math.PI / 2, 0]}>
        <WinterSky width={3.4} height={2.4} />
        <Precipitation snowy position={[0, 0, 0.04]} size={[3.3, 2.3, 0]} count={100} />
        <mesh position-z={0.006}>
          <planeGeometry args={[3.4, 2.4]} />
          <meshBasicMaterial ref={alley} map={windowTexture} transparent />
        </mesh>
        {/* Walnut window mullions */}
        {([-1.7, 0, 1.7] as const).map((wx, idx) => (
          <mesh key={idx} position={[wx, 0, 0.04]}>
            <boxGeometry args={[0.1, 2.5, 0.12]} />
            <meshStandardMaterial color={WALNUT} roughness={0.85} />
          </mesh>
        ))}
        {([-1.2, 0, 1.2] as const).map((wy, idx) => (
          <mesh key={idx} position={[0, wy, 0.04]}>
            <boxGeometry args={[3.5, 0.1, 0.12]} />
            <meshStandardMaterial color={WALNUT} roughness={0.85} />
          </mesh>
        ))}
        <mesh position={[0, -1.26, 0.14]}>
          <boxGeometry args={[3.7, 0.14, 0.34]} />
          <meshStandardMaterial color={CHESTNUT} roughness={0.8} />
        </mesh>
      </group>

      {/* Split noren curtains & slatted mats framing both doorways */}
      <TavernDoorNoren />
      <BeachDoorNoren />
      <WallLightSwitch position={[-7.9, 1.84, -0.2]} rotationY={Math.PI / 2} />

      <TokenDispenser position={[-7.3, 0, -4.5]} />
      <FestiveMiniTree position={[-6.35, 0, -5.5]} />

      {/* Cozy lounge seating (spawn [0, 0, 1.4] and portal path stay wide open) */}
      <Lounge />
      <DiscoFloor />
      <ArcadeBistroTable position={[bistro.x, 0, bistro.z]} />

      {/* Knitted winter pouf near the snowy window */}
      <mesh position={[5.9, 0.24, 3.65]} castShadow receiveShadow>
        <cylinderGeometry args={[0.48, 0.54, 0.48, 14]} />
        <meshStandardMaterial color="#c3834c" roughness={0.94} />
      </mesh>

      {/* Washi paper lantern pendants, fairy light garlands & retro wooden sign */}
      <PaperLanternPendant
        position={[-2.9, 3.9, -4.3]}
        scale={0.85}
        haloTexture={haloTexture}
      />
      <PaperLanternPendant
        position={[2.3, 3.9, -4.3]}
        scale={0.85}
        haloTexture={haloTexture}
      />
      <ArcadeWall />

      {/* Strictly 2 dynamic pointLights (< 3 budget per AGENTS.md), matching tavern warmth */}
      <pointLight
        ref={lounge}
        position={[-3.2, 3.2, -1.6]}
        color="#ffbb67"
        distance={8}
      />
      <pointLight
        ref={cabinets}
        position={[3.4, 3.2, -3.4]}
        color="#ffc06f"
        distance={8}
      />
    </group>
  );
}

function Joystick() {
  return (
    <MapEmblem title="Arcade joystick">
      <rect x="28" y="67" width="104" height="27" rx="7" fill="#286664" />
      <path d="M28 70 40 50h80l12 20Z" fill="#ffcb72" />
      <path d="M50 82h26" stroke="#93ddca" />
      <circle cx="114" cy="82" r="4" fill="#ffce67" stroke="none" />
      <rect x="90" y="47" width="22" height="13" rx="5" fill="#e24739" />
      <ellipse cx="65" cy="60" rx="16" ry="6" fill="#472d35" />
      <path d="m60 59-9-28 10-3 10 30Z" />
      <circle cx="53" cy="25" r="20" fill="#d53637" />
      <path d="M42 23q2-8 10-9" fill="none" stroke="#ffbc96" strokeWidth="6" />
    </MapEmblem>
  );
}

export default defineRoom({
  slug: "arcade",
  map: { Preview: Joystick },
  title: "Backroom Arcade",
  description:
    "A lantern-lit Japanese winter backroom arcade lounge with wooden retro cabinets, a prize claw machine, fairy lights, and cozy seating.",
  spawnPosition: [0, 0, 1.4],
  servingSpots: arcadeServingSpots,
  bounds: { minX: -6.8, maxX: 6.8, minZ: -5.2, maxZ: 4.6 },
  interactableFallbacks: {
    "arcade-claw": {
      Component: WinterClawMachine,
      collider: { x: 6.1, z: -5, width: 1.22, depth: 1.12, rotationY: -Math.PI / 5 },
    },
  },
  colliders: [
    ...cabinetXs.map((x) => ({ x, z: -5.64, width: 1.06, depth: 1.06 })),
    { x: -7.3, z: -4.5, width: 0.56, depth: 0.8 },
    { x: -6.35, z: -5.5, radius: 0.72 },
    sofa,
    snackTable,
    ...beanbagColliders,
    bistro,
    ...stools.map(({ x, z }) => ({ x, z, radius: 0.24 })),
    { x: 5.9, z: 3.65, radius: 0.54 },
  ],
  seats: [
    ...cushions, ...stools, ...beanbagSeats,
    { id: "pouf", x: 5.9, z: 3.65, height: 0.48, rotationY: -2.4, lookTarget: [bistro.x, 1, bistro.z] },
  ],
  ambientColor: "#ffe3ce",
  skyColor: "#633826",
  portals: [
    {
      id: "to-tavern",
      label: "Back to Tavern",
      position: [-7.6, 0, -1.75],
      rotationY: Math.PI / 2,
      targetRoomSlug: "tavern",
    },
    {
      id: "to-beach",
      label: "Beach Volleyball Court",
      position: [7.6, 0, -1.75],
      rotationY: -Math.PI / 2,
      targetRoomSlug: "beach",
    },
  ],
  Component: BackroomArcadeRoom,
});

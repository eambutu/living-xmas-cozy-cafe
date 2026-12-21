"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import {
  defineRoom,
  useCafeStyle,
  useRoomLighting,
  WallLightSwitch,
  type Seat,
  type Vec3,
} from "@sdk";
import { BeachLighting } from "./Lighting";
import { BeachVolleyball } from "./Volleyball";
import {
  createBoardwalkTexture,
  createGlowHaloTexture,
  createNetMeshTexture,
  createSandTexture,
  createSkyTexture,
} from "./textures";

const WALNUT = "#633826";
const CHESTNUT = "#965334";
const CEDAR = "#c68b59";
const BRONZE = "#a27342";
const CREAM = "#fff3d7";
const TERRACOTTA = "#cc623c";
const SAGE = "#496243";
const SAGE_LIGHT = "#7d945f";
const HONEY = "#e6b462";

const NET_X = 1.0;

const WEST_BENCH_X = -2.8;
const EAST_BENCH_X = 4.8;
const BENCH_Z = -5.35;
const CUSHION_OFFSETS = [-0.9, 0, 0.9] as const;

const westBenchSeats: Seat[] = CUSHION_OFFSETS.map((dx, i) => ({
  id: `west-bench-${i}`,
  x: WEST_BENCH_X + dx,
  z: BENCH_Z + 0.08,
  height: 0.62,
  rotationY: 0,
  lookTarget: [NET_X, 1.1, 0],
}));

const eastBenchSeats: Seat[] = CUSHION_OFFSETS.map((dx, i) => ({
  id: `east-bench-${i}`,
  x: EAST_BENCH_X + dx,
  z: BENCH_Z + 0.08,
  height: 0.62,
  rotationY: 0,
  lookTarget: [NET_X, 1.1, 0],
}));

const lifeguardSeat: Seat = {
  id: "lifeguard-chair",
  x: NET_X,
  z: -5.2,
  height: 1.48,
  rotationY: 0,
  lookTarget: [NET_X, 1.2, 0],
};

const LIGHT_POSTS: readonly [number, number][] = [
  [-6.2, -4.5],
  [7.8, -4.5],
  [-6.2, 5.2],
  [7.8, 5.2],
];

function useManagedTexture<T extends THREE.Texture>(
  factory: () => T,
  deps: readonly unknown[] = [],
): T {
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const texture = useMemo(factory, deps);
  useEffect(() => () => texture.dispose(), [texture]);
  return texture;
}

function CoastalSkyAndSea() {
  const style = useCafeStyle();
  const skyTexture = useManagedTexture(() => createSkyTexture(style), [style]);
  const eastFoam = useRef<THREE.Mesh>(null);
  const northFoam1 = useRef<THREE.Mesh>(null);
  const northFoam2 = useRef<THREE.Mesh>(null);
  const waveSurface = useRef<THREE.Mesh>(null);

  const seaColor =
    style === "morning"
      ? "#4a97ad"
      : style === "evening"
        ? "#3b6b82"
        : "#213c54";
  const deepSeaColor =
    style === "morning"
      ? "#327691"
      : style === "evening"
        ? "#2a4c66"
        : "#172a40";
  const orbColor =
    style === "morning"
      ? "#fff7d6"
      : style === "evening"
        ? "#ffbd73"
        : "#f6ecd2";

  useFrame(({ clock }) => {
    const t = clock.getElapsedTime();
    if (eastFoam.current) {
      eastFoam.current.position.x = 10.6 + Math.sin(t * 0.9) * 0.32;
    }
    if (northFoam1.current) {
      northFoam1.current.position.z = -8.45 + Math.sin(t * 0.85) * 0.3;
    }
    if (northFoam2.current) {
      northFoam2.current.position.z = -9.4 + Math.sin(t * 0.85 + 1.9) * 0.36;
    }
    if (waveSurface.current) {
      waveSurface.current.position.y = -0.13 + Math.sin(t * 0.85) * 0.03;
    }
  });

  return (
    <group>
      {/* Painted coastal sky dome */}
      <mesh position={[0, 4, 0]}>
        <sphereGeometry args={[58, 28, 18]} />
        <meshBasicMaterial map={skyTexture} side={THREE.BackSide} depthWrite={false} />
      </mesh>

      {/* Sun or twilight moon disc over the sea */}
      <mesh position={[28, style === "morning" ? 18 : 11, -24]}>
        <sphereGeometry args={[style === "holiday" ? 1.8 : 2.5, 16, 12]} />
        <meshBasicMaterial color={orbColor} />
      </mesh>

      {/* Shallow turquoise coastal water wrapping around both the north & east shores */}
      <mesh
        ref={waveSurface}
        rotation={[-Math.PI / 2, 0, 0]}
        position={[12, -0.13, -12]}
        receiveShadow
      >
        <planeGeometry args={[90, 90]} />
        <meshStandardMaterial color={seaColor} roughness={0.46} metalness={0.08} />
      </mesh>

      {/* Deeper ocean horizon band */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[14, -0.18, -32]}>
        <planeGeometry args={[120, 46]} />
        <meshStandardMaterial color={deepSeaColor} roughness={0.54} />
      </mesh>

      {/* Rolling shoreline sea-foam ribbons along the north bay & east surf */}
      <mesh ref={northFoam1} rotation={[-Math.PI / 2, 0, 0]} position={[1, -0.07, -8.45]}>
        <planeGeometry args={[28, 0.55]} />
        <meshBasicMaterial color="#fff8ea" transparent opacity={0.55} depthWrite={false} />
      </mesh>
      <mesh ref={northFoam2} rotation={[-Math.PI / 2, 0, 0]} position={[2, -0.09, -9.4]}>
        <planeGeometry args={[32, 0.36]} />
        <meshBasicMaterial color="#fff3dc" transparent opacity={0.34} depthWrite={false} />
      </mesh>
      <mesh ref={eastFoam} rotation={[-Math.PI / 2, 0, 0]} position={[10.6, -0.07, 6]}>
        <planeGeometry args={[0.58, 30]} />
        <meshBasicMaterial color="#fff8ea" transparent opacity={0.52} depthWrite={false} />
      </mesh>

      {/* Distant headland rocks & cozy lighthouse across the bay */}
      <group position={[18, -0.2, -22]}>
        <mesh position={[0, 1.3, 0]}>
          <coneGeometry args={[5.4, 3.0, 7]} />
          <meshStandardMaterial color="#4f5659" roughness={0.92} />
        </mesh>
        <mesh position={[-3.0, 0.85, 1.5]}>
          <coneGeometry args={[3.3, 2.0, 6]} />
          <meshStandardMaterial color="#5d6361" roughness={0.92} />
        </mesh>
        <mesh position={[0.4, 3.6, 0.2]}>
          <cylinderGeometry args={[0.4, 0.62, 2.9, 10]} />
          <meshStandardMaterial color={CREAM} roughness={0.85} />
        </mesh>
        <mesh position={[0.4, 3.9, 0.2]}>
          <cylinderGeometry args={[0.5, 0.54, 0.68, 10]} />
          <meshStandardMaterial color={TERRACOTTA} roughness={0.85} />
        </mesh>
        <mesh position={[0.4, 5.2, 0.2]}>
          <cylinderGeometry args={[0.34, 0.34, 0.42, 10]} />
          <meshBasicMaterial color="#ffe29c" />
        </mesh>
        <mesh position={[0.4, 5.65, 0.2]}>
          <coneGeometry args={[0.5, 0.5, 10]} />
          <meshStandardMaterial color={TERRACOTTA} roughness={0.8} />
        </mesh>
      </group>
    </group>
  );
}

function SeasideBoardwalk({
  boardwalkTexture,
  haloTexture,
}: {
  boardwalkTexture: THREE.Texture;
  haloTexture: THREE.Texture;
}) {
  const { power } = useRoomLighting();
  const sconceGlow = useRef<THREE.MeshBasicMaterial>(null);

  useFrame(() => {
    if (sconceGlow.current) {
      sconceGlow.current.opacity = 0.5 * power.current;
    }
  });

  return (
    <group>
      {/* Raised weathered cedar boardwalk deck along -X edge */}
      <mesh position={[-9.2, 0.04, 0]} receiveShadow>
        <boxGeometry args={[3.4, 0.08, 15.0]} />
        <meshStandardMaterial map={boardwalkTexture} roughness={0.82} />
      </mesh>
      {/* Gentle beveled step down to the sand */}
      <mesh position={[-7.38, 0.02, 0]} receiveShadow>
        <boxGeometry args={[0.28, 0.04, 15.0]} />
        <meshStandardMaterial color={CHESTNUT} roughness={0.86} />
      </mesh>

      {/* Cozy tavern/arcade coastal clapboard exterior facade behind the return portal */}
      <mesh position={[-10.4, 2.7, 0]} castShadow receiveShadow>
        <boxGeometry args={[0.7, 5.4, 15.6]} />
        <meshStandardMaterial color="#7d4a34" roughness={0.88} />
      </mesh>
      {/* Warm cedar wainscoting & timber posts */}
      <mesh position={[-10.02, 0.65, 0]} receiveShadow>
        <boxGeometry args={[0.12, 1.3, 15.4]} />
        <meshStandardMaterial color={WALNUT} roughness={0.86} />
      </mesh>
      {([-7.0, -3.5, 0.2, 3.8, 7.0] as const).map((z, idx) => (
        <mesh key={idx} position={[-9.96, 2.6, z]} castShadow>
          <boxGeometry args={[0.22, 5.2, 0.22]} />
          <meshStandardMaterial color={WALNUT} roughness={0.85} />
        </mesh>
      ))}
      {/* Overhanging shingled eaves */}
      <mesh position={[-9.65, 5.15, 0]} rotation={[0, 0, -0.18]} castShadow>
        <boxGeometry args={[2.3, 0.22, 16.0]} />
        <meshStandardMaterial color={WALNUT} roughness={0.85} />
      </mesh>

      {/* Striped coastal awning over the Arcade return doorway (z = -1.75) */}
      <group position={[-9.25, 3.35, -1.75]} rotation={[0, 0, -0.26]}>
        {([-0.96, -0.48, 0, 0.48, 0.96] as const).map((dz, idx) => (
          <mesh key={idx} position={[0, 0, dz]} castShadow>
            <boxGeometry args={[1.38, 0.08, 0.48]} />
            <meshStandardMaterial
              color={idx % 2 === 0 ? TERRACOTTA : CREAM}
              roughness={0.88}
            />
          </mesh>
        ))}
      </group>

      {/* Warm brass bulkhead lantern beside the arcade door */}
      <group position={[-9.95, 2.45, -0.35]}>
        <mesh>
          <boxGeometry args={[0.18, 0.26, 0.18]} />
          <meshStandardMaterial color={BRONZE} metalness={0.4} roughness={0.4} />
        </mesh>
        <mesh position={[0.06, 0, 0]}>
          <sphereGeometry args={[0.08, 10, 8]} />
          <meshBasicMaterial color="#ffe5a3" />
        </mesh>
        <mesh position={[0.16, 0, 0]} rotation={[0, Math.PI / 2, 0]}>
          <planeGeometry args={[1.2, 1.2]} />
          <meshBasicMaterial
            ref={sconceGlow}
            map={haloTexture}
            color="#ffb34d"
            transparent
            opacity={0.5}
            depthWrite={false}
            blending={THREE.AdditiveBlending}
          />
        </mesh>
      </group>

      {/* Slatted cedar welcome mat inside the return portal (flush & clear) */}
      <mesh position={[-8.6, 0.086, -1.75]} receiveShadow>
        <boxGeometry args={[0.92, 0.016, 2.04]} />
        <meshStandardMaterial color={CEDAR} roughness={0.85} />
      </mesh>
    </group>
  );
}

function VolleyballCourtAndNet({ netTexture, net }: {
  netTexture: THREE.Texture;
  net: React.RefObject<THREE.PlaneGeometry | null>;
}) {
  return (
    <group>
      {/* Crisp woven cream court boundary lines (x: -4.6 .. 6.6, z: -3.2 .. 3.2) */}
      <mesh position={[NET_X, 0.02, -3.2]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[11.2, 0.12]} />
        <meshStandardMaterial color={CREAM} roughness={0.9} />
      </mesh>
      <mesh position={[NET_X, 0.02, 3.2]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[11.2, 0.12]} />
        <meshStandardMaterial color={CREAM} roughness={0.9} />
      </mesh>
      <mesh position={[-4.6, 0.02, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[0.12, 6.52]} />
        <meshStandardMaterial color={CREAM} roughness={0.9} />
      </mesh>
      <mesh position={[6.6, 0.02, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[0.12, 6.52]} />
        <meshStandardMaterial color={CREAM} roughness={0.9} />
      </mesh>
      {/* Center line under net */}
      <mesh position={[NET_X, 0.018, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[0.08, 6.4]} />
        <meshStandardMaterial color="#f5e3c3" roughness={0.92} />
      </mesh>

      {/* Terracotta corner anchors */}
      {(
        [
          [-4.6, -3.2],
          [6.6, -3.2],
          [-4.6, 3.2],
          [6.6, 3.2],
        ] as const
      ).map(([cx, cz], idx) => (
        <mesh key={idx} position={[cx, 0.08, cz]} castShadow>
          <cylinderGeometry args={[0.055, 0.065, 0.16, 8]} />
          <meshStandardMaterial color={TERRACOTTA} roughness={0.82} />
        </mesh>
      ))}

      {/* Volleyball net poles & brass caps */}
      {([-3.5, 3.5] as const).map((pz, idx) => (
        <group key={idx} position={[NET_X, 0, pz]}>
          <mesh position={[0, 1.24, 0]} castShadow>
            <cylinderGeometry args={[0.085, 0.095, 2.48, 12]} />
            <meshStandardMaterial color={WALNUT} roughness={0.82} />
          </mesh>
          <mesh position={[0, 2.5, 0]} castShadow>
            <sphereGeometry args={[0.105, 10, 8]} />
            <meshStandardMaterial color={BRONZE} metalness={0.4} roughness={0.4} />
          </mesh>
          <mesh position={[0, 0.08, 0]} receiveShadow>
            <cylinderGeometry args={[0.18, 0.21, 0.16, 12]} />
            <meshStandardMaterial color={CHESTNUT} roughness={0.88} />
          </mesh>
        </group>
      ))}

      {/* Net mesh panel */}
      <mesh name="volleyball-net" position={[NET_X, 1.68, 0]} rotation={[0, Math.PI / 2, 0]}>
        <planeGeometry ref={net} args={[6.88, 0.96, 32, 6]} />
        <meshStandardMaterial
          map={netTexture}
          transparent
          alphaTest={0.08}
          side={THREE.DoubleSide}
          roughness={0.9}
        />
      </mesh>
      {/* Top & bottom canvas net tape */}
      <mesh position={[NET_X, 2.18, 0]} castShadow>
        <boxGeometry args={[0.05, 0.1, 6.92]} />
        <meshStandardMaterial color={CREAM} roughness={0.85} />
      </mesh>
      <mesh position={[NET_X, 1.19, 0]}>
        <boxGeometry args={[0.04, 0.06, 6.92]} />
        <meshStandardMaterial color={CREAM} roughness={0.85} />
      </mesh>
      {/* Side net antennas */}
      {([-3.2, 3.2] as const).map((az, idx) => (
        <mesh key={idx} position={[NET_X, 2.38, az]}>
          <cylinderGeometry args={[0.018, 0.018, 0.52, 6]} />
          <meshStandardMaterial color={TERRACOTTA} roughness={0.75} />
        </mesh>
      ))}
    </group>
  );
}

function StripedUmbrellaCanopy({
  radius,
  height,
  primary,
  secondary,
}: {
  radius: number;
  height: number;
  primary: string;
  secondary: string;
}) {
  const wedges = 8;
  const thetaLen = (Math.PI * 2) / wedges;
  return (
    <group>
      {Array.from({ length: wedges }, (_, idx) => (
        <mesh key={idx} castShadow>
          <coneGeometry args={[radius, height, 2, 1, false, idx * thetaLen, thetaLen]} />
          <meshStandardMaterial
            color={idx % 2 === 0 ? primary : secondary}
            roughness={0.88}
            side={THREE.DoubleSide}
          />
        </mesh>
      ))}
    </group>
  );
}

function LifeguardChair({ position }: { position: Vec3 }) {
  return (
    <group position={position}>
      {/* Chunky coastal timber A-frame legs */}
      {(
        [
          [-0.42, -0.38, -0.06],
          [0.42, -0.38, -0.06],
          [-0.42, 0.38, 0.06],
          [0.42, 0.38, 0.06],
        ] as const
      ).map(([lx, lz, tilt], idx) => (
        <mesh key={idx} position={[lx, 0.72, lz]} rotation={[tilt, 0, 0]} castShadow>
          <boxGeometry args={[0.1, 1.48, 0.1]} />
          <meshStandardMaterial color={CREAM} roughness={0.84} />
        </mesh>
      ))}
      {/* Front climbing ladder rungs */}
      {([0.36, 0.72, 1.06] as const).map((ry, idx) => (
        <mesh key={idx} position={[0, ry, 0.41]} castShadow>
          <boxGeometry args={[0.84, 0.07, 0.08]} />
          <meshStandardMaterial color={CEDAR} roughness={0.84} />
        </mesh>
      ))}
      {/* Elevated platform & cozy sage cushion (cushion top at y = 1.48) */}
      <mesh position={[0, 1.38, 0]} castShadow receiveShadow>
        <boxGeometry args={[0.98, 0.1, 0.92]} />
        <meshStandardMaterial color={CREAM} roughness={0.85} />
      </mesh>
      <mesh position={[0, 1.45, 0.04]} castShadow receiveShadow>
        <boxGeometry args={[0.78, 0.08, 0.74]} />
        <meshStandardMaterial color={SAGE_LIGHT} roughness={0.92} />
      </mesh>
      {/* Backrest & armrests */}
      <mesh position={[0, 1.88, -0.4]} rotation={[-0.12, 0, 0]} castShadow>
        <boxGeometry args={[0.88, 0.72, 0.09]} />
        <meshStandardMaterial color={CREAM} roughness={0.85} />
      </mesh>
      {([-0.44, 0.44] as const).map((ax, idx) => (
        <mesh key={idx} position={[ax, 1.72, 0.04]} castShadow>
          <boxGeometry args={[0.1, 0.08, 0.84]} />
          <meshStandardMaterial color={CEDAR} roughness={0.82} />
        </mesh>
      ))}

      {/* Terracotta & cream life preserver ring hung on the side */}
      <group position={[0.53, 1.04, 0]} rotation={[0, Math.PI / 2, 0]}>
        <mesh castShadow>
          <torusGeometry args={[0.24, 0.065, 10, 18]} />
          <meshStandardMaterial color={TERRACOTTA} roughness={0.84} />
        </mesh>
        {([0, Math.PI / 2, Math.PI, (Math.PI * 3) / 2] as const).map((a, idx) => (
          <mesh
            key={idx}
            position={[Math.cos(a) * 0.24, Math.sin(a) * 0.24, 0]}
            rotation={[0, 0, a]}
          >
            <boxGeometry args={[0.14, 0.09, 0.14]} />
            <meshStandardMaterial color={CREAM} roughness={0.85} />
          </mesh>
        ))}
      </group>

      {/* Tilted striped shade umbrella mounted behind the chair */}
      <group position={[0.22, 1.5, -0.42]} rotation={[0.16, 0, -0.1]}>
        <mesh position={[0, 0.9, 0]} castShadow>
          <cylinderGeometry args={[0.032, 0.036, 1.8, 8]} />
          <meshStandardMaterial color={WALNUT} roughness={0.82} />
        </mesh>
        <group position={[0, 1.84, 0]}>
          <StripedUmbrellaCanopy radius={1.18} height={0.4} primary={TERRACOTTA} secondary={CREAM} />
        </group>
      </group>
    </group>
  );
}

function BeachBleacherBench({ position }: { position: Vec3 }) {
  const cushionColors = [SAGE_LIGHT, HONEY, TERRACOTTA] as const;
  return (
    <group position={position}>
      {([-1.28, 0, 1.28] as const).map((lx, idx) => (
        <group key={idx} position={[lx, 0, 0]}>
          <mesh position={[0, 0.26, -0.26]} castShadow>
            <boxGeometry args={[0.12, 0.52, 0.12]} />
            <meshStandardMaterial color={WALNUT} roughness={0.86} />
          </mesh>
          <mesh position={[0, 0.26, 0.28]} castShadow>
            <boxGeometry args={[0.12, 0.52, 0.12]} />
            <meshStandardMaterial color={WALNUT} roughness={0.86} />
          </mesh>
          <mesh position={[0, 0.72, -0.34]} rotation={[-0.14, 0, 0]} castShadow>
            <boxGeometry args={[0.1, 0.64, 0.1]} />
            <meshStandardMaterial color={WALNUT} roughness={0.86} />
          </mesh>
        </group>
      ))}
      <mesh position={[0, 0.5, 0.04]} castShadow receiveShadow>
        <boxGeometry args={[2.96, 0.09, 0.72]} />
        <meshStandardMaterial color={CEDAR} roughness={0.82} />
      </mesh>
      <mesh position={[0, 0.96, -0.38]} rotation={[-0.14, 0, 0]} castShadow>
        <boxGeometry args={[2.96, 0.26, 0.08]} />
        <meshStandardMaterial color={CEDAR} roughness={0.82} />
      </mesh>
      {CUSHION_OFFSETS.map((dx, idx) => (
        <mesh key={idx} position={[dx, 0.585, 0.08]} castShadow receiveShadow>
          <boxGeometry args={[0.78, 0.075, 0.58]} />
          <meshStandardMaterial color={cushionColors[idx]} roughness={0.92} />
        </mesh>
      ))}
    </group>
  );
}

function RallyScoreboard({
  position,
  rally,
}: {
  position: Vec3;
  rally: number;
}) {
  const pips = Math.min(5, rally);
  return (
    <group position={position}>
      <mesh position={[-0.24, 0.55, 0]} castShadow>
        <boxGeometry args={[0.07, 1.1, 0.08]} />
        <meshStandardMaterial color={WALNUT} roughness={0.85} />
      </mesh>
      <mesh position={[0.24, 0.55, 0]} castShadow>
        <boxGeometry args={[0.07, 1.1, 0.08]} />
        <meshStandardMaterial color={WALNUT} roughness={0.85} />
      </mesh>
      <mesh position={[0, 0.98, 0.02]} castShadow>
        <boxGeometry args={[0.66, 0.44, 0.08]} />
        <meshStandardMaterial color={WALNUT} roughness={0.84} />
      </mesh>
      <mesh position={[-0.14, 1.0, 0.07]}>
        <boxGeometry args={[0.22, 0.28, 0.02]} />
        <meshStandardMaterial color={CREAM} roughness={0.8} />
      </mesh>
      <mesh position={[0.14, 1.0, 0.07]}>
        <boxGeometry args={[0.22, 0.28, 0.02]} />
        <meshStandardMaterial color={TERRACOTTA} roughness={0.8} />
      </mesh>
      {([-0.22, -0.11, 0, 0.11, 0.22] as const).map((bx, idx) => (
        <mesh key={idx} position={[bx, 1.24, 0.04]}>
          <sphereGeometry args={[0.036, 8, 8]} />
          <meshStandardMaterial
            color={idx < pips ? "#ffdc8a" : "#6c5344"}
            emissive={idx < pips ? "#f59e0b" : "#000000"}
            emissiveIntensity={idx < pips ? 1.1 : 0}
          />
        </mesh>
      ))}
    </group>
  );
}

function StringLights({ haloTexture }: { haloTexture: THREE.Texture }) {
  const { power } = useRoomLighting();
  const haloMaterials = useRef<(THREE.MeshBasicMaterial | null)[]>([]);
  const bulbMaterials = useRef<(THREE.MeshBasicMaterial | null)[]>([]);

  const strands = useMemo(() => {
    const pairs: [Vec3, Vec3][] = [
      [[-6.2, 3.7, -4.5], [7.8, 3.7, -4.5]],
      [[-6.2, 3.7, 5.2], [7.8, 3.7, 5.2]],
      [[-6.2, 3.7, -4.5], [-6.2, 3.7, 5.2]],
      [[7.8, 3.7, -4.5], [7.8, 3.7, 5.2]],
      [[-9.5, 4.35, -3.5], [-6.2, 3.7, -4.5]],
      [[-9.5, 4.35, 3.8], [-6.2, 3.7, 5.2]],
    ];

    const bulbs: Vec3[] = [];
    for (const [a, b] of pairs) {
      const steps = 8;
      for (let i = 1; i < steps; i++) {
        const u = i / steps;
        const sag = 0.44 * Math.sin(u * Math.PI);
        bulbs.push([
          a[0] + (b[0] - a[0]) * u,
          a[1] + (b[1] - a[1]) * u - sag,
          a[2] + (b[2] - a[2]) * u,
        ]);
      }
    }
    return bulbs;
  }, []);

  useFrame(() => {
    const p = power.current;
    for (const mat of haloMaterials.current) {
      if (mat) mat.opacity = 0.48 * p;
    }
    for (const mat of bulbMaterials.current) {
      if (mat) mat.color.setHex(0xfff1c4).multiplyScalar(0.35 + 0.65 * p);
    }
  });

  return (
    <group>
      {/* 4 cedar string-light corner posts */}
      {LIGHT_POSTS.map(([px, pz], idx) => (
        <group key={idx} position={[px, 0, pz]}>
          <mesh position={[0, 1.9, 0]} castShadow>
            <cylinderGeometry args={[0.09, 0.11, 3.8, 10]} />
            <meshStandardMaterial color={WALNUT} roughness={0.86} />
          </mesh>
          <mesh position={[0, 3.84, 0]}>
            <sphereGeometry args={[0.11, 8, 8]} />
            <meshStandardMaterial color={BRONZE} metalness={0.4} roughness={0.45} />
          </mesh>
        </group>
      ))}

      {/* Glowing warm catenary bulbs + soft additive halos */}
      {strands.map((pos, idx) => (
        <group key={idx} position={pos}>
          <mesh>
            <sphereGeometry args={[0.058, 8, 8]} />
            <meshBasicMaterial
              ref={(el) => {
                bulbMaterials.current[idx] = el;
              }}
              color="#fff1c4"
            />
          </mesh>
          <mesh rotation={[-0.395, 0, 0]}>
            <planeGeometry args={[0.52, 0.52]} />
            <meshBasicMaterial
              ref={(el) => {
                haloMaterials.current[idx] = el;
              }}
              map={haloTexture}
              color="#ffaa45"
              transparent
              opacity={0.48}
              depthWrite={false}
              blending={THREE.AdditiveBlending}
            />
          </mesh>
        </group>
      ))}
    </group>
  );
}

function CoastalDecor() {
  return (
    <group>
      {/* Beach umbrella & woven cooler corner on the east-south sand at [7.6, 0, 3.8] */}
      <group position={[7.6, 0, 3.8]}>
        <mesh position={[0, 1.15, 0]} rotation={[0.06, 0, 0.08]} castShadow>
          <cylinderGeometry args={[0.038, 0.042, 2.3, 8]} />
          <meshStandardMaterial color={WALNUT} roughness={0.85} />
        </mesh>
        <group position={[0.08, 2.28, 0.06]} rotation={[0.06, 0, 0.08]}>
          <StripedUmbrellaCanopy radius={1.15} height={0.4} primary={SAGE} secondary={CREAM} />
        </group>
        <mesh position={[-0.38, 0.24, 0.22]} rotation={[0, 0.35, 0]} castShadow receiveShadow>
          <boxGeometry args={[0.64, 0.46, 0.42]} />
          <meshStandardMaterial color={TERRACOTTA} roughness={0.82} />
        </mesh>
        <mesh position={[-0.38, 0.49, 0.22]} rotation={[0, 0.35, 0]} castShadow>
          <boxGeometry args={[0.68, 0.07, 0.46]} />
          <meshStandardMaterial color={CREAM} roughness={0.8} />
        </mesh>
      </group>

      {/* Surfboards & coastal planter beside the north boardwalk at [-8.3, 0, -4.75] */}
      <group position={[-8.3, 0, -4.75]}>
        <mesh position={[0, 0.28, 0]} castShadow receiveShadow>
          <boxGeometry args={[0.78, 0.56, 0.78]} />
          <meshStandardMaterial color={CHESTNUT} roughness={0.86} />
        </mesh>
        {([-0.16, 0, 0.16] as const).map((gx, idx) => (
          <mesh
            key={idx}
            position={[gx, 0.82, (idx - 1) * 0.12]}
            rotation={[0.1, idx * 0.8, gx * 0.6]}
            castShadow
          >
            <coneGeometry args={[0.16, 0.68, 6]} />
            <meshStandardMaterial color={idx === 1 ? SAGE_LIGHT : SAGE} roughness={0.9} />
          </mesh>
        ))}
        <mesh position={[-0.25, 1.15, -0.25]} rotation={[0.15, 0.35, -0.14]} castShadow>
          <capsuleGeometry args={[0.24, 1.6, 6, 10]} />
          <meshStandardMaterial color={HONEY} roughness={0.72} />
        </mesh>
        <mesh position={[0.2, 1.08, -0.28]} rotation={[0.14, -0.25, 0.12]} castShadow>
          <capsuleGeometry args={[0.22, 1.48, 6, 10]} />
          <meshStandardMaterial color={TERRACOTTA} roughness={0.72} />
        </mesh>
      </group>

      {/* Coastal dune seagrass tufts & driftwood along the north shoreline edge */}
      {(
        [
          [-5.2, -6.7],
          [-0.6, -6.8],
          [3.1, -6.8],
          [7.4, -6.5],
        ] as const
      ).map(([dx, dz], idx) => (
        <group key={idx} position={[dx, 0, dz]}>
          {([-0.22, 0, 0.22] as const).map((bx, j) => (
            <mesh
              key={j}
              position={[bx, 0.36, (j - 1) * 0.1]}
              rotation={[0.12 * (j - 1), idx * 0.7, bx * 0.9]}
              castShadow
            >
              <coneGeometry args={[0.13, 0.72, 5]} />
              <meshStandardMaterial color={j === 1 ? SAGE_LIGHT : SAGE} roughness={0.92} />
            </mesh>
          ))}
        </group>
      ))}
    </group>
  );
}

function BeachVolleyballRoom() {
  const net = useRef<THREE.PlaneGeometry>(null);
  const [rally, setRally] = useState(0);
  const sandTexture = useManagedTexture(createSandTexture);
  const boardwalkTexture = useManagedTexture(createBoardwalkTexture);
  const netTexture = useManagedTexture(createNetMeshTexture);
  const haloTexture = useManagedTexture(createGlowHaloTexture);

  return (
    <group>
      {/* Warm golden sand beach ending at the north bay & east surf shorelines */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[-1.4, 0, 8.2]} receiveShadow>
        <planeGeometry args={[22.4, 31.4]} />
        <meshStandardMaterial map={sandTexture} roughness={0.95} />
      </mesh>
      {/* Wet sand shoreline strips along north bay and east surf */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[-0.6, -0.04, -7.85]} receiveShadow>
        <planeGeometry args={[24.4, 1.5]} />
        <meshStandardMaterial color="#b99368" roughness={0.78} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[10.1, -0.04, 8.2]} receiveShadow>
        <planeGeometry args={[1.6, 31.4]} />
        <meshStandardMaterial color="#b99368" roughness={0.78} />
      </mesh>

      <CoastalSkyAndSea />
      <SeasideBoardwalk boardwalkTexture={boardwalkTexture} haloTexture={haloTexture} />
      <WallLightSwitch position={[-9.9, 1.84, -0.15]} rotationY={Math.PI / 2} />

      <VolleyballCourtAndNet netTexture={netTexture} net={net} />
      <LifeguardChair position={[NET_X, 0, -5.2]} />
      <BeachBleacherBench position={[WEST_BENCH_X, 0, BENCH_Z]} />
      <BeachBleacherBench position={[EAST_BENCH_X, 0, BENCH_Z]} />
      <RallyScoreboard position={[-0.5, 0, -5.1]} rally={rally} />
      <StringLights haloTexture={haloTexture} />
      <CoastalDecor />

      <BeachVolleyball onRallyChange={setRally} net={net} />
    </group>
  );
}

export default defineRoom({
  slug: "beach",
  title: "Seaside Volleyball Court",
  description:
    "An outdoor coastal sand volleyball court just beyond the arcade—bump the shared volleyball over the net, lounge on the bleachers, or watch the tide roll in.",
  spawnPosition: [-2.4, 0, 1.2],
  bounds: { minX: -9.0, maxX: 9.0, minZ: -6.2, maxZ: 6.2 },
  Lighting: BeachLighting,
  colliders: [
    // Volleyball net poles
    { x: NET_X, z: -3.5, radius: 0.22 },
    { x: NET_X, z: 3.5, radius: 0.22 },
    // String-light corner posts
    ...LIGHT_POSTS.map(([x, z]) => ({ x, z, radius: 0.18 })),
    // Lifeguard chair & scoreboard
    { x: NET_X, z: -5.2, width: 1.04, depth: 1.04 },
    { x: -0.5, z: -5.1, width: 0.68, depth: 0.44 },
    // Wooden spectator bleachers
    { x: WEST_BENCH_X, z: BENCH_Z, width: 3.0, depth: 0.88 },
    { x: EAST_BENCH_X, z: BENCH_Z, width: 3.0, depth: 0.88 },
    // Beach umbrella & cooler + surfboard planter
    { x: 7.6, z: 3.8, radius: 0.68 },
    { x: -8.3, z: -4.75, width: 0.84, depth: 0.84 },
  ],
  seats: [lifeguardSeat, ...westBenchSeats, ...eastBenchSeats],
  ambientColor: "#ffe4c8",
  skyColor: "#304868",
  portals: [
    {
      id: "to-arcade",
      label: "Backroom Arcade",
      position: [-9.8, 0, -1.75],
      rotationY: Math.PI / 2,
      targetRoomSlug: "arcade",
    },
  ],
  Component: BeachVolleyballRoom,
});

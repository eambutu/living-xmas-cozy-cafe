"use client";

import React, { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { defineRoom, RoomPropTarget, useCozySfx, useRoomLighting, useWorldClock, WallLightSwitch, WinterSky, type Seat } from "@sdk";
import {
  createArcadeFloorTexture,
  createArcadeRugTexture,
  createGlowHaloTexture,
  createWarmPlasterBrickTexture,
  createWinterAlleyTexture,
} from "./textures";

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
const sofaAngle = Math.PI / 2 - 0.15;
const stools: Seat[] = stoolOffsets.map(([x, z], i) => ({
  id: "bistro-" + i, x: 4.6 + x, z: 1.8 + z, height: 0.705,
  rotationY: Math.atan2(-x, -z), lookTarget: [4.6, 1, 1.8],
}));
const cushions: Seat[] = [-0.56, 0.56].map((offset, i) => ({
  id: "sofa-" + i, x: -5.1 + offset * Math.cos(sofaAngle), z: 2.2 - offset * Math.sin(sofaAngle),
  height: 0.58, rotationY: sofaAngle, lookTarget: [-3.25, 0.65, 2.25],
}));

function useManagedTexture(factory: () => THREE.CanvasTexture) {
  const texture = useMemo(factory, [factory]);
  useEffect(() => () => texture.dispose(), [texture]);
  return texture;
}

interface ArcadeCabinetProps {
  index: number;
  bodyColor: string;
  screenColor: string;
  marqueeColor: string;
}

function ArcadeCabinet({
  index,
  bodyColor,
  screenColor,
  marqueeColor,
}: ArcadeCabinetProps) {
  const screenMatRef = useRef<THREE.MeshStandardMaterial>(null);
  const joystick = useRef<THREE.Group>(null);
  const pulse = useRef(0);
  const { playCoinBeep } = useCozySfx();

  useFrame(({ clock }, delta) => {
    if (!screenMatRef.current || !joystick.current) return;
    const t = clock.getElapsedTime();
    pulse.current = Math.max(0, pulse.current - delta * 1.6);
    joystick.current.rotation.z = 0.55 * pulse.current * Math.sin(3 * Math.PI * pulse.current);
    screenMatRef.current.emissiveIntensity =
      0.85 + Math.sin(t * 1.4 + index * 1.3) * 0.12 + pulse.current * 0.65;
  });

  return (
    <RoomPropTarget
      id={"cabinet-" + index} position={[cabinetXs[index], 0, -5.7]}
      label="Insert coin" interactionRadius={1.9}
      cue={{ anchor: [0, 2.36, 0.3], radii: [0.78, 0.86] }}
      onInteract={() => {
        pulse.current = 1;
        playCoinBeep();
      }}
    >
      {/* Walnut & themed body base */}
      <mesh position={[0, 0.52, 0]} castShadow receiveShadow>
        <boxGeometry args={[0.96, 1.04, 0.86]} />
        <meshStandardMaterial color={bodyColor} roughness={0.78} />
      </mesh>

      {/* Upper cabinet housing */}
      <mesh position={[0, 1.5, -0.08]} castShadow receiveShadow>
        <boxGeometry args={[0.96, 0.96, 0.7]} />
        <meshStandardMaterial color={bodyColor} roughness={0.78} />
      </mesh>

      {/* Warm walnut side cheeks with bronze edge molding */}
      {([-0.5, 0.5] as const).map((x, idx) => (
        <group key={idx} position={[x, 1.02, -0.02]}>
          <mesh castShadow>
            <boxGeometry args={[0.06, 2.04, 0.88]} />
            <meshStandardMaterial color={WALNUT} roughness={0.75} />
          </mesh>
          <mesh position={[0, 0, 0.445]}>
            <boxGeometry args={[0.065, 2.02, 0.03]} />
            <meshStandardMaterial color={BRONZE} roughness={0.45} metalness={0.35} />
          </mesh>
        </group>
      ))}

      {/* Control deck with warm chestnut wrist rest */}
      <mesh position={[0, 1.04, 0.34]} rotation={[0.18, 0, 0]} castShadow>
        <boxGeometry args={[0.94, 0.12, 0.44]} />
        <meshStandardMaterial color="#2b1e19" roughness={0.72} />
      </mesh>
      <mesh position={[0, 1.01, 0.55]} castShadow>
        <boxGeometry args={[0.94, 0.11, 0.07]} />
        <meshStandardMaterial color={CHESTNUT} roughness={0.75} />
      </mesh>

      {/* Brass-shaft joystick */}
      <group ref={joystick} position={[-0.22, 1.14, 0.37]}>
        <mesh position={[0, 0.045, 0]}>
          <cylinderGeometry args={[0.015, 0.015, 0.09, 8]} />
          <meshStandardMaterial color={BRONZE} metalness={0.5} roughness={0.3} />
        </mesh>
        <mesh position={[0, 0.105, 0]}>
          <sphereGeometry args={[0.04, 8, 8]} />
          <meshStandardMaterial color="#c9493b" roughness={0.4} />
        </mesh>
      </group>

      {/* Tactile arcade buttons */}
      {(
        [
          [0.08, "#fcd34d"],
          [0.2, "#7dd3fc"],
          [0.32, "#86efac"],
        ] as const
      ).map(([bx, color], idx) => (
        <mesh key={idx} position={[bx, 1.11, 0.38]}>
          <cylinderGeometry args={[0.033, 0.037, 0.032, 8]} />
          <meshStandardMaterial
            color={color}
            emissive={color}
            emissiveIntensity={0.4}
            roughness={0.4}
          />
        </mesh>
      ))}

      {/* Recessed CRT bezel & glowing screen */}
      <mesh position={[0, 1.48, 0.28]} rotation={[-0.22, 0, 0]}>
        <boxGeometry args={[0.82, 0.64, 0.05]} />
        <meshStandardMaterial color="#1f1612" roughness={0.8} />
      </mesh>
      <mesh position={[0, 1.48, 0.312]} rotation={[-0.22, 0, 0]}>
        <planeGeometry args={[0.7, 0.52]} />
        <meshStandardMaterial
          ref={screenMatRef}
          color={screenColor}
          emissive={screenColor}
          emissiveIntensity={0.85}
          roughness={0.25}
        />
      </mesh>

      {/* Illuminated marquee header framed in walnut */}
      <mesh position={[0, 1.94, 0.25]} castShadow>
        <boxGeometry args={[0.98, 0.26, 0.2]} />
        <meshStandardMaterial color={WALNUT} roughness={0.78} />
      </mesh>
      <mesh position={[0, 1.94, 0.355]}>
        <planeGeometry args={[0.86, 0.18]} />
        <meshStandardMaterial
          color={marqueeColor}
          emissive={marqueeColor}
          emissiveIntensity={0.95}
          roughness={0.3}
        />
      </mesh>

      {/* Brass-accent coin door */}
      <mesh position={[0, 0.45, 0.44]}>
        <boxGeometry args={[0.4, 0.44, 0.03]} />
        <meshStandardMaterial color="#2c1d17" metalness={0.3} roughness={0.6} />
      </mesh>
      {([-0.075, 0.075] as const).map((cx, idx) => (
        <mesh key={idx} position={[cx, 0.5, 0.46]}>
          <boxGeometry args={[0.06, 0.085, 0.02]} />
          <meshStandardMaterial
            color="#ffb85c"
            emissive="#f59e0b"
            emissiveIntensity={0.95}
          />
        </mesh>
      ))}
    </RoomPropTarget>
  );
}

function WinterClawMachine({
  position,
  rotationY = 0,
}: {
  position: [number, number, number];
  rotationY?: number;
}) {
  const clawRef = useRef<THREE.Group>(null);

  useFrame(({ clock }) => {
    if (!clawRef.current) return;
    const t = clock.getElapsedTime();
    clawRef.current.position.x = Math.sin(t * 0.55) * 0.24;
    clawRef.current.position.z = Math.cos(t * 0.42) * 0.18;
  });

  return (
    <group position={position} rotation={[0, rotationY, 0]}>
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

function CozyLoungeSofa({
  position,
  rotationY = 0,
}: {
  position: [number, number, number];
  rotationY?: number;
}) {
  return (
    <group position={position} rotation={[0, rotationY, 0]}>
      {/* Walnut base & legs */}
      <mesh position={[0, 0.24, 0]} castShadow receiveShadow>
        <boxGeometry args={[2.8, 0.16, 1.08]} />
        <meshStandardMaterial color={WALNUT} roughness={0.82} />
      </mesh>
      {(
        [
          [-1.24, -0.4],
          [1.24, -0.4],
          [-1.24, 0.4],
          [1.24, 0.4],
        ] as const
      ).map(([lx, lz], idx) => (
        <mesh key={idx} position={[lx, 0.12, lz]} castShadow>
          <cylinderGeometry args={[0.055, 0.055, 0.24, 10]} />
          <meshStandardMaterial color={WALNUT} roughness={0.85} />
        </mesh>
      ))}
      {/* Sage green plush cushions matching tavern lounge */}
      <mesh position={[0, 0.44, 0.06]} castShadow receiveShadow>
        <boxGeometry args={[2.46, 0.28, 0.94]} />
        <meshStandardMaterial color={SAGE_LIGHT} roughness={0.92} />
      </mesh>
      <mesh position={[0, 0.84, -0.38]} rotation={[-0.12, 0, 0]} castShadow>
        <boxGeometry args={[2.56, 0.74, 0.3]} />
        <meshStandardMaterial color={SAGE} roughness={0.92} />
      </mesh>
      {([-1.32, 1.32] as const).map((x, idx) => (
        <mesh key={idx} position={[x, 0.58, 0]} castShadow>
          <boxGeometry args={[0.26, 0.62, 1.08]} />
          <meshStandardMaterial color={SAGE} roughness={0.9} />
        </mesh>
      ))}
      {/* Terracotta & honey throw pillows */}
      <mesh position={[-0.86, 0.74, -0.1]} rotation={[0.14, 0.28, -0.14]} castShadow>
        <boxGeometry args={[0.44, 0.42, 0.18]} />
        <meshStandardMaterial color="#e8b664" roughness={0.9} />
      </mesh>
      <mesh position={[0.86, 0.74, -0.1]} rotation={[0.14, -0.28, 0.14]} castShadow>
        <boxGeometry args={[0.44, 0.42, 0.18]} />
        <meshStandardMaterial color="#cc623c" roughness={0.9} />
      </mesh>
    </group>
  );
}

function CoffeeTableWithCocoa({
  position,
  rotationY = 0,
}: {
  position: [number, number, number];
  rotationY?: number;
}) {
  return (
    <group position={position} rotation={[0, rotationY, 0]}>
      {/* Warm honey-chestnut tabletop */}
      <mesh position={[0, 0.52, 0]} castShadow receiveShadow>
        <boxGeometry args={[0.96, 0.08, 1.62]} />
        <meshStandardMaterial color="#c3834c" roughness={0.74} />
      </mesh>
      <mesh position={[0, 0.46, 0]} castShadow>
        <boxGeometry args={[0.92, 0.08, 1.56]} />
        <meshStandardMaterial color={CHESTNUT} roughness={0.8} />
      </mesh>
      {/* Lower shelf & legs */}
      <mesh position={[0, 0.22, 0]} castShadow>
        <boxGeometry args={[0.74, 0.06, 1.32]} />
        <meshStandardMaterial color={WALNUT} roughness={0.85} />
      </mesh>
      {(
        [
          [-0.38, -0.66],
          [0.38, -0.66],
          [-0.38, 0.66],
          [0.38, 0.66],
        ] as const
      ).map(([lx, lz], idx) => (
        <mesh key={idx} position={[lx, 0.26, lz]} castShadow>
          <cylinderGeometry args={[0.04, 0.04, 0.52, 8]} />
          <meshStandardMaterial color={WALNUT} roughness={0.85} />
        </mesh>
      ))}
      {/* Porcelain mugs */}
      <mesh position={[-0.14, 0.64, -0.34]} castShadow>
        <cylinderGeometry args={[0.075, 0.065, 0.16, 10]} />
        <meshStandardMaterial color={CREAM} roughness={0.45} />
      </mesh>
      <mesh position={[0.16, 0.64, 0.28]} castShadow>
        <cylinderGeometry args={[0.075, 0.065, 0.16, 10]} />
        <meshStandardMaterial color={TERRACOTTA} roughness={0.45} />
      </mesh>
      {/* Warm tabletop paper lantern */}
      <mesh position={[0.04, 0.68, -0.02]}>
        <cylinderGeometry args={[0.085, 0.095, 0.24, 10]} />
        <meshStandardMaterial
          color="#ffeaad"
          emissive="#f59e0b"
          emissiveIntensity={1.25}
        />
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
      <mesh position={[0, 1.09, 0]}>
        <cylinderGeometry args={[0.05, 0.05, 0.17, 8]} />
        <meshStandardMaterial color={CREAM} />
      </mesh>
      <mesh position={[0, 1.2, 0]}>
        <sphereGeometry args={[0.042, 8, 8]} />
        <meshStandardMaterial
          color="#fde047"
          emissive="#f59e0b"
          emissiveIntensity={1.5}
        />
      </mesh>
      <mesh position={[0.32, 1.03, 0.18]}>
        <cylinderGeometry args={[0.2, 0.18, 0.03, 12]} />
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

function FairyLightGarland({ haloTexture }: { haloTexture: THREE.Texture }) {
  const bulbs = useMemo(() => {
    const items: [number, number, number][] = [];
    const spans: [number, number, number][] = [
      [-7.4, 5.4, 0.72],
      [-2.0, 4.6, 0.58],
      [2.6, 4.8, 0.72],
    ];
    for (const [startX, width, sag] of spans) {
      const steps = 8;
      for (let i = 1; i < steps; i++) {
        const u = i / steps;
        const x = startX + width * u;
        const y = 4.65 - sag * Math.sin(u * Math.PI);
        items.push([x, y, -6.1]);
      }
    }
    return items;
  }, []);

  return (
    <group>
      {bulbs.map((pos, idx) => (
        <group key={idx} position={pos}>
          <mesh>
            <sphereGeometry args={[0.055, 8, 8]} />
            <meshBasicMaterial color="#fff7ce" />
          </mesh>
          <mesh rotation={[-0.395, 0, 0]}>
            <planeGeometry args={[0.56, 0.56]} />
            <meshBasicMaterial
              map={haloTexture}
              color="#ff9d36"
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

function RetroWoodSign() {
  return (
    <group position={[-0.3, 3.25, -6.68]}>
      {/* Walnut & bronze plaque */}
      <mesh castShadow>
        <boxGeometry args={[3.5, 0.78, 0.14]} />
        <meshStandardMaterial color={WALNUT} roughness={0.82} />
      </mesh>
      <mesh position={[0, 0.34, 0.08]}>
        <boxGeometry args={[3.34, 0.045, 0.04]} />
        <meshStandardMaterial
          color="#ffdc91"
          emissive="#f59e0b"
          emissiveIntensity={1.2}
        />
      </mesh>
      <mesh position={[0, -0.34, 0.08]}>
        <boxGeometry args={[3.34, 0.045, 0.04]} />
        <meshStandardMaterial
          color="#ffdc91"
          emissive="#f59e0b"
          emissiveIntensity={1.2}
        />
      </mesh>
      {(
        [
          [-1.12, "#86efac", 0.38],
          [-0.56, "#7dd3fc", 0.52],
          [0, "#fde68a", 0.64],
          [0.56, "#fca5a5", 0.52],
          [1.12, "#fdba74", 0.38],
        ] as const
      ).map(([x, color, w], idx) => (
        <mesh key={idx} position={[x, 0, 0.09]}>
          <boxGeometry args={[w, 0.18, 0.04]} />
          <meshStandardMaterial
            color={color}
            emissive={color}
            emissiveIntensity={1.15}
          />
        </mesh>
      ))}
    </group>
  );
}

function WindowSnowfall() {
  const snowRef = useRef<THREE.Points>(null);
  const positions = useMemo(
    () =>
      Float32Array.from({ length: 240 }, (_, i) => {
        if (i % 3 === 0) return 0;
        if (i % 3 === 1) return Math.cos(i * 2.13) * 1.15;
        return Math.sin(i * 31.4) * 1.55;
      }),
    [],
  );

  useFrame((_, delta) => {
    if (!snowRef.current) return;
    for (let i = 1; i < positions.length; i += 3) {
      positions[i] -= delta * (0.2 + (i % 5) * 0.045);
      if (positions[i] < -1.15) positions[i] = 1.15;
    }
    snowRef.current.geometry.attributes.position.needsUpdate = true;
  });

  return (
    <points ref={snowRef} position={[7.82, 2.75, -1.75]}>
      <bufferGeometry>
        <bufferAttribute attach="attributes-position" args={[positions, 3]} />
      </bufferGeometry>
      <pointsMaterial size={0.045} transparent opacity={0.85} depthWrite={false} />
    </points>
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
  const windowTexture = useManagedTexture(createWinterAlleyTexture);
  const haloTexture = useManagedTexture(createGlowHaloTexture);

  return (
    <group>
      {/* Warm herringbone parquet floor */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, 2]} receiveShadow>
        <planeGeometry args={[18, 18]} />
        <meshStandardMaterial map={floorTexture} roughness={0.74} />
      </mesh>

      {/* Woven Japanese geometric rug under lounge seating */}
      <mesh
        position={[-3.7, 0.018, 2.2]}
        rotation={[-Math.PI / 2, 0, 0]}
        receiveShadow
      >
        <planeGeometry args={[4.8, 3.6]} />
        <meshStandardMaterial map={rugTexture} roughness={0.92} />
      </mesh>

      {/* Arcade runner rug along cabinet row */}
      <mesh
        position={[-0.3, 0.018, -4.15]}
        rotation={[-Math.PI / 2, 0, 0]}
        receiveShadow
      >
        <planeGeometry args={[10.2, 1.9]} />
        <meshStandardMaterial color={INDIGO} roughness={0.95} />
      </mesh>

      {/* Tall 8m warm plaster-brick walls (matching tavern height for fov=27 camera) */}
      <mesh position={[0, 4, -7]} receiveShadow>
        <planeGeometry args={[16, 8]} />
        <meshStandardMaterial map={wallTexture} roughness={0.9} />
      </mesh>
      <mesh
        position={[-8, 4, 3]}
        rotation={[0, Math.PI / 2, 0]}
        receiveShadow
      >
        <planeGeometry args={[20, 8]} />
        <meshStandardMaterial map={wallTexture} roughness={0.9} />
      </mesh>
      <mesh
        position={[8, 4, 3]}
        rotation={[0, -Math.PI / 2, 0]}
        receiveShadow
      >
        <planeGeometry args={[20, 8]} />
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

      {/* Frosted winter alley window on right wall */}
      <group position={[7.86, 2.75, -1.75]} rotation={[0, -Math.PI / 2, 0]}>
        <WinterSky width={3.4} height={2.4} />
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
      <WindowSnowfall />

      {/* Split noren curtain & slatted mat framing the Tavern return portal */}
      <TavernDoorNoren />
      <WallLightSwitch position={[-7.9, 1.84, -0.2]} rotationY={Math.PI / 2} />

      {/* 4 Japanese winter cafe themed retro arcade cabinets */}
      <ArcadeCabinet
        index={0}
        bodyColor="#466350"
        screenColor="#5eead4"
        marqueeColor="#fcd34d"
      />
      <ArcadeCabinet
        index={1}
        bodyColor="#a63d32"
        screenColor="#fbbf24"
        marqueeColor="#fb923c"
      />
      <ArcadeCabinet
        index={2}
        bodyColor={INDIGO}
        screenColor="#7dd3fc"
        marqueeColor="#fde68a"
      />
      <ArcadeCabinet
        index={3}
        bodyColor={CHESTNUT}
        screenColor="#f9a8d4"
        marqueeColor="#f59e0b"
      />

      {/* Winter prize claw machine & token changer */}
      <WinterClawMachine position={[6.1, 0, -5.0]} rotationY={-Math.PI / 5} />
      <TokenDispenser position={[-7.3, 0, -4.5]} />
      <FestiveMiniTree position={[-6.35, 0, -5.5]} />

      {/* Cozy lounge seating (spawn [0, 0, 1.4] and portal path stay wide open) */}
      <CozyLoungeSofa position={[-5.1, 0, 2.2]} rotationY={sofaAngle} />
      <CoffeeTableWithCocoa position={[-3.25, 0, 2.25]} rotationY={-0.1} />
      <ArcadeBistroTable position={[4.6, 0, 1.8]} />

      {/* Knitted winter pouf near the snowy window */}
      <mesh position={[5.9, 0.24, -0.25]} castShadow receiveShadow>
        <cylinderGeometry args={[0.48, 0.54, 0.48, 14]} />
        <meshStandardMaterial color="#c3834c" roughness={0.94} />
      </mesh>

      {/* Washi paper lantern pendants, fairy light garlands & retro wooden sign */}
      <PaperLanternPendant
        position={[-4.5, 3.6, -3.5]}
        scale={0.85}
        haloTexture={haloTexture}
      />
      <PaperLanternPendant
        position={[0.2, 3.7, -3.6]}
        scale={0.92}
        haloTexture={haloTexture}
      />
      <PaperLanternPendant
        position={[4.6, 3.55, -3.4]}
        scale={0.85}
        haloTexture={haloTexture}
      />
      <FairyLightGarland haloTexture={haloTexture} />
      <RetroWoodSign />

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

export default defineRoom({
  slug: "arcade",
  title: "Backroom Arcade",
  description:
    "A lantern-lit Japanese winter backroom arcade lounge with wooden retro cabinets, a prize claw machine, fairy lights, and cozy seating.",
  spawnPosition: [0, 0, 1.4],
  bounds: { minX: -6.8, maxX: 6.8, minZ: -5.2, maxZ: 4.6 },
  colliders: [
    ...cabinetXs.map((x) => ({ x, z: -5.64, width: 1.06, depth: 1.06 })),
    { x: 6.1, z: -5, width: 1.22, depth: 1.12, rotationY: -Math.PI / 5 },
    { x: -7.3, z: -4.5, width: 0.56, depth: 0.8 },
    { x: -6.35, z: -5.5, radius: 0.72 },
    { x: -5.1, z: 2.2, width: 2.9, depth: 1.08, rotationY: sofaAngle },
    { x: -3.25, z: 2.25, width: 0.96, depth: 1.62, rotationY: -0.1 },
    { x: 4.6, z: 1.8, radius: 0.84 },
    ...stools.map(({ x, z }) => ({ x, z, radius: 0.24 })),
    { x: 5.9, z: -0.25, radius: 0.54 },
  ],
  seats: [
    ...cushions, ...stools,
    { id: "pouf", x: 5.9, z: -0.25, height: 0.48, rotationY: -0.56, lookTarget: [4.6, 1, 1.8] },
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
  ],
  Component: BackroomArcadeRoom,
});

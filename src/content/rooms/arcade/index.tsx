"use client";

import React, { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { defineRoom } from "@sdk";

interface ArcadeCabinetProps {
  position: [number, number, number];
  rotationY?: number;
  bodyColor: string;
  trimColor: string;
  screenColor: string;
  marqueeColor: string;
  phaseOffset?: number;
}

function ArcadeCabinet({
  position,
  rotationY = 0,
  bodyColor,
  trimColor,
  screenColor,
  marqueeColor,
  phaseOffset = 0,
}: ArcadeCabinetProps) {
  const screenMatRef = useRef<THREE.MeshStandardMaterial>(null);

  useFrame(({ clock }) => {
    if (!screenMatRef.current) return;
    const t = clock.getElapsedTime();
    screenMatRef.current.emissiveIntensity =
      0.85 + Math.sin(t * 1.4 + phaseOffset) * 0.12;
  });

  return (
    <group position={position} rotation={[0, rotationY, 0]}>
      {/* Main lower cabinet body */}
      <mesh position={[0, 0.52, 0]} castShadow receiveShadow>
        <boxGeometry args={[0.96, 1.04, 0.86]} />
        <meshStandardMaterial color={bodyColor} roughness={0.78} />
      </mesh>

      {/* Upper cabinet housing */}
      <mesh position={[0, 1.48, -0.08]} castShadow receiveShadow>
        <boxGeometry args={[0.96, 0.92, 0.7]} />
        <meshStandardMaterial color={bodyColor} roughness={0.78} />
      </mesh>

      {/* Side trim rails */}
      {([-0.49, 0.49] as const).map((x, idx) => (
        <mesh key={idx} position={[x, 1.0, -0.02]} castShadow>
          <boxGeometry args={[0.04, 1.98, 0.86]} />
          <meshStandardMaterial color={trimColor} roughness={0.6} />
        </mesh>
      ))}

      {/* Control deck */}
      <mesh position={[0, 1.03, 0.34]} rotation={[0.18, 0, 0]} castShadow>
        <boxGeometry args={[0.92, 0.12, 0.44]} />
        <meshStandardMaterial color="#1c1917" roughness={0.7} />
      </mesh>

      {/* Joystick */}
      <group position={[-0.22, 1.13, 0.38]}>
        <mesh position={[0, 0.04, 0]}>
          <cylinderGeometry args={[0.015, 0.015, 0.09, 8]} />
          <meshStandardMaterial color="#d6d3d1" metalness={0.5} roughness={0.3} />
        </mesh>
        <mesh position={[0, 0.1, 0]}>
          <sphereGeometry args={[0.038, 8, 8]} />
          <meshStandardMaterial color="#ef4444" roughness={0.4} />
        </mesh>
      </group>

      {/* Arcade buttons */}
      {(
        [
          [0.08, "#facc15"],
          [0.2, "#38bdf8"],
          [0.32, "#4ade80"],
        ] as const
      ).map(([bx, color], idx) => (
        <mesh key={idx} position={[bx, 1.1, 0.38]}>
          <cylinderGeometry args={[0.032, 0.036, 0.03, 8]} />
          <meshStandardMaterial
            color={color}
            emissive={color}
            emissiveIntensity={0.35}
            roughness={0.4}
          />
        </mesh>
      ))}

      {/* Recessed CRT bezel */}
      <mesh position={[0, 1.46, 0.28]} rotation={[-0.22, 0, 0]}>
        <boxGeometry args={[0.8, 0.62, 0.05]} />
        <meshStandardMaterial color="#0c0a09" roughness={0.8} />
      </mesh>

      {/* Glowing CRT screen */}
      <mesh position={[0, 1.46, 0.31]} rotation={[-0.22, 0, 0]}>
        <planeGeometry args={[0.68, 0.5]} />
        <meshStandardMaterial
          ref={screenMatRef}
          color={screenColor}
          emissive={screenColor}
          emissiveIntensity={0.85}
          roughness={0.25}
        />
      </mesh>

      {/* Illuminated marquee header */}
      <mesh position={[0, 1.9, 0.27]} castShadow>
        <boxGeometry args={[0.9, 0.22, 0.16]} />
        <meshStandardMaterial
          color={marqueeColor}
          emissive={marqueeColor}
          emissiveIntensity={0.95}
          roughness={0.3}
        />
      </mesh>

      {/* Coin door */}
      <mesh position={[0, 0.45, 0.44]}>
        <boxGeometry args={[0.38, 0.42, 0.03]} />
        <meshStandardMaterial color="#292524" metalness={0.4} roughness={0.6} />
      </mesh>
      <mesh position={[-0.07, 0.5, 0.46]}>
        <boxGeometry args={[0.06, 0.08, 0.02]} />
        <meshStandardMaterial
          color="#fb923c"
          emissive="#ea580c"
          emissiveIntensity={0.9}
        />
      </mesh>
      <mesh position={[0.07, 0.5, 0.46]}>
        <boxGeometry args={[0.06, 0.08, 0.02]} />
        <meshStandardMaterial
          color="#fb923c"
          emissive="#ea580c"
          emissiveIntensity={0.9}
        />
      </mesh>
    </group>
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
    clawRef.current.position.x = Math.sin(t * 0.6) * 0.24;
    clawRef.current.position.z = Math.cos(t * 0.45) * 0.18;
  });

  return (
    <group position={position} rotation={[0, rotationY, 0]}>
      {/* Base */}
      <mesh position={[0, 0.45, 0]} castShadow receiveShadow>
        <boxGeometry args={[1.15, 0.9, 1.05]} />
        <meshStandardMaterial color="#991b1b" roughness={0.75} />
      </mesh>

      {/* Corner pillars */}
      {(
        [
          [-0.52, -0.47],
          [0.52, -0.47],
          [-0.52, 0.47],
          [0.52, 0.47],
        ] as const
      ).map(([px, pz], idx) => (
        <mesh key={idx} position={[px, 1.4, pz]} castShadow>
          <boxGeometry args={[0.09, 1.05, 0.09]} />
          <meshStandardMaterial color="#b45309" roughness={0.6} />
        </mesh>
      ))}

      {/* Translucent glass enclosure */}
      <mesh position={[0, 1.4, 0]}>
        <boxGeometry args={[1.02, 0.96, 0.92]} />
        <meshStandardMaterial
          color="#bae6fd"
          transparent
          opacity={0.22}
          roughness={0.15}
        />
      </mesh>

      {/* Glowing canopy */}
      <mesh position={[0, 2.02, 0]} castShadow>
        <boxGeometry args={[1.2, 0.22, 1.1]} />
        <meshStandardMaterial
          color="#fbbf24"
          emissive="#d97706"
          emissiveIntensity={0.7}
          roughness={0.35}
        />
      </mesh>

      {/* Animated claw */}
      <group ref={clawRef} position={[0, 1.66, 0]}>
        <mesh position={[0, 0.12, 0]}>
          <cylinderGeometry args={[0.02, 0.02, 0.24, 6]} />
          <meshStandardMaterial color="#e7e5e4" metalness={0.6} roughness={0.3} />
        </mesh>
        <mesh position={[0, -0.02, 0]}>
          <coneGeometry args={[0.1, 0.14, 6]} />
          <meshStandardMaterial color="#d6d3d1" metalness={0.6} roughness={0.3} />
        </mesh>
      </group>

      {/* Low-poly winter plushies inside */}
      <mesh position={[-0.25, 1.02, 0.15]}>
        <sphereGeometry args={[0.14, 8, 8]} />
        <meshStandardMaterial color="#f8fafc" roughness={0.85} />
      </mesh>
      <mesh position={[0.22, 1.03, -0.1]}>
        <boxGeometry args={[0.22, 0.22, 0.22]} />
        <meshStandardMaterial color="#22c55e" roughness={0.7} />
      </mesh>
      <mesh position={[0.0, 1.01, -0.22]}>
        <sphereGeometry args={[0.13, 8, 8]} />
        <meshStandardMaterial color="#f59e0b" roughness={0.8} />
      </mesh>
      <mesh position={[0.26, 1.0, 0.22]}>
        <sphereGeometry args={[0.12, 8, 8]} />
        <meshStandardMaterial color="#f472b6" roughness={0.8} />
      </mesh>
    </group>
  );
}

function TokenDispenser({ position }: { position: [number, number, number] }) {
  return (
    <group position={position} rotation={[0, Math.PI / 2, 0]}>
      <mesh position={[0, 0.72, 0]} castShadow receiveShadow>
        <boxGeometry args={[0.72, 1.44, 0.45]} />
        <meshStandardMaterial color="#78350f" roughness={0.8} />
      </mesh>
      <mesh position={[0, 1.24, 0.23]}>
        <boxGeometry args={[0.56, 0.2, 0.04]} />
        <meshStandardMaterial
          color="#fde047"
          emissive="#eab308"
          emissiveIntensity={0.85}
        />
      </mesh>
      <mesh position={[0, 0.85, 0.23]}>
        <boxGeometry args={[0.42, 0.34, 0.04]} />
        <meshStandardMaterial color="#292524" metalness={0.4} roughness={0.5} />
      </mesh>
      {/* Token tray */}
      <mesh position={[0, 0.48, 0.25]}>
        <boxGeometry args={[0.32, 0.14, 0.08]} />
        <meshStandardMaterial color="#1c1917" roughness={0.6} />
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
      {/* Wooden frame */}
      <mesh position={[0, 0.16, 0]} castShadow receiveShadow>
        <boxGeometry args={[2.5, 0.24, 0.96]} />
        <meshStandardMaterial color="#451a03" roughness={0.88} />
      </mesh>
      {/* Velvet seat cushions */}
      <mesh position={[0, 0.38, 0.04]} castShadow receiveShadow>
        <boxGeometry args={[2.24, 0.24, 0.82]} />
        <meshStandardMaterial color="#7f1d1d" roughness={0.92} />
      </mesh>
      {/* Backrest */}
      <mesh position={[0, 0.72, -0.34]} castShadow receiveShadow>
        <boxGeometry args={[2.3, 0.62, 0.26]} />
        <meshStandardMaterial color="#7f1d1d" roughness={0.92} />
      </mesh>
      {/* Armrests */}
      {([-1.16, 1.16] as const).map((x, idx) => (
        <mesh key={idx} position={[x, 0.54, 0]} castShadow>
          <boxGeometry args={[0.24, 0.52, 0.94]} />
          <meshStandardMaterial color="#6b1d1d" roughness={0.9} />
        </mesh>
      ))}
      {/* Throw pillows */}
      <mesh position={[-0.78, 0.64, -0.12]} rotation={[0.15, 0.22, -0.12]} castShadow>
        <boxGeometry args={[0.38, 0.34, 0.16]} />
        <meshStandardMaterial color="#d97706" roughness={0.9} />
      </mesh>
      <mesh position={[0.76, 0.64, -0.12]} rotation={[0.15, -0.25, 0.1]} castShadow>
        <boxGeometry args={[0.36, 0.34, 0.16]} />
        <meshStandardMaterial color="#166534" roughness={0.9} />
      </mesh>
    </group>
  );
}

function CoffeeTableWithCocoa({
  position,
}: {
  position: [number, number, number];
}) {
  return (
    <group position={position}>
      {/* Tabletop */}
      <mesh position={[0, 0.44, 0]} castShadow receiveShadow>
        <boxGeometry args={[0.92, 0.08, 1.48]} />
        <meshStandardMaterial color="#78350f" roughness={0.78} />
      </mesh>
      {/* Legs */}
      {(
        [
          [-0.36, -0.6],
          [0.36, -0.6],
          [-0.36, 0.6],
          [0.36, 0.6],
        ] as const
      ).map(([lx, lz], idx) => (
        <mesh key={idx} position={[lx, 0.22, lz]} castShadow>
          <boxGeometry args={[0.08, 0.44, 0.08]} />
          <meshStandardMaterial color="#451a03" roughness={0.9} />
        </mesh>
      ))}
      {/* Two cocoa mugs */}
      <mesh position={[-0.14, 0.56, -0.28]} castShadow>
        <cylinderGeometry args={[0.07, 0.06, 0.16, 10]} />
        <meshStandardMaterial color="#fef3c7" roughness={0.5} />
      </mesh>
      <mesh position={[0.16, 0.56, 0.18]} castShadow>
        <cylinderGeometry args={[0.07, 0.06, 0.16, 10]} />
        <meshStandardMaterial color="#dc2626" roughness={0.5} />
      </mesh>
      {/* Tabletop lantern */}
      <mesh position={[0.05, 0.58, -0.02]}>
        <cylinderGeometry args={[0.07, 0.08, 0.2, 8]} />
        <meshStandardMaterial
          color="#fde68a"
          emissive="#f59e0b"
          emissiveIntensity={1.3}
        />
      </mesh>
    </group>
  );
}

function ArcadeHighTop({ position }: { position: [number, number, number] }) {
  return (
    <group position={position}>
      {/* Tabletop */}
      <mesh position={[0, 0.92, 0]} castShadow receiveShadow>
        <cylinderGeometry args={[0.72, 0.72, 0.09, 14]} />
        <meshStandardMaterial color="#78350f" roughness={0.78} />
      </mesh>
      {/* Pedestal */}
      <mesh position={[0, 0.46, 0]} castShadow>
        <cylinderGeometry args={[0.1, 0.2, 0.92, 10]} />
        <meshStandardMaterial color="#3b2314" roughness={0.88} />
      </mesh>
      {/* Glowing table candle */}
      <mesh position={[0, 1.04, 0]}>
        <cylinderGeometry args={[0.045, 0.045, 0.16, 8]} />
        <meshStandardMaterial color="#fef3c7" />
      </mesh>
      <mesh position={[0, 1.15, 0]}>
        <sphereGeometry args={[0.04, 8, 8]} />
        <meshStandardMaterial
          color="#fde047"
          emissive="#f59e0b"
          emissiveIntensity={1.5}
        />
      </mesh>
      {/* Bar stools */}
      {(
        [
          [-0.95, 0.1],
          [0.95, -0.1],
          [0, 0.96],
        ] as const
      ).map(([sx, sz], idx) => (
        <group key={idx} position={[sx, 0, sz]}>
          <mesh position={[0, 0.32, 0]} castShadow>
            <cylinderGeometry args={[0.06, 0.12, 0.64, 8]} />
            <meshStandardMaterial color="#451a03" roughness={0.88} />
          </mesh>
          <mesh position={[0, 0.66, 0]} castShadow>
            <cylinderGeometry args={[0.22, 0.22, 0.08, 10]} />
            <meshStandardMaterial color="#991b1b" roughness={0.85} />
          </mesh>
        </group>
      ))}
    </group>
  );
}

function TabletopMiniTree({ position }: { position: [number, number, number] }) {
  return (
    <group position={position}>
      {/* Wooden crate stand */}
      <mesh position={[0, 0.32, 0]} castShadow receiveShadow>
        <boxGeometry args={[0.78, 0.64, 0.78]} />
        <meshStandardMaterial color="#5c3a21" roughness={0.9} />
      </mesh>
      {/* Trunk */}
      <mesh position={[0, 0.76, 0]} castShadow>
        <cylinderGeometry args={[0.1, 0.14, 0.28, 8]} />
        <meshStandardMaterial color="#451a03" roughness={0.9} />
      </mesh>
      {/* Pine tiers */}
      <mesh position={[0, 1.28, 0]} castShadow>
        <coneGeometry args={[0.68, 0.92, 9]} />
        <meshStandardMaterial color="#14532d" roughness={0.9} />
      </mesh>
      <mesh position={[0, 1.82, 0]} castShadow>
        <coneGeometry args={[0.5, 0.78, 9]} />
        <meshStandardMaterial color="#166534" roughness={0.9} />
      </mesh>
      <mesh position={[0, 2.26, 0]} castShadow>
        <coneGeometry args={[0.32, 0.56, 9]} />
        <meshStandardMaterial color="#15803d" roughness={0.9} />
      </mesh>
      {/* Star topper */}
      <mesh position={[0, 2.62, 0]}>
        <octahedronGeometry args={[0.12, 0]} />
        <meshStandardMaterial
          color="#fde047"
          emissive="#facc15"
          emissiveIntensity={1.4}
        />
      </mesh>
      {/* Warm ornaments */}
      {(
        [
          [0.34, 1.2, 0.22, "#fbbf24"],
          [-0.32, 1.32, 0.24, "#ef4444"],
          [0.2, 1.78, -0.22, "#38bdf8"],
          [-0.22, 1.88, 0.18, "#fde047"],
        ] as const
      ).map(([ox, oy, oz, color], idx) => (
        <mesh key={idx} position={[ox, oy, oz]}>
          <sphereGeometry args={[0.06, 8, 8]} />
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

function FairyLightGarland() {
  const bulbs = useMemo(() => {
    const palette = ["#fef08a", "#fbbf24", "#fca5a5", "#86efac", "#fde68a"];
    const items: { pos: [number, number, number]; color: string }[] = [];

    // Back wall draped string
    const backCount = 15;
    for (let i = 0; i < backCount; i++) {
      const u = i / (backCount - 1);
      const x = -6.8 + u * 13.6;
      const sag = Math.sin(u * Math.PI * 3) * 0.22;
      items.push({
        pos: [x, 3.65 - Math.abs(sag), -6.58],
        color: palette[i % palette.length],
      });
    }

    // Left wall draped string
    const sideCount = 8;
    for (let i = 0; i < sideCount; i++) {
      const u = i / (sideCount - 1);
      const z = -5.6 + u * 9.8;
      const sag = Math.sin(u * Math.PI * 2) * 0.18;
      items.push({
        pos: [-7.72, 3.55 - Math.abs(sag), z],
        color: palette[(i + 1) % palette.length],
      });
    }

    // Right wall draped string
    for (let i = 0; i < sideCount; i++) {
      const u = i / (sideCount - 1);
      const z = -5.6 + u * 9.8;
      const sag = Math.sin(u * Math.PI * 2) * 0.18;
      items.push({
        pos: [7.72, 3.55 - Math.abs(sag), z],
        color: palette[(i + 2) % palette.length],
      });
    }

    return items;
  }, []);

  return (
    <group>
      {bulbs.map((bulb, idx) => (
        <mesh key={idx} position={bulb.pos}>
          <sphereGeometry args={[0.065, 8, 8]} />
          <meshStandardMaterial
            color={bulb.color}
            emissive={bulb.color}
            emissiveIntensity={1.55}
          />
        </mesh>
      ))}
    </group>
  );
}

function RetroWallSign() {
  return (
    <group position={[-0.3, 3.05, -6.56]}>
      {/* Wooden sign backing */}
      <mesh castShadow>
        <boxGeometry args={[3.4, 0.72, 0.12]} />
        <meshStandardMaterial color="#29150b" roughness={0.85} />
      </mesh>
      {/* Glowing warm neon border bars */}
      <mesh position={[0, 0.31, 0.07]}>
        <boxGeometry args={[3.24, 0.05, 0.04]} />
        <meshStandardMaterial
          color="#fbbf24"
          emissive="#f59e0b"
          emissiveIntensity={1.4}
        />
      </mesh>
      <mesh position={[0, -0.31, 0.07]}>
        <boxGeometry args={[3.24, 0.05, 0.04]} />
        <meshStandardMaterial
          color="#fbbf24"
          emissive="#f59e0b"
          emissiveIntensity={1.4}
        />
      </mesh>
      {/* Center glowing retro pixel emblem bars */}
      {(
        [
          [-1.1, "#f472b6", 0.38],
          [-0.55, "#38bdf8", 0.52],
          [0, "#fde047", 0.62],
          [0.55, "#34d399", 0.52],
          [1.1, "#fb923c", 0.38],
        ] as const
      ).map(([x, color, w], idx) => (
        <mesh key={idx} position={[x, 0, 0.08]}>
          <boxGeometry args={[w, 0.18, 0.04]} />
          <meshStandardMaterial
            color={color}
            emissive={color}
            emissiveIntensity={1.25}
          />
        </mesh>
      ))}
    </group>
  );
}

function WarmPendantLights() {
  const arcadeGlowRef = useRef<THREE.PointLight>(null);

  useFrame(({ clock }) => {
    if (!arcadeGlowRef.current) return;
    const t = clock.getElapsedTime();
    arcadeGlowRef.current.intensity = 1.9 + Math.sin(t * 1.2) * 0.14;
  });

  return (
    <group>
      {/* Overhead lounge pendant fixture (PointLight #1 of 2) */}
      <group position={[0, 3.85, 1.4]}>
        <mesh position={[0, 0.3, 0]}>
          <cylinderGeometry args={[0.025, 0.025, 0.6, 8]} />
          <meshStandardMaterial color="#292524" roughness={0.7} />
        </mesh>
        <mesh position={[0, 0, 0]}>
          <coneGeometry args={[0.42, 0.28, 12]} />
          <meshStandardMaterial color="#78350f" roughness={0.7} />
        </mesh>
        <mesh position={[0, -0.1, 0]}>
          <sphereGeometry args={[0.12, 10, 10]} />
          <meshStandardMaterial
            color="#fef3c7"
            emissive="#fbbf24"
            emissiveIntensity={1.8}
          />
        </mesh>
        <pointLight
          position={[0, -0.35, 0]}
          color="#fbbf24"
          intensity={2.2}
          distance={13}
        />
      </group>

      {/* Soft warm accent light along arcade cabinet row (PointLight #2 of 2) */}
      <pointLight
        ref={arcadeGlowRef}
        position={[0.2, 2.55, -4.3]}
        color="#f59e0b"
        intensity={1.9}
        distance={11}
      />
    </group>
  );
}

function BackroomArcadeRoom() {
  return (
    <group>
      {/* Warm dark timber floor */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[16, 13.6]} />
        <meshStandardMaterial color="#4a2e1b" roughness={0.9} />
      </mesh>

      {/* Cozy lounge rug under the sofa & coffee table */}
      <mesh
        position={[-4.2, 0.015, 3.2]}
        rotation={[-Math.PI / 2, 0, 0]}
        receiveShadow
      >
        <planeGeometry args={[4.6, 3.8]} />
        <meshStandardMaterial color="#581c87" roughness={0.95} />
      </mesh>
      <mesh
        position={[-4.2, 0.02, 3.2]}
        rotation={[-Math.PI / 2, 0, 0]}
        receiveShadow
      >
        <planeGeometry args={[3.9, 3.1]} />
        <meshStandardMaterial color="#7f1d1d" roughness={0.95} />
      </mesh>

      {/* Arcade row runner rug */}
      <mesh
        position={[-0.3, 0.015, -3.9]}
        rotation={[-Math.PI / 2, 0, 0]}
        receiveShadow
      >
        <planeGeometry args={[10.4, 2.2]} />
        <meshStandardMaterial color="#312e81" roughness={0.95} />
      </mesh>

      {/* Back & side timber walls (front +Z kept open for camera) */}
      <mesh position={[0, 2.2, -6.8]} receiveShadow>
        <boxGeometry args={[16, 4.4, 0.3]} />
        <meshStandardMaterial color="#321d12" roughness={0.92} />
      </mesh>
      <mesh position={[-8, 2.2, 0]} receiveShadow>
        <boxGeometry args={[0.3, 4.4, 13.6]} />
        <meshStandardMaterial color="#321d12" roughness={0.92} />
      </mesh>
      <mesh position={[8, 2.2, 0]} receiveShadow>
        <boxGeometry args={[0.3, 4.4, 13.6]} />
        <meshStandardMaterial color="#321d12" roughness={0.92} />
      </mesh>

      {/* Warm wood wainscoting trim */}
      <mesh position={[0, 1.15, -6.63]}>
        <boxGeometry args={[15.7, 0.1, 0.06]} />
        <meshStandardMaterial color="#6b3e26" roughness={0.85} />
      </mesh>
      <mesh position={[-7.83, 1.15, 0]}>
        <boxGeometry args={[0.06, 0.1, 13.3]} />
        <meshStandardMaterial color="#6b3e26" roughness={0.85} />
      </mesh>
      <mesh position={[7.83, 1.15, 0]}>
        <boxGeometry args={[0.06, 0.1, 13.3]} />
        <meshStandardMaterial color="#6b3e26" roughness={0.85} />
      </mesh>

      {/* Frosted winter night window on right wall */}
      <group position={[7.82, 2.4, 0.2]} rotation={[0, -Math.PI / 2, 0]}>
        <mesh>
          <planeGeometry args={[2.8, 1.6]} />
          <meshStandardMaterial
            color="#0f172a"
            emissive="#1e3a8a"
            emissiveIntensity={0.48}
          />
        </mesh>
        {/* Window muntins */}
        <mesh position={[0, 0, 0.02]}>
          <boxGeometry args={[0.08, 1.6, 0.04]} />
          <meshStandardMaterial color="#451a03" roughness={0.9} />
        </mesh>
        <mesh position={[0, 0, 0.02]}>
          <boxGeometry args={[2.8, 0.08, 0.04]} />
          <meshStandardMaterial color="#451a03" roughness={0.9} />
        </mesh>
        {/* Sill */}
        <mesh position={[0, -0.84, 0.08]}>
          <boxGeometry args={[3.0, 0.12, 0.2]} />
          <meshStandardMaterial color="#5c3a21" roughness={0.85} />
        </mesh>
      </group>

      {/* Row of 4 procedural low-poly arcade cabinets along back wall */}
      <ArcadeCabinet
        position={[-4.2, 0, -5.65]}
        bodyColor="#92400e"
        trimColor="#f59e0b"
        screenColor="#38bdf8"
        marqueeColor="#fbbf24"
        phaseOffset={0}
      />
      <ArcadeCabinet
        position={[-1.6, 0, -5.65]}
        bodyColor="#991b1b"
        trimColor="#fca5a5"
        screenColor="#fbbf24"
        marqueeColor="#f97316"
        phaseOffset={1.3}
      />
      <ArcadeCabinet
        position={[1.0, 0, -5.65]}
        bodyColor="#166534"
        trimColor="#86efac"
        screenColor="#34d399"
        marqueeColor="#4ade80"
        phaseOffset={2.6}
      />
      <ArcadeCabinet
        position={[3.6, 0, -5.65]}
        bodyColor="#581c87"
        trimColor="#f472b6"
        screenColor="#e879f9"
        marqueeColor="#f472b6"
        phaseOffset={3.9}
      />

      {/* Winter prize claw machine in back-right corner */}
      <WinterClawMachine position={[6.15, 0, -4.9]} rotationY={-Math.PI / 5} />

      {/* Token changer next to the tavern doorway */}
      <TokenDispenser position={[-7.35, 0, -2.4]} />

      {/* Festive mini pine tree in back-left corner */}
      <TabletopMiniTree position={[-6.5, 0, -5.4]} />

      {/* Cozy lounge seating (spawn [0, 0, 3.2] stays wide open) */}
      <CozyLoungeSofa position={[-5.4, 0, 3.2]} rotationY={Math.PI / 2} />
      <CoffeeTableWithCocoa position={[-3.5, 0, 3.2]} />
      <ArcadeHighTop position={[4.8, 0, 2.5]} />

      {/* Cozy knitted pouf near the winter window */}
      <mesh position={[5.8, 0.24, -1.2]} castShadow receiveShadow>
        <cylinderGeometry args={[0.48, 0.54, 0.48, 12]} />
        <meshStandardMaterial color="#b45309" roughness={0.95} />
      </mesh>

      {/* Warm fairy lights, retro neon sign, and 2 dynamic point lights */}
      <FairyLightGarland />
      <RetroWallSign />
      <WarmPendantLights />
    </group>
  );
}

export default defineRoom({
  slug: "arcade",
  title: "Backroom Arcade",
  description:
    "A warm winter backroom arcade lounge with glowing retro cabinets, a prize claw machine, fairy lights, and cozy seating.",
  spawnPosition: [0, 0, 3.2],
  bounds: { minX: -6.8, maxX: 6.8, minZ: -5.2, maxZ: 5.2 },
  ambientColor: "#fde68a",
  skyColor: "#0b0f1e",
  portals: [
    {
      id: "to-tavern",
      label: "Back to Tavern",
      position: [-7.6, 0, 0.5],
      rotationY: Math.PI / 2,
      targetRoomSlug: "tavern",
    },
  ],
  Component: BackroomArcadeRoom,
});

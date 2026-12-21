"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import {
  DancingPlush, discoBeat, DISCO_FLOOR, DISCO_PARTNERS, paint, useDiscoSong, usePainting, useRoomLighting, useWorld,
} from "@sdk";

const palette = ["#ff849b", "#ffbb66", "#ffe499", "#70dfcb", "#69bff4", "#be98ff"].map(hex => new THREE.Color(hex));
const columns = 9;
const rows = 6;
const size = DISCO_FLOOR.width / columns;
const tiles = Array.from({ length: columns * rows }, (_, i) => {
  const x = i % columns - (columns - 1) / 2;
  const z = Math.floor(i / columns) - (rows - 1) / 2;
  return { x, z, delay: Math.hypot(x, z) * 0.95 + x * 0.32 };
});

function glass() {
  return paint(128, 128, ctx => {
    const glow = ctx.createRadialGradient(64, 64, 12, 64, 64, 82);
    glow.addColorStop(0, "#ffffff");
    glow.addColorStop(0.8, "#e0e0e0");
    glow.addColorStop(1, "#999999");
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.roundRect(0, 0, 128, 128, 10);
    ctx.fill();
    ctx.strokeStyle = "#fff9";
    ctx.lineWidth = 3;
    ctx.strokeRect(6, 6, 116, 116);
  });
}

export function DiscoFloor() {
  const song = useDiscoSong();
  const { serverNow } = useWorld();
  const { power } = useRoomLighting();
  const map = usePainting(glass);
  const panels = useRef<THREE.InstancedMesh>(null);
  const beams = useRef<THREE.Group>(null);
  const [color] = useState(() => new THREE.Color());
  const [motion] = useState(() => window.matchMedia("(prefers-reduced-motion: reduce)"));
  const enabled = !!song;
  useLayoutEffect(() => {
    const mesh = panels.current;
    if (!mesh) return;
    const matrix = new THREE.Matrix4();
    tiles.forEach(({ x, z }, i) => {
      matrix.makeRotationX(-Math.PI / 2).setPosition(x * size, 0.031, z * size);
      mesh.setMatrixAt(i, matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
  }, [enabled]);
  useFrame(() => {
    const mesh = panels.current;
    if (!mesh || !song || !beams.current) return;
    const beat = motion.matches ? 0 : Math.max(0, discoBeat(song, serverNow()));
    // Soft waves of coloured glass, not a bank of dynamic lights.
    tiles.forEach(({ delay }, i) => {
      const phase = (delay + beat / 3) % palette.length;
      const index = Math.floor(phase);
      color.copy(palette[index]).lerp(palette[(index + 1) % palette.length], phase - index);
      color.multiplyScalar((0.68 + 0.32 * power.current) * (0.86 + 0.14 * Math.cos(beat * Math.PI / 2 - delay)));
      mesh.setColorAt(i, color);
    });
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    beams.current.rotation.y = Math.sin(beat * Math.PI / 8) * 0.22;
  });
  if (!enabled) return null;
  const { x, z, width, depth } = DISCO_FLOOR;
  return (
    <group position={[x, 0, z]} name="disco-floor">
      <mesh position-y={0.012}>
        <boxGeometry args={[width + 0.14, 0.024, depth + 0.14]} />
        <meshStandardMaterial color="#f0b968" />
      </mesh>
      <mesh rotation-x={-Math.PI / 2} position-y={0.026}>
        <planeGeometry args={[width + 0.066, depth + 0.066]} />
        <meshBasicMaterial color="#493042" />
      </mesh>
      <instancedMesh args={[undefined, undefined, tiles.length]} ref={panels}>
        <planeGeometry args={[size - 0.024, size - 0.024]} />
        <meshBasicMaterial map={map} alphaTest={0.5} toneMapped={false} />
      </instancedMesh>
      <group ref={beams} position={[0, 3.68, -1.2]}>
        {[-1, 1].map(side => (
          <group key={side} rotation={[-0.33, 0, side * 0.39]}>
            <mesh position-y={-2.08}>
              <cylinderGeometry args={[0.06, 0.65, 4.08, 20, 1, true]} />
              <meshBasicMaterial color={side < 0 ? "#ff8aae" : "#7eeaff"}
                blending={THREE.AdditiveBlending} opacity={0.095} transparent depthWrite={false} />
            </mesh>
          </group>
        ))}
      </group>
      {DISCO_PARTNERS.map(({ x, z }) => (
        <group key={x} position={[x, 0.03, z]} rotation-y={x < 0 ? 0.56 : -0.56} scale={0.73}>
          {x < 0
            ? <DancingPlush avatarId="mochi-bunny" color="#cc4966" hatColor="#f8b742" />
            : <DancingPlush avatarId="mochi-penguin" color="#2c8688" hatColor="#cf4b47" />}
        </group>
      ))}
    </group>
  );
}

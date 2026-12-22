"use client";

import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { paint, usePainting } from "@/sdk/painting";
import { useMovement } from "./MovementProvider";

function paintDestinationMarker() {
  return paint(256, 256, (ctx) => {
    const glow = ctx.createRadialGradient(128, 128, 0, 128, 128, 124);
    glow.addColorStop(0, "#fff5d6");
    glow.addColorStop(0.15, "#ffdb80");
    glow.addColorStop(0.19, "#65351599");
    glow.addColorStop(0.56, "#65351555");
    glow.addColorStop(0.62, "#653515cc");
    glow.addColorStop(0.65, "#ffdb80");
    glow.addColorStop(0.7, "#fff2c6");
    glow.addColorStop(0.75, "#ffdb80");
    glow.addColorStop(0.78, "#653515cc");
    glow.addColorStop(0.84, "#ffad3c33");
    glow.addColorStop(1, "#ffad3c00");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, 256, 256);
  });
}

export function WalkDestinationMarker() {
  const { autoWalk } = useMovement();
  const texture = usePainting(paintDestinationMarker);
  const reducedMotion = useMemo(() => window.matchMedia("(prefers-reduced-motion: reduce)"), []);
  const meshRef = useRef<THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>>(null);

  useFrame(({ clock }, delta) => {
    const mesh = meshRef.current;
    if (!mesh) return;
    const trip = autoWalk.current;
    const dest = trip && "destination" in trip ? trip.destination : null;
    if (dest) mesh.position.set(dest[0], dest[1] + 0.035, dest[2]);
    const target = dest ? 0.9 : 0;
    const next = THREE.MathUtils.damp(mesh.material.opacity, target, 18, delta);
    const level = reducedMotion.matches || Math.abs(next - target) < 0.01 ? target : next;
    mesh.visible = level > 0.005;
    mesh.material.opacity = level;
    if (mesh.visible) {
      const pulse = dest && !reducedMotion.matches ? 1 + 0.055 * Math.sin(clock.elapsedTime * 5) : 1;
      const scale = 0.96 * (0.85 + 0.15 * (level / 0.9)) * pulse;
      mesh.scale.set(scale, scale, 1);
    }
  });

  return (
    <mesh
      ref={meshRef}
      name="walk-destination"
      visible={false}
      rotation={[-Math.PI / 2, 0, 0]}
      raycast={() => null}
    >
      <planeGeometry />
      <meshBasicMaterial map={texture} transparent opacity={0} depthWrite={false} toneMapped={false} />
    </mesh>
  );
}

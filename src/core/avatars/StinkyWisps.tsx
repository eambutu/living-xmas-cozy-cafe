import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { WISP_DELAY_MS, WISP_GROWTH_MS, wispAgeMs } from "../../../party/protocol/presence";
import { useRoomTransport } from "../transport/RoomTransportContext";

// A tapered ribbon and a little floating bead, cut from the same silhouette.
const curl = new THREE.Shape();
curl.moveTo(0, 0);
curl.bezierCurveTo(-0.34, 0.3, 0.25, 0.43, 0.04, 0.64);
curl.bezierCurveTo(-0.1, 0.78, -0.18, 0.86, 0.03, 1);
curl.bezierCurveTo(-0.09, 0.83, 0.05, 0.82, 0.14, 0.67);
curl.bezierCurveTo(0.33, 0.4, -0.23, 0.27, 0, 0);
const bead = new THREE.Shape();
bead.absarc(0.15, 1.08, 0.055, 0, Math.PI * 2, false);
const silhouette = [curl, bead];
const wisps = [
  { x: -0.84, y: 1.44, color: "#d6ed92", onset: 0 },
  { x: 0.85, y: 1.26, color: "#b6e69c", onset: 0.23 },
  { x: -1.06, y: 1.14, color: "#e5ef9c", onset: 0.58 },
];

export function StinkyWisps({ startAt }: { startAt: number }) {
  const root = useRef<THREE.Group>(null);
  const { activeRoom, serverNow } = useRoomTransport();
  const reduced = useMemo(() => window.matchMedia("(prefers-reduced-motion: reduce)"), []);

  useFrame(({ camera }) => {
    const group = root.current;
    if (!group?.parent) return;
    const now = serverNow();
    group.visible = now >= startAt;
    if (!group.visible) return;

    // Stay beside the cheeks even while the guest turns or sits down.
    group.parent.getWorldQuaternion(group.quaternion);
    group.quaternion.invert().multiply(camera.quaternion);
    const growth = (wispAgeMs(startAt, activeRoom.slug, now) - WISP_DELAY_MS) / WISP_GROWTH_MS;
    const time = reduced.matches ? 0 : (now - startAt) / 1000;
    for (let i = 0; i < wisps.length; i++) {
      const mesh = group.children[i] as THREE.Mesh<THREE.ShapeGeometry, THREE.MeshBasicMaterial>;
      const { x, y, onset } = wisps[i];
      mesh.visible = growth >= onset;
      if (!mesh.visible) continue;
      const phase = time * 1.55 + i * 2.3;
      const lift = Math.sin(phase);
      const size = 0.4 + 0.26 * growth + 0.035 * lift;
      mesh.scale.setScalar(size);
      mesh.position.set(x + 0.036 * Math.cos(phase), y + 0.09 * lift, 0);
      mesh.rotation.z = 0.12 * Math.cos(phase) - x * 0.12;
      const fade = i === 0 ? 1 : THREE.MathUtils.smoothstep(growth, onset, onset + 0.16);
      mesh.material.opacity = fade * (0.57 + growth * 0.21 + 0.09 * lift);
    }
  });

  return (
    <group ref={root} name="stinky-wisps" visible={false}>
      {wisps.map(({ color }) => (
        <mesh key={color} raycast={() => {}}>
          <shapeGeometry args={[silhouette, 8]} />
          <meshBasicMaterial color={color} transparent depthWrite={false} />
        </mesh>
      ))}
    </group>
  );
}

import { useFrame } from "@react-three/fiber";
import { useMemo, useRef, type RefObject } from "react";
import * as THREE from "three";
import type { Group, Mesh, MeshBasicMaterial, MeshLambertMaterial } from "three";
import { snowballLife, type Snowball } from "../../../party/protocol";
import { useRoomTransport } from "../transport/RoomTransportContext";

const FLIGHT_MS = 650;
const SPLAT_MS = 650;
const flakes = Array.from({ length: 12 }, (_, i) => {
  const angle = i * Math.PI / 6;
  return { x: Math.cos(angle), y: Math.sin(angle), gold: i % 3 === 1 };
});

const freshSnowColor = new THREE.Color("#f4fbff");
const slushSnowColor = new THREE.Color("#b4dcf5");
const freshSnowEmissive = new THREE.Color("#253549");
const slushSnowEmissive = new THREE.Color("#3b6e99");
const dripOffsets: readonly [number, number][] = [
  [-0.05, 0.03],
  [0.055, 0.015],
  [0.005, -0.04],
];

export function HeldSnowball({ meltsAt }: { meltsAt?: number }) {
  const { activeRoom, serverNow } = useRoomTransport();
  const orb = useRef<Mesh>(null);
  const orbMat = useRef<MeshLambertMaterial>(null);
  const drips = useRef<Group>(null);
  const reduced = useMemo(() => window.matchMedia("(prefers-reduced-motion: reduce)"), []);

  useFrame(({ clock }) => {
    const ball = orb.current;
    const mat = orbMat.current;
    const drops = drips.current;
    if (!ball || !mat || !drops) return;
    const life = meltsAt === undefined ? 1 : snowballLife(meltsAt, activeRoom.slug, serverNow());
    const melt = 1 - life;
    ball.visible = life > 0;
    if (!ball.visible) {
      drops.visible = false;
      return;
    }
    const s = 0.28 + 0.72 * life;
    ball.scale.set(s * (1 + 0.1 * melt), s * (1 - 0.18 * melt), s * (1 + 0.1 * melt));
    ball.position.set(0, 0.08 + 0.11 * s, 0.045);
    mat.color.copy(freshSnowColor).lerp(slushSnowColor, melt);
    mat.emissive.copy(freshSnowEmissive).lerp(slushSnowEmissive, melt);

    const showDrips = melt > 0.08;
    drops.visible = showDrips;
    if (!showDrips) return;
    const intensity = Math.min(1, (melt - 0.08) / 0.2);
    const speed = 0.85 + 0.65 * melt;
    const baseTime = reduced.matches ? 0 : clock.elapsedTime * speed;
    for (let i = 0; i < dripOffsets.length; i++) {
      const drop = drops.children[i] as Mesh<THREE.BufferGeometry, MeshBasicMaterial>;
      const [dx, dz] = dripOffsets[i];
      const phase = reduced.matches ? (i + 1) * 0.28 : (baseTime + i / dripOffsets.length) % 1;
      const spread = 0.45 + 0.55 * s;
      drop.position.set(dx * spread, 0.08 - 0.34 * phase * phase, 0.045 + dz * spread);
      const radius = (0.022 + 0.014 * melt) * (1 - 0.55 * phase);
      drop.scale.set(radius, radius * 1.65, radius);
      drop.material.opacity = 0.85 * intensity * (1 - phase * phase);
    }
  });

  return (
    <>
      <mesh ref={orb} name="held-snowball" position={[0, 0.19, 0.045]}>
        <icosahedronGeometry args={[0.16, 1]} />
        <meshLambertMaterial ref={orbMat} color="#f4fbff" emissive="#253549" flatShading />
      </mesh>
      <group ref={drips} name="snowball-drips" visible={false}>
        {dripOffsets.map((_, i) => (
          <mesh key={i}>
            <octahedronGeometry args={[1, 0]} />
            <meshBasicMaterial color="#9fd6f7" transparent opacity={0.8} depthWrite={false} />
          </mesh>
        ))}
      </group>
    </>
  );
}

export function SnowballToss({ ball, target }: { ball: Snowball; target: RefObject<Group | null> }) {
  const { serverNow } = useRoomTransport();
  const snow = useRef<Mesh>(null);
  const splat = useRef<Group>(null);

  useFrame(() => {
    const orb = snow.current;
    const burst = splat.current;
    if (!orb || !burst || !target.current) return;
    const age = Math.max(0, serverNow() - ball.at);
    orb.visible = age < FLIGHT_MS;
    burst.visible = !orb.visible && age < FLIGHT_MS + SPLAT_MS;
    // Follow the rendered avatar, including interpolation on the rink.
    if (orb.visible) {
      const t = age / FLIGHT_MS;
      orb.position.fromArray(ball.from).lerp(target.current.position, t);
      orb.position.y += 1.25 + 6 * t * (1 - t);
    } else if (burst.visible) {
      const t = (age - FLIGHT_MS) / SPLAT_MS;
      burst.position.copy(target.current.position);
      burst.position.y += 1.25 + 0.6 * t - t * t;
      const radius = 0.32 + 0.73 * Math.sqrt(t);
      burst.children.forEach((puff, i) => {
        const { x, y, gold } = flakes[i];
        puff.position.set(x * radius, y * radius, 0.35 + (i % 2) * 0.18);
        const size = (gold ? 0.12 : 0.19) * (1 - t);
        puff.scale.set(size, gold ? size * 1.7 : size, size);
      });
    }
  });

  return (
    <>
      <mesh ref={snow} name="snowball" visible={false}>
        <icosahedronGeometry args={[0.19, 1]} />
        <meshLambertMaterial color="#f4fbff" emissive="#91b8de" emissiveIntensity={0.6} />
      </mesh>
      <group ref={splat} name="snowball-splat" visible={false}>
        {flakes.map(({ gold }, i) => (
          <mesh key={i}>
            {gold ? <octahedronGeometry /> : <icosahedronGeometry args={[1, 1]} />}
            <meshBasicMaterial color={gold ? "#ffdc91" : "#effaff"} />
          </mesh>
        ))}
      </group>
    </>
  );
}

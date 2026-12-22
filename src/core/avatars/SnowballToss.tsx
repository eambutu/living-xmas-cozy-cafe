import { useFrame } from "@react-three/fiber";
import { useRef, type RefObject } from "react";
import type { Group, Mesh } from "three";
import type { Snowball } from "../../../party/protocol";
import { useRoomTransport } from "../transport/RoomTransportContext";

const FLIGHT_MS = 650;
const SPLAT_MS = 650;
const flakes = Array.from({ length: 12 }, (_, i) => {
  const angle = i * Math.PI / 6;
  return { x: Math.cos(angle), y: Math.sin(angle), gold: i % 3 === 1 };
});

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

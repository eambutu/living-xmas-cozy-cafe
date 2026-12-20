import { useCallback, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import type { Mesh } from "three";
import { paint, Scenery, usePainting, type Model } from "../tavern/model";

export const racks = [-1, 1].flatMap(side => [
  { x: side * 5.26, z: -4.33, rotationY: -side * 0.49, width: 1.68, depth: 1.18 },
  { x: side * 6.44, z: -2.52, rotationY: -side * 1.06, width: 1.68, depth: 1.18 },
]);

function servers(m: Model) {
  racks.forEach(({ x, z, rotationY }, index) => {
    const accent = index % 2 ? "#a898ff" : "#41ffe4";
    m.group([x, 0, z], rotationY, () => {
      m.shadow(0, 0, 3.6, 2.9);
      m.add("cushion", "#344362", [0, 2.04, 0], [1.68, 4.08, 1.14]);
      m.add("box", "#0a1229", [0, 2.05, 0.5], [1.43, 3.56, 0.18]);
      for (const side of [-1, 1]) {
        m.add("box", "#617394", [side * 0.76, 2.1, 0.52], [0.114, 3.58, 0.14]);
        m.add("glow", accent, [side * 0.76, 2.1, 0.6], [0.026, 3.37, 0.025]);
        m.add("haze", accent, [side * 0.76, 2.1, 0.64], [0.32, 4.2, 1]);
      }
      for (let row = 0; row < 8; row++) {
        const y = 0.52 + row * 0.326;
        m.add("cushion", "#263557", [0, y, 0.59], [1.24, 0.258, 0.06]);
        for (let i = 0; i < 8; i++) {
          const lit = Math.sin(row * 52 + i * 32 + index * 16) > 0.11;
          m.add("glow", lit ? accent : "#345381", [-0.495 + i * 0.084, y, 0.632], [0.045, 0.124, 0.022]);
        }
        m.add("glow", row % 3 ? "#4886b9" : "#ffb352", [0.39, y, 0.632], [0.24, 0.046, 0.022]);
      }
      m.add("glow", accent, [0, 3.89, 0.47], [0.58, 0.066, 0.14]);
      m.add("haze", accent, [0, 0.024, 1.2], [2.57, 4.2, 1], [-Math.PI / 2, 0, 0]);
    });
  });
}

function Glass({ index }: { index: number }) {
  const scan = useRef<Mesh>(null!);
  const { x, z, rotationY } = racks[index];
  const agent = usePainting(useCallback(() => paint(320, 132, c => {
    c.fillStyle = "#08152e";
    c.fillRect(0, 0, 320, 132);
    c.fillStyle = index % 2 ? "#c9b4ff" : "#76fff2";
    for (const x of [26, 57]) {
      c.beginPath();
      c.roundRect(x, 44, 14, 42, 7);
      c.fill();
    }
    c.font = "bold 52px monospace";
    c.fillText(["BUILD", "PLAN", "TEST", "SHIP"][index], 104, 84);
  }), [index]));
  useFrame(({ clock }) => {
    scan.current.position.y = 1.66 + 1.28 * Math.sin(clock.elapsedTime * 0.65 + index * 1.8);
  });
  return (
    <group position={[x, 0, z]} rotation-y={rotationY}>
      <mesh position={[0, 3.41, 0.646]}>
        <planeGeometry args={[1.29, 0.55]} />
        <meshBasicMaterial map={agent} />
      </mesh>
      <mesh position={[0, 2.05, 0.68]}>
        <boxGeometry args={[1.34, 3.46, 0.028]} />
        <meshStandardMaterial color="#4f93bd" transparent opacity={0.15} depthWrite={false} roughness={0.28} />
      </mesh>
      <mesh ref={scan} position-z={0.655}>
        <boxGeometry args={[1.16, 0.032, 0.01]} />
        <meshBasicMaterial color="#aeffff" />
      </mesh>
    </group>
  );
}

export function Servers() {
  return (
    <>
      <Scenery build={servers} />
      {racks.map((rack, i) => <Glass key={rack.x} index={i} />)}
    </>
  );
}

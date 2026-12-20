import { useRef } from "react";
import { useFrame } from "@react-three/fiber";
import type { Group, MeshBasicMaterial } from "three";
import { paint, Scenery, usePainting, type Model } from "@sdk";
import { desks, workstation } from "../../rooms/basement/Pods";

function marquee() {
  return paint(800, 400, c => {
    const ink = c.createLinearGradient(0, 0, 0, 400);
    ink.addColorStop(0, "#134557");
    ink.addColorStop(1, "#081b36");
    c.fillStyle = ink;
    c.fillRect(0, 0, 800, 400);
    c.fillStyle = "#9eefff10";
    for (let y = 0; y < 400; y += 8) c.fillRect(0, y, 800, 2);
    c.fillStyle = "#ffcb78";
    c.fillRect(0, 0, 800, 86);
    c.fillStyle = "#122944";
    c.textAlign = "center";
    c.font = "bold 55px monospace";
    c.fillText("· OPEN AGENT FACTORY ·", 400, 62);
    c.shadowBlur = 26;
    c.shadowColor = "#1deacd";
    c.font = "900 112px sans-serif";
    c.fillStyle = "#defffb";
    c.fillText("POINT YOUR", 400, 220, 730);
    c.fillStyle = "#79ffdc";
    c.fillText("AGENT HERE", 400, 349, 730);
  });
}

function housing(m: Model) {
  workstation(m);
  m.add("cushion", "#142647", [0, 1.91, -0.24], [2.55, 1.42, 0.32]);
  m.add("cushion", "#6dfce9", [0, 1.91, -0.07], [2.34, 1.22, 0.04]);
  for (const side of [-1, 1]) {
    const x = side * 1.22;
    m.add("cushion", "#c97435", [x, 1.91, -0.17], [0.16, 1.17, 0.36]);
    for (let i = 0; i < 3; i++) {
      m.add("glow", "#ffdf9a", [x, 1.55 + i * 0.12, 0.016], [0.085, 0.05, 0.018]);
    }
    m.add("drum", "#536890", [side * 1.02, 2.61, -0.25], [0.09, 0.12, 0.09]);
    m.add("haze", "#65ffe4", [side * 1.02, 2.71, -0.24], [0.58, 0.58, 1]);
  }
  m.add("drum", "#304669", [0, 2.64, -0.25], [0.36, 0.1, 0.36]);
  m.add("glow", "#91ffee", [0, 2.696, -0.25], [0.37, 0.02, 0.37]);
  m.add("ring", "#6dfce9", [0, 2.72, -0.25], [0.31, 0.31, 0.12], [Math.PI / 2, 0, 0]);
  m.add("haze", "#37deff", [0, 3.13, -0.28], [1.94, 1.94, 1]);
}

function brackets(m: Model) {
  for (const side of [-1, 1]) {
    for (const end of [-1, 1]) {
      m.add("glow", "#dcfff8", [side * 0.255, end * 0.088, 0], [0.25, 0.057, 0.058], [0, 0, -side * end * 0.83]);
    }
  }
  m.add("glow", "#ffd482", [0, 0, 0], [0.062, 0.47, 0.062], [0, 0, -0.33]);
}

export function Kiosk() {
  const screen = usePainting(marquee);
  const shard = useRef<Group>(null!);
  const beacon = useRef<MeshBasicMaterial>(null!);
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    shard.current.rotation.y = t * 0.67;
    shard.current.position.y = 3.34 + Math.sin(t * 1.7) * 0.064;
    beacon.current.opacity = 0.7 + 0.28 * Math.sin(t * 2.3);
  });

  return (
    <group rotation-y={desks[0].rotationY}>
      <Scenery build={housing} />
      <mesh position={[0, 1.91, -0.04]}>
        <planeGeometry args={[2.25, 1.13]} />
        <meshBasicMaterial map={screen} />
      </mesh>
      <mesh position={[-1.02, 2.71, -0.25]}>
        <sphereGeometry args={[0.073, 10, 8]} />
        <meshBasicMaterial ref={beacon} color="#72ffe4" transparent />
      </mesh>
      <mesh position={[1.02, 2.71, -0.25]}>
        <sphereGeometry args={[0.073, 10, 8]} />
        <meshBasicMaterial color="#ffcc7d" />
      </mesh>
      <group ref={shard} position-z={-0.25}>
        <mesh>
          <octahedronGeometry args={[0.51]} />
          <meshBasicMaterial color="#42d9ff" transparent opacity={0.29} depthWrite={false} />
        </mesh>
        <mesh>
          <octahedronGeometry args={[0.51]} />
          <meshBasicMaterial color="#89fff9" wireframe />
        </mesh>
        <Scenery build={brackets} shadows={false} />
      </group>
    </group>
  );
}

import { useCallback, useLayoutEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { Color, InstancedMesh, Matrix4, type Mesh } from "three";
import { paint, Scenery, usePainting, type Model } from "@sdk";

export const racks = [-1, 1].flatMap(side => [
  { x: side * 5.26, z: -4.33, rotationY: -side * 0.49, width: 1.68, depth: 1.18 },
  { x: side * 6.44, z: -2.52, rotationY: -side * 1.06, width: 1.68, depth: 1.18 },
]);

function cableTray(m: Model, x: number, z: number, outer: boolean) {
  // Lift the bundles out of each cabinet and turn toward the nearest wall rib.
  const side = Math.sign(x);
  const span = outer ? 7.35 - Math.abs(x) : z + 5.76;
  m.group([x, 4.08, z], outer ? -side * Math.PI / 2 : 0, () => {
    for (const edge of [-1, 1]) {
      m.add("box", "#566986", [edge * 0.32, 0.99, -span / 2], [0.065, 0.19, span]);
      m.add("box", "#324761", [edge * 0.32, 0.53, 0], [0.065, 1.07, 0.17]);
      m.add("box", "#936244", [edge * 0.32, 1.97, -span * 0.73], [0.045, 2.1, 0.05]);
    }
    for (let i = 0; i < 5; i++) {
      m.add("box", "#7f93ac", [0, 0.91, -span * i / 5], [0.67, 0.04, 0.08]);
      const offset = (i - 2) * 0.112;
      const cable = ["#c77f4a", "#203451", "#298da6", "#203451", "#c77f4a"][i];
      m.rod(cable, [offset, 0, 0], [offset, 0.8, 0], 0.05);
      m.rod(cable, [offset, 0.77, 0], [offset, 1.03, -0.24], 0.05);
      m.rod(cable, [offset, 1.01, -0.21], [offset, 1.01, -span], 0.05);
    }
  });
}

function servers(m: Model) {
  racks.forEach(({ x, z, rotationY }, index) => {
    const accent = index % 2 ? "#a898ff" : "#41ffe4";
    cableTray(m, x, z, index % 2 === 1);
    m.group([x, 0, z], rotationY, () => {
      m.shadow(0, 0, 3.6, 2.9);
      m.add("cushion", "#344362", [0, 2.04, 0], [1.68, 4.08, 1.14]);
      m.add("box", "#0a1229", [0, 2.05, 0.5], [1.43, 3.56, 0.18]);
      for (const side of [-1, 1]) {
        m.add("box", "#617394", [side * 0.76, 2.1, 0.52], [0.114, 3.58, 0.14]);
        m.add("glow", accent, [side * 0.76, 2.1, 0.6], [0.026, 3.37, 0.025]);
        m.add("haze", accent, [side * 0.76, 2.1, 0.64], [0.32, 4.2, 1]);
        m.add("box", "#849cb7", [side * 0.68, 2.05, 0.695], [0.045, 3.53, 0.052]);
        m.add("box", "#637c99", [0, 2.05 + side * 1.75, 0.695], [1.37, 0.06, 0.052]);
        m.add("box", "#af8053", [-0.69, 2.05 + side * 1.16, 0.72], [0.09, 0.23, 0.064]);
      }
      m.add("cushion", "#9cacbd", [0.635, 1.87, 0.76], [0.062, 0.49, 0.13]);
      for (let row = 0; row < 8; row++) {
        const y = 0.52 + row * 0.326;
        m.add("cushion", "#263557", [0, y, 0.59], [1.24, 0.258, 0.06]);
        for (let i = 0; i < 8; i++) {
          const lit = Math.sin(row * 52 + i * 32 + index * 16) > 0.11;
          m.add("glow", lit ? accent : "#345381", [-0.495 + i * 0.084, y, 0.632], [0.045, 0.124, 0.022]);
        }
        m.add("box", "#0d192f", [0.39, y, 0.626], [0.32, 0.11, 0.012]);
      }
      m.add("glow", accent, [0, 3.89, 0.47], [0.58, 0.066, 0.14]);
      m.add("haze", accent, [0, 0.024, 1.2], [2.57, 4.2, 1], [-Math.PI / 2, 0, 0]);
    });
  });
}

const indicators = [new Color("#54ffb5"), new Color("#ffc15e"), new Color("#8fadff")];
const rows = 8;
const barCount = racks.length * rows;

function Activity() {
  const bars = useRef<InstancedMesh>(null!);
  const tint = useMemo(() => new Color(), []);
  useLayoutEffect(() => {
    const local = new Matrix4();
    racks.forEach(({ x, z, rotationY }, index) => {
      const rack = new Matrix4().makeRotationY(rotationY).setPosition(x, 0, z);
      for (let row = 0; row < rows; row++) {
        local.makeTranslation(0.39, 0.52 + row * 0.326, 0.642);
        bars.current.setMatrixAt(index * rows + row, local.premultiply(rack));
      }
    });
    bars.current.instanceMatrix.needsUpdate = true;
  }, []);
  useFrame(({ clock }) => {
    const mesh = bars.current;
    for (let i = 0; i < barCount; i++) {
      const pulse = Math.sin(clock.elapsedTime * (2 + i % 4) + i * 4.1);
      tint.copy(indicators[i % indicators.length]).multiplyScalar(0.12 + 0.88 * Math.max(0, pulse));
      mesh.setColorAt(i, tint);
    }
    mesh.instanceColor!.needsUpdate = true;
  });
  return (
    <instancedMesh ref={bars} args={[undefined, undefined, barCount]}>
      <boxGeometry args={[0.245, 0.068, 0.018]} />
      <meshBasicMaterial />
    </instancedMesh>
  );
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
      <Activity />
      {racks.map((rack, i) => <Glass key={rack.x} index={i} />)}
    </>
  );
}

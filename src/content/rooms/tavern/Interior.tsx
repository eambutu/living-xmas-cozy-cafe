import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import type { Vec3 } from "@sdk";
import { Model, Scenery, usePainting } from "./model";
import { bricks, parquet, winterStreet } from "./textiles";

const walnut = "#633826";
const chestnut = "#965334";
const bronze = "#a27342";

function paneling(m: Model, width: number) {
  m.add("box", walnut, [0, 0.56, 0], [width, 1.12, 0.08]);
  for (let x = -width / 2 + 0.125; x < width / 2; x += 0.25) {
    m.add("box", chestnut, [x, 0.55, 0.06], [0.238, 1.1, 0.08]);
  }
  for (const y of [0.12, 1.1]) m.add("box", walnut, [0, y, 0.08], [width, 0.16, 0.18]);
  m.add("box", bronze, [0, 1.2, 0.09], [width, 0.04, 0.2]);
}

function windows(m: Model) {
  for (const x of [-7.55, -4.65, -1.75]) {
    m.add("box", walnut, [x, 3, -6.76], [0.19, 4.4, 0.25]);
    m.add("box", chestnut, [x, 3, -6.61], [0.1, 4.4, 0.05]);
  }
  for (const x of [-6.1, -3.2]) m.add("box", walnut, [x, 3, -6.78], [0.075, 4.3, 0.11]);
  for (const y of [1.04, 2.45, 4.02, 5.1]) m.add("box", walnut, [-4.65, y, -6.76], [5.88, 0.09, 0.14]);
  m.add("box", chestnut, [-4.65, 1.16, -6.68], [6, 0.14, 0.54]);
  for (const x of [-7.365, -4.65, -1.917]) {
    for (let i = -3; i <= 3; i++) {
      m.add(
        "drum",
        i % 2 ? "#fae8cb" : "#f6dab1",
        [x + i * 0.091, 3.139, -6.53 + Math.cos(i * 3) * 0.05],
        [0.095, 3.94, 0.088],
      );
    }
    m.add("drum", bronze, [x, 2.24, -6.52], [0.401, 0.09, 0.166]);
  }
}

function pendant(m: Model, x: number, y: number, z: number, scale: number) {
  m.group(
    [x, y, z],
    0,
    () => {
      m.add("drum", "#403026", [0, 2, 0], [0.019, 4, 0.019]);
      m.add("bulb", "#ffdc91", [0, 0, 0], [0.4, 0.51, 0.4]);
      m.add("bulb", "#fff5bf", [0, -0.045, 0], [0.394, 0.435, 0.394]);
      for (let i = -5; i <= 5; i++) {
        const r = Math.sqrt(1 - (i * 0.16) ** 2) * 0.382;
        m.add("ring", "#f5c277", [0, i * 0.082, 0], [r, r, 0.055], [Math.PI / 2, 0, 0]);
      }
      for (const sign of [-1, 1]) m.add("drum", walnut, [0, sign * 0.49, 0], [0.18, 0.085, 0.18]);
      m.add("haze", "#ffb24e", [0, 0.16, 0.43], [2.8, 2.8, 1], [-0.395, 0, 0]);
    },
    scale,
  );
}

function garland(m: Model, x: number, y: number, z: number, width: number, sag: number) {
  let last: Vec3 = [x, y, z];
  for (let i = 1; i <= 16; i++) {
    const t = i / 16;
    const height = y - sag * Math.sin(t * Math.PI);
    const next: Vec3 = [x + width * t, height, z];
    m.rod("#493124", last, next, 0.014);
    const drop = i % 4 === 2 ? 0.27 : 0.08;
    m.rod(walnut, next, [next[0], height - drop, z], 0.012);
    m.lamp([next[0], height - drop, z], 0.048, 0.54);
    last = next;
  }
}

function doorway(m: Model) {
  m.group([-0.4, 0, -6.244], 0, () => {
    // Split noren with a porcelain cup and a pair of coffee beans.
    m.rod(walnut, [-1.34, 3.83, 0], [1.34, 3.83, 0], 0.054);
    for (let i = -1; i <= 1; i++) {
      const x = i * 0.78;
      m.add("box", "#324752", [x, 3.407, 0], [0.756, 0.91, 0.037]);
      for (const y of [3.027, 3.082]) m.add("box", "#edd09a", [x, y, 0.023], [0.756, 0.016, 0.017]);
      for (const sign of [-1, 1])
        m.add("box", "#324752", [x + sign * 0.245, 3.825, 0], [0.119, 0.147, 0.132]);
      if (i !== 0) {
        m.add("ball", "#ffe2af", [x, 3.442, 0.022], [0.094, 0.169, 0.028], [0, 0, -0.555]);
        m.add("ball", "#324752", [x, 3.442, 0.043], [0.014, 0.145, 0.014], [0, 0, -0.522]);
      }
    }
    m.add("pot", "#fff2cf", [0, 3.38, 0.036], [0.175, 0.184, 0.012]);
    m.add("ring", "#fff2cf", [0.166, 3.397, 0.036], [0.071, 0.066, 0.129]);
    m.add("box", "#fff2cf", [0, 3.254, 0.036], [0.406, 0.024, 0.019]);
    for (let i = -1; i <= 1; i++)
      m.add("ball", "#fff2cf", [i * 0.09, 3.591, 0.026], [0.016, 0.079, 0.009], [0, 0, -0.182]);
    m.add("box", "#6e3e2a", [0, 0.017, 0.45], [2.13, 0.023, 0.942]);
    m.add("box", "#bc814f", [0, 0.033, 0.45], [1.97, 0.016, 0.791]);
    for (let i = -13; i <= 13; i++) m.add("box", "#8f562f", [i * 0.07, 0.043, 0.45], [0.019, 0.004, 0.761]);
  });
}

function ivy(m: Model, x: number, y: number, z: number) {
  m.add("pot", "#a75d3f", [x, y, z], [0.227, 0.343, 0.21]);
  for (let vine = 0; vine < 4; vine++) {
    const length = vine % 2 ? 6 : 10;
    for (let i = 0; i < length; i++) {
      const px = x + (vine - 1.5) * 0.12 + 0.061 * Math.sin(i);
      m.add(
        "ball",
        ["#607e3d", "#3e6236", "#819444"][(i + vine) % 3],
        [px, y + 0.24 - i * 0.121, z + 0.215],
        [0.083, 0.127, 0.042],
        [0, 0, i % 2 ? -0.67 : 0.67],
      );
    }
  }
}

function architecture(m: Model) {
  m.group([0, 0, -6.94], 0, () => paneling(m, 16));
  for (const sign of [-1, 1]) {
    m.group([sign * 7.96, 0, 3], (-sign * Math.PI) / 2, () => {
      paneling(m, 20);
      for (let x = -10; x <= 10; x += 2.5) m.add("box", walnut, [x, 3, 0], [0.16, 6, 0.24]);
      m.add("box", walnut, [0, 4.6, 0], [20, 0.24, 0.22]);
    });
  }
  windows(m);
  doorway(m);
  ivy(m, -7.257, 5.483, -6.42);
  ivy(m, 0.989, 3.863, -6.343);
  ivy(m, 6.945, 3.854, -6.3);
  for (const x of [-7.85, -1.5, 0.7, 7.82]) m.add("box", walnut, [x, 3, -6.78], [0.24, 6, 0.26]);
  m.add("box", walnut, [0, 5.25, -6.8], [16, 0.3, 0.4]);
  garland(m, -7.8, 4.9, -5.95, 6.2, 0.82);
  garland(m, -1.6, 4.9, -5.95, 4.6, 0.61);
  garland(m, 3, 4.9, -5.95, 4.8, 0.87);
  pendant(m, -5.8, 3.4, -4.2, 1);
  pendant(m, -4.52, 3.78, -4.25, 0.72);
  pendant(m, 1.68, 3.537, -3.5, 0.87);
  pendant(m, 6.01, 3.537, -3.5, 0.87);
}

function Snowfall() {
  const snow = useRef<THREE.Points>(null);
  const positions = useMemo(
    () =>
      Float32Array.from({ length: 450 }, (_, i) => {
        if (i % 3 === 0) return Math.sin(i * 35.6) * 2.8;
        if (i % 3 === 1) return Math.cos(i * 2.04) * 1.89;
        return 0;
      }),
    [],
  );
  useFrame((_, delta) => {
    if (!snow.current) return;
    for (let i = 1; i < positions.length; i += 3) {
      positions[i] -= delta * (0.18 + (i % 7) * 0.042);
      if (positions[i] < -1.89) positions[i] = 1.89;
    }
    snow.current.geometry.attributes.position.needsUpdate = true;
  });
  return (
    <points ref={snow} position={[-4.65, 3.15, -6.85]}>
      <bufferGeometry>
        <bufferAttribute attach="attributes-position" args={[positions, 3]} />
      </bufferGeometry>
      <pointsMaterial size={0.043} transparent opacity={0.87} depthWrite={false} />
    </points>
  );
}

export function Interior() {
  const wood = usePainting(parquet);
  const brick = usePainting(bricks);
  const street = usePainting(winterStreet);
  return (
    <>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, 2]} receiveShadow>
        <planeGeometry args={[18, 18]} />
        <meshStandardMaterial map={wood} roughness={0.74} />
      </mesh>
      <mesh position={[0, 4, -7]} receiveShadow>
        <planeGeometry args={[16, 8]} />
        <meshStandardMaterial map={brick} />
      </mesh>
      {[-1, 1].map((sign) => (
        <mesh key={sign} position={[sign * 8, 4, 3]} rotation={[0, (-sign * Math.PI) / 2, 0]} receiveShadow>
          <planeGeometry args={[20, 8]} />
          <meshStandardMaterial map={brick} />
        </mesh>
      ))}
      <mesh position={[-4.65, 3.1, -6.9]}>
        <planeGeometry args={[5.8, 4.15]} />
        <meshBasicMaterial map={street} color="#c0d4f3" />
      </mesh>
      <Snowfall />
      <Scenery build={architecture} />
      <pointLight position={[-4.4, 3.1, -1.9]} intensity={9} color="#ffbb67" distance={7} />
      <pointLight position={[3.7, 3.2, -3.5]} intensity={9.4} color="#ffc06f" distance={7} />
    </>
  );
}

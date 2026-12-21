"use client";

import { useEffect, useMemo } from "react";
import * as THREE from "three";
import { Scenery, type Model, type Seat } from "@sdk";

export const snackTable = { x: -3.1, z: 2.25, width: 0.96, depth: 1.62, rotationY: -0.1 };
export const sofa = { x: -5.1, z: 2.2, width: 2.9, depth: 1.08, rotationY: Math.PI / 2 - 0.15 };
const radius = 0.71;
const height = 0.46;
const fabrics = [
  { id: "berry", x: -3.25, z: 0.26, color: "#ce4552" },
  { id: "lake", x: -1.36, z: 2.05, color: "#268c91" },
  { id: "honey", x: -2.8, z: 4.18, color: "#edad47" },
];
export const beanbagSeats: Seat[] = fabrics.map(({ id, x, z, color }) => ({
  id: "beanbag-" + id, x, z, height,
  Component: () => <Beanbag color={color} />,
  rotationY: Math.atan2(snackTable.x - x, snackTable.z - z),
  lookTarget: [snackTable.x, 0.67, snackTable.z],
}));
export const beanbagColliders = fabrics.map(({ x, z }) => ({ x, z, radius }));

// Sweep the fabric from the floor up and back in to the seated hollow.
// Lift the rear of the rim, pinching the seams between eight stuffed panels.
function upholstery() {
  const profile = [
    // Radius, front height, extra back height, shading
    [0, 0.02, 0, 0.52], [0.49, 0.02, 0, 0.65], [0.64, 0.1, 0.02, 0.78],
    [radius, 0.26, 0.12, 0.95], [0.69, 0.38, 0.31, 1],
    [0.63, 0.445, 0.46, 1], [0.64, 0.46, 0.47, 1.75],
    [0.62, 0.475, 0.48, 1], [0.51, 0.51, 0.5, 1.13],
    [0.39, 0.51, 0.4, 1], [0.29, 0.48, 0.14, 0.89],
    [0.19, 0.47, 0.015, 0.83], [0, height, 0, 0.78],
  ];
  const positions = [], colors = [], indices = [];
  const segments = 48;
  for (const [ring, [r, y, lift, light]] of profile.entries()) {
    for (let j = 0; j < segments; j++) {
      const angle = j * Math.PI * 2 / segments;
      const seam = j % 6 === 0;
      const width = r * (seam ? 0.94 : 1);
      const rear = ((1 - Math.cos(angle)) / 2) ** 2;
      positions.push(width * Math.sin(angle), y + lift * rear, width * Math.cos(angle));
      const shade = light * (seam ? 0.71 : 1);
      colors.push(shade, shade, shade);
      if (ring === 0) continue;
      const a = ring * segments + j;
      const b = ring * segments + (j + 1) % segments;
      indices.push(a - segments, b - segments, a, a, b - segments, b);
    }
  }
  const mesh = new THREE.BufferGeometry();
  mesh.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  mesh.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  mesh.setIndex(indices);
  mesh.computeVertexNormals();
  return mesh;
}

function furniture(m: Model) {
  m.group([sofa.x, 0, sofa.z], sofa.rotationY, () => {
    m.shadow(0, 0, 4.45, 1.98, 0.024);
    m.add("cushion", "#633826", [0, 0.24, 0], [2.8, 0.16, 1.08]);
    for (const side of [-1, 1]) {
      for (const end of [-1, 1]) {
        m.add("pot", "#633826", [side * 1.24, 0.12, end * 0.4], [0.07, 0.24, 0.07]);
      }
      m.add("cushion", "#91a75e", [side * 0.6, 0.44, 0.06], [1.19, 0.28, 0.94]);
      m.add("cushion", "#648558", [side * 0.61, 0.84, -0.38], [1.23, 0.82, 0.34], [-0.12, 0, 0]);
      m.add("cushion", "#547653", [side * 1.32, 0.58, 0], [0.26, 0.62, 1.08]);
      m.add("cushion", side === 1 ? "#dd573b" : "#ffc262", [side * 0.93, 0.79, -0.06],
        [0.46, 0.48, 0.26], [0.14, -side * 0.28, side * 0.24]);
    }
  });
  for (const seat of beanbagSeats) m.shadow(seat.x, seat.z, 2.1, 2.1, 0.023);
  const { x, z, rotationY, width, depth } = snackTable;
  m.group([x, 0, z], rotationY, () => {
    m.shadow(0, 0, 1.9, 2.5, 0.024);
    m.add("cushion", "#6c382a", [0, 0.48, 0], [width, 0.12, depth]);
    m.add("cushion", "#ce8950", [0, 0.55, 0], [width, 0.09, depth]);
    m.add("box", "#85452c", [0, 0.2, 0], [0.8, 0.05, 1.4]);
    for (const side of [-1, 1]) {
      for (const end of [-1, 1]) {
        m.add("pot", "#76402f", [side * 0.36, 0.23, end * 0.65], [0.065, 0.46, 0.065]);
      }
      m.group([side * 0.12, 0.6, side * 0.47], side === 1 ? 0 : Math.PI, () => {
        const glaze = side === 1 ? "#cc4240" : "#398579";
        m.add("drum", "#ffdf9d", [0, 0.015, 0], [0.21, 0.03, 0.21]);
        m.add("mug", glaze, [0, 0.153, 0], [0.7, 0.7, 0.7]);
        m.add("ring", glaze, [0.14, 0.16, 0], [0.07, 0.074, 0.12]);
        m.add("drum", "#53251e", [0, 0.238, 0], [0.118, 0.01, 0.118]);
        for (const dx of [-0.04, 0.04]) {
          m.add("cushion", "#fff4df", [dx, 0.25, dx], [0.065, 0.045, 0.065], [0, dx * 10, 0]);
        }
        m.add("steam", "#fff3dd", [0, 0.26, 0], [0.17, 0.39, 1]);
      });
    }
    m.add("drum", "#fff1c9", [0, 0.62, 0], [0.225, 0.04, 0.225]);
    for (let i = 0; i < 3; i++) {
      m.add("ring", i === 2 ? "#ed937d" : "#b76635", [0, 0.665 + i * 0.048, 0],
        [0.126, 0.126, 0.36], [Math.PI / 2, 0, 0]);
    }
  });
}

function Beanbag({ color }: { color: string }) {
  const geometry = useMemo(upholstery, []);
  useEffect(() => () => geometry.dispose(), [geometry]);
  return (
    <mesh geometry={geometry} castShadow receiveShadow>
      <meshStandardMaterial vertexColors color={color} roughness={0.96} />
    </mesh>
  );
}

export function Lounge() {
  return <Scenery build={furniture} />;
}

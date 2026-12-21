"use client";

import { useCallback, useMemo } from "react";
import * as THREE from "three";
import {
  paint, RoomPropTarget, Scenery, useCozySfx, usePainting,
  type Footprint, type Model, type Seat,
} from "@sdk";
import { createVolleyballTexture } from "./textures";

const walnut = "#633826";
const cedar = "#cb8b51";
const driftwood = "#deb385";
const cream = "#fff3d7";
const coral = "#d05637";
const lagoon = "#28756f";
const brass = "#ddaa58";

const stand = { x: -8.68, z: 3.45, rotationY: 0.32, width: 2.32, depth: 1.12 };
const rack = { x: -5.55, z: -5.8, width: 1.72, depth: 0.62 };
const arch = { x: -2.8, z: -6.35 };
const archSides = [-1.78, 1.78];
const shades = [
  { x: 9.48, z: -3.55, stripe: coral },
  { x: 9.48, z: 0.2, stripe: lagoon },
];

const cushionTop = 0.54;
export const loungers: Seat[] = shades.map(({ z }, i) => ({
  id: i === 0 ? "coral-lounger" : "lagoon-lounger",
  x: 8.9, z: z + 1.55, height: cushionTop, rotationY: -Math.PI / 2,
  // Keep the eye west of the net so the tape clears the north scoreboard.
  lookTarget: [2.1, 1.1, 0], viewAngle: -0.23,
  Component: i === 0 ? CoralLounger : LagoonLounger,
}));

export const pavilionColliders: Footprint[] = [
  stand, rack,
  ...archSides.map(dx => ({ x: arch.x + dx, z: arch.z, radius: 0.18 })),
  ...shades.map(({ x, z }) => ({ x, z, radius: 0.16 })),
  ...loungers.map(({ x, z, rotationY }) => ({ x, z, rotationY, width: 1.06, depth: 1.72 })),
];

function lounger(m: Model, stripe: string) {
  m.shadow(0, 0, 1.8, 2.7);
  for (const x of [-0.46, 0.46]) {
    for (const z of [-0.46, 0.62]) {
      m.add("box", walnut, [x, 0.21, z], [0.1, 0.46, 0.12], [z * 0.32, 0, 0]);
    }
    m.add("box", cedar, [x, 0.36, 0.12], [0.1, 0.12, 1.48]);
    m.add("box", cedar, [x, 0.79, -0.58], [0.1, 1.06, 0.1], [-0.46, 0, 0]);
    m.add("box", walnut, [x, 0.55, 0.28], [0.07, 0.31, 0.08]);
    m.add("cushion", driftwood, [x, 0.71, -0.09], [0.14, 0.07, 0.86]);
  }
  for (let i = 0; i < 8; i++) {
    m.add("box", cedar, [0, 0.36, -0.5 + i * 0.18], [0.88, 0.08, 0.15]);
  }
  m.add("cushion", cream, [0, cushionTop - 0.07, 0.16], [0.87, 0.14, 1.34]);
  m.add("cushion", stripe, [0, 0.87, -0.57], [0.88, 0.9, 0.14], [-0.46, 0, 0]);
  m.add("cushion", cream, [0, 1.12, -0.58], [0.7, 0.23, 0.16], [-0.46, 0, 0]);
  // A folded bath sheet with a contrast woven border at the foot.
  for (const y of [0.57, 0.625]) {
    m.add("cushion", stripe, [0, y, 0.67], [0.71, 0.06, 0.32]);
  }
  for (const x of [-0.27, -0.22, 0.22, 0.27]) {
    m.add("box", cream, [x, 0.656, 0.67], [0.024, 0.006, 0.3]);
  }
}

function coralChair(m: Model) { lounger(m, coral); }
function lagoonChair(m: Model) { lounger(m, lagoon); }
function CoralLounger() { return <Scenery build={coralChair} />; }
function LagoonLounger() { return <Scenery build={lagoonChair} />; }

// One turned fabric shell per parasol, with a scalloped hem cut into the UV map.
export function Parasol({ stripe, radius }: { stripe: string; radius: number }) {
  const profile = useMemo(() => [
    new THREE.Vector2(1, -0.32), new THREE.Vector2(1, -0.15),
    new THREE.Vector2(0.58, 0.065), new THREE.Vector2(0, 0.19),
  ], []);
  const canvas = usePainting(useCallback(() => paint(512, 192, c => {
    for (let i = 0; i < 8; i++) {
      const x = i * 64;
      c.fillStyle = i % 2 ? cream : stripe;
      c.beginPath();
      c.moveTo(x, 0);
      c.lineTo(x + 64, 0);
      c.lineTo(x + 64, 150);
      c.quadraticCurveTo(x + 32, 222, x, 150);
      c.fill();
      c.fillStyle = "#71362330";
      c.fillRect(x, 0, 2, 150);
    }
  }), [stripe]));
  return (
    <mesh scale={[radius, 1, radius]} castShadow>
      <latheGeometry args={[profile, 32]} />
      <meshStandardMaterial map={canvas} alphaTest={0.5} side={THREE.DoubleSide} roughness={0.94} />
    </mesh>
  );
}

function beachFurniture(m: Model) {
  for (const { x, z } of shades) {
    m.shadow(x, z, 2.8, 2.8);
    m.rod(cedar, [x, 0, z], [x, 2.74, z], 0.046);
    m.add("pot", walnut, [x, 0.14, z], [0.15, 0.28, 0.15]);
    m.add("ball", brass, [x, 2.77, z], [0.086, 0.12, 0.086]);
  }
  m.group([rack.x, 0, rack.z], 0, () => {
    m.shadow(0, 0, 2.5, 1.3);
    for (const x of [-0.8, 0.8]) {
      m.add("box", walnut, [x, 0.55, 0], [0.1, 1.1, 0.53]);
      m.add("cushion", cedar, [x, 1.1, 0], [0.13, 0.08, 0.6]);
    }
    for (const y of [0.19, 0.74]) {
      m.add("box", cedar, [0, y, 0], [1.6, 0.075, 0.54]);
      for (const z of [-0.25, 0.25]) m.rod(brass, [-0.8, y + 0.14, z], [0.8, y + 0.14, z], 0.032);
    }
  });
  m.group([arch.x, 0, arch.z], 0, () => {
    for (const x of archSides) {
      m.rod(driftwood, [x, 0, 0], [x * 0.96, 2.97, 0], 0.12);
      m.rod(cedar, [x, 1.96, 0], [x * 0.64, 2.67, 0], 0.076);
      for (const y of [0.28, 0.36, 2.59, 2.67, 2.75]) {
        m.add("drum", walnut, [x * (1 - y * 0.014), y, 0], [0.14, 0.055, 0.14]);
      }
    }
    m.rod(driftwood, [-2.08, 2.64, 0], [2.04, 2.73, 0], 0.13);
    m.add("cushion", cedar, [0, 2.67, 0.14], [2.88, 0.72, 0.16]);
  });
}

function cocoaKiosk(m: Model) {
  m.shadow(0, 0, 3.5, 2);
  m.add("box", walnut, [0, 0.52, 0], [2.16, 1.04, 0.95]);
  for (let i = -5; i <= 5; i++) {
    m.add("cushion", i % 2 ? cedar : "#b66c39", [i * 0.195, 0.5, 0.48], [0.18, 0.94, 0.09]);
  }
  m.add("cushion", driftwood, [0, 1.05, 0], [2.32, 0.14, 1.12]);
  m.add("cushion", walnut, [0, 0.56, 0.54], [1.66, 0.52, 0.09]);
  for (const side of [-1, 1]) {
    const x = side * 0.99;
    m.rod(cedar, [x, 1.11, -0.3], [x, 2.54, -0.3], 0.083);
    m.rod(walnut, [x, 1.84, -0.3], [x, 2.36, 0.44], 0.045);
    m.add("box", lagoon, [0, 2.61, side * 0.38], [2.77, 0.13, 0.96], [side * 0.48, 0, 0]);
    for (let i = -9; i <= 9; i++) {
      m.add("box", i % 2 ? brass : "#f3c37c", [i * 0.144, 2.66, side * 0.43],
        [0.139, 0.096, 1.04 + 0.05 * Math.cos(i * 4)], [side * 0.48, 0, 0]);
    }
    m.add("drum", walnut, [side * 0.82, 2.29, 0.45], [0.14, 0.045, 0.14]);
    m.rod(walnut, [side * 0.82, 2.26, 0.45], [side * 0.82, 2.48, 0.45], 0.035);
  }
  m.add("box", walnut, [0, 2.92, 0], [2.91, 0.13, 0.16]);
  // Copper urn, mugs with marshmallows and a brass service bell.
  m.add("drum", "#af5832", [-0.67, 1.42, -0.08], [0.22, 0.6, 0.22]);
  m.add("ball", brass, [-0.67, 1.72, -0.08], [0.23, 0.08, 0.23]);
  m.rod(brass, [-0.67, 1.29, 0.11], [-0.67, 1.29, 0.29], 0.043);
  for (const x of [-0.22, 0.23]) {
    const glaze = x < 0 ? coral : lagoon;
    m.add("mug", glaze, [x, 1.26, 0.17], [0.74, 0.74, 0.74]);
    m.add("ring", glaze, [x + 0.14, 1.26, 0.17], [0.074, 0.079, 0.14]);
    m.add("drum", walnut, [x, 1.35, 0.17], [0.126, 0.03, 0.126]);
    m.add("cushion", cream, [x, 1.39, 0.17], [0.095, 0.07, 0.09]);
    m.add("steam", cream, [x, 1.45, 0.17], [0.12, 0.26, 1]);
  }
  m.add("drum", walnut, [0.76, 1.15, 0.24], [0.18, 0.06, 0.18]);
  m.add("ball", brass, [0.76, 1.18, 0.24], [0.15, 0.14, 0.15]);
  m.add("drum", brass, [0.76, 1.34, 0.24], [0.04, 0.09, 0.04]);
}

function lanterns(m: Model) {
  for (const x of [-0.82, 0.82]) {
    m.lamp([x, 2.13, 0.45], 0.15, 1.2);
  }
}

function sign(text: string, color: string) {
  return () => paint(768, 160, c => {
    c.fillStyle = color;
    c.fillRect(0, 0, 768, 160);
    c.strokeStyle = brass;
    c.lineWidth = 5;
    c.strokeRect(9, 9, 750, 142);
    c.fillStyle = cream;
    c.textAlign = "center";
    c.font = "bold 92px Georgia, serif";
    c.fillText(text, 384, 110, 680);
  });
}

const seaside = sign("Seaside Club", lagoon);
const cocoa = sign("Hot Cocoa", "#9e3928");

export function Pavilion() {
  const { playSoftChime } = useCozySfx();
  const welcome = usePainting(seaside);
  const menu = usePainting(cocoa);
  const ball = usePainting(createVolleyballTexture);
  return (
    <>
      <Scenery build={beachFurniture} />
      {shades.map(({ x, z, stripe }) => (
        <group key={z} position={[x, 2.56, z]}>
          <Parasol stripe={stripe} radius={1.32} />
        </group>
      ))}
      <mesh position={[arch.x, 2.67, arch.z + 0.225]}>
        <planeGeometry args={[2.72, 0.58]} />
        <meshLambertMaterial map={welcome} />
      </mesh>
      <group position={[rack.x, 0, rack.z]}>
        {[0, 1, 2, 3, 4, 5].map(i => (
          <mesh key={i} position={[(i % 3 - 1) * 0.49, i < 3 ? 0.46 : 1.01, 0]} rotation={[0.45, i, i * 0.67]}>
            <sphereGeometry args={[0.23, 16, 12]} />
            <meshLambertMaterial map={ball} />
          </mesh>
        ))}
      </group>
      <RoomPropTarget id="cocoa-bell" label="Ring cocoa bell" position={[stand.x, 0.08, stand.z]}
        rotationY={stand.rotationY} interactionRadius={2.2} onInteract={playSoftChime}
        cue={{ anchor: [0.76, 1.62, 0.3], radii: [1.27, 0.76] }}>
        <Scenery build={cocoaKiosk} />
        <Scenery build={lanterns} overhead />
        <mesh position={[0, 0.56, 0.59]}>
          <planeGeometry args={[1.55, 0.42]} />
          <meshLambertMaterial map={menu} />
        </mesh>
      </RoomPropTarget>
    </>
  );
}

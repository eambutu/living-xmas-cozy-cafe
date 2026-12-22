"use client";

import { MapEmblem } from "../tavern/MapEmblem";
import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { defineRoom, FirstPersonOnly, paint, Scenery, usePainting, useRoomLighting, useRoomWeather, type Model } from "@sdk";
import { enclose } from "../tavern/ceiling";
import { VaultGlow } from "./VaultGlow";
import { Deck } from "./Deck";
import { DiscoBall } from "./DiscoBall";
import { Upstairs } from "./Stairwell";
import { origin } from "../../interactables/factory-floor/mail";
import { workshop } from "../../interactables/factory-floor/workshop";

function shell(m: Model) {
  m.add("box", "#162540", [16, 3.55, -5.96], [48, 7.2, 0.27]);
  m.add("box", "#be8140", [0, 4.54, -5.11], [8.61, 0.51, 0.22]);
  for (const x of [-4.18, 4.18]) {
    m.add("bulb", "#ffcd83", [x, 4.54, -4.98], [0.046, 0.046, 0.046]);
  }
  for (let x = -7; x <= 7; x++) {
    m.add("box", "#334460", [x, 3.55, -5.78], [0.094, 7.2, 0.19]);
    m.add("glow", "#6899d2", [x, 0.52, -5.66], [0.033, 0.7, 0.045]);
  }
  for (const side of [-1, 1]) {
    m.group([side > 0 ? 32 : 0, 0, 0], 0, () => {
      m.add("box", "#253552", [side * 7.52, 3.5, 2.13], [0.25, 7.1, 16]);
      for (let z = -5; z <= 10; z += 1.5) {
        m.add("box", "#182941", [side * 7.4, 3.6, z], [0.18, 7.2, 0.105]);
        m.add("glow", "#5279dd", [side * 7.29, 2.99, z], [0.035, 1.6, 0.057]);
      }
      for (const y of [0.2, 3.92]) {
        m.add("box", "#14203b", [side * 7.3, y, 2], [0.19, 0.35, 16]);
        m.add("glow", "#ffb960", [side * 7.19, y, 2], [0.055, 0.054, 16]);
      }
    });
    for (let i = 0; i < 4; i++) {
      m.add("box", "#73504a", [side * (4.95 + 0.17 * i), 2.48, -5.61], [0.127, 5.12, 0.21]);
    }
    m.add("box", "#324964", [side * 5.38, 4.93, -4.11], [3.28, 0.36, 0.51], [0, -side * 0.6, 0]);
    m.add("box", "#253b5c", [side * 6.56, 4.81, -1.12], [0.31, 0.29, 4.68]);
    m.add("box", "#263855", [side * 5.26, 7, -5.3], [1.02, 0.23, 1.2]);
    m.add("box", "#263855", [side * 7.12, 7, -2.52], [0.68, 0.23, 1.02]);
    // Potted copper-wire Christmas trees at the ends of the benches.
    m.group([side * 5.29, 0, 2.69], 0, () => {
      m.shadow(0, 0, 2.5, 2.5);
      m.add("pot", "#b36638", [0, 0.31, 0], [0.46, 0.62, 0.46]);
      m.add("drum", "#fdba73", [0, 0.57, 0], [0.48, 0.09, 0.48]);
      for (let i = 0; i < 3; i++) {
        const radius = 0.72 - i * 0.141;
        m.add("cone", ["#1b5964", "#247171", "#3a9685"][i], [0, 1.16 + i * 0.42, 0], [radius, 1.03, radius]);
        for (let j = 0; j < 8; j++) {
          const angle = j * Math.PI / 4 + i;
          m.lamp([Math.cos(angle) * radius * 0.88, 0.765 + i * 0.42, Math.sin(angle) * radius * 0.88], 0.046, 0.37);
        }
      }
      m.lamp([0, 2.58, 0], 0.121);
    });
  }
}

export function vaultWall(m: Model) {
  const front = 7.5;
  enclose(m, { x: 16, width: 47, back: -5.96, front, height: 6.94,
    wall: "#162540", ceiling: "#243452", beam: "#101b33" });
  m.add("box", "#be8140", [-2.92, 6.83, 1.85], [0.54, 0.24, 0.54]);
  m.group([16, 0, front], Math.PI, () => {
    for (const y of [0.2, 3.92]) {
      m.add("box", "#14203b", [0, y, 0.12], [47, 0.35, 0.26]);
      m.add("glow", "#ffb960", [0, y, 0.26], [47, 0.054, 0.04]);
    }
    // Return air grilles and cable trays span both halves of the server hall.
    for (let i = -5; i <= 5; i++) {
      const x = i * 4.6;
      m.add("box", "#334460", [x, 3.47, 0.09], [0.24, 6.94, 0.22]);
      m.add("glow", "#679bdb", [x, 2.1, 0.21], [0.054, 2.7, 0.03]);
      if (i === 5) break;
      m.add("box", "#415671", [x + 2.3, 2.08, 0.08], [2.24, 2.55, 0.22]);
      m.add("box", "#10182f", [x + 2.3, 2.08, 0.2], [2.05, 2.34, 0.06]);
      for (let j = 0; j < 9; j++) {
        m.add("box", "#293e5d", [x + 2.3, 1.08 + j * 0.21, 0.24], [2, 0.12, 0.15], [0.3, 0, 0]);
      }
      for (let j = 0; j < 3; j++) {
        m.add("glow", j === (i + 5) % 3 ? "#ffb960" : "#47c9da", [x + 1.54 + j * 0.25, 3, 0.25], [0.16, 0.065, 0.04]);
      }
      m.add("box", "#536986", [x + 2.3, 5.11, 0.23], [0.12, 1.1, 0.48]);
    }
    for (const y of [4.86, 5.31]) m.rod("#a35d42", [-23.5, y, 0.24], [23.5, y, 0.24], 0.15);
  });
}

function pipeline() {
  return paint(2048, 100, c => {
    c.fillStyle = "#101f37";
    c.fillRect(0, 0, 2048, 100);
    c.textAlign = "center";
    c.font = "bold 64px sans-serif";
    c.fillStyle = "#ffdc98";
    c.fillText("src/content/** → ESLint & Playwright → Devin Review → Auto-Merge → Vercel", 1024, 73, 1820);
  });
}

function PipelinePlaque() {
  const face = usePainting(pipeline);
  return (
    <mesh position={[0, 4.54, -4.99]}>
      <planeGeometry args={[8.43, 0.42]} />
      <meshBasicMaterial map={face} />
    </mesh>
  );
}

const warm = new THREE.Color("#fff1d7");
const cool = new THREE.Color("#658dff");
function LabLights() {
  const weather = useRoomWeather();
  const tint = { clear: "#fff1cc", cloudy: "#9faec9", rain: "#78afff", snow: "#e2fcff" };
  const { power } = useRoomLighting();
  const sky = useRef<THREE.HemisphereLight>(null!);
  const key = useRef<THREE.DirectionalLight>(null!);
  const rails = useMemo(() => new THREE.MeshBasicMaterial(), []);
  useEffect(() => () => rails.dispose(), [rails]);
  useFrame(() => {
    const level = power.current;
    sky.current.intensity = 0.84 + level * 1.31;
    key.current.intensity = 0.47 + level * 1.7;
    key.current.color.copy(cool).lerp(warm, level);
    rails.color.copy(cool).lerp(warm, level);
  });
  return (
    <>
      <hemisphereLight ref={sky} color={weather ? tint[weather] : "#d8eaff"} groundColor="#aa91d0" />
      <directionalLight name="vault-light" ref={key} position={[-4, 9, 6]} />
      <pointLight position={[0, 2.21, 0.37]} color="#45e5ff" intensity={12} distance={6} />
      <pointLight position={[4, 2.86, 1.82]} color="#ff9962" intensity={9} distance={6} />
      <mesh material={rails} position={[0, 4.89, -5.36]}>
        <boxGeometry args={[8.63, 0.116, 0.24]} />
      </mesh>
      {[-1, 1].map(side => (
        <group key={side}>
          <mesh material={rails} position={[side * 5.38, 4.92, -3.84]} rotation-y={-side * 0.6}>
            <boxGeometry args={[3.21, 0.111, 0.24]} />
          </mesh>
          <mesh material={rails} position={[side * 6.56, 4.66, -1.12]}>
            <boxGeometry args={[0.233, 0.08, 4.6]} />
          </mesh>
        </group>
      ))}
    </>
  );
}

function Basement() {
  return (
    <>
      <LabLights />
      <VaultGlow />
      <Deck />
      <DiscoBall />
      <group position={origin}>
        <Scenery build={workshop} shadows={false} />
      </group>
      <PipelinePlaque />
      <Scenery build={shell} shadows={false} />
      <FirstPersonOnly>
        <Scenery build={vaultWall} shadows={false} />
      </FirstPersonOnly>
    </>
  );
}

function CloudConsole() {
  return (
    <MapEmblem title="Cloud console">
      <path d="M69 73h22l5 17H64Z" fill="#628393" />
      <rect x="50" y="88" width="60" height="8" rx="4" fill="#efbd71" />
      <rect x="28" y="12" width="104" height="66" rx="10" fill="#789eb1" />
      <rect x="36" y="20" width="88" height="48" rx="5" fill="#203859" stroke="#172538" />
      <path d="M62 59a11 11 0 0 1-1-22 17 17 0 0 1 32 1 11 11 0 1 1 4 21Z" fill="#c2f5fa" stroke="none" />
      <path d="m69 42 6 6-6 6m13-1h8" stroke="#245076" fill="none" />
      <path d="M109 73h9" stroke="#ffcc58" />
    </MapEmblem>
  );
}

export default defineRoom({
  slug: "basement",
  map: { Preview: CloudConsole },
  title: "Devin Cloud Basement",
  hint: "Visit the factory on the right to see what’s being built.",
  description: "Share a suggestion at the Idea Drop, inspect the tavern hologram and follow work from the World Feed through the factory.",
  customLighting: true,
  skyColor: "#10182f",
  spawnPosition: [-1.85, 0, 3.15],
  bounds: { minX: -6.54, maxX: 38.54, minZ: -4.84, maxZ: 5.28 },
  colliders: [
    { x: -6.88, z: 0.06, width: 1.13, depth: 0.68, rotationY: 1.02 },
    ...[-5.29, 5.29].map(x => ({ x, z: 2.69, radius: 0.65 })),
  ],
  portals: [{
    id: "upstairs",
    label: "Upstairs Stairwell",
    targetRoomSlug: "tavern",
    position: [-7.25, 0, 4.49],
    rotationY: Math.PI / 2,
    Component: Upstairs,
  }],
  Component: Basement,
});

import { useCallback, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import type { Consumable, Vec3 } from "@sdk";
import { Scenery, type Model } from "../../rooms/tavern/model";
import { brass, cream, pine, red, walnut } from "../../rooms/tavern/props";

export function Steam() {
  const wisps = useRef<THREE.Group>(null);
  const curl = useMemo(() => new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0.034, 0.083, 0.015),
    new THREE.Vector3(-0.018, 0.18, 0),
    new THREE.Vector3(0.031, 0.29, -0.012),
  ]), []);
  useFrame(({ clock }) => {
    if (!wisps.current) return;
    wisps.current.children.forEach((child, index) => {
      const wisp = child as THREE.Mesh<THREE.TubeGeometry, THREE.MeshBasicMaterial>;
      const t = (clock.elapsedTime * 0.63 + index / 3) % 1;
      wisp.position.set((index - 1) * 0.08 + Math.sin(t * 5) * 0.026, 0.16 + t * 0.33, 0);
      wisp.scale.set(0.7 + t, 0.42 + t, 0.7 + t);
      wisp.rotation.y = index * 2 + t * 1.9;
      wisp.material.opacity = Math.sin(t * Math.PI) * 0.53;
    });
  });
  return (
    <group ref={wisps} name="drink-steam">
      {[0, 1, 2].map((i) => (
        <mesh key={i}>
          <tubeGeometry args={[curl, 12, 0.012, 5, false]} />
          <meshBasicMaterial color="#fff5df" transparent depthWrite={false} />
        </mesh>
      ))}
    </group>
  );
}

const flat: Vec3 = [Math.PI / 2, 0, 0];
const matcha = "#749337";
const sponge = "#f4b755";
const lavender = "#b994ed";
export const glassBottom = -0.16;
export const glassFill = 0.288;

export function icedTop(m: Model) {
  m.add("drum", cream, [0, -0.015, 0], [0.167, 0.03, 0.167]);
  m.add("drum", "#b66b40", [0, 0.009, 0], [0.167, 0.019, 0.167]);
  for (let i = 0; i < 3; i++) {
    const a = i * Math.PI * 2 / 3 + 0.35;
    const x = 0.083 * Math.sin(a), z = 0.083 * Math.cos(a);
    m.add("cushion", "#c3ebff", [x, 0.039, z], [0.103, 0.094, 0.103], [0.18, a, 0.29]);
    m.add("ball", "#fffaff", [x - 0.017, 0.086, z], [0.03, 0.005, 0.01], [0.18, a, 0.29]);
  }
}

function icedLatte(m: Model, left: number) {
  m.add("drum", "#c5e4ee", [0, -0.17, 0], [0.174, 0.02, 0.174]);
  m.add("ring", "#e3f8ff", [0, 0.206, 0], [0.174, 0.174, 0.075], flat);
  m.add("ring", brass, [0, -0.146, 0], [0.174, 0.174, 0.05], flat);
  m.add("ball", "#f2fcff", [-0.129, 0.06, 0.118], [0.009, 0.107, 0.009]);
  // A painted lavender sprig on the glass.
  m.rod(pine, [-0.025, -0.103, 0.176], [0.017, 0.043, 0.176], 0.005);
  for (const side of [-1, 1]) {
    m.add("ball", pine, [side * 0.024 - 0.012, -0.046, 0.176], [0.012, 0.033, 0.008], [0, 0, -side * 0.85]);
    for (let i = 0; i < 3; i++) {
      m.add("ball", i === 2 ? "#9257cd" : "#683597", [side * 0.012 + i * 0.008, i * 0.025, 0.177],
        [0.013, 0.021, 0.009], [0, 0, -side * 0.54]);
    }
  }
  if (!left) return;
  const depth = glassFill * left / 3;
  m.add("drum", lavender, [0, glassBottom + depth / 2, 0], [0.166, depth, 0.166]);
  m.group([0, glassBottom + depth, 0], 0, () => icedTop(m));
}

function mug(m: Model, glaze: string, liquid: string, left: number) {
  m.add("mug", glaze, [0, 0, 0], [1, 1, 1]);
  m.add("ring", glaze, [0.194, 0.01, 0], [0.093, 0.096, 0.195]);
  m.add("ring", brass, [0, 0.155, 0], [0.178, 0.178, 0.065], flat);
  m.add("drum", brass, [0, -0.15, 0], [0.158, 0.02, 0.158]);
  // A little four-petal stamp on the glaze.
  for (let i = 0; i < 4; i++) {
    const a = Math.PI / 2 * i;
    m.add("ball", glaze === cream ? pine : cream, [0.036 * Math.sin(a), 0.02 + 0.036 * Math.cos(a), 0.192],
      [0.012, 0.026, 0.008], [0, 0, -a]);
  }
  if (!left) return;
  const top = 0.134 - (3 - left) * 0.079;
  m.add("drum", liquid, [0, top, 0], [0.17, 0.01, 0.17]);
  if (glaze === red) {
    for (let i = 0; i < left; i++) {
      const a = i * 2.09;
      m.add("cushion", cream, [0.073 * Math.sin(a), top + 0.033, 0.073 * Math.cos(a)],
        [0.086, 0.076, 0.085], [0.12, a, 0.21]);
    }
  } else if (glaze === "#c77532") {
    m.rod(walnut, [0.091, top, 0], [0.13, top + 0.192, 0.031], 0.021);
    m.add("drum", "#ffaf33", [-0.058, top + 0.011, 0], [0.086, 0.015, 0.086]);
    m.add("drum", "#ffe699", [-0.058, top + 0.02, 0], [0.064, 0.01, 0.064]);
  } else {
    for (let i = 0; i < left; i++) {
      for (const sign of [-1, 1]) {
        m.add("ball", cream, [sign * 0.032, top + 0.006, i * 0.056 - 0.053],
          [0.061 - i * 0.009, 0.006, 0.021], [0, sign * 0.47, 0]);
      }
    }
  }
}

function croissant(m: Model, left: number) {
  // Peel away the folded tips, revealing a pale center at the cut edge.
  for (let i = -3; i <= left * 2 - 3; i++) {
    const r = Math.abs(i);
    const x = i * 0.076 + (3 - left) * 0.065;
    m.add("ball", i % 2 ? "#d77924" : "#f4a137", [x, 0.025 - r * 0.021, 0.016 * i * i],
      [0.095 - r * 0.013, 0.138 - r * 0.025, 0.157 - r * 0.028], [0, i * 0.31, 0]);
    m.add("ball", "#ffd37f", [x, 0.149 - r * 0.046, 0.016 * i * i],
      [0.032, 0.015, 0.073 - r * 0.012], [0, i * 0.31, 0]);
  }
  if (left < 3) m.add("ball", "#ffe2a1", [left * 0.077, 0.005, 0.026], [0.031, 0.09, 0.105]);
}

function shortcake(m: Model, left: number) {
  const width = left * 0.155;
  for (let i = 0; i < 4; i++) {
    m.add("cushion", i % 2 ? cream : sponge, [0, -0.127 + i * 0.071, 0], [width, 0.078, 0.316]);
  }
  for (let i = 0; i < left; i++) {
    const x = i * 0.155 - (left - 1) * 0.0775;
    m.add("ball", "#df3430", [x, -0.055, 0.158], [0.047, 0.036, 0.014]);
    m.add("ball", "#fff9e8", [x, 0.14, 0.018], [0.073, 0.052, 0.085]);
  }
  if (left > 1) {
    m.add("ball", "#df3430", [0, 0.206, 0.04], [0.081, 0.102, 0.084], [0, 0, -0.21]);
    for (const side of [-1, 1]) {
      m.add("ball", "#ffe886", [side * 0.034, 0.221, 0.115], [0.009, 0.013, 0.008]);
      m.add("ball", matcha, [side * 0.048, 0.288, 0.041], [0.066, 0.02, 0.032], [0, 0, 0.38 * side]);
    }
  }
}

function roll(m: Model, left: number) {
  const depth = left * 0.112;
  const r = 0.109 + left * 0.035;
  m.add("drum", matcha, [0, 0, 0], [r, depth, r], flat);
  let last: Vec3 = [0, 0, depth / 2];
  for (let i = 1; i <= 32; i++) {
    const a = i * 0.35;
    const next: Vec3 = [Math.cos(a) * r * i / 40, Math.sin(a) * r * i / 40, depth / 2];
    m.rod(cream, last, next, 0.022);
    last = next;
  }
  if (left === 3) {
    m.add("ball", cream, [0, r, 0], [0.089, 0.051, 0.089]);
    m.add("ball", pine, [0.061, r + 0.044, 0], [0.084, 0.022, 0.035], [0, 0, 0.48]);
  }
}

function cinnamonRoll(m: Model, left: number) {
  // Unwind a third of the bun with each bite, keeping the iced spiral intact.
  let previous: Vec3 = [0, 0.08, 0];
  for (let i = 1; i <= left * 12; i++) {
    const angle = i * 0.38;
    const r = 0.006 * i;
    const x = Math.cos(angle) * r;
    const z = Math.sin(angle) * r;
    m.add("ball", "#cc692d", [x, 0, z], [0.077, 0.107, 0.077]);
    m.add("ball", "#f2a846", [x, 0.065, z], [0.061, 0.055, 0.061]);
    const next: Vec3 = [x, 0.12 + Math.sin(i) * 0.008, z];
    m.rod(cream, previous, next, 0.018);
    previous = next;
  }
}

function scone(m: Model, left: number) {
  for (let i = 0; i < left; i++) {
    const x = (i - (left - 1) / 2) * 0.135;
    const depth = 0.41 - i * 0.087;
    m.add("cushion", "#a7ac50", [x, 0, 0], [0.17, 0.196, depth]);
    m.add("cushion", matcha, [x, 0.085, 0], [0.17, 0.078, depth]);
    for (const side of [-1, 1]) {
      m.add("ball", cream, [x + side * 0.028, 0.12, side * 0.064], [0.026, 0.021, 0.026]);
    }
  }
}

function montBlanc(m: Model, left: number) {
  const radius = 0.121 + left * 0.037;
  m.add("drum", sponge, [0, -0.152, 0], [radius, 0.084, radius]);
  m.add("ball", cream, [0, -0.052, 0], [radius * 0.87, 0.113, radius * 0.87]);
  for (let i = 0; i < left * 2; i++) {
    const r = radius - i * 0.027;
    m.add("ring", "#b87545", [0, -0.08 + i * 0.047, 0], [r, r, 0.245], flat);
  }
  if (left === 3) m.add("ball", walnut, [0, 0.216, 0], [0.079, 0.07, 0.079]);
}

function gingerbread(m: Model, left: number) {
  const biscuit = "#b9662f";
  m.add("ball", biscuit, [0, 0.1, 0], [0.136, 0.136, 0.063]);
  for (const side of [-1, 1]) {
    m.add("ball", cream, [side * 0.051, 0.128, 0.062], [0.014, 0.018, 0.01]);
    if (left > 1) {
      m.add("ball", biscuit, [side * 0.124, -0.043, 0], [0.12, 0.062, 0.06], [0, 0, side * 0.32]);
      m.add("ball", cream, [side * 0.17, -0.029, 0.053], [0.011, 0.046, 0.012], [0, 0, side * 0.32]);
    }
    if (left > 2) m.add("ball", biscuit, [side * 0.078, -0.198, 0], [0.067, 0.101, 0.057], [0, 0, side * 0.54]);
  }
  m.add("ring", cream, [0, 0.077, 0.058], [0.037, 0.023, 0.05]);
  if (left > 1) {
    m.add("ball", biscuit, [0, -0.095, 0], [0.119, 0.123, 0.065]);
    m.add("ball", red, [0, -0.032, 0.063], [0.091, 0.028, 0.019]);
    m.add("ball", cream, [0, -0.107, 0.066], [0.021, 0.021, 0.01]);
  }
}

export function Saucer() {
  return (
    <group name="saucer">
      <mesh position={[0, 0.02, 0]} castShadow>
        <cylinderGeometry args={[0.315, 0.22, 0.04, 32]} />
        <meshStandardMaterial color={cream} />
      </mesh>
      <mesh position={[0, 0.041, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[0.285, 0.009, 6, 32]} />
        <meshStandardMaterial color={brass} />
      </mesh>
    </group>
  );
}

function recipe(
  name: string,
  note: string,
  kind: Consumable["kind"],
  build: (m: Model, remaining: number) => void,
  height: number,
  { liquid, glaze, iced = false }: { liquid?: string; glaze?: string; iced?: boolean } = {},
) {
  function Treat({ remaining }: { remaining: number }) {
    const draw = useCallback((m: Model) => build(m, remaining), [remaining]);
    return (
      <>
        <Scenery build={draw} />
        {iced && (
          <mesh name="iced-glass" position-y={0.022}>
            <cylinderGeometry args={[0.174, 0.174, 0.364, 24, 1, true]} />
            <meshStandardMaterial color="#d8efff" transparent opacity={0.18} roughness={0.16} depthWrite={false} side={THREE.DoubleSide} />
          </mesh>
        )}
        {kind === "drink" && !iced && remaining > 0 && <Steam />}
      </>
    );
  }
  // The avatar pivots about the treat while sipping or taking a bite.
  function HeldTreat({ remaining }: { remaining: number }) {
    return (
      <group scale={0.9}>
        <group position={[0, -height - 0.04, 0]}><Saucer /></group>
        <Treat remaining={remaining} />
      </group>
    );
  }
  return { name, note, kind, build, height, liquid, glaze, iced, portions: 3, Component: HeldTreat, Treat };
}

function drink(name: string, note: string, glaze: string, liquid: string) {
  return recipe(name, note, "drink", (m, left) => mug(m, glaze, liquid, left), 0.18, { liquid, glaze });
}

export const drinks = [
  drink("Hot Cocoa", "Dark chocolate · marshmallows", red, "#61301e"),
  drink("Matcha Latte", "Stone-ground tea · steamed milk", pine, matcha),
  drink("Espresso", "House roast · golden crema", cream, "#a9602e"),
  drink("Mulled Cider", "Apple · orange · cinnamon", "#c77532", "#d98828"),
  recipe("Iced Lavender Latte", "Espresso · lavender milk · ice", "drink", icedLatte, 0.18, { liquid: lavender, iced: true }),
];
export const pastries = [
  recipe("Butter Croissant", "Flaky, golden layers", "food", croissant, 0.12),
  recipe("Strawberry Shortcake", "Fresh berries · whipped cream", "food", shortcake, 0.166),
  recipe("Matcha Scone", "Tea leaves · white chocolate", "food", scone, 0.098),
  recipe("Chestnut Mont Blanc", "Chestnut cream · sponge", "food", montBlanc, 0.194),
  recipe("Matcha Roll", "Green tea sponge · cream", "food", roll, 0.214),
  recipe("Gingerbread", "Ginger · molasses · icing", "food", gingerbread, 0.28),
  recipe("Cinnamon Roll", "Brown sugar · vanilla icing", "food", cinnamonRoll, 0.107),
];
export const menu = [...drinks, ...pastries];
export type Recipe = (typeof menu)[number];

"use client";

import { memo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import type { Group, Mesh } from "three";
import {
  defineInteractable, MenuAction, MenuRule, MenuSheet, Scenery, useCozySfx,
  useEmitRoomEvent, useRoomEvent, useWorld,
  type InteractableOverlayProps, type Model, type Vec3,
} from "@sdk";

const cream = "#fff3d7";
const brass = "#ddaa58";
const lagoon = "#248698";
const angle = 0.35;
const position: Vec3 = [7.07, 0, -5.73];
const interactionRadius = 1.65;

function atCooler([x, y, z]: Vec3) {
  return Math.hypot(x - position[0], y - position[1], z - position[2]) <= interactionRadius;
}

function drink(name: string, color: string, x: number) {
  const Component = memo(function Cup({ remaining }: { remaining: number }) {
    return (
      <group name={"cup:" + name}>
        <Scenery build={m => {
          m.add("mug", cream, [0, 0, 0], [1, 1, 1]);
          m.add("ring", color, [0, 0.05, 0], [0.19, 0.19, 0.32], [Math.PI / 2, 0, 0]);
          if (!remaining) return;
          const level = 0.13 - (3 - remaining) * 0.075;
          m.add("drum", color, [0, level, 0], [0.17, 0.015, 0.17]);
          for (const side of [-1, 1]) {
            m.add("cushion", "#dcf9fc", [side * 0.066, level + 0.012, 0], [0.084, 0.06, 0.084], [0, side, 0.2]);
          }
        }} />
      </group>
    );
  });
  return { name, color, x, kind: "drink" as const, portions: 3, Component };
}

const drinks = [drink("Ice water", "#59d7f2", -0.15), drink("Lemonade", "#ffcf45", 0.15)];

function cooler(m: Model) {
  m.shadow(0, 0, 1.45, 1);
  m.add("cushion", "#cc623c", [0, 0.51, 0], [0.64, 1.02, 0.42]);
  m.add("cushion", cream, [0, 1.04, 0], [0.68, 0.1, 0.46]);
  m.add("cushion", cream, [0, 0.38, 0.21], [0.65, 0.08, 0.32]);
  m.add("cushion", "#743529", [0, 0.67, 0.2], [0.57, 0.54, 0.04]);
  // Ribbed glass bottle and brass taps.
  m.add("drum", lagoon, [0, 1.14, 0], [0.12, 0.1, 0.12]);
  m.add("ball", "#61c3cf", [0, 1.29, 0], [0.23, 0.15, 0.23]);
  m.add("drum", "#61c3cf", [0, 1.45, 0], [0.23, 0.33, 0.23]);
  for (const y of [1.3, 1.55, 1.62]) m.add("drum", lagoon, [0, y, 0], [0.24, 0.04, 0.24]);
  m.add("ball", "#c3f6f3", [-0.1, 1.43, 0.206], [0.03, 0.08, 0.012]);
  for (const { x, color } of drinks) {
    m.rod(brass, [x, 0.85, 0.2], [x, 0.85, 0.32], 0.04);
    m.rod(brass, [x, 0.85, 0.32], [x, 0.78, 0.32], 0.035);
    m.add("cushion", color, [x, 0.91, 0.32], [0.16, 0.07, 0.09]);
    m.add("mug", cream, [x, 0.5, 0.32], [0.44, 0.44, 0.44]);
  }
}

function Pour({ slug, tap }: { slug: string; tap: typeof drinks[number] }) {
  const { players } = useWorld();
  const start = useRef<number | null>(null);
  const flow = useRef<Group>(null!);
  const surface = useRef<Mesh>(null!);
  useRoomEvent(slug, "pour", (name, { senderId }) => {
    if (name !== tap.name || start.current !== null) return;
    const from = players[senderId]?.position;
    if (from && atCooler(from)) start.current = performance.now();
  });
  useFrame(() => {
    if (start.current === null) return;
    const t = (performance.now() - start.current) / 2000;
    flow.current.visible = t < 1;
    if (t >= 1) start.current = null;
    else surface.current.position.y = 0.45 + 0.11 * t;
  });
  return (
    <group ref={flow} name={"pour:" + tap.name} position={[tap.x, 0, 0.32]} visible={false}>
      <mesh position-y={0.615}>
        <cylinderGeometry args={[0.024, 0.031, 0.33, 8]} />
        <meshBasicMaterial color={tap.color} />
      </mesh>
      <mesh ref={surface}>
        <cylinderGeometry args={[0.074, 0.072, 0.01, 12]} />
        <meshBasicMaterial color={tap.color} />
      </mesh>
    </group>
  );
}

function CoolerMenu({ slug, onClose }: InteractableOverlayProps) {
  const { selfPlayer: { heldItem, order, position }, updateProfile } = useWorld();
  const emit = useEmitRoomEvent(slug);
  const { playSoftChime } = useCozySfx();
  const busy = !atCooler(position) ? "Walk up to the cooler beside the east bench." :
    order ? "Finish your order first." : heldItem ? "Free your paws first." : null;

  function pour(name: string) {
    if (busy) return;
    updateProfile({ heldItem: name });
    emit("pour", name);
    playSoftChime();
    onClose();
  }

  return (
    <MenuSheet eyebrow="Seaside Club" title="Water Cooler" onClose={onClose}>
      <MenuRule>On ice</MenuRule>
      {drinks.map(({ name }) => (
        <div className="menu-row" key={name}>
          <strong className="flex-1">{name}</strong>
          <MenuAction disabled={!!busy} aria-label={"Pour " + name} onClick={() => pour(name)}>Pour</MenuAction>
        </div>
      ))}
      {busy && <p role="status" className="menu-aside mt-2">{busy}</p>}
    </MenuSheet>
  );
}

export default defineInteractable({
  slug: "water-cooler",
  roomSlug: "beach",
  title: "Water Cooler",
  promptLabel: "Pour a drink",
  hint: "Help yourself to ice water or lemonade beside the east bench.",
  position,
  colliders: [{ x: 0, z: 0, width: 0.68, depth: 0.46, rotationY: angle }],
  interactionRadius,
  cue: { anchor: [0, 2.02, 0], radii: [0.58, 0.51] },
  consumables: drinks,
  Component: ({ slug }) => (
    <group rotation-y={angle}>
      <Scenery build={cooler} />
      {drinks.map(tap => <Pour key={tap.name} slug={slug} tap={tap} />)}
    </group>
  ),
  Overlay: CoolerMenu,
});

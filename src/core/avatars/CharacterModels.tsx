"use client";

import { memo, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import type { Consumable, PlayerState } from "@/sdk/types";
import { ModuleErrorBoundary } from "../ModuleErrorBoundary";
import { TASTE_MS } from "../useLocalPlayer";
import { resolveAvatar } from "./catalog";
import { createCharacter } from "./cast";

function Plush({ geometry }: { geometry: THREE.BufferGeometry }) {
  return (
    <mesh geometry={geometry} castShadow>
      <meshStandardMaterial vertexColors roughness={0.93} />
    </mesh>
  );
}

function HeldItem({ item, count }: { item?: Consumable; count: number }) {
  const [visible, setVisible] = useState(count);
  // Change the model as it touches the snout, not at the start of the lift.
  useEffect(() => {
    if (count === visible) return;
    const timer = window.setTimeout(() => setVisible(count), TASTE_MS * 0.45);
    return () => window.clearTimeout(timer);
  }, [count, visible]);

  if (!item) {
    // Legacy plugins can still set a heldItem without supplying a model.
    return (
      <mesh castShadow>
        <cylinderGeometry args={[0.144, 0.115, 0.223, 20]} />
        <meshStandardMaterial color="#fff0cb" />
      </mesh>
    );
  }
  if (!visible && item.kind === "food") return null;
  return (
    <ModuleErrorBoundary mode="3d" moduleSlug={item.name}>
      <item.Component remaining={visible} />
    </ModuleErrorBoundary>
  );
}

const up = new THREE.Vector3(0, 1, 0);

function Arm({ side, model, lift, carrying }: {
  side: number;
  model: ReturnType<typeof createCharacter>;
  lift: RefObject<number>;
  carrying: boolean;
}) {
  const sleeve = useRef<THREE.Group>(null);
  const paw = useRef<THREE.Group>(null);
  const direction = useRef(new THREE.Vector3());
  const shoulder = useRef(new THREE.Vector3(side * 0.3, 0.78, 0));
  useFrame((_, delta) => {
    if (!sleeve.current || !paw.current) return;
    const t = lift.current;
    const hold = carrying && side > 0 ? 1 : t;
    const hand = paw.current.position;
    const reach = direction.current;
    reach.set(
      side * (0.446 - 0.18 * t) + (side > 0 ? 0.08 * hold : 0),
      0.517 + 0.19 * hold + 0.4 * t,
      0.083 + 0.34 * hold + 0.28 * t,
    );
    hand.lerp(reach, 1 - Math.exp(-delta * 24));
    sleeve.current.position.lerpVectors(shoulder.current, hand, 0.5);
    reach.subVectors(hand, shoulder.current);
    sleeve.current.scale.y = reach.length() / 2 + (model.flippers ? 0.16 : 0.07);
    sleeve.current.quaternion.setFromUnitVectors(up, reach.normalize());
  });
  return (
    <>
      <group ref={sleeve}>
        <Plush geometry={model.sleeve} />
      </group>
      <group ref={paw} position={[side * 0.446, 0.517, 0.083]}>
        {!model.flippers && <Plush geometry={model.paw} />}
      </group>
    </>
  );
}

type CharacterProps = Pick<PlayerState, "avatarId" | "color" | "hatColor" | "heldItem" | "portionsLeft"> & {
  body: RefObject<THREE.Group | null>;
  feet: RefObject<THREE.Group | null>;
  item?: Consumable;
};

// Walking only changes the parent transforms. Character selection can change
// the model without restarting an in-progress sip.
export const CharacterModel = memo(function CharacterModel({
  body, feet, avatarId, color, hatColor, heldItem, portionsLeft, item,
}: CharacterProps) {
  const [blinkOffset] = useState(() => Math.random() * 5.7);
  const model = useMemo(
    () => createCharacter(resolveAvatar(avatarId), color, hatColor),
    [avatarId, color, hatColor],
  );
  useEffect(() => () => {
    model.body.dispose();
    model.head.dispose();
    model.eyes.dispose();
    model.smile.dispose();
    model.sleeve.dispose();
    model.paw.dispose();
    model.feet.dispose();
  }, [model]);

  const eyes = useRef<THREE.Group>(null);
  const smile = useRef<THREE.Group>(null);
  const head = useRef<THREE.Group>(null);
  const held = useRef<THREE.Group>(null);
  const sparks = useRef<THREE.Group>(null);
  const lift = useRef(0);
  const count = item ? Math.min(item.portions, portionsLeft ?? item.portions) : 1;
  const last = useRef({ name: heldItem, count });
  const started = useRef(-Infinity);

  useEffect(() => {
    if (last.current.name !== heldItem) started.current = -Infinity;
    else if (count < last.current.count) started.current = performance.now();
    last.current = { name: heldItem, count };
  }, [count, heldItem]);

  useFrame(({ clock }) => {
    if (!eyes.current || !head.current || !smile.current) return;
    const t = Math.min(1, (performance.now() - started.current) / TASTE_MS);
    const rise = THREE.MathUtils.smoothstep(t, 0, 0.36);
    const lower = THREE.MathUtils.smoothstep(t, 0.57, 0.97);
    lift.current = rise - lower;
    const happy = Math.sin(Math.PI * THREE.MathUtils.smoothstep(t, 0.3, 1));
    const sip = item?.kind === "drink";
    eyes.current.visible = happy < 0.24;
    eyes.current.scale.y = (clock.elapsedTime + blinkOffset) % 5.7 > 5.55 ? 0.1 : 1;
    smile.current.visible = !eyes.current.visible;
    head.current.rotation.x = -0.285 + lift.current * 0.18 - happy * (sip ? 0.21 : 0.08);
    head.current.rotation.z = happy * 0.095;
    if (held.current) {
      held.current.position.set(
        0.325 - 0.27 * lift.current,
        0.77 + 0.45 * lift.current,
        0.52 + 0.25 * lift.current,
      );
      held.current.rotation.x = sip ? -0.44 * lift.current : 0.25 + lift.current * 0.28;
      held.current.scale.setScalar(count === 0 ? 1 - lower : 1);
    }
    if (sparks.current) {
      sparks.current.visible = happy > 0.01;
      sparks.current.scale.setScalar(happy);
      sparks.current.position.y = 1.42 + (t - 0.3) * 1.05;
      sparks.current.rotation.z = 0.32 - t * 0.55;
    }
  });

  return (
    <>
      <group ref={feet} position={[0, 0.38, 0]}>
        <group position={[0, -0.38, 0]}>
          <Plush geometry={model.feet} />
        </group>
      </group>
      <group ref={body}>
        <Plush geometry={model.body} />
        <Arm side={-1} model={model} carrying={!!heldItem} lift={lift} />
        <Arm side={1} model={model} carrying={!!heldItem} lift={lift} />
        <group ref={head} position={[0, 1.389, 0]} rotation={[-0.285, 0, 0]}>
          <Plush geometry={model.head} />
          <group ref={eyes} position={[0, model.eyeHeight, 0]}>
            <Plush geometry={model.eyes} />
          </group>
          <group ref={smile} position={[0, model.eyeHeight, 0]} visible={false}>
            <Plush geometry={model.smile} />
          </group>
        </group>
        {heldItem && (
          <>
            <group ref={held}>
              <HeldItem key={heldItem} item={item} count={count} />
            </group>
            <group ref={sparks} position={[0.77, 1.55, 0]}>
              <mesh scale={[0.07, 0.14, 0.07]}>
                <octahedronGeometry />
                <meshBasicMaterial color="#ffe38b" />
              </mesh>
              <mesh position={[0.16, 0.14, 0]} scale={[0.04, 0.074, 0.04]}>
                <octahedronGeometry />
                <meshBasicMaterial color="#fff5cd" />
              </mesh>
            </group>
          </>
        )}
      </group>
    </>
  );
});

"use client";

import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { useFrame } from "@react-three/fiber";
import type { BufferGeometry, Group } from "three";
import type { PlayerState } from "@/sdk/types";
import { resolveAvatar } from "./catalog";
import { createCharacter } from "./cast";

function Plush({ geometry }: { geometry: BufferGeometry }) {
  return (
    <mesh geometry={geometry} castShadow>
      <meshStandardMaterial vertexColors roughness={0.93} />
    </mesh>
  );
}

function HeldItem({ item }: { item: string }) {
  if (item === "Gingerbread") {
    return (
      <group rotation={[0.97, 0, 0]}>
        <mesh castShadow>
          <cylinderGeometry args={[0.145, 0.145, 0.06, 16]} />
          <meshStandardMaterial color="#c77535" />
        </mesh>
        {[0, 1, 2, 3, 4].map((i) => (
          <mesh key={i} position={[Math.sin(i * 1.257) * 0.083, 0.03, Math.cos(i * 1.257) * 0.083]}>
            <sphereGeometry args={[0.022, 8, 6]} />
            <meshStandardMaterial color="#5e3324" />
          </mesh>
        ))}
      </group>
    );
  }
  return (
    <>
      <mesh castShadow>
        <cylinderGeometry args={[0.144, 0.115, 0.223, 20]} />
        <meshStandardMaterial color="#fff0cb" />
      </mesh>
      <mesh position={[0, 0.112, 0]}>
        <cylinderGeometry args={[0.124, 0.124, 0.009, 20]} />
        <meshStandardMaterial color="#402521" />
      </mesh>
      <mesh position={[0.131, 0, 0]}>
        <torusGeometry args={[0.068, 0.021, 8, 16]} />
        <meshStandardMaterial color="#fff0cb" />
      </mesh>
    </>
  );
}

interface CharacterProps {
  player: PlayerState;
  body: RefObject<Group | null>;
  feet: RefObject<Group | null>;
}

export function CharacterModel({ player, body, feet }: CharacterProps) {
  const eyes = useRef<Group>(null);
  const [blinkOffset] = useState(() => Math.random() * 5.7);
  const { avatarId, color, hatColor, heldItem } = player;
  const model = useMemo(
    () => createCharacter(resolveAvatar(avatarId), color, hatColor),
    [avatarId, color, hatColor],
  );

  useEffect(() => () => {
    model.body.dispose();
    model.head.dispose();
    model.eyes.dispose();
    model.feet.dispose();
  }, [model]);

  useFrame(({ clock }) => {
    if (eyes.current) eyes.current.scale.y = (clock.elapsedTime + blinkOffset) % 5.7 > 5.55 ? 0.1 : 1;
  });

  return (
    <>
      <group ref={feet}>
        <Plush geometry={model.feet} />
      </group>
      <group ref={body}>
        <Plush geometry={model.body} />
        <group position={[0, 1.389, 0]} rotation={[-0.285, 0, 0]}>
          <Plush geometry={model.head} />
          <group ref={eyes} position={[0, model.eyeHeight, 0]}>
            <Plush geometry={model.eyes} />
          </group>
        </group>
        {heldItem && (
          <group position={[0.453, 0.614, 0.251]}>
            <HeldItem item={heldItem} />
          </group>
        )}
      </group>
    </>
  );
}

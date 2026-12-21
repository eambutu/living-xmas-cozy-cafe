"use client";

import { useRef, useState } from "react";
import { useFrame } from "@react-three/fiber";
import type { Group } from "three";
import { useWorldContext } from "../WorldContext";
import { discoBeat } from "@/sdk/vinyl/disco";
import { useDiscoSong } from "@/sdk/vinyl/player";
import { CharacterModel, type Motion } from "./CharacterModels";
import { EmoteMotion } from "./emotes";
import type { AvatarId } from "./catalog";

export function DancingPlush({ avatarId, color, hatColor }: {
  avatarId: AvatarId; color: string; hatColor: string;
}) {
  const song = useDiscoSong();
  const { serverNow } = useWorldContext();
  const body = useRef<Group>(null);
  const [motion] = useState<Motion>(() => ({
    phase: 0, typing: 0, walk: 0, skate: 0, push: 0, bank: 0, sit: 0,
    scootZ: 0, headYaw: 0, headPitch: 0, emote: new EmoteMotion(),
  }));
  useFrame(() => {
    if (!body.current || !song) return;
    motion.emote.update(performance.now(), false, discoBeat(song, serverNow()));
    body.current.position.y = motion.emote.pose.hop;
  }, -0.5);
  return (
    <group name={"dancer:" + avatarId} ref={body}>
      <CharacterModel motion={motion} avatarId={avatarId} color={color} hatColor={hatColor} heldItem={null} />
    </group>
  );
}

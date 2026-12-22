"use client";

import { useEffect, useMemo, useRef, type RefObject } from "react";
import type * as THREE from "three";
import type { PlayerState, Vec3 } from "@/sdk/types";
import { BEACH_HOP_MS, beachHopHeight, beachMoveStart, inBeachServiceZone, onBeachCourt } from "@/sdk/beachCourt";
import type { Motion } from "./CharacterModels";
import { CourtPose } from "./courtPose";

type NamespaceEventSubscriber = (
  namespace: string,
  event: string,
  handler: (payload: unknown, meta: { senderId: string; timestamp: number; position?: Vec3 }) => void,
) => () => void;

interface UseAvatarCourtPoseOptions {
  playerId: string;
  isSelf: boolean;
  localCourt?: CourtPose;
  motion: Motion;
  serverNow: () => number;
  subscribeNamespaceEvent: NamespaceEventSubscriber;
  hidden: boolean;
}

export interface AvatarCourtPoseState {
  court: CourtPose | undefined;
  jumpedAt: RefObject<number>;
  firstPersonCourt: boolean;
}

export function useAvatarCourtPose({
  playerId,
  isSelf,
  localCourt,
  motion,
  serverNow,
  subscribeNamespaceEvent,
  hidden,
}: UseAvatarCourtPoseOptions): AvatarCourtPoseState {
  const jumpedAt = useRef(-Infinity);
  const court = useMemo(() => localCourt && (isSelf ? localCourt : new CourtPose()), [isSelf, localCourt]);

  useEffect(() => {
    if (!court) return;
    const stopHit = subscribeNamespaceEvent("beach", "bump", (payload, { senderId }) => {
      if (senderId === playerId) court.play(payload, serverNow(), jumpedAt.current);
    });
    const stopBlock = subscribeNamespaceEvent("beach", "block", (payload, { senderId }) => {
      if (senderId !== playerId || !payload || typeof payload !== "object" || !("at" in payload)) return;
      court.brace(payload.at, serverNow());
    });
    const stopWindup = subscribeNamespaceEvent("beach", "spikeWindup", (payload, { senderId }) => {
      if (senderId !== playerId || !payload || typeof payload !== "object" || !("at" in payload)) return;
      court.windupSpike(payload.at, serverNow(), jumpedAt.current);
    });
    const stopServeToss = subscribeNamespaceEvent("beach", "serveToss", (payload, { senderId }) => {
      if (senderId !== playerId || !payload || typeof payload !== "object" || !("at" in payload)) return;
      court.tossServe(payload.at, serverNow());
    });
    const stopJump = subscribeNamespaceEvent("beach", "jump", (payload, { senderId }) => {
      if (senderId !== playerId) return;
      const now = serverNow();
      const start = beachMoveStart(payload, now);
      if (start !== null && now - start < BEACH_HOP_MS && start - jumpedAt.current >= BEACH_HOP_MS) {
        jumpedAt.current = start;
      }
    });
    return () => {
      stopJump();
      stopHit();
      stopBlock();
      stopWindup();
      stopServeToss();
      motion.court = undefined;
    };
  }, [court, playerId, serverNow, subscribeNamespaceEvent, motion]);

  return {
    court,
    jumpedAt,
    firstPersonCourt: hidden && !!court,
  };
}

interface StepAvatarCourtPoseOptions {
  court: CourtPose | undefined;
  jumpedAt: number;
  poseSource: PlayerState;
  serverNow: () => number;
  figure: THREE.Group;
  camera: THREE.Camera;
  hidden: boolean;
  transitioning: boolean;
  prop: "phone" | "book" | undefined;
  lighterSpark?: number;
  motion: Motion;
}

export function stepAvatarCourtPose({
  court,
  jumpedAt,
  poseSource,
  serverNow,
  figure,
  camera,
  hidden,
  transitioning,
  prop,
  lighterSpark,
  motion,
}: StepAvatarCourtPoseOptions) {
  if (!court) return;
  const onCourt = onBeachCourt(poseSource) || inBeachServiceZone(poseSource);
  const time = serverNow();
  if (onCourt) {
    const hop = beachHopHeight(time - jumpedAt);
    figure.position.y += hop;
    // The controller sets the base eye position at priority -1 each frame.
    if (hidden) camera.position.y += hop;
  }
  const playing = onCourt && !transitioning && !prop && (hidden || !poseSource.heldItem) && lighterSpark === undefined;
  court.update(time, playing, hidden);
  // Keep the same stride radius between hits without shortening unrelated emotes.
  motion.court = playing && (court.weight || !motion.emote.pose.weight) ? court : undefined;
}

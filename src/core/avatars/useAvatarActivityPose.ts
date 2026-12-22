"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import * as THREE from "three";
import type { PlayerState, RoomDefinition, Seat, Vec3 } from "@/sdk/types";
import type { CoasterSlide } from "../features/servings/coasterSlide";
import type { Motion } from "./CharacterModels";
import { ActivityPose } from "./activityPose";

export const nametagCues = {
  typing_idea: { label: "Typing an idea", prop: "phone" },
  viewing_factory: { label: "Viewing the Factory", prop: "book" },
  typing_chat: { label: "Typing in chat…", prop: undefined },
} as const;

type NamespaceEventSubscriber = (
  namespace: string,
  event: string,
  handler: (payload: unknown, meta: { senderId: string; timestamp: number; position?: Vec3 }) => void,
) => () => void;

interface UseAvatarActivityPoseOptions {
  player: PlayerState;
  seat?: Seat;
  seatOffset: number;
  activeRoom: RoomDefinition;
  slides: Record<string, CoasterSlide>;
  lighterSpark?: number;
  disabledSlugs: ReadonlySet<string>;
  subscribeNamespaceEvent: NamespaceEventSubscriber;
  hidden: boolean;
}

export interface AvatarActivityPoseState {
  status: string | undefined;
  prop: "phone" | "book" | undefined;
  ideaWisp: number;
  clearIdeaWisp: () => void;
  activityPose: ActivityPose | undefined;
  studying: boolean;
  firstPersonLaptop: boolean;
}

export function useAvatarActivityPose({
  player,
  seat,
  seatOffset,
  activeRoom,
  slides,
  lighterSpark,
  disabledSlugs,
  subscribeNamespaceEvent,
  hidden,
}: UseAvatarActivityPoseOptions): AvatarActivityPoseState {
  const cue = !player.away && player.nametagStatus ? nametagCues[player.nametagStatus] : undefined;
  const status = player.away ? "Away from tab" : cue?.label;

  const [ideaWisp, setIdeaWisp] = useState(0);
  useEffect(() => subscribeNamespaceEvent("idea-intake", "wisp", (payload, { senderId }) => {
    if (senderId !== player.id || payload !== null || disabledSlugs.has("idea-intake")) return;
    setIdeaWisp((current) => current + 1);
  }), [subscribeNamespaceEvent, player.id, disabledSlugs]);

  const clearIdeaWisp = useCallback(() => setIdeaWisp(0), []);

  // Keep the current seat, serving and selected activity intact under this temporary pose.
  const prop = ideaWisp ? "phone" : cue?.prop;
  const activity = player.heldItem || lighterSpark !== undefined ? null : player.activity;
  const slide = seat ? slides[seat.id] : undefined;
  const spot = seat && activeRoom.servingSpots?.[seat.id];

  const activityPose = useMemo(() => {
    if (prop) return new ActivityPose(prop);
    if (activity && seat) return new ActivityPose(activity, seat, seat.height - seatOffset, spot, slide);
  }, [prop, activity, seat, seatOffset, spot, slide]);

  return {
    status,
    prop,
    ideaWisp,
    clearIdeaWisp,
    activityPose,
    studying: Boolean(player.away && seat && !activityPose),
    firstPersonLaptop: hidden && activityPose?.activity === "laptop",
  };
}

export function stepAvatarActivityPose(
  motion: Motion,
  figure: THREE.Group,
  activityPose: ActivityPose | undefined,
  elapsedTime: number,
  delta: number,
) {
  // Local +Z follows the seat yaw without moving the network or walk target.
  motion.scootZ = THREE.MathUtils.damp(motion.scootZ, activityPose?.scootZ ?? 0, 11, Math.min(delta, 0.08));
  figure.position.z = motion.scootZ;
  activityPose?.update(elapsedTime, motion.scootZ);
}

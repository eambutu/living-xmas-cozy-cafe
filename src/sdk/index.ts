"use client";

import { useCallback, useEffect, useMemo, useRef, useLayoutEffect, useState, type ReactNode } from "react";
import { useWorldContext } from "@/core/WorldContext";
import { useMovement } from "@/core/features/movement/MovementProvider";
import { BEACH_HOP_MS, beachHopHeight, inBeachServiceZone, onBeachCourt, onBeachSand } from "./beachCourt";
import type { CourtSound } from "@/core/features/notifications/soundEffects";
import type {
  InteractableDefinition,
  RoomDefinition,
  SpatialChatEntry,
} from "./types";

export * from "./types";
export { BEACH_COURT, BEACH_HIT_COOLDOWN_MS, BEACH_SERVICE_DEPTH, BOARDWALK_STEP, beachMoveStart, inBeachServiceZone } from "./beachCourt";
export * from "./guestbook";
export { worldHour, worldPhase, useWorldClock } from "./worldClock";
export { WinterSky } from "./WinterSky";
export { Precipitation, useRoomWeather } from "./RoomWeather";
export { HearthContext, OverheadPower, directionalShadows, useCafeStyle, type CafeStyle } from "./style";
export { paint, usePainting } from "./painting";
export { Scenery, Model, falloff } from "./model";
export { TRACKS as MUSIC_BOX_TRACKS } from "./vinyl/audio";
export { DISCO_FLOOR, DISCO_PARTNERS, discoBeat } from "./vinyl/disco";
export { DISCO_COOLDOWN_MS, DISCO_LEAD_MS } from "../../party/protocol";
export { DancingPlush } from "@/core/avatars/DancingPlush";
export { DiscoListeningControls, useDiscoSong } from "./vinyl/player";
export {
  AMBIENT_CATALOG, MAX_QUEUE_LENGTH, MAX_TITLE_LENGTH, fitsQueuePayloadBudget,
  pickPaletteForIndex, resolveSyncedPlayback, resolveTrackAudioUrl, type QueueTrack,
} from "./vinyl/playlist";
export { isConsoleCommand, type ConsoleCommand } from "../../party/protocol";
export { atCooler, waterCooler } from "../../party/water-cooler";
export { MAX_CLICKS as DISCO_MAX_CLICKS, discoPopTime, discoRadius, readDiscoBall } from "../../party/disco-ball";
export { snowman } from "../../party/snowman";
export {
  RINK, GOAL_HALF_WIDTH, PUCK_RADIUS, hockeyAim, hockeyCooling, hockeyTeam, onHockeyIce, puckAt, type Hockey, type HockeyTeam,
} from "../../party/hockey";
export { gapSpots as tavernGapSpots, tavernSurfaces } from "../../party/tavern-layout";
export { useWorldFeed, usePrompters, confirmIntake, readFeedComments } from "./useWorldFeed";
export type { FeedComment } from "./worldFeed";
export { useBookmarkedIssues } from "./useBookmarkedIssues";
export { MAX_IDEA_LENGTH, publicHandle, ideaValidationMessage, requesterValidationMessage, type Idea, type Receipt } from "./intake";
export { submitIdea, useSubmittedIssues, useGithubHandle, GITHUB_HANDLE_KEY } from "./submitIdea";
export {
  consumeIdeaDraftForSignIn,
  MAX_GITHUB_COMMENT_LENGTH,
  postGitHubComment,
  refreshGitHubSession,
  saveIdeaDraftForSignIn,
  signInWithGitHub,
  signOutOfGitHub,
  useGitHubAuth,
  type GitHubAuthSnapshot,
  type GitHubCommentReceipt,
  type GitHubUser,
  type SavedIdeaDraft,
} from "./githubAuth";
export { canAttachScreenshot, captureCafeSnapshot, prepareIntakeScreenshot, uploadIntakeScreenshot } from "./intakeScreenshot";
export { classifyDecline, declineCopy, declineKinds, type DeclineKind, type DeclineReason } from "./declineReason";
export { areas, repoUrl, type AttentionQuestion, type Change, type Prompter, type RegressionAlert, type RoadmapItem } from "./worldFeed";
export {
  cleanIdeaTitle,
  useFactoryNotifications,
  type FactoryNotification,
  type FactoryNotificationKind,
} from "./factoryNotifications";
export { RoomPropTarget, type RoomPropAction, type RoomPropTargetProps } from "@/core/WorldTargets";
export { useRoomLighting } from "./RoomLighting";
export { WallLightSwitch } from "./WallLightSwitch";
export { useRoomLiveState } from "./useRoomLiveState";
export { useCafeCat } from "@/core/useCafeCat";
export { catTrip } from "../../party/cafe-cat";
export function useCafeCatClock() {
  return useWorldContext().catClock;
}
export { plushieName, plushieTurn } from "../../party/volleyball";
export {
  NET_X, NET_TOP, NET_BOTTOM, NET_HALF_Z, NET_POLE_Z, BALL_RADIUS, GRAVITY,
  BUMP_REACH, BUMP_HIT_REACH, SERVICE_ZONE_DEPTH, BUMP_MAX_HEIGHT, BUMP_SWEET_MIN_HEIGHT, BUMP_SWEET_MAX_HEIGHT,
  BLOCK_NET_DIST, BLOCK_X_ZONE, BLOCK_Z_REACH, MAX_SIDE_TOUCHES,
  SPIKE_NET_DIST, SPIKE_REACH, SPIKE_MIN_HEIGHT, SPIKE_SWEET_MIN_HEIGHT, SPIKE_SWEET_MAX_HEIGHT, SPIKE_MAX_HEIGHT, SPIKE_WINDUP_MS,
  SERVE_TOSS_MS, SERVE_TOSS_HOLD_MS, JUMP_SERVE_TOSS_MAX_MS, JUMP_SERVE_SWING_MS, SERVE_TOSS_PEAK, JUMP_SERVE_TOSS_PEAK,
  courtSide, serviceSide, playSide, serveSpot, isLineCall, serverId, nextServerId, flightDurationFor, bumpFlight, blockFlight, serveFlight, serveTossHeight,
  returnAnchor, netImpact, isNetTapeGraze, contact as volleyContact, canSpikeBall,
  canBumpBall, bumpPassQuality, applyBumpTiming,
  type BeachMatch, type BumpQuality, type MatchCall, type MatchCallKind, type NetImpact, type PointReason, type VolleyResult,
  type Side as CourtSide, type VolleyBall, type VolleyHit,
} from "../../party/volleyball";
export { MenuSheet, MenuRule, MenuAction, MenuTabs } from "./Menu";
export {
  useGameInput,
  createGameInputController,
  DEFAULT_ACTION_KEYS,
  type GameDirection,
  type GameDirectionMode,
  type GameInput,
  type GameInputState,
  type GameInputControllerOptions,
  type UseGameInputOptions,
} from "./gameInput";
export { TouchPad, type TouchPadAction, type TouchPadProps } from "./TouchPad";

export function defineRoom(def: RoomDefinition): RoomDefinition {
  return def;
}

/** Mount scenery that would obscure the elevated follow camera only at eye level. */
export function FirstPersonOnly({ children, fallback = null }: { children: ReactNode; fallback?: ReactNode }) {
  return useMovement().firstPerson ? children : fallback;
}

export function defineInteractable(
  def: InteractableDefinition,
): InteractableDefinition {
  return def;
}

export function useWorld() {
  const ctx = useWorldContext();
  return {
    roomSlug: ctx.roomSlug,
    selfId: ctx.selfId,
    selfPlayer: ctx.selfPlayer,
    players: ctx.players,
    connected: ctx.connected,
    serverNow: ctx.serverNow,
    switchRoom: ctx.switchRoom,
    updateProfile: ctx.updateProfile,
    canCollect: ctx.canCollect,
    collectOrder: ctx.collectOrder,
  };
}

/** Room-local equipment. Walking resumes on room change or reload. */
export function useGait() {
  const { selfPlayer, setGait } = useWorldContext();
  return [selfPlayer.gait ?? "walk", setGait] as const;
}

const courtTipsKey = "cozy-cafe:volleyball-tips:v1";

export function useCourtTips() {
  const [visible, setVisible] = useState(() => {
    try {
      return localStorage.getItem(courtTipsKey) !== "hidden";
    } catch {
      return true;
    }
  });
  function toggle() {
    setVisible(!visible);
    try {
      localStorage.setItem(courtTipsKey, visible ? "hidden" : "visible");
    } catch {
      // Keep the choice for this visit if browser storage is unavailable.
    }
  }
  return { visible, toggle };
}

/** Court actions use the same clock as the avatar pose, never the device wall clock. */
export function useBeachCourt(allowServiceZone = false) {
  const { firstPerson, localCourt } = useMovement();
  const { roomSlug, localPlayer, selfPlayer, activeInteractableSlug, activePortalPrompt,
    selectedGuestId, serverNow, emitNamespaceEvent, moveLocalPlayer, autoWalk } = useWorldContext();
  const jumpedAt = useRef(-Infinity);
  const showControls = roomSlug === "beach" && !!selfPlayer.name && !activeInteractableSlug &&
    !activePortalPrompt && !selectedGuestId && onBeachSand(selfPlayer);
  const inPlayableZone = (p: Pick<typeof selfPlayer, "position" | "seatId">) =>
    onBeachCourt(p) || (allowServiceZone && inBeachServiceZone(p));
  const enabled = showControls && inPlayableZone(selfPlayer);
  const position = () => enabled && inPlayableZone(localPlayer.current) ? localPlayer.current.position : null;
  const placeAtServe = useCallback((spot: [number, number, number], rotationY: number) => {
    if (roomSlug !== "beach") return;
    autoWalk.current = null;
    moveLocalPlayer(spot, rotationY, null);
  }, [autoWalk, moveLocalPlayer, roomSlug]);
  return {
    showControls,
    enabled,
    firstPerson,
    position,
    serverNow,
    placeAtServe,
    reach(hit: "set" | "bump", reason: "miss" | "pending") {
      if (firstPerson && position()) localCourt?.reach(hit, serverNow(), reason);
    },
    jump() {
      const now = serverNow();
      if (!position() || now - jumpedAt.current < BEACH_HOP_MS + 150) return false;
      jumpedAt.current = now;
      emitNamespaceEvent("beach", "jump", now);
      return true;
    },
    airborne: () => !!position() && beachHopHeight(serverNow() - jumpedAt.current) > 0,
  };
}

export function useSpatialChat(): {
  messages: SpatialChatEntry[];
  sendChat: (text: string) => void;
  hearingRadius: number;
} {
  const ctx = useWorldContext();
  return {
    messages: ctx.spatialChat,
    sendChat: ctx.sendChat,
    hearingRadius: ctx.hearingRadius,
  };
}

/** Local feedback through the cafe's gesture-unlocked, mute-aware audio engine. */
export function useCozySfx() {
  const { playSfx } = useWorldContext();
  return useMemo(() => ({
    playSwitchClick: (on = true) => playSfx(on ? "switchOn" : "switchOff"),
    playSoftChime: () => playSfx("brass"),
    playWoodTap: () => playSfx("wood"),
    playCoinBeep: () => playSfx("coin"),
    playConsoleClick: () => playSfx("console"),
    playHologram: () => playSfx("hologram"),
    playVaultChime: () => playSfx("vault"),
    playCourtSound: (kind: CourtSound, pitch = 1) => playSfx({ kind, pitch }),
  }), [playSfx]);
}

/**
 * Subscribe to and emit namespaced real-time room events via PartyKit.
 */
export function useRoomEvent<T = unknown>(
  namespace: string,
  event: string,
  handler: (payload: T, meta: { senderId: string; timestamp: number }) => void,
) {
  const { subscribeNamespaceEvent } = useWorldContext();
  const latest = useRef(handler);
  useLayoutEffect(() => { latest.current = handler; }, [handler]);
  useEffect(() => subscribeNamespaceEvent(namespace, event, (payload, meta) => {
    latest.current(payload as T, meta);
  }), [subscribeNamespaceEvent, namespace, event]);
}

export function useEmitRoomEvent(namespace: string) {
  const ctx = useWorldContext();
  return useCallback(
    (event: string, payload: unknown) => {
      ctx.emitNamespaceEvent(namespace, event, payload);
    },
    [ctx, namespace],
  );
}

export { usePersistentState } from "./usePersistentState";
export * from "./generated-exports";

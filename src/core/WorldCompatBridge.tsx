"use client";

import React, { useCallback, useMemo } from "react";
import type {
  Activity,
  Gait,
  PlayerState,
  ProfilePatch,
  ServerMessage,
  Vec3,
  WorldGuest,
} from "../../party/protocol";
import { useProximityVoice, type ProximityVoiceState } from "./voice/useProximityVoice";
import type { StickerId } from "../../party/stickers";
import type {
  Consumable,
  InteractableDefinition,
  PortalDefinition,
  RoomDefinition,
  Seat,
  SpatialChatEntry,
  Station,
} from "@/sdk/types";
import type { Floor } from "./floor";
import type { RoomProp, Target } from "./interactions";
import type { CozySound } from "./soundEffects";
import type { useBrowserNotifications } from "./useBrowserNotifications";
import type { useCatClock } from "./useCafeCat";
import type { useDirectory } from "./useDirectory";
import type { useRoomTransition } from "./useRoomTransition";
import type { useServings } from "./useServings";
import type { useTutorial } from "./useTutorial";
import { useRoomTransport, type EventHandler } from "./transport/RoomTransportContext";
import { useActivities } from "./features/activities/ActivitiesProvider";
import { useChat } from "./features/chat/ChatProvider";
import { useDirectoryStore } from "./features/directory/DirectoryProvider";
import { useFollow } from "./features/follow/FollowProvider";
import { useInteractions } from "./features/interactions/InteractionsProvider";
import { useModeration, type ModerationContextValue } from "./features/moderation/ModerationProvider";
import { useMovement, type AutoWalk } from "./features/movement/MovementProvider";
import { useNotifications } from "./features/notifications/NotificationsProvider";
import { usePresence } from "./features/presence/PresenceProvider";
import { useServingsStore } from "./features/servings/ServingsProvider";
import { useTavernProps } from "./features/tavern-props/TavernPropsProvider";
import { WorldContext } from "./WorldContext";

export interface WorldContextValue {
  tutorial: ReturnType<typeof useTutorial>;
  roomSlug: string;
  activeRoom: RoomDefinition;
  rooms: RoomDefinition[];
  roomInteractables: InteractableDefinition[];
  ideaIntake?: InteractableDefinition;
  worldFeed?: InteractableDefinition;
  disabledSlugs: Set<string>;
  selfId: string;
  selfPlayer: PlayerState;
  players: Record<string, PlayerState>;
  connected: boolean;
  serverNow: () => number;
  catClock: ReturnType<typeof useCatClock>;
  directory: ReturnType<typeof useDirectory>;
  toast?: string;
  recoveringServing: boolean;
  abandonServing: () => void;
  spatialChat: SpatialChatEntry[];
  latestBubbleByPlayer: Record<string, SpatialChatEntry>;
  hearingRadius: number;
  nowTick: number;
  soundMuted: boolean;
  setSoundMuted: (muted: boolean) => void;
  voice: ProximityVoiceState;
  blockedGuests: ModerationContextValue["blockedGuests"];
  blockedIds: ModerationContextValue["blockedIds"];
  blockGuest: ModerationContextValue["blockGuest"];
  unblockGuest: ModerationContextValue["unblockGuest"];
  isBlocked: ModerationContextValue["isBlocked"];
  notifications: ReturnType<typeof useBrowserNotifications>["notifications"];
  playSfx: (sound: CozySound) => void;
  stopEmoteSound: (senderId: string) => void;
  candleTimes: Record<string, number>;
  roomState: Record<string, Record<string, unknown>>;
  activeInteractableSlug: string | null;
  overlaySection?: string;
  overlayStationId?: string;
  panelOnLeft: boolean;
  setActiveInteractableSlug: (slug: string | null, selection?: string | Station) => void;
  activePortalPrompt: PortalDefinition | null;
  setActivePortalPrompt: (portal: PortalDefinition | null) => void;
  nearestInteractable: InteractableDefinition | null;
  switchRoom: (slug: string) => void;
  driveTransition: ReturnType<typeof useRoomTransition>["drive"];
  cancelTransition: (arrivalOnly?: boolean) => void;
  reloadInPlace: () => void;
  floor: Floor;
  localPlayer: React.RefObject<PlayerState>;
  walkInput: React.RefObject<{
    x: number;
    z: number;
    startedAt?: number;
    legs?: { x: number; z: number; until: number }[];
  }>;
  moveLocalPlayer: (position: Vec3, rotationY: number, seatId?: null, coasting?: boolean) => void;
  setGait: (gait: Gait) => void;
  lookAround: (yaw: number, pitch: number) => void;
  targets: Target[];
  registerRoomProp: (prop: RoomProp) => () => void;
  primary: Target | null;
  hint: Target | null;
  interact: (target: Target) => void;
  walkToFloor: (spot: Vec3) => boolean;
  autoWalk: React.RefObject<AutoWalk | null>;
  locateGuest: (guest: WorldGuest) => void;
  followingGuest: WorldGuest | null;
  followGuest: (guest: WorldGuest) => void;
  stopFollowing: () => void;
  followRoom: (slug: string, portal?: PortalDefinition) => boolean;
  selectedGuestId: string | null;
  setSelectedGuestId: (guestId: string | null) => void;
  sit: (seat: Seat) => void;
  stand: () => void;
  standForFollow: () => void;
  setActivity: (activity: Activity | null) => void;
  workspaceFull: boolean;
  slides: ReturnType<typeof useServings>["slides"];
  setWorking: (item: InteractableDefinition, working: boolean) => void;
  consumables: Map<string, Consumable>;
  heldConsumable: Consumable | undefined;
  taste: (item: Consumable) => void;
  tasting: boolean;
  canCollect: boolean;
  canServeClosedBar: boolean;
  collectOrder: () => void;
  introduce: (name: string) => void;
  updateProfile: (patch: ProfilePatch) => void;
  sendChat: (message: string | { stickerId: StickerId }) => void;
  setNamespaceState: (namespace: string, key: string, value: unknown) => void;
  emitNamespaceEvent: (namespace: string, event: string, payload: unknown) => void;
  subscribeNamespaceEvent: (namespace: string, event: string, handler: EventHandler) => () => void;
}

export function WorldCompatBridge({ children }: { children: React.ReactNode }) {
  const transport = useRoomTransport();
  const notifications = useNotifications();
  const moderation = useModeration();
  const directory = useDirectoryStore();
  const presence = usePresence();
  const servings = useServingsStore();
  const tavernProps = useTavernProps();
  const activities = useActivities();
  const chat = useChat();
  const movement = useMovement();
  const follow = useFollow();
  const interactions = useInteractions();

  const subscribeVoiceSignal = useCallback(
    (handler: (from: string, signal: Extract<ServerMessage, { type: "voice_signal" }>["signal"]) => void) =>
      transport.subscribeMessage("voice_signal", (msg) => handler(msg.from, msg.signal)),
    [transport],
  );

  const isPeerBlocked = useCallback(
    (peerId: string) => moderation.isBlockedRef.current(presence.presentRef.current.get(peerId) ?? peerId),
    [moderation.isBlockedRef, presence.presentRef],
  );

  const voice = useProximityVoice({
    roomSlug: transport.activeRoom.slug,
    selfId: presence.selfId,
    selfPlayer: presence.selfPlayer,
    players: presence.players,
    connected: transport.connected,
    globalSoundMuted: notifications.soundMuted,
    blockedIds: moderation.blockedIds,
    isPeerBlocked,
    sendMessage: transport.send,
    subscribeSignal: subscribeVoiceSignal,
  });

  const value = useMemo<WorldContextValue>(
    () => ({
      tutorial: presence.tutorial,
      roomSlug: transport.activeRoom.slug,
      activeRoom: transport.activeRoom,
      rooms: transport.rooms,
      roomInteractables: transport.roomInteractables,
      ideaIntake: interactions.ideaIntake,
      worldFeed: interactions.worldFeed,
      disabledSlugs: transport.disabledSlugs,
      selfId: presence.selfId,
      selfPlayer: presence.selfPlayer,
      players: presence.players,
      connected: transport.connected,
      directory: directory.directory,
      toast: notifications.toast,
      recoveringServing: servings.recoveringServing,
      abandonServing: servings.abandonServing,
      spatialChat: chat.spatialChat,
      latestBubbleByPlayer: chat.latestBubbleByPlayer,
      hearingRadius: chat.hearingRadius,
      nowTick: chat.nowTick,
      serverNow: transport.serverNow,
      catClock: interactions.catClock,
      soundMuted: notifications.soundMuted,
      setSoundMuted: notifications.setSoundMuted,
      voice,
      blockedGuests: moderation.blockedGuests,
      blockedIds: moderation.blockedIds,
      blockGuest: moderation.blockGuest,
      unblockGuest: moderation.unblockGuest,
      isBlocked: moderation.isBlocked,
      notifications: notifications.notifications,
      playSfx: notifications.playSfx,
      stopEmoteSound: notifications.stopEmoteSound,
      roomState: transport.roomState,
      candleTimes: tavernProps.candleTimes,
      activeInteractableSlug: interactions.activeInteractableSlug,
      overlaySection: interactions.overlaySection,
      overlayStationId: interactions.overlayStationId,
      panelOnLeft: interactions.panelOnLeft,
      setActiveInteractableSlug: interactions.setActiveInteractableSlug,
      activePortalPrompt: interactions.activePortalPrompt,
      setActivePortalPrompt: interactions.setActivePortalPrompt,
      nearestInteractable: interactions.nearestInteractable,
      switchRoom: movement.switchRoom,
      driveTransition: movement.driveTransition,
      cancelTransition: movement.cancelTransition,
      reloadInPlace: presence.reloadInPlace,
      floor: presence.floor,
      walkInput: movement.walkInput,
      localPlayer: presence.localPlayer,
      moveLocalPlayer: movement.moveLocalPlayer,
      setGait: movement.setGait,
      lookAround: movement.lookAround,
      targets: interactions.targets,
      registerRoomProp: interactions.registerRoomProp,
      primary: interactions.primary,
      hint: interactions.hint,
      interact: interactions.interact,
      walkToFloor: movement.walkToFloor,
      autoWalk: movement.autoWalk,
      locateGuest: movement.locateGuest,
      followingGuest: follow.followingGuest,
      followGuest: follow.followGuest,
      stopFollowing: follow.stopFollowing,
      followRoom: follow.followRoom,
      selectedGuestId: directory.selectedGuestId,
      setSelectedGuestId: directory.setSelectedGuestId,
      sit: movement.sit,
      stand: movement.stand,
      standForFollow: movement.standForFollow,
      setActivity: activities.setActivity,
      workspaceFull: activities.workspaceFull,
      slides: servings.slides,
      setWorking: presence.setWorking,
      consumables: servings.consumables,
      heldConsumable: servings.heldConsumable,
      taste: presence.taste,
      tasting: presence.tasting,
      canCollect: servings.canCollect,
      canServeClosedBar: servings.canServeClosedBar,
      collectOrder: servings.collectOrder,
      introduce: presence.introduce,
      updateProfile: presence.updateProfile,
      sendChat: chat.sendChat,
      setNamespaceState: transport.setNamespaceState,
      emitNamespaceEvent: transport.emitNamespaceEvent,
      subscribeNamespaceEvent: transport.subscribeNamespaceEvent,
    }),
    [
      transport,
      notifications,
      moderation,
      directory,
      presence,
      servings,
      tavernProps,
      activities,
      chat,
      movement,
      follow,
      interactions,
      voice,
    ],
  );

  // Resolve deep links before mounting the canvas or exposing a spawn.
  if (!transport.room) return null;

  return <WorldContext.Provider value={value}>{children}</WorldContext.Provider>;
}

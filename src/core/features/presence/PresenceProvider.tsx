"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  FRESHEN_COOLDOWN_MS,
  guestName,
  snowballMeltRate,
  snowballRemainingMs,
  wispAgeMs,
  type Activity,
  type Gait,
  type PlayerState,
  type ProfilePatch,
  type Vec3,
} from "../../../../party/protocol";
import {
  COUNTER_CLOSED_CODE,
  COUNTER_CLOSED_MESSAGE,
  sharedCounter,
  type Settings,
} from "../../../../party/servings";
import type { Consumable, InteractableDefinition, RoomDefinition, Seat, Station } from "@/sdk/types";
import { resolveAvatar } from "../../avatars/catalog";
import { resolveOutfit, sanitizeOutfit } from "../../avatars/outfits";
import { buildFloor, doorwayArrival, interactablesFor, type Floor } from "../../floor";
import { reconcileAuthoritativePlayer } from "../../reconcilePlayer";
import { consumeReloadSnapshot, type ReloadSnapshot } from "./reloadSnapshot";
import { useRoomTransport } from "../../transport/RoomTransportContext";
import { useLocalPlayer } from "./useLocalPlayer";
import { useNearbyStink } from "./useNearbyStink";
import { useTutorial } from "../../useTutorial";
import { useModeration } from "../moderation/ModerationProvider";
import { useNotifications } from "../notifications/NotificationsProvider";
import { readGuestProfile, saveVisitorIdentity, writeGuestProfile, type StoredGuestProfile } from "./guestProfile";
import { readLastRoom, readTabLastRoom, writeLastRoom } from "./lastRoom";

export interface ServingBridge {
  pending?: React.RefObject<string | null>;
  onWelcome?: (settings: Settings | undefined, selfId: string) => boolean;
}

export interface PresenceContextValue {
  hideWisps: boolean;
  nearStinkyGuest: boolean;
  setHideWisps: (hide: boolean) => void;
  freshenUp: () => void;
  tutorial: ReturnType<typeof useTutorial>;
  completeRef: React.RefObject<ReturnType<typeof useTutorial>["complete"]>;
  floor: Floor;
  selfId: string;
  selfPlayer: PlayerState;
  others: Record<string, PlayerState>;
  players: Record<string, PlayerState>;
  localPlayer: React.RefObject<PlayerState>;
  presentRef: React.RefObject<Map<string, PlayerState>>;
  roomReady: boolean;
  patchLocal: (patch: Partial<PlayerState>) => void;
  applyProfile: (patch: ProfilePatch) => void;
  moveLocalPlayer: (position: Vec3, rotationY: number, seatId?: null, coasting?: boolean, sprinting?: boolean) => void;
  setGait: (gait: Gait) => void;
  lookAround: (yaw: number, pitch: number) => void;
  sit: (seat: Seat) => void;
  stand: () => void;
  standingPosition: () => Vec3;
  setWorking: (item: InteractableDefinition, working: boolean) => void;
  tasting: boolean;
  taste: (item: Consumable) => void;
  reloadInPlace: () => void;
  introduce: (name: string) => void;
  updateProfile: (patch: ProfilePatch) => void;
  savePreferredActivity: (activity: Activity) => void;
  enterRoom: (
    destination: RoomDefinition,
    snapshot?: ReloadSnapshot | null,
    from?: string,
  ) => ReturnType<typeof doorwayArrival> | null;
  registerServingBridge: (bridge: ServingBridge) => void;
  registerInitialOverlay: (handler: (slug: string, station?: Station) => void) => () => void;
}

const PresenceContext = createContext<PresenceContextValue | null>(null);

export function usePresence(): PresenceContextValue {
  const ctx = useContext(PresenceContext);
  if (!ctx) {
    throw new Error("usePresence must be used inside <PresenceProvider>");
  }
  return ctx;
}

export function PresenceProvider({ children }: { children: React.ReactNode }) {
  const {
    room,
    activeRoom,
    defaultRoom,
    rooms,
    allInteractables,
    roomInteractables,
    disabledSlugs,
    connected,
    serverNow,
    send: sendSocket,
    subscribeMessage,
    subscribeOpen,
    subscribeClose,
    subscribeRoomEnter,
    enterTransportRoom,
    setConnectEnabled,
    registerHooks,
  } = useRoomTransport();
  const { soundMuted, setSoundMuted, soundsRef, notify, notice } = useNotifications();
  const { isBlockedRef } = useModeration();

  const tutorial = useTutorial();
  const { resume, complete } = tutorial;
  const completeRef = useRef(complete);
  useEffect(() => {
    completeRef.current = complete;
  }, [complete]);

  const [others, setOthers] = useState<Record<string, PlayerState>>({});
  const [hideWisps, setHideWisps] = useState(false);
  const presentRef = useRef<Map<string, PlayerState>>(new Map());
  const floor = useMemo(
    () => buildFloor(activeRoom, roomInteractables),
    [activeRoom, roomInteractables],
  );

  const {
    player: selfPlayer,
    current: localPlayer,
    finishedItem,
    patchLocal,
    resetRoom,
    move: moveLocalPlayer,
    reload,
    sit,
    stand,
    standingPosition,
    setWorking,
    taste: takeBite,
    tasting,
    updateProfile: applyProfile,
    join,
    lookAround,
    setGait,
  } = useLocalPlayer(activeRoom.spawnPosition, floor, sendSocket);

  const selfId = selfPlayer.id;
  const nearStinkyGuest = useNearbyStink(selfPlayer.position, others, hideWisps);
  const players = useMemo(
    () => (selfPlayer.name ? { ...others, [selfId]: selfPlayer } : others),
    [others, selfId, selfPlayer],
  );

  const servingBridgeRef = useRef<ServingBridge>({});
  const registerServingBridge = useCallback((bridge: ServingBridge) => {
    servingBridgeRef.current = bridge;
  }, []);

  const initialOverlayRef = useRef<((slug: string, station?: Station) => void) | null>(null);
  const registerInitialOverlay = useCallback((handler: (slug: string, station?: Station) => void) => {
    initialOverlayRef.current = handler;
    return () => {
      if (initialOverlayRef.current === handler) initialOverlayRef.current = null;
    };
  }, []);

  // A room switch detaches the old socket without a close event. Pause
  // progress on either path until the next server supplies its own anchor.
  const pausedWispAge = useRef<number | undefined>(0);
  const currentWispAge = useCallback(() => {
    const { wispsAt } = localPlayer.current;
    return pausedWispAge.current ?? (wispsAt === undefined ? 0 : wispAgeMs(wispsAt, activeRoom.slug, serverNow()));
  }, [activeRoom.slug, localPlayer, serverNow]);

  const pausedSnowball = useRef<
    { snowball: "held" | "aiming"; remainingMs: number; pausedAt: number; rate: number } | undefined
  >(undefined);
  const currentSnowball = useCallback(() => {
    const paused = pausedSnowball.current;
    if (paused) {
      const elapsed = Math.max(0, Date.now() - paused.pausedAt) * paused.rate;
      const remainingMs = Math.max(0, paused.remainingMs - elapsed);
      return remainingMs > 0 ? { snowball: paused.snowball, remainingMs } : undefined;
    }
    const { snowball, snowballMeltsAt } = localPlayer.current;
    if (!snowball || snowballMeltsAt === undefined) return undefined;
    const remainingMs = snowballRemainingMs(snowballMeltsAt, activeRoom.slug, serverNow());
    return remainingMs > 0 ? { snowball: "held" as const, remainingMs } : undefined;
  }, [activeRoom.slug, localPlayer, serverNow]);

  const freshenUp = useCallback(() => {
    if (currentWispAge() < FRESHEN_COOLDOWN_MS) return;
    // Carry a fresh age if we leave before the echo, but only show a
    // successful wash once the room supplies the new anchor.
    if (sendSocket({ type: "freshen_up" })) pausedWispAge.current = 0;
  }, [currentWispAge, sendSocket]);

  // Wait for the server to confirm what travels in the guest's paw.
  const reloadInPlace = useCallback(() => {
    if (!servingBridgeRef.current.pending?.current) {
      reload(activeRoom.slug, currentWispAge(), currentSnowball()?.remainingMs);
    }
  }, [activeRoom.slug, currentSnowball, currentWispAge, reload]);

  const taste = useCallback(
    (item: Consumable) => {
      if (!servingBridgeRef.current.pending?.current) takeBite(item);
    },
    [takeBite],
  );

  const profile = useRef<StoredGuestProfile | null>(null);
  const savePreferredActivity = useCallback(
    (activity: Activity) => {
      // The click, even a repeat, determines save order across tabs. Room replies can arrive later.
      const saved = readGuestProfile(profile.current?.visitorId);
      saved.appearance.preferredActivity = activity;
      writeGuestProfile(saved);
      if (profile.current) profile.current.appearance.preferredActivity = activity;
      patchLocal({ preferredActivity: activity });
    },
    [patchLocal],
  );

  const updateProfile = useCallback(
    (patch: ProfilePatch) => {
      // Room models run during the preview. SDK patches can't introduce a guest.
      if (!localPlayer.current.name) return;
      if (
        patch.order &&
        !localPlayer.current.order &&
        (servingBridgeRef.current.pending?.current || disabledSlugs.has(patch.order.source))
      ) {
        return;
      }
      if (
        connected &&
        patch.order &&
        !localPlayer.current.order &&
        patch.order.source === sharedCounter &&
        Object.keys(patch).length === 1
      ) {
        // Wait for the room to accept new counter orders before showing a local ticket.
        sendSocket({ type: "update_profile", order: patch.order });
        return;
      }
      if (patch.outfit === undefined) return applyProfile(patch);
      // Merge the edited slot with the latest guest preferences before the
      // preview, room and storage receive the complete outfit.
      const player = localPlayer.current;
      const saved = readGuestProfile(profile.current?.visitorId).appearance.outfit;
      const avatar = resolveAvatar(patch.avatarId ?? player.avatarId);
      const base = resolveOutfit(avatar, { ...player.outfit, ...saved });
      applyProfile({ ...patch, outfit: sanitizeOutfit(patch.outfit, base) });
    },
    [applyProfile, connected, disabledSlugs, localPlayer, sendSocket],
  );

  const introduce = useCallback(
    (name: string) => {
      patchLocal({ name: guestName(name) });
      resume(true);
    },
    [patchLocal, resume],
  );

  useEffect(() => {
    registerHooks({
      getSenderPosition: (senderId) => presentRef.current.get(senderId)?.position,
      getLocalPlayerPosition: () => localPlayer.current.position,
      flushWalkingPosition: () => {
        if (localPlayer.current.seatId === undefined) {
          const { position, rotationY, coasting, sprinting } = localPlayer.current;
          sendSocket({ type: "move", position, rotationY, walking: true, coasting, sprinting });
        }
      },
      onOfflineLightSwitch: (on) => {
        soundsRef.current?.play(on ? "switchOn" : "switchOff");
      },
    });
  }, [registerHooks, localPlayer, sendSocket, soundsRef]);

  useLayoutEffect(() => {
    return subscribeRoomEnter(() => {
      presentRef.current.clear();
      setOthers({});
    });
  }, [subscribeRoomEnter]);

  // Apply preferences after local defaults (including the legacy avatar key)
  // and before enterRoom restores any one-shot reload snapshot or joins.
  useEffect(() => {
    const guest = (profile.current ??= readGuestProfile());
    patchLocal({ ...guest.appearance, visitorId: guest.visitorId });
    setSoundMuted(guest.soundMuted ?? false);
    setHideWisps(guest.hideWisps);
  }, [patchLocal, setSoundMuted]);

  const { name, avatarId, outfit, color, hatColor, preferredActivity } = selfPlayer;
  // A resolved room can render as a preview. Only named guests persist or join.
  // Keep the socket keyed on readiness so later renames stay on the same connection.
  const roomReady = room !== null && !!name;
  useEffect(() => {
    setConnectEnabled(!!name);
  }, [name, setConnectEnabled]);

  useEffect(() => {
    const previous = profile.current;
    if (!roomReady || !previous) return;
    // Only replace preferences changed in this tab. Another tab may have
    // saved a different name or character since this one last rendered.
    const saved = readGuestProfile(previous.visitorId);
    const appearance = { name, avatarId, outfit, color, hatColor, preferredActivity };
    const next = { ...appearance };
    for (const key of ["name", "avatarId", "color", "hatColor"] as const) {
      const stored = saved.appearance[key];
      if (stored !== undefined && appearance[key] === previous.appearance[key]) {
        next[key] = stored;
      }
    }
    if (preferredActivity === previous.appearance.preferredActivity) {
      next.preferredActivity = saved.appearance.preferredActivity ?? preferredActivity;
    }
    if (outfit === previous.appearance.outfit) next.outfit = saved.appearance.outfit ?? outfit;
    profile.current = { visitorId: saved.visitorId, visitorToken: saved.visitorToken, appearance, soundMuted, hideWisps };
    writeGuestProfile({
      visitorId: saved.visitorId,
      visitorToken: saved.visitorToken,
      appearance: next,
      hideWisps: hideWisps === previous.hideWisps ? saved.hideWisps : hideWisps,
      soundMuted:
        soundMuted === previous.soundMuted ? saved.soundMuted ?? soundMuted : soundMuted,
    });
  }, [roomReady, name, avatarId, outfit, color, hatColor, preferredActivity, soundMuted, hideWisps]);

  const restoredTabRoom = useRef<RoomDefinition | null>(null);
  useEffect(() => {
    if (!roomReady || !room) return;
    writeLastRoom(room.slug, { shared: restoredTabRoom.current !== room });
  }, [roomReady, room]);

  // Commit the destination and its occupants together, even offline. Nothing
  // from the departing socket can repopulate this room before its welcome.
  const enterRoom = useCallback(
    (destination: RoomDefinition, snapshot?: ReloadSnapshot | null, from?: string) => {
      pausedWispAge.current = snapshot?.wispAgeMs ?? currentWispAge();
      if (snapshot?.snowballRemainingMs) {
        pausedSnowball.current = {
          snowball: "held",
          remainingMs: snapshot.snowballRemainingMs,
          pausedAt: snapshot.savedAt,
          rate: snowballMeltRate(snapshot.roomSlug),
        };
      } else {
        const carried = currentSnowball();
        pausedSnowball.current = carried
          ? { ...carried, pausedAt: Date.now(), rate: snowballMeltRate(destination.slug) }
          : undefined;
      }
      restoredTabRoom.current = null;
      enterTransportRoom(destination);
      const layout = buildFloor(
        destination,
        interactablesFor(allInteractables, destination, disabledSlugs),
      );
      const arrival = from ? doorwayArrival(destination, from, layout) : null;
      resetRoom(
        destination.spawnPosition,
        arrival,
        snapshot?.roomSlug === destination.slug ? { snapshot, floor: layout } : undefined,
      );
      return arrival;
    },
    [allInteractables, currentSnowball, currentWispAge, disabledSlugs, enterTransportRoom, resetRoom],
  );

  const initialSnapshot = useRef<ReloadSnapshot | null>(null);
  useEffect(() => {
    if (room) {
      initialSnapshot.current = null;
      if (!rooms.includes(room) && room !== defaultRoom) enterRoom(defaultRoom);
      return;
    }
    // Strict Mode may repeat this effect. Consume the one-shot snapshot once.
    const snapshot = (initialSnapshot.current ??= consumeReloadSnapshot());
    const params = new URLSearchParams(window.location.search);
    const target = allInteractables.find(
      (item) => item.slug === (params.get("open") ?? params.get("interactable")),
    );
    const explicitSlug = target?.roomSlug ?? params.get("room") ?? snapshot?.roomSlug;
    const tabRoom = explicitSlug ? null : readTabLastRoom();
    const slug = explicitSlug ?? tabRoom ?? readLastRoom();
    const destination = rooms.find((candidate) => candidate.slug === slug) ?? defaultRoom;
    enterRoom(destination, snapshot);
    if (tabRoom && tabRoom === destination.slug) {
      restoredTabRoom.current = destination;
    }
    if (snapshot && profile.current) {
      // A restored appearance belongs to this tab. Treat it as the starting
      // point for edits so it cannot replace newer settings from another tab.
      const { name, avatarId, outfit, color, hatColor, preferredActivity } = localPlayer.current;
      profile.current.appearance = { ...profile.current.appearance, name, avatarId, outfit, color, hatColor, preferredActivity };
    }
    const queryName = guestName(params.get("name"));
    if (localPlayer.current.name || queryName) resume(!localPlayer.current.name);
    if (queryName && !localPlayer.current.name) patchLocal({ name: queryName });
    if (target?.Overlay && target.roomSlug === destination.slug && !disabledSlugs.has(target.slug)) {
      const station = target.stations?.find((candidate) => candidate.id === params.get("station"));
      initialOverlayRef.current?.(target.slug, station);
    }
  }, [
    room,
    rooms,
    allInteractables,
    defaultRoom,
    disabledSlugs,
    enterRoom,
    localPlayer,
    patchLocal,
    resume,
  ]);

  // Keep the socket open across kill-switch refreshes.
  const disabledAtJoin = useRef(disabledSlugs);
  disabledAtJoin.current = disabledSlugs;

  useEffect(() => {
    if (!roomReady) return;
    // A name link is a one-time introduction. Don't undo a later rename on reload.
    const url = new URL(window.location.href);
    if (url.searchParams.has("name")) {
      url.searchParams.delete("name");
      window.history.replaceState(window.history.state, "", url);
    }
  }, [roomReady]);

  useEffect(() => {
    if (!roomReady || !room) return;
    let welcomed = false;
    let confirmedDirectId: string | undefined;

    const unsubOpen = subscribeOpen(() => {
      // A local ticket may never have reached the room. For closed counters
      // only the room snapshot can restore it, before any queue advancement.
      const ticket = localPlayer.current.order;
      if (ticket && disabledAtJoin.current.has(ticket.source)) patchLocal({ order: null });
      join(pausedWispAge.current ?? 0, currentSnowball());
    });

    const unsubClose = subscribeClose((wasWelcomed) => {
      if (!wasWelcomed) return;
      welcomed = false;
      pausedWispAge.current = currentWispAge();
      const carried = currentSnowball();
      pausedSnowball.current = carried
        ? { ...carried, pausedAt: Date.now(), rate: snowballMeltRate(room.slug) }
        : undefined;
      patchLocal({ wispsAt: undefined, snowballMeltsAt: undefined });
      if (localPlayer.current.order?.phase === "ready") patchLocal({ order: null });
      presentRef.current.clear();
      setOthers({});
    });

    const unsubWelcome = subscribeMessage("welcome", (msg) => {
      confirmedDirectId = undefined;
      finishedItem.current = null;
      const restoredHandoff = servingBridgeRef.current.onWelcome?.(msg.settings, msg.selfId) ?? false;
      const guests = { ...msg.players };
      const selfSnapshot = guests[msg.selfId];
      if (selfSnapshot?.wispsAt !== undefined) pausedWispAge.current = undefined;
      if (selfSnapshot?.snowballMeltsAt !== undefined) pausedSnowball.current = undefined;
      delete guests[msg.selfId];
      const reconciled = selfSnapshot
        ? reconcileAuthoritativePlayer(localPlayer.current, selfSnapshot, {
            snapshot: true,
            preserveHeldItem: restoredHandoff,
          })
        : null;
      const heldItem =
        reconciled && "heldItem" in reconciled ? reconciled.heldItem : localPlayer.current.heldItem;
      const { seatId, activity } = localPlayer.current;
      const restoreActivity = !!seatId && !!activity && !heldItem;
      patchLocal({
        ...(reconciled ?? {}),
        id: msg.selfId,
        snowball: selfSnapshot?.snowball,
        snowballMeltsAt: selfSnapshot?.snowballMeltsAt,
        joinedAt: selfSnapshot?.joinedAt ?? Date.now(),
        wispsAt: selfSnapshot?.wispsAt,
        ...(restoreActivity ? {} : { activity: null }),
      });
      setOthers(guests);
      presentRef.current = new Map(Object.entries(guests));
      welcomed = true;
    });

    const unsubLook = subscribeMessage("look", (msg) => {
      const player = presentRef.current.get(msg.id);
      if (!player) return;
      const next = { ...player, headYaw: msg.headYaw, headPitch: msg.headPitch };
      presentRef.current.set(msg.id, next);
      setOthers((prev) => ({ ...prev, [msg.id]: next }));
    });

    const handlePlayerMessage = (
      msg: { type: "player_joined"; player: PlayerState } | { type: "player_updated"; player: PlayerState },
    ) => {
      const local = localPlayer.current;
      if (msg.player.id === local.id) {
        if (
          msg.type === "player_joined" ||
          msg.player.snowball === undefined ||
          msg.player.snowballMeltsAt !== undefined
        ) {
          pausedSnowball.current = undefined;
        }
        const { wispsAt } = msg.player;
        if (wispsAt !== undefined && (local.wispsAt === undefined || wispsAt > local.wispsAt)) {
          pausedWispAge.current = undefined;
          patchLocal({ wispsAt });
          if (msg.type === "player_updated") notice("Fresh as a daisy!");
        }
        // Reconcile server-owned order and held item without rewinding
        // predicted motion, seat transitions or in-flight bites.
        const ticket = msg.player.order;
        if (
          msg.type === "player_updated" &&
          ticket?.direct &&
          ticket.phase === "preparing" &&
          ticket.id === confirmedDirectId
        ) {
          return;
        }
        if (local.order?.direct && !ticket && msg.player.heldItem === local.order.item) {
          confirmedDirectId = local.order.id;
        }
        // Ordered self echoes can predate the final sip. An empty hand acknowledges
        // the clear; an explicit pickup (even the same recipe) starts a new serving.
        if (msg.type === "player_joined" || !msg.player.heldItem) finishedItem.current = null;
        const patch =
          reconcileAuthoritativePlayer(local, msg.player, {
            preserveHeldItem: !!finishedItem.current && msg.player.heldItem === finishedItem.current,
            snapshot: msg.type === "player_joined",
          }) ?? {};
        if (
          local.seatId &&
          msg.player.seatId === local.seatId &&
          msg.player.activity !== local.activity &&
          patch.activity === undefined
        ) {
          patch.activity = msg.player.activity;
        }
        if (msg.type === "player_updated" && patch.snowball === "held") soundsRef.current?.play("brass");
        if (Object.keys(patch).length > 0) patchLocal(patch);
      } else {
        if (
          welcomed &&
          msg.type === "player_joined" &&
          !presentRef.current.has(msg.player.id) &&
          !isBlockedRef.current(msg.player)
        ) {
          soundsRef.current?.play("arrival");
          notify("room", `${msg.player.name} arrived in ${room.title}`);
        }
        presentRef.current.set(msg.player.id, msg.player);
        setOthers((prev) => ({ ...prev, [msg.player.id]: msg.player }));
      }
    };

    const unsubJoined = subscribeMessage("player_joined", handlePlayerMessage);
    const unsubUpdated = subscribeMessage("player_updated", handlePlayerMessage);

    const unsubIdentity = subscribeMessage("visitor_identity", (msg) => {
      saveVisitorIdentity(msg.visitorId, msg.visitorToken);
      if (profile.current) {
        profile.current = { ...profile.current, visitorId: msg.visitorId, visitorToken: msg.visitorToken };
      }
      if (localPlayer.current.visitorId !== msg.visitorId) patchLocal({ visitorId: msg.visitorId });
    });

    const unsubError = subscribeMessage("error", (msg) => {
      if (msg.code === "SEAT_TAKEN" && msg.seatId === localPlayer.current.seatId) stand();
      if (msg.code === COUNTER_CLOSED_CODE) {
        if (localPlayer.current.order?.source === sharedCounter) {
          patchLocal({ order: null });
        }
        notice(msg.message || COUNTER_CLOSED_MESSAGE);
      }
    });

    const unsubLeft = subscribeMessage("player_left", (msg) => {
      presentRef.current.delete(msg.id);
      setOthers((prev) => {
        const next = { ...prev };
        delete next[msg.id];
        return next;
      });
    });

    const unsubNsState = subscribeMessage("ns_state_updated", (msg) => {
      if (
        msg.namespace === room.slug &&
        msg.key === "overheadLightsOn" &&
        msg.senderId === localPlayer.current.id
      ) {
        soundsRef.current?.play(msg.value ? "switchOn" : "switchOff");
      }
    });

    const unsubVoiceState = subscribeMessage("voice_state", (msg) => {
      if (msg.id === localPlayer.current.id) {
        patchLocal({ voiceEnabled: msg.enabled, voiceSpeaking: msg.speaking });
      } else {
        const cached = presentRef.current.get(msg.id);
        if (cached) {
          presentRef.current.set(msg.id, {
            ...cached,
            voiceEnabled: msg.enabled,
            voiceSpeaking: msg.speaking,
          });
        }
        setOthers((prev) => {
          const peer = prev[msg.id];
          if (!peer) return prev;
          return {
            ...prev,
            [msg.id]: { ...peer, voiceEnabled: msg.enabled, voiceSpeaking: msg.speaking },
          };
        });
      }
    });

    return () => {
      unsubOpen();
      unsubClose();
      unsubWelcome();
      unsubLook();
      unsubJoined();
      unsubUpdated();
      unsubError();
      unsubIdentity();
      unsubLeft();
      unsubNsState();
      unsubVoiceState();
    };
  }, [
    roomReady,
    room,
    subscribeOpen,
    subscribeClose,
    subscribeMessage,
    join,
    currentSnowball,
    currentWispAge,
    localPlayer,
    finishedItem,
    patchLocal,
    stand,
    soundsRef,
    notify,
    notice,
    isBlockedRef,
  ]);

  const value = useMemo<PresenceContextValue>(
    () => ({
      hideWisps,
      nearStinkyGuest,
      setHideWisps,
      freshenUp,
      tutorial,
      completeRef,
      floor,
      selfId,
      selfPlayer,
      others,
      players,
      localPlayer,
      presentRef,
      roomReady,
      patchLocal,
      applyProfile,
      moveLocalPlayer,
      setGait,
      lookAround,
      sit,
      stand,
      standingPosition,
      setWorking,
      tasting,
      taste,
      reloadInPlace,
      introduce,
      updateProfile,
      savePreferredActivity,
      enterRoom,
      registerServingBridge,
      registerInitialOverlay,
    }),
    [
      hideWisps,
      nearStinkyGuest,
      freshenUp,
      tutorial,
      floor,
      selfId,
      selfPlayer,
      others,
      players,
      localPlayer,
      roomReady,
      patchLocal,
      applyProfile,
      moveLocalPlayer,
      setGait,
      lookAround,
      sit,
      stand,
      standingPosition,
      setWorking,
      tasting,
      taste,
      reloadInPlace,
      introduce,
      updateProfile,
      savePreferredActivity,
      enterRoom,
      registerServingBridge,
      registerInitialOverlay,
    ],
  );

  return (
    <PresenceContext.Provider value={value}>
      {children}
    </PresenceContext.Provider>
  );
}

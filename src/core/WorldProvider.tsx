"use client";

import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { WorldContext } from "./WorldContext";
export { useWorldContext } from "./WorldContext";
import PartySocket from "partysocket";
import { prepareActivity, sharedCounter } from "../../party/servings";
import { isStickerId, stickerLabels, type StickerId } from "../../party/stickers";
import { guestName, HEARTBEAT_INTERVAL_MS, SOCKET_BACKOFF, isActivity, PROP_COOLDOWN_MS, ROOM_JOIN_TIMEOUT_MS, ROOM_SWITCH_CODE } from "../../party/protocol";
import { fireLevel, initialHearth, LANDING_MS, stoke } from "../../party/hearth";
import type { BeachMatch } from "../../party/volleyball";
import { HearthContext } from "@/sdk/style";
import type {
  Activity,
  ClientMessage,
  Gait,
  PlayerState,
  ProfilePatch,
  ServerMessage,
  SpatialChatMessage,
  Vec3,
  WorldGuest,
  WorldTicket,
} from "../../party/protocol";
import type {
  Consumable,
  InteractableDefinition,
  PortalDefinition,
  RoomDefinition,
  Seat,
  SpatialChatEntry,
  Station,
} from "@/sdk/types";
import { INTERACTABLE_LOADERS, ROOM_LOADERS, type ContentLoader } from "../generated-content-loaders";
import { buildFloor, doorwayArrival, floorRoute, interactablesFor, seatRoute, stationRoute, type Floor } from "./floor";
import { interactionTargets, portalAccess, type RoomProp, type Target } from "./interactions";
import { consumeReloadSnapshot, type ReloadSnapshot } from "./reloadSnapshot";
import { guestDistance, useTavernAudio } from "./useTavernAudio";
import type { CozySound } from "./soundEffects";
import { EMOTE_EVENT, EMOTE_NAMESPACE } from "../../party/protocol";
import { isAvatarId, resolveAvatar } from "./avatars/catalog";
import { resolveOutfit, sanitizeOutfit } from "./avatars/outfits";
import { changeCandles, initialCandles, type CandleState, type CandleAction } from "../../party/candles";
import { useServings } from "./useServings";
import { useLocalPlayer } from "./useLocalPlayer";
import { useTutorial } from "./useTutorial";
import { reconcileAuthoritativePlayer } from "./reconcilePlayer";
import { usePings } from "./usePings";
import { useBrowserNotifications } from "./useBrowserNotifications";
import { useDirectory } from "./useDirectory";
import { useRoomTransition, type Passage } from "./useRoomTransition";

const HEARING_RADIUS = 12;
const FULL_CLARITY_RADIUS = 5;
const AUDIBILITY_THRESHOLD = 0.05;
const PARTY_NAME = "cozy-room-server";

type AutoWalk = { startedAt: number } & (
  | { targetId: string; route: Vec3[]; floor: Floor }
  | { destination: Vec3; route: Vec3[]; floor: Floor }
  | { playerId: string; roomSlug: string; route?: Vec3[]; floor?: Floor; expires: number; replanAt: number });

const PROFILE_KEY = "cozy-cafe:guest-profile:v1";

function newVisitorId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  // randomUUID requires a secure context. LAN phone previews can use HTTP.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

function readGuestProfile(fallbackId?: string) {
  let stored: Record<string, unknown> = {};
  try {
    const data = JSON.parse(localStorage.getItem(PROFILE_KEY) ?? "null");
    if (data && typeof data === "object") stored = data;
  } catch {
    // Keep playing with an in-memory profile when storage is blocked or corrupt.
  }
  const { visitorId, name, avatarId, color, hatColor, soundMuted } = stored;
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  const hex = /^#[0-9a-f]{6}$/i;
  const appearance: Partial<PlayerState> = { outfit: sanitizeOutfit(stored.outfit) };
  const savedName = guestName(name);
  if (savedName) appearance.name = savedName;
  if (isActivity(stored.preferredActivity)) appearance.preferredActivity = stored.preferredActivity;
  if (isAvatarId(avatarId)) appearance.avatarId = avatarId;
  if (typeof color === "string" && hex.test(color)) appearance.color = color;
  if (typeof hatColor === "string" && hex.test(hatColor)) appearance.hatColor = hatColor;
  return {
    visitorId: typeof visitorId === "string" && uuid.test(visitorId) ? visitorId : fallbackId ?? newVisitorId(),
    soundMuted: typeof soundMuted === "boolean" ? soundMuted : undefined,
    appearance,
  };
}

function writeGuestProfile({ visitorId, appearance, soundMuted }: ReturnType<typeof readGuestProfile>) {
  try {
    localStorage.setItem(PROFILE_KEY, JSON.stringify({ visitorId, ...appearance, soundMuted }));
  } catch {
    // Storage is optional. Keep the current preferences for this visit.
  }
}

function chatClarity(distance: number) {
  const fade = (distance - FULL_CLARITY_RADIUS) / (HEARING_RADIUS - FULL_CLARITY_RADIUS);
  return Math.max(0, Math.min(1, 1 - fade));
}

function distance3D(a: Vec3, b: Vec3): number {
  const dx = a[0] - b[0];
  const dy = a[1] - b[1];
  const dz = a[2] - b[2];
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

type EventHandler = (
  payload: unknown,
  meta: { senderId: string; timestamp: number; position?: Vec3 },
) => void;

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
  emitNamespaceEvent: (
    namespace: string,
    event: string,
    payload: unknown,
  ) => void;
  subscribeNamespaceEvent: (
    namespace: string,
    event: string,
    handler: EventHandler,
  ) => () => void;
}

function getPartyHost(): string {
  if (process.env.NEXT_PUBLIC_PARTYKIT_HOST) {
    return process.env.NEXT_PUBLIC_PARTYKIT_HOST;
  }
  if (typeof window !== "undefined") {
    return `${window.location.hostname}:1999`;
  }
  return "127.0.0.1:1999";
}

interface WorldContent {
  disabledSlugs: Set<string>;
  serverDate: React.RefObject<((utc: number) => void) | null>;
  allRooms: RoomDefinition[];
  allInteractables: InteractableDefinition[];
}

const KILL_SWITCH_RETRY_MS = [2_000, 5_000, 15_000];
const KILL_SWITCH_TIMEOUT_MS = 10_000;

function sameSlugs(a: Set<string>, b: Set<string>) {
  return a.size === b.size && [...a].every(slug => b.has(slug));
}

// Community modules are only fetched and run once the kill switch has
// answered successfully, and never for a disabled slug. Until then, or if
// the first answer fails, the world stays closed and keeps retrying.
export function WorldProvider({ children, fireplace }: { children: React.ReactNode; fireplace: boolean }) {
  const [disabledSlugs, setDisabledSlugs] = useState<Set<string> | null>(null);
  const [unreachable, setUnreachable] = useState(false);
  const [loadedRooms, setLoadedRooms] = useState<Map<string, RoomDefinition>>(new Map());
  const [loadedInteractables, setLoadedInteractables] = useState<Map<string, InteractableDefinition>>(new Map());
  const [loading, setLoading] = useState(true);
  const requested = useRef(new Map<string, Promise<void>>());
  const serverDate = useRef<((utc: number) => void) | null>(null);

  useEffect(() => {
    let inFlight: AbortController | undefined;
    let retry: number | undefined;
    let attempts = 0;
    let known = false;
    let stopped = false;
    async function refresh() {
      if (known && document.visibilityState !== "visible") return;
      window.clearTimeout(retry);
      inFlight?.abort();
      const controller = inFlight = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), KILL_SWITCH_TIMEOUT_MS);
      try {
        const response = await fetch("/api/kill-switch", { cache: "no-store", signal: controller.signal });
        // A partial (503) list only adds to a list that already succeeded.
        const usable = response.ok || (known && response.status === 503);
        const data = usable ? await response.json() : null;
        if (controller.signal.aborted) throw new Error("Kill switch timed out");
        if (!Array.isArray(data?.disabled) || !data.disabled.every((slug: unknown) => typeof slug === "string")) {
          throw new Error("Kill switch unavailable");
        }
        serverDate.current?.(Date.parse(response.headers.get("Date") ?? ""));
        const disabled = new Set<string>(data.disabled);
        known = true;
        attempts = 0;
        setUnreachable(false);
        setDisabledSlugs(previous => {
          if (!previous) return disabled;
          if (data.partial) return new Set([...previous, ...disabled]);
          return sameSlugs(previous, disabled) ? previous : disabled;
        });
      } catch {
        if (stopped || inFlight !== controller || known) return;
        // Fail closed: keep community content unloaded until an answer arrives.
        setUnreachable(true);
        retry = window.setTimeout(refresh, KILL_SWITCH_RETRY_MS[Math.min(attempts++, KILL_SWITCH_RETRY_MS.length - 1)]);
      } finally {
        window.clearTimeout(timeout);
      }
    }
    void refresh();
    // Refresh on return to the tab and within one minute while visible.
    const timer = window.setInterval(() => known && refresh(), 60_000);
    const onVisible = () => known && refresh();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      window.clearTimeout(retry);
      document.removeEventListener("visibilitychange", onVisible);
      inFlight?.abort();
    };
  }, []);

  useEffect(() => {
    if (!disabledSlugs) return;
    let active = true;
    function load<T extends { slug: string }>(
      kind: string,
      loaders: Record<string, ContentLoader<T>>,
      store: React.Dispatch<React.SetStateAction<Map<string, T>>>,
    ) {
      return Object.entries(loaders).map(([slug, loader]) => {
        const key = `${kind}/${slug}`;
        if (disabledSlugs!.has(slug)) return;
        let pending = requested.current.get(key);
        if (!pending) {
          pending = loader().then(
            module => store(previous => new Map(previous).set(slug, module.default)),
            error => {
              requested.current.delete(key);
              console.error(`[content] Failed to load ${key}`, error);
            },
          );
          requested.current.set(key, pending);
        }
        return pending;
      });
    }
    void Promise.all([
      ...load("rooms", ROOM_LOADERS, setLoadedRooms),
      ...load("interactables", INTERACTABLE_LOADERS, setLoadedInteractables),
    ]).then(() => {
      if (active) setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [disabledSlugs]);

  const allRooms = useMemo(
    () => Object.keys(ROOM_LOADERS).flatMap(slug => loadedRooms.get(slug) ?? []),
    [loadedRooms],
  );
  const allInteractables = useMemo(
    () => Object.keys(INTERACTABLE_LOADERS).flatMap(slug => loadedInteractables.get(slug) ?? []),
    [loadedInteractables],
  );

  const open = disabledSlugs && !loading && allRooms.some(r => !disabledSlugs.has(r.slug));
  if (!open) {
    const message = unreachable
      ? "The cafe is checking which corners are open. Trying again shortly…"
      : disabledSlugs && !loading
        ? "The cafe is closed for a moment. Please check back soon."
        : "Warming up the cafe…";
    return (
      <main className="grid h-dvh w-screen place-items-center bg-stone-950 px-6 text-center text-amber-100/80">
        <p role="status" data-testid="world-gate">{message}</p>
      </main>
    );
  }
  return (
    <WorldSession
      fireplace={fireplace}
      disabledSlugs={disabledSlugs}
      serverDate={serverDate}
      allRooms={allRooms}
      allInteractables={allInteractables}
    >
      {children}
    </WorldSession>
  );
}

function WorldSession({ children, fireplace, disabledSlugs, serverDate, allRooms, allInteractables }: WorldContent & {
  children: React.ReactNode;
  fireplace: boolean;
}) {
  const rooms = useMemo(
    () => allRooms.filter((r) => !disabledSlugs.has(r.slug)),
    [allRooms, disabledSlugs],
  );

  const defaultRoom = useMemo(
    () => rooms.find((r) => r.slug === "tavern") ?? rooms[0],
    [rooms],
  );
  const [room, setRoom] = useState<RoomDefinition | null>(null);
  const tutorial = useTutorial();
  const { resume, complete } = tutorial;
  const completeRef = useRef(complete);
  useEffect(() => { completeRef.current = complete; }, [complete]);
  const activeRoom = room ?? defaultRoom;
  const roomInteractables = useMemo(
    () => interactablesFor(allInteractables, activeRoom, disabledSlugs),
    [allInteractables, activeRoom, disabledSlugs],
  );

  const [connected, setConnected] = useState(false);
  // Intentional room changes detach the old socket before close, keeping
  // the world session alive until the new room announces its player ID.
  const [worldTicket, setWorldTicket] = useState<WorldTicket | null>(null);
  const [others, setOthers] = useState<Record<string, PlayerState>>({});
  const floor = useMemo(() => buildFloor(activeRoom, roomInteractables), [activeRoom, roomInteractables]);
  const consumables = useMemo(() => {
    const items = new Map<string, Consumable>();
    // Treats can travel through a portal with their owner.
    for (const source of allInteractables) {
      if (disabledSlugs.has(source.slug)) continue;
      for (const item of source.consumables ?? []) items.set(item.name, item);
    }
    return items;
  }, [allInteractables, disabledSlugs]);
  const walkInput = useRef({ x: 0, z: 0 });

  const [rawChat, setRawChat] = useState<SpatialChatMessage[]>([]);
  const [roomState, setRoomState] = useState<
    Record<string, Record<string, unknown>>
  >({});
  const [candleTimes, setCandleTimes] = useState<Record<string, number>>({});
  const nextOfflineSwitch = useRef(0);
  const [roomProps, setRoomProps] = useState<(RoomProp & { roomSlug: string })[]>([]);
  const registerRoomProp = useCallback((prop: RoomProp) => {
    const entry = { ...prop, roomSlug: activeRoom.slug };
    setRoomProps((prev) => [...prev, entry]);
    return () => setRoomProps((prev) => prev.filter((item) => item !== entry));
  }, [activeRoom.slug]);
  const candles = activeRoom.slug === "tavern"
    ? (roomState.tavern?.candles as CandleState | undefined) ?? initialCandles
    : undefined;
  const [interaction, setInteraction] = useState<string | null>(null);
  // Hide a just-disabled overlay in the same render, before the effect below clears it.
  const activeInteractableSlug = interaction && disabledSlugs.has(interaction) ? null : interaction;
  const [selection, setSelection] = useState<string | Station>();
  const overlaySection = typeof selection === "string" ? selection : selection?.section;
  const overlayStationId = typeof selection === "object" ? selection.id : undefined;
  const setActiveInteractableSlug = useCallback((slug: string | null, selection?: string | Station) => {
    if (slug === "idea-intake") complete("idea");
    if (slug && roomInteractables.some(item => item.slug === slug)) complete("interact");
    setSelection(selection);
    setInteraction(slug);
  }, [complete, roomInteractables]);
  // Idea Drop is a tab-local sheet, not tied to a room. Keep its single
  // submission and receipt mounted when a trip commits.
  const closeRoomOverlay = useCallback(() => {
    setInteraction(slug => slug === "idea-intake" ? slug : null);
  }, []);
  const [activePortalPrompt, setActivePortalPrompt] =
    useState<PortalDefinition | null>(null);

  const socketRef = useRef<PartySocket | null>(null);
  const eventListenersRef = useRef<Map<string, Set<EventHandler>>>(new Map());

  // Anchor UTC to elapsed time so a device clock correction can't jump the sky.
  // Keep the estimate through room changes until the next welcome.
  const serverOrigin = useRef<number | undefined>(undefined);
  const serverNow = useCallback(() => serverOrigin.current === undefined
    ? Date.now()
    : serverOrigin.current + performance.now(), []);
  // A welcome or join echo queued before sleep can arrive after the tab
  // refresh, even when the browser reports a short round trip.
  const syncServerTime = useCallback((utc: number, elapsed = performance.now()) => {
    const origin = utc - elapsed;
    if (Number.isFinite(origin) && (serverOrigin.current === undefined || origin > serverOrigin.current)) {
      serverOrigin.current = origin;
    }
  }, []);

  useEffect(() => {
    setInteraction(slug => slug && disabledSlugs.has(slug) ? null : slug);
  }, [disabledSlugs]);

  // Some browsers pause performance.now() during sleep. Catch up from the
  // kill switch's uncached responses, allowing for whole-second HTTP dates.
  useEffect(() => {
    serverDate.current = utc => {
      if (serverOrigin.current !== undefined && utc > serverNow() + 1000) syncServerTime(utc);
    };
    return () => { serverDate.current = null; };
  }, [serverDate, serverNow, syncServerTime]);

  const sendSocket = useCallback((msg: ClientMessage) => {
    const sock = socketRef.current;
    if (sock && sock.readyState === WebSocket.OPEN) {
      sock.send(JSON.stringify(msg));
    }
  }, []);

  const {
    player: selfPlayer, current: localPlayer, finishedItem, patchLocal, resetRoom, move: moveLocalPlayer,
    reload, sit, stand, standingPosition, setWorking, taste: takeBite, tasting, updateProfile: applyProfile, join, lookAround, setGait,
  } = useLocalPlayer(activeRoom.spawnPosition, floor, sendSocket);
  const selfId = selfPlayer.id;
  const players = useMemo(
    () => selfPlayer.name ? { ...others, [selfId]: selfPlayer } : others,
    [others, selfId, selfPlayer],
  );

  const {
    settings, slides, applySlide, resetSettings, disconnectServings, receiveServing, moveServing, pending,
    recoveringServing, abandonServing,
  } = useServings(localPlayer, patchLocal, applyProfile, sendSocket, activeRoom.servingSpots);
  // Wait for the server to confirm what travels in the guest's paw.
  const reloadInPlace = useCallback(() => {
    if (!pending.current) reload(activeRoom.slug);
  }, [activeRoom.slug, pending, reload]);
  const taste = useCallback((item: Consumable) => {
    if (!pending.current) takeBite(item);
  }, [pending, takeBite]);

  const profile = useRef<ReturnType<typeof readGuestProfile> | null>(null);
  const updateProfile = useCallback((patch: ProfilePatch) => {
    // Room models run during the preview. SDK patches can't introduce a guest.
    if (!localPlayer.current.name) return;
    if (patch.order && !localPlayer.current.order &&
        (pending.current || disabledSlugs.has(patch.order.source))) return;
    if (patch.outfit === undefined) return applyProfile(patch);
    // Merge the edited slot with the latest guest preferences before the
    // preview, room and storage receive the complete outfit.
    const player = localPlayer.current;
    const saved = readGuestProfile(profile.current?.visitorId).appearance.outfit;
    const avatar = resolveAvatar(patch.avatarId ?? player.avatarId);
    const base = resolveOutfit(avatar, { ...player.outfit, ...saved });
    applyProfile({ ...patch, outfit: sanitizeOutfit(patch.outfit, base) });
  }, [applyProfile, disabledSlugs, localPlayer, pending]);

  const [soundMuted, setSoundMuted] = useState(false);
  const [hearth, setHearth] = useState(initialHearth);
  const readFire = useCallback(() => {
    const now = Date.now();
    const age = now - hearth.stokedAt;
    return {
      level: fireLevel(hearth, now),
      flight: Math.min(1, Math.max(0, age / LANDING_MS)),
      sinceLanding: (age - LANDING_MS) / 1000,
    };
  }, [hearth]);
  const subscribeNamespaceEvent = useCallback(
    (namespace: string, event: string, handler: EventHandler) => {
      const key = `${namespace}:${event}`;
      let set = eventListenersRef.current.get(key);
      if (!set) {
        set = new Set();
        eventListenersRef.current.set(key, set);
      }
      set.add(handler);
      return () => {
        set?.delete(handler);
      };
    },
    [],
  );
  const sounds = useTavernAudio({
    roomSlug: room?.slug, seats: floor.seats, fireplace: fireplace ? room?.hearth?.position : undefined,
    counter: roomInteractables.find(item => item.slug === sharedCounter)?.position,
    hearth, soundMuted, selfPlayer, others, tasting, consumables, subscribeNamespaceEvent,
  });
  const playSfx = useCallback((sound: CozySound) => sounds.current?.play(sound), [sounds]);
  const stopEmoteSound = useCallback((senderId: string) => sounds.current?.stopEmote(senderId), [sounds]);

  const slideCoaster = useCallback((slide: Parameters<typeof applySlide>[0], remote = false) => {
    const motion = applySlide(slide);
    if (!motion) return;
    if (remote) sounds.current?.playGuest("slide", guestDistance(localPlayer.current.position, motion.origin));
    else sounds.current?.play("slide");
  }, [applySlide, localPlayer, sounds]);

  const workspaceFull = !!selfPlayer.seatId && !selfPlayer.heldItem &&
    !prepareActivity(settings, selfPlayer, "journal");
  const setActivity = useCallback((activity: Activity | null) => {
    const player = localPlayer.current;
    const seatId = player.seatId;
    if (!seatId || pending.current || candles?.holder === player.id) return;
    const result = prepareActivity(settings, player, activity);
    if (!result) return;
    if (activity) {
      // The click, even a repeat, determines save order across tabs. Room replies can arrive later.
      const saved = readGuestProfile(profile.current?.visitorId);
      saved.appearance.preferredActivity = activity;
      writeGuestProfile(saved);
      if (profile.current) profile.current.appearance.preferredActivity = activity;
      patchLocal({ preferredActivity: activity });
    }
    if (socketRef.current?.readyState === WebSocket.OPEN) {
      sendSocket({ type: "set_activity", activity, seatId });
    } else {
      if (result.slide) slideCoaster({ ...result.slide, settings: result.settings });
      patchLocal({ activity });
    }
  }, [candles, localPlayer, patchLocal, pending, sendSocket, settings, slideCoaster]);

  // Time effects from receipt, independent of server clock and latency.
  // Welcome snapshots restore the wicks silently, without replaying smoke.
  const candleEffect = useCallback((action: CandleAction, sender: string) => {
    const now = performance.now();
    if (action.kind === "light" || action.kind === "blow") {
      setCandleTimes((prev) => ({ ...prev, [action.id]: now, spark: action.kind === "light" ? now : prev.spark }));
    } else {
      setCandleTimes((prev) => ({ ...prev, spark: -Infinity }));
    }
    if (sender === localPlayer.current.id) {
      if (action.kind === "take") patchLocal({ activity: null });
      sounds.current?.play(action.kind === "light" || action.kind === "blow" ? action.kind : "brass");
    }
  }, [localPlayer, patchLocal, sounds]);

  // Apply preferences after local defaults (including the legacy avatar key)
  // and before enterRoom restores any one-shot reload snapshot or joins.
  useEffect(() => {
    const guest = profile.current ??= readGuestProfile();
    patchLocal(guest.appearance);
    setSoundMuted(guest.soundMuted ?? false);
  }, [patchLocal]);

  const { name, avatarId, outfit, color, hatColor, preferredActivity } = selfPlayer;
  const { notify, notifications } = useBrowserNotifications();
  const { ping, notice, toast } = usePings(sounds, notify);
  const directory = useDirectory(getPartyHost(), worldTicket, ping, notice);
  // A resolved room can render as a preview. Only named guests persist or join.
  // Keep the socket keyed on readiness so later renames stay on the same connection.
  const roomReady = room !== null && !!name;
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
    profile.current = { visitorId: saved.visitorId, appearance, soundMuted };
    writeGuestProfile({
      visitorId: saved.visitorId,
      appearance: next,
      soundMuted: soundMuted === previous.soundMuted ? saved.soundMuted ?? soundMuted : soundMuted,
    });
  }, [roomReady, name, avatarId, outfit, color, hatColor, preferredActivity, soundMuted]);

  const autoWalk = useRef<AutoWalk | null>(null);
  const [followingId, setFollowingId] = useState<string | null>(null);
  const followingIdRef = useRef<string | null>(null);
  const followCrossingRef = useRef(false);
  const cancelCrossingRef = useRef<(arrivalOnly?: boolean) => void>(() => {});
  const [selectedGuestId, setSelectedGuestId] = useState<string | null>(null);

  const setDirectoryFollowing = directory.setFollowing;
  const stopFollowing = useCallback(() => {
    if (followCrossingRef.current) {
      followCrossingRef.current = false;
      cancelCrossingRef.current(false);
    }
    if (!followingIdRef.current) return;
    followingIdRef.current = null;
    setFollowingId(null);
    setDirectoryFollowing(null);
  }, [setDirectoryFollowing]);

  const followingGuest: WorldGuest | null = useMemo(() => {
    if (!followingId) return null;
    if (directory.selfId) return directory.guests.find((g) => g.id === followingId) ?? null;
    const peer = players[followingId];
    return peer && room ? { ...peer, roomSlug: room.slug, playerId: peer.id } : null;
  }, [followingId, directory.selfId, directory.guests, players, room]);

  useEffect(() => {
    if (followingId && !followingGuest) {
      if (followCrossingRef.current) {
        followCrossingRef.current = false;
        cancelCrossingRef.current(false);
      }
      followingIdRef.current = null;
      setFollowingId(null);
      setDirectoryFollowing(null);
    }
  }, [followingId, followingGuest, setDirectoryFollowing]);

  const standGuest = useCallback(() => {
    stopFollowing();
    stand();
  }, [stand, stopFollowing]);

  // Commit the destination and its occupants together, even offline. Nothing
  // from the departing socket can repopulate this room before its welcome.
  const enterRoom = useCallback((destination: RoomDefinition, snapshot?: ReloadSnapshot | null, from?: string) => {
    socketRef.current = null;
    const trip = autoWalk.current;
    if (trip && (!("roomSlug" in trip) || trip.roomSlug !== destination.slug)) autoWalk.current = null;
    walkInput.current = { x: 0, z: 0 };
    const layout = buildFloor(destination, interactablesFor(allInteractables, destination, disabledSlugs));
    const arrival = from ? doorwayArrival(destination, from, layout) : null;
    resetRoom(destination.spawnPosition, arrival,
      snapshot?.roomSlug === destination.slug ? { snapshot, floor: layout } : undefined);
    setRoom(destination);
    setOthers({});
    closeRoomOverlay();
    setActivePortalPrompt(null);
    setSelectedGuestId(null);
    setRawChat([]);
    setRoomState({});
    nextOfflineSwitch.current = 0;
    setCandleTimes({});
    resetSettings();
    setConnected(false);
    return arrival;
  }, [allInteractables, disabledSlugs, resetRoom, resetSettings, closeRoomOverlay]);

  const initialSnapshot = useRef<ReloadSnapshot | null>(null);
  useEffect(() => {
    if (room) {
      initialSnapshot.current = null;
      if (!rooms.includes(room) && room !== defaultRoom) enterRoom(defaultRoom);
      return;
    }
    // Strict Mode may repeat this effect. Consume the one-shot snapshot once.
    const snapshot = initialSnapshot.current ??= consumeReloadSnapshot();
    const params = new URLSearchParams(window.location.search);
    const target = allInteractables.find((item) => item.slug === (params.get("open") ?? params.get("interactable")));
    const slug = target?.roomSlug ?? params.get("room") ?? snapshot?.roomSlug;
    const destination = rooms.find((candidate) => candidate.slug === slug) ?? defaultRoom;
    enterRoom(destination, snapshot);
    if (snapshot && profile.current) {
      // A restored appearance belongs to this tab. Treat it as the starting
      // point for edits so it cannot replace newer settings from another tab.
      const { name, avatarId, outfit, color, hatColor, preferredActivity } = localPlayer.current;
      profile.current.appearance = { name, avatarId, outfit, color, hatColor, preferredActivity };
    }
    const queryName = guestName(params.get("name"));
    if (localPlayer.current.name || queryName) resume(!localPlayer.current.name);
    if (queryName && !localPlayer.current.name) patchLocal({ name: queryName });
    if (target?.Overlay && target.roomSlug === destination.slug && !disabledSlugs.has(target.slug)) {
      const station = target.stations?.find(candidate => candidate.id === params.get("station"));
      setActiveInteractableSlug(target.slug, station);
    }
  }, [room, rooms, allInteractables, defaultRoom, disabledSlugs, enterRoom, localPlayer, patchLocal, setActiveInteractableSlug, resume]);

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
    if (!roomReady) return;
    const sock = new PartySocket({
      ...SOCKET_BACKOFF,
      host: getPartyHost(),
      party: PARTY_NAME,
      room: room.slug,
    });
    socketRef.current = sock;
    let welcomed = false;
    let confirmedDirectId: string | undefined;
    let hearthOffset: number | undefined;
    let joinSentAt = 0;
    let joinStarted = 0;
    let present = new Map<string, PlayerState>();
    let recentIds = new Set<string>();

    sock.addEventListener("open", () => {
      if (socketRef.current !== sock) return;
      setConnected(true);
      joinSentAt = Date.now();
      joinStarted = performance.now();
      // A local ticket may never have reached the room. For closed counters
      // only the room snapshot can restore it, before any queue advancement.
      const ticket = localPlayer.current.order;
      if (ticket && disabledAtJoin.current.has(ticket.source)) patchLocal({ order: null });
      join();
    });

    sock.addEventListener("close", () => {
      if (socketRef.current !== sock) return;
      setWorldTicket(null);
      hearthOffset = undefined;
      setConnected(false);
      if (!welcomed) return;
      welcomed = false;
      if (localPlayer.current.order?.phase === "ready") patchLocal({ order: null });
      disconnectServings();
      if (room.slug === "tavern") setRoomState((prev) => {
        const state = prev.tavern?.candles as CandleState | undefined;
        if (!state?.holder) return prev;
        return { ...prev, tavern: { ...prev.tavern, candles: { ...state, holder: null } } };
      });
      setOthers({});
    });

    sock.addEventListener("message", (evt) => {
      if (socketRef.current !== sock) return;
      let msg: ServerMessage;
      try {
        msg = JSON.parse(String(evt.data)) as ServerMessage;
      } catch {
        return;
      }

      switch (msg.type) {
        case "serving_denied":
        case "serving_changed":
          receiveServing(msg);
          if (msg.type === "serving_changed" && msg.guestId) {
            const guest = present.get(msg.guestId);
            if (guest) sounds.current?.playGuest("saucer", guestDistance(localPlayer.current.position, guest.position));
          }
          break;
        case "presence":
          setWorldTicket(msg);
          break;
        case "welcome": {
          confirmedDirectId = undefined;
          finishedItem.current = null;
          const restoredHandoff = resetSettings(msg.settings, msg.selfId);
          const guests = { ...msg.players };
          const selfSnapshot = guests[msg.selfId];
          delete guests[msg.selfId];
          const reconciled = selfSnapshot
            ? reconcileAuthoritativePlayer(localPlayer.current, selfSnapshot, {
                snapshot: true,
                preserveHeldItem: restoredHandoff,
              })
            : null;
          const heldItem = reconciled && "heldItem" in reconciled
            ? reconciled.heldItem
            : localPlayer.current.heldItem;
          const { seatId, activity } = localPlayer.current;
          const restoreActivity = !!seatId && !!activity && !heldItem;
          patchLocal({
            ...(reconciled ?? {}),
            id: msg.selfId,
            joinedAt: selfSnapshot?.joinedAt ?? Date.now(),
            ...(restoreActivity ? {} : { activity: null }),
          });
          setOthers(guests);
          present = new Map(Object.entries(guests));
          recentIds = new Set();
          const history = msg.recentChat.filter(({ id }) => {
            if (recentIds.has(id)) return false;
            recentIds.add(id);
            return true;
          });
          setRawChat(history);
          welcomed = true;
          if (msg.serverTime !== undefined) {
            syncServerTime(msg.serverTime);
            if (msg.hearth) {
              hearthOffset = Date.now() - msg.serverTime;
              setHearth({ ...msg.hearth, stokedAt: msg.hearth.stokedAt + hearthOffset });
            }
          }
          setCandleTimes({});
          setRoomState(msg.roomState);
          break;
        }
        case "hearth_stoked": {
          if (!welcomed || hearthOffset === undefined) break;
          const now = Date.now();
          const stokedAt = Math.min(now, msg.hearth.stokedAt + hearthOffset);
          setHearth({ ...msg.hearth, stokedAt });
          if (msg.byYou) completeRef.current("interact");
          sounds.current?.play("stoke", now - stokedAt);
          break;
        }
        case "look": {
          const player = present.get(msg.id);
          if (!player) break;
          const next = { ...player, headYaw: msg.headYaw, headPitch: msg.headPitch };
          present.set(msg.id, next);
          setOthers((prev) => ({ ...prev, [msg.id]: next }));
          break;
        }
        case "player_joined":
        case "player_updated": {
          // The welcome is one-way. Refine its estimate using the midpoint
          // of our join round trip so transit time doesn't shift every log.
          if (msg.type === "player_joined" && welcomed && msg.player.id === localPlayer.current.id) {
            // A delayed echo can be much older than the advancing welcome
            // estimate. Only refine UTC on a sub-second round trip.
            const received = performance.now();
            if (received - joinStarted < 1000) {
              syncServerTime(msg.player.joinedAt, (joinStarted + received) / 2);
            }
            if (hearthOffset !== undefined) {
              const offset = (joinSentAt + Date.now()) / 2 - msg.player.joinedAt;
              const correction = offset - hearthOffset;
              hearthOffset = offset;
              setHearth((prev) => ({ ...prev, stokedAt: prev.stokedAt + correction }));
            }
          }
          const local = localPlayer.current;
          if (msg.type === "player_updated" && msg.slide) slideCoaster(msg.slide, msg.player.id !== local.id);
          if (msg.player.id === local.id) {
            // Reconcile server-owned order and held item without rewinding
            // predicted motion, seat transitions or in-flight bites.
            const ticket = msg.player.order;
            if (msg.type === "player_updated" && ticket?.direct && ticket.phase === "preparing" &&
                ticket.id === confirmedDirectId) break;
            if (local.order?.direct && !ticket && msg.player.heldItem === local.order.item) {
              confirmedDirectId = local.order.id;
            }
            // Ordered self echoes can predate the final sip. An empty hand acknowledges
            // the clear; an explicit pickup (even the same recipe) starts a new serving.
            if (msg.type === "player_joined" || !msg.player.heldItem) finishedItem.current = null;
            const patch = reconcileAuthoritativePlayer(local, msg.player, {
              preserveHeldItem: !!finishedItem.current && msg.player.heldItem === finishedItem.current,
              snapshot: msg.type === "player_joined",
            }) ?? {};
            if (local.seatId && msg.player.seatId === local.seatId &&
                msg.player.activity !== local.activity && patch.activity === undefined) {
              patch.activity = msg.player.activity;
            }
            if (Object.keys(patch).length > 0) patchLocal(patch);
          } else {
            if (welcomed && msg.type === "player_joined" && !present.has(msg.player.id)) {
              sounds.current?.play("arrival");
              notify("room", `${msg.player.name} arrived in ${room.title}`);
            }
            present.set(msg.player.id, msg.player);
            setOthers((prev) => ({ ...prev, [msg.player.id]: msg.player }));
          }
          break;
        }
        case "error": {
          if (msg.code === "SEAT_TAKEN" && msg.seatId === localPlayer.current.seatId) stand();
          break;
        }
        case "player_left": {
          present.delete(msg.id);
          setOthers((prev) => {
            const next = { ...prev };
            delete next[msg.id];
            return next;
          });
          break;
        }
        case "chat": {
          const message = msg.message;
          if (recentIds.has(message.id)) break;
          recentIds.add(message.id);
          if (recentIds.size > 30) recentIds.delete(recentIds.values().next().value!);
          const listener = localPlayer.current;
          const speaker = present.get(message.senderId)?.position ?? message.position;
          const audible = chatClarity(distance3D(listener.position, speaker)) > AUDIBILITY_THRESHOLD;
          if (message.kind === "action" && message.senderId !== listener.id && !audible) break;
          if (welcomed && message.senderId !== listener.id && message.kind !== "action") {
            if (message.mentionedIds?.includes(listener.id)) ping("mention", message.senderName);
            else if (audible) {
              ping("chat", message.senderName);
              const content = message.stickerId ? stickerLabels[message.stickerId] : message.text;
              const snippet = Array.from(content.replace(/\s+/g, " ").trim());
              const preview = snippet.length > 64 ? snippet.slice(0, 63).join("") + "…" : snippet.join("");
              notify("room", `${message.senderName}: ${preview}`);
            }
          }
          setRawChat((prev) => [...prev.slice(-29), message]);
          break;
        }
        case "ns_state_updated": {
          if (msg.serverTime !== undefined) syncServerTime(msg.serverTime);
          // A timed bear return can carry the previous guest's senderId.
          if (room.slug === "beach" && msg.namespace === "beach" && msg.key === "match") {
            const ball = (msg.value as BeachMatch | null)?.ball;
            if (ball?.hitterId === msg.senderId) {
              eventListenersRef.current.get("beach:bump")?.forEach(fn =>
                fn(ball, { senderId: msg.senderId, timestamp: ball.launchedAt }));
            }
          }
          if (msg.candleAction) candleEffect(msg.candleAction, msg.senderId);
          if (msg.namespace === room.slug && msg.key === "overheadLightsOn" &&
              msg.senderId === localPlayer.current.id) {
            sounds.current?.play(msg.value ? "switchOn" : "switchOff");
          }
          setRoomState((prev) => ({
            ...prev,
            [msg.namespace]: {
              ...(prev[msg.namespace] ?? {}),
              [msg.key]: msg.value,
            },
          }));
          break;
        }
        case "ns_event": {
          // Emotes play locally on input. A late echo could restart a cancelled gesture.
          if (msg.namespace === EMOTE_NAMESPACE && msg.event === EMOTE_EVENT && msg.senderId === localPlayer.current.id) break;
          const key = `${msg.namespace}:${msg.event}`;
          const listeners = eventListenersRef.current.get(key);
          if (listeners) {
            for (const fn of listeners) {
              fn(msg.payload, {
                senderId: msg.senderId,
                timestamp: msg.timestamp,
                position: present.get(msg.senderId)?.position,
              });
            }
          }
          break;
        }
      }
    });

    const sendHeartbeat = () => {
      if (socketRef.current === sock && sock.readyState === WebSocket.OPEN) {
        sock.send(JSON.stringify({ type: "ping" } satisfies ClientMessage));
      }
    };
    const heartbeat = window.setInterval(sendHeartbeat, HEARTBEAT_INTERVAL_MS);
    const onVisibility = () => {
      if (!document.hidden) sendHeartbeat();
    };
    const onPageHide = () => {
      if (socketRef.current === sock) sock.close(1000);
    };
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted && socketRef.current === sock) sock.reconnect();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("pageshow", onPageShow);

    return () => {
      window.clearInterval(heartbeat);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("pageshow", onPageShow);
      const switching = socketRef.current !== sock;
      socketRef.current = null;
      sock.close(switching ? ROOM_SWITCH_CODE : 1000);
    };
  }, [roomReady, room, join, localPlayer, finishedItem, patchLocal, stand, sounds, ping, notify, candleEffect, resetSettings, disconnectServings, receiveServing, slideCoaster, syncServerTime]);

  const sendChat = useCallback(
    (message: string | { stickerId: StickerId }) => {
      const body = typeof message === "string"
        ? { text: message.trim().slice(0, 180) }
        : { stickerId: message.stickerId };
      if (!body.text && !isStickerId(body.stickerId)) return;
      complete("greet");
      if (socketRef.current?.readyState === WebSocket.OPEN) {
        sendSocket({ type: "chat", ...body });
      } else {
        // Offline / solo fallback so spatial chat works locally even without PartyKit
        const localMsg: SpatialChatMessage = {
          id: `local-${Date.now()}`,
          senderId: selfId,
          senderName: selfPlayer.name,
          ...body,
          position: [...selfPlayer.position] as Vec3,
          timestamp: Date.now(),
        };
        setRawChat((prev) => [...prev.slice(-29), localMsg]);
      }
    },
    [selfId, selfPlayer.name, selfPlayer.position, sendSocket, complete],
  );

  const setNamespaceState = useCallback(
    (namespace: string, key: string, value: unknown) => {
      if (activeRoom.slug === "tavern" && namespace === "tavern" && key === "candles") return;
      // Only show a live request once the room accepts it, in server order.
      if (namespace === "arcade-disco" && key === "song" && socketRef.current?.readyState === WebSocket.OPEN) {
        sendSocket({ type: "ns_state_set", namespace, key, value });
        return;
      }
      if (namespace === activeRoom.slug && key === "overheadLightsOn") {
        if (typeof value !== "boolean") return;
        // Follow server order so simultaneous clicks and rate-limited
        // inputs can't leave a guest seeing a different room.
        if (socketRef.current?.readyState === WebSocket.OPEN) {
          sendSocket({ type: "ns_state_set", namespace, key, value });
          return;
        }
        const now = performance.now();
        if (now < nextOfflineSwitch.current) return;
        nextOfflineSwitch.current = now + PROP_COOLDOWN_MS;
        sounds.current?.play(value ? "switchOn" : "switchOff");
      }
      // Optimistic local update
      setRoomState((prev) => ({
        ...prev,
        [namespace]: {
          ...(prev[namespace] ?? {}),
          [key]: value,
        },
      }));
      sendSocket({ type: "ns_state_set", namespace, key, value });
    },
    [activeRoom.slug, sendSocket, sounds],
  );

  const emitNamespaceEvent = useCallback(
    (namespace: string, event: string, payload: unknown) => {
      if (socketRef.current?.readyState === WebSocket.OPEN) {
        const emote = namespace === EMOTE_NAMESPACE && event === EMOTE_EVENT;
        // A walk uses undefined until its final, unthrottled move sends
        // null. Flush any pending step first so observers see it in order.
        if (emote && localPlayer.current.seatId === undefined) {
          const { position, rotationY, coasting } = localPlayer.current;
          sendSocket({ type: "move", position, rotationY, walking: true, coasting });
        }
        sendSocket({ type: "ns_event", namespace, event, payload });
        // Court poses start on input. Their echoes carry the same start time.
        const court = activeRoom.slug === "beach" && namespace === "beach" && (event === "jump" || event === "bump");
        if (!emote && !court) return;
      }
      const listeners = eventListenersRef.current.get(`${namespace}:${event}`);
      if (listeners) {
        for (const fn of listeners) {
          fn(payload, { senderId: selfId, timestamp: Date.now(), position: localPlayer.current.position });
        }
      }
    },
    [selfId, sendSocket, localPlayer, activeRoom.slug],
  );

  const commitPassage = useCallback(
    ({ from, to, throughDoor }: Passage) => {
      if (room !== from || !rooms.includes(to) || pending.current) return false;
      const arrival = enterRoom(to, null, from.slug);
      if (throughDoor && !followCrossingRef.current) complete("door");
      // A reload in place must not follow a stale deep link back to the
      // first room. Preserve unrelated parameters such as the cafe style.
      const url = new URL(window.location.href);
      if (url.searchParams.has("room") || url.searchParams.has("interactable") || url.searchParams.has("open")) {
        url.searchParams.delete("open");
        url.searchParams.delete("station");
        url.searchParams.delete("interactable");
        url.searchParams.set("room", to.slug);
        window.history.replaceState(window.history.state, "", url);
      }
      followCrossingRef.current = false;
      return arrival;
    },
    [rooms, room, enterRoom, pending, complete],
  );

  const { start, drive: driveTransition, cancel, veil, departing } =
    useRoomTransition(activeRoom, localPlayer, floor, commitPassage, moveLocalPlayer);
  cancelCrossingRef.current = cancel;

  const cancelTransition = useCallback((arrivalOnly = false) => {
    const trip = autoWalk.current;
    const cancelAll = !arrivalOnly || !!(trip && "playerId" in trip) || followCrossingRef.current;
    if (cancelAll) followCrossingRef.current = false;
    cancel(!cancelAll);
  }, [cancel]);

  const travelToRoom = useCallback((slug: string, portal?: PortalDefinition, keepFollow = false) => {
    const destination = rooms.find((candidate) => candidate.slug === slug);
    if (!destination || destination === room || departing || pending.current) return false;
    if (!keepFollow) stopFollowing();
    autoWalk.current = null;
    // Menu travel has no approach. Keep the seat until the switch commits
    // so Escape during the fade leaves the guest seated.
    const exit = portal && localPlayer.current.seatId ? standingPosition() : undefined;
    if (!start(destination, exit, portal)) return false;
    followCrossingRef.current = keepFollow;
    if (exit) stand();
    sounds.current?.play("door");
    return true;
  }, [rooms, room, departing, pending, localPlayer, standingPosition, stand, sounds, start, stopFollowing]);

  const switchRoom = useCallback((slug: string, portal?: PortalDefinition) => {
    return travelToRoom(slug, portal, false);
  }, [travelToRoom]);

  const followRoom = useCallback((slug: string, portal?: PortalDefinition) => {
    return travelToRoom(slug, portal, true);
  }, [travelToRoom]);

  const locateGuest = useCallback(({ playerId, roomSlug }: WorldGuest) => {
    if (departing || pending.current) return;
    stopFollowing();
    if (roomSlug !== room?.slug) {
      if (!switchRoom(roomSlug)) return;
    } else {
      cancel(true);
      if (localPlayer.current.seatId) stand();
    }
    closeRoomOverlay();
    setActivePortalPrompt(null);
    setSelectedGuestId(null);
    autoWalk.current = { startedAt: performance.now(), playerId, roomSlug, expires: performance.now() + ROOM_JOIN_TIMEOUT_MS, replanAt: 0 };
  }, [departing, pending, room, switchRoom, cancel, localPlayer, stand, closeRoomOverlay, stopFollowing]);

  const followGuest = useCallback((guest: WorldGuest) => {
    if (guest.id === (directory.selfId ?? selfId)) return;
    autoWalk.current = null;
    closeRoomOverlay();
    setActivePortalPrompt(null);
    setSelectedGuestId(null);
    followingIdRef.current = guest.id;
    setFollowingId(guest.id);
    setDirectoryFollowing(guest.id);
  }, [directory.selfId, selfId, closeRoomOverlay, setDirectoryFollowing]);

  // Annotate chat with 3D spatial distance & clarity
  const spatialChat: SpatialChatEntry[] = useMemo(() => {
    return rawChat
      .map((m) => {
        const senderPos = players[m.senderId]?.position ?? m.position;
        const dist = distance3D(selfPlayer.position, senderPos);
        return { ...m, distance: dist, clarity: m.mentionedIds?.includes(selfId) ? 1 : chatClarity(dist) };
      })
      .filter((m) => m.clarity > AUDIBILITY_THRESHOLD || m.senderId === selfId);
  }, [rawChat, players, selfPlayer.position, selfId]);

  // Latest bubble per player (expires after 8s)
  const [nowTick, setNowTick] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const latestBubbleByPlayer = useMemo(() => {
    const map: Record<string, SpatialChatEntry> = {};
    for (const entry of spatialChat) {
      if (entry.kind !== "action" && nowTick - entry.timestamp < 8000) {
        map[entry.senderId] = entry;
      }
    }
    return map;
  }, [spatialChat, nowTick]);

  const order = selfPlayer.order;
  // A closed counter loses its mesh and ordering UI, but accepted tickets
  // still use the same collection radius and server-side transfer checks.
  const barDisabled = disabledSlugs.has(sharedCounter);
  const closedMenu = barDisabled ? allInteractables.find(item => item.slug === sharedCounter) : undefined;
  // Only use already-loaded recipe metadata for the action. Disabled models stay unmounted.
  const heldConsumable = selfPlayer.heldItem ? consumables.get(selfPlayer.heldItem) ??
    closedMenu?.consumables?.find(recipe => recipe.name === selfPlayer.heldItem) : undefined;
  const closedBar = order?.source === sharedCounter && barDisabled;
  const counter = closedBar && closedMenu?.roomSlug === activeRoom.slug
    ? closedMenu
    : roomInteractables.find(item => item.slug === order?.source);
  const claim = roomState[sharedCounter]?.bartender as { playerId: string } | null | undefined;
  const bartender = claim && players[claim.playerId];
  const staffed = !!bartender && !bartender.away;
  const canServeClosedBar = connected && barDisabled && activeRoom.slug === "tavern" &&
    staffed && bartender.id === selfId;
  useEffect(() => {
    if (!order || !disabledSlugs.has(order.source)) return;
    if (!closedBar) {
      updateProfile({ order: null });
    } else if (connected && order.phase === "queued" && !staffed) {
      // The unmounted counter normally starts the queue when the barista leaves.
      updateProfile({ order: { ...order, phase: "preparing" } });
    }
  }, [closedBar, connected, disabledSlugs, order, staffed, updateProfile]);

  const canCollect = !!(
    counter && (!closedBar || connected) && order?.phase === "ready" && !order.direct && !selfPlayer.heldItem &&
    counter.consumables?.some(recipe => recipe.name === order.item) &&
    distance3D(selfPlayer.position, counter.position) <= (counter.interactionRadius ?? 2.8)
  );
  const collectOrder = useCallback(() => {
    if (!canCollect || !order || localPlayer.current.order !== order) return;
    if (order.source === sharedCounter) {
      moveServing({ type: "take_order", owner: selfId, id: order.id });
    } else {
      // Personal tickets have no shared plate to reserve in the room inventory.
      updateProfile({ heldItem: order.item, order: null });
    }
  }, [canCollect, localPlayer, order, selfId, moveServing, updateProfile]);

  const addFirewood = useCallback(() => {
    if (socketRef.current?.readyState === WebSocket.OPEN) {
      sendSocket({ type: "stoke" });
      return;
    }
    const next = stoke(hearth, Date.now());
    if (next) {
      setHearth(next);
      sounds.current?.play("stoke");
      complete("interact");
    }
  }, [hearth, sendSocket, sounds, complete]);

  // Gaze and other guests' updates don't affect the path to a door.
  const approachFrom = standingPosition();
  const portals = useMemo(() => portalAccess(
    floor, approachFrom, activeRoom.portals ?? [], rooms,
  ), [floor, approachFrom, activeRoom.portals, rooms]);
  const { targets, primary, hint, nearestInteractable } = useMemo(() => interactionTargets(
    selfPlayer, others, floor, portals, roomInteractables, canCollect,
    settings, tasting, candles, fireplace,
    roomProps.filter((prop) => prop.roomSlug === activeRoom.slug),
  ), [selfPlayer, others, floor, portals, activeRoom, roomInteractables, canCollect, settings, tasting, candles, fireplace, roomProps]);

  const interact = useCallback((target: Target) => {
    if (activeInteractableSlug || activePortalPrompt || departing) return;
    stopFollowing();
    cancelTransition(true);
    autoWalk.current = null;
    switch (target.kind) {
      case "prop":
        if (target.onInteract() !== false) complete("interact");
        break;
      case "firewood":
        addFirewood();
        break;
      case "candle":
      case "lighter": {
        const { action } = target;
        if (!action || !candles) return;
        if (socketRef.current?.readyState === WebSocket.OPEN) {
          sendSocket({ type: "candle", action });
        } else {
          // A solo, offline visit uses the same rules until the next welcome.
          const next = changeCandles(candles, selfId, action);
          if (next === candles) return;
          setRoomState((prev) => ({ ...prev, tavern: { ...prev.tavern, candles: next } }));
          candleEffect(action, selfId);
        }
        complete("interact");
        break;
      }
      case "seat":
      case "station": {
        if (target.kind === "seat" && target.occupied) return;
        if (localPlayer.current.seatId) stand();
        const { position } = localPlayer.current;
        const route = target.kind === "seat"
          ? seatRoute(position, target.seat, floor)
          : stationRoute(position, target.spot, floor);
        if (!route) return;
        if (route.length) {
          autoWalk.current = { startedAt: performance.now(), targetId: target.id, route, floor };
        } else if (target.kind === "seat") {
          sit(target.seat);
          complete("interact");
        } else {
          const facing = Math.atan2(target.position[0] - position[0], target.position[2] - position[2]);
          moveLocalPlayer(position, facing, null);
          setActiveInteractableSlug(target.item.slug, target.station);
        }
        break;
      }
      case "portal":
        if (target.built) switchRoom(target.portal.targetRoomSlug, target.portal);
        else setActivePortalPrompt(target.portal);
        break;
      case "object":
        setActiveInteractableSlug(target.item.slug);
        break;
      case "serving":
        if (target.action?.type === "take_order" && target.action.owner === selfId) {
          if (target.action.id === order?.id) collectOrder();
        } else if (target.action) moveServing(target.action);
        break;
    }
  }, [
    activeInteractableSlug, activePortalPrompt, addFirewood, moveServing, floor, localPlayer, setActiveInteractableSlug,
    sit, stand, switchRoom, candles, selfId, sendSocket, candleEffect, moveLocalPlayer,
    departing, cancelTransition, collectOrder, order, stopFollowing, complete,
  ]);

  const walkToFloor = useCallback((spot: Vec3) => {
    if (activeInteractableSlug || activePortalPrompt || departing || localPlayer.current.seatId) return false;
    const route = floorRoute(localPlayer.current.position, spot, floor);
    if (!route?.length) return false;
    stopFollowing();
    cancelTransition(true);
    autoWalk.current = { startedAt: performance.now(), destination: spot, route, floor };
    return true;
  }, [activeInteractableSlug, activePortalPrompt, departing, localPlayer, floor, stopFollowing, cancelTransition]);

  // Resolve deep links before mounting the canvas or exposing a spawn.
  if (!room) return null;

  const value: WorldContextValue = {
    tutorial,
    roomSlug: activeRoom.slug,
    activeRoom,
    rooms,
    roomInteractables,
    ideaIntake: allInteractables.find(item => item.slug === "idea-intake" && !disabledSlugs.has(item.slug)),
    worldFeed: allInteractables.find(item => item.slug === "world-feed" && !disabledSlugs.has(item.slug)),
    disabledSlugs,
    selfId,
    selfPlayer,
    players,
    connected,
    directory,
    toast,
    recoveringServing,
    abandonServing,
    spatialChat,
    latestBubbleByPlayer,
    hearingRadius: HEARING_RADIUS,
    nowTick,
    serverNow,
    soundMuted,
    setSoundMuted,
    notifications,
    playSfx,
    stopEmoteSound,
    roomState,
    candleTimes,
    activeInteractableSlug,
    overlaySection: activeInteractableSlug ? overlaySection : undefined,
    overlayStationId: activeInteractableSlug ? overlayStationId : undefined,
    panelOnLeft: selfPlayer.position[0] > (floor.bounds.minX + floor.bounds.maxX) / 2,
    setActiveInteractableSlug,
    activePortalPrompt,
    setActivePortalPrompt,
    nearestInteractable,
    switchRoom,
    driveTransition,
    cancelTransition,
    reloadInPlace,
    floor,
    walkInput,
    localPlayer,
    moveLocalPlayer,
    setGait,
    lookAround,
    targets,
    registerRoomProp,
    primary,
    hint,
    interact,
    walkToFloor,
    autoWalk,
    locateGuest,
    followingGuest,
    followGuest,
    stopFollowing,
    followRoom,
    selectedGuestId,
    setSelectedGuestId,
    sit,
    stand: standGuest,
    standForFollow: stand,
    setActivity,
    workspaceFull,
    slides,
    setWorking,
    consumables,
    heldConsumable,
    taste,
    tasting,
    canCollect,
    canServeClosedBar,
    collectOrder,
    introduce: name => {
      patchLocal({ name: guestName(name) });
      resume(true);
    },
    updateProfile,
    sendChat,
    setNamespaceState,
    emitNamespaceEvent,
    subscribeNamespaceEvent,
  };

  return (
    <WorldContext.Provider value={value}>
      <HearthContext.Provider value={readFire}>{children}</HearthContext.Provider>
      {veil}
    </WorldContext.Provider>
  );
}

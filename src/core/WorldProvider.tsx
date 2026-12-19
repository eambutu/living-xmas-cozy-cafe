"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import PartySocket from "partysocket";
import type {
  ClientMessage,
  PlayerState,
  ProfilePatch,
  ServerMessage,
  SpatialChatMessage,
  Vec3,
} from "../../party/protocol";
import type {
  Consumable,
  InteractableDefinition,
  PortalDefinition,
  RoomDefinition,
  Seat,
  SpatialChatEntry,
} from "@/sdk/types";
import { ALL_INTERACTABLES, ALL_ROOMS } from "./generated-content";
import { buildFloor, findSeat, type Floor } from "./floor";
import { consumeReloadSnapshot, type ReloadSnapshot } from "./reloadSnapshot";
import { useLocalPlayer } from "./useLocalPlayer";

const HEARING_RADIUS = 12;
const FULL_CLARITY_RADIUS = 5;
const PARTY_NAME = "cozy-room-server";

function distance3D(a: Vec3, b: Vec3): number {
  const dx = a[0] - b[0];
  const dy = a[1] - b[1];
  const dz = a[2] - b[2];
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

type EventHandler = (
  payload: unknown,
  meta: { senderId: string; timestamp: number },
) => void;

export interface WorldContextValue {
  roomSlug: string;
  activeRoom: RoomDefinition;
  rooms: RoomDefinition[];
  roomInteractables: InteractableDefinition[];
  disabledSlugs: Set<string>;
  selfId: string;
  selfPlayer: PlayerState;
  players: Record<string, PlayerState>;
  connected: boolean;
  spatialChat: SpatialChatEntry[];
  latestBubbleByPlayer: Record<string, SpatialChatEntry>;
  hearingRadius: number;
  roomState: Record<string, Record<string, unknown>>;
  activeInteractableSlug: string | null;
  overlaySection?: string;
  panelOnLeft: boolean;
  setActiveInteractableSlug: (slug: string | null, section?: string) => void;
  activePortalPrompt: PortalDefinition | null;
  setActivePortalPrompt: (portal: PortalDefinition | null) => void;
  nearestInteractable: InteractableDefinition | null;
  switchRoom: (slug: string) => void;
  reloadInPlace: () => void;
  floor: Floor;
  localPlayer: React.RefObject<PlayerState>;
  walkInput: React.RefObject<{ x: number; z: number }>;
  moveLocalPlayer: (position: Vec3, rotationY: number, seatId?: null) => void;
  nearestSeat: Seat | null;
  toggleSeat: () => void;
  setWorking: (item: InteractableDefinition, working: boolean) => void;
  consumables: Map<string, Consumable>;
  taste: (item: Consumable) => void;
  tasting: boolean;
  canCollect: boolean;
  collectOrder: () => void;
  updateProfile: (patch: ProfilePatch) => void;
  sendChat: (text: string) => void;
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

const WorldContext = createContext<WorldContextValue | null>(null);

export function useWorldContext(): WorldContextValue {
  const ctx = useContext(WorldContext);
  if (!ctx) {
    throw new Error("useWorldContext must be used inside <WorldProvider>");
  }
  return ctx;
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

function interactablesFor(room: RoomDefinition, disabled: Set<string>) {
  return ALL_INTERACTABLES.filter(
    (item) => item.roomSlug === room.slug && !disabled.has(item.slug),
  );
}

export function WorldProvider({ children }: { children: React.ReactNode }) {
  const [disabledSlugs, setDisabledSlugs] = useState<Set<string>>(new Set());
  const rooms = useMemo(
    () => ALL_ROOMS.filter((r) => !disabledSlugs.has(r.slug)),
    [disabledSlugs],
  );

  const defaultRoom = useMemo(
    () =>
      rooms.find((r) => r.slug === "tavern") ??
      rooms[0] ??
      ALL_ROOMS.find((r) => r.slug === "tavern") ??
      ALL_ROOMS[0],
    [rooms],
  );
  const [room, setRoom] = useState<RoomDefinition | null>(null);
  const activeRoom = room ?? defaultRoom;
  const roomInteractables = useMemo(
    () => interactablesFor(activeRoom, disabledSlugs),
    [activeRoom, disabledSlugs],
  );

  const [connected, setConnected] = useState(false);
  const [others, setOthers] = useState<Record<string, PlayerState>>({});
  const floor = useMemo(() => buildFloor(activeRoom, roomInteractables), [activeRoom, roomInteractables]);
  const consumables = useMemo(() => {
    const items = new Map<string, Consumable>();
    // Treats can travel through a portal with their owner.
    for (const source of ALL_INTERACTABLES) {
      if (disabledSlugs.has(source.slug)) continue;
      for (const item of source.consumables ?? []) items.set(item.name, item);
    }
    return items;
  }, [disabledSlugs]);
  const walkInput = useRef({ x: 0, z: 0 });

  const [rawChat, setRawChat] = useState<SpatialChatMessage[]>([]);
  const [roomState, setRoomState] = useState<
    Record<string, Record<string, unknown>>
  >({});
  const [activeInteractableSlug, setInteraction] = useState<string | null>(null);
  const [overlaySection, setOverlaySection] = useState<string>();
  const setActiveInteractableSlug = useCallback((slug: string | null, section?: string) => {
    setOverlaySection(section);
    setInteraction(slug);
  }, []);
  const [activePortalPrompt, setActivePortalPrompt] =
    useState<PortalDefinition | null>(null);

  const socketRef = useRef<PartySocket | null>(null);
  const eventListenersRef = useRef<Map<string, Set<EventHandler>>>(new Map());

  // Fetch runtime kill-switch once on mount
  useEffect(() => {
    let active = true;
    fetch("/api/kill-switch")
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { disabled?: string[] } | null) => {
        if (active && data?.disabled?.length) {
          const disabled = new Set(data.disabled);
          setDisabledSlugs(disabled);
          setInteraction((slug) => slug && disabled.has(slug) ? null : slug);
        }
      })
      .catch(() => {
        // Ignore if offline
      });
    return () => {
      active = false;
    };
  }, []);

  const sendSocket = useCallback((msg: ClientMessage) => {
    const sock = socketRef.current;
    if (sock && sock.readyState === WebSocket.OPEN) {
      sock.send(JSON.stringify(msg));
    }
  }, []);

  const {
    player: selfPlayer, current: localPlayer, patchLocal, resetRoom, move: moveLocalPlayer,
    reload, sit, stand, setWorking, taste, tasting, updateProfile, join,
  } = useLocalPlayer(activeRoom.spawnPosition, floor, sendSocket);
  const selfId = selfPlayer.id;
  const reloadInPlace = useCallback(() => reload(activeRoom.slug), [activeRoom.slug, reload]);
  const players = useMemo(() => ({ ...others, [selfId]: selfPlayer }), [others, selfId, selfPlayer]);

  const nearestSeat = useMemo(() => {
    if (selfPlayer.seatId) return null;
    const occupied = new Set(Object.values(others).map((p) => p.seatId));
    return findSeat(selfPlayer.position, floor, occupied);
  }, [floor, others, selfPlayer.position, selfPlayer.seatId]);

  const toggleSeat = useCallback(() => {
    if (localPlayer.current.seatId) stand();
    else if (nearestSeat) sit(nearestSeat);
  }, [localPlayer, nearestSeat, sit, stand]);

  // Commit the destination and its occupants together, even offline. Nothing
  // from the departing socket can repopulate this room before its welcome.
  const enterRoom = useCallback((destination: RoomDefinition, snapshot?: ReloadSnapshot | null) => {
    socketRef.current = null;
    walkInput.current = { x: 0, z: 0 };
    resetRoom(destination.spawnPosition, snapshot?.roomSlug === destination.slug ? {
      snapshot,
      floor: buildFloor(destination, interactablesFor(destination, disabledSlugs)),
    } : undefined);
    setRoom(destination);
    setOthers({});
    setActiveInteractableSlug(null);
    setActivePortalPrompt(null);
    setRawChat([]);
    setRoomState({});
    setConnected(false);
  }, [disabledSlugs, resetRoom, setActiveInteractableSlug]);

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
    const target = ALL_INTERACTABLES.find((item) => item.slug === params.get("interactable"));
    const slug = target?.roomSlug ?? params.get("room") ?? snapshot?.roomSlug;
    const destination = rooms.find((candidate) => candidate.slug === slug) ?? defaultRoom;
    enterRoom(destination, snapshot);
    if (target?.roomSlug === destination.slug && !disabledSlugs.has(target.slug)) {
      setActiveInteractableSlug(target.slug);
    }
  }, [room, rooms, defaultRoom, disabledSlugs, enterRoom, setActiveInteractableSlug]);

  useEffect(() => {
    if (!room) return;
    const sock = new PartySocket({
      host: getPartyHost(),
      party: PARTY_NAME,
      room: room.slug,
    });
    socketRef.current = sock;

    sock.addEventListener("open", () => {
      if (socketRef.current !== sock) return;
      setConnected(true);
      join();
    });

    sock.addEventListener("close", () => {
      if (socketRef.current !== sock) return;
      setConnected(false);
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
        case "welcome": {
          patchLocal({ id: msg.selfId, joinedAt: msg.players[msg.selfId]?.joinedAt ?? Date.now() });
          const guests = { ...msg.players };
          delete guests[msg.selfId];
          setOthers(guests);
          setRawChat(() => {
            const seen = new Set<string>();
            const deduped: SpatialChatMessage[] = [];
            for (const entry of msg.recentChat) {
              if (!seen.has(entry.id)) {
                seen.add(entry.id);
                deduped.push(entry);
              }
            }
            return deduped;
          });
          setRoomState(msg.roomState);
          break;
        }
        case "player_joined":
        case "player_updated": {
          // The local client predicts motion and gestures. A delayed profile
          // echo must never rewind a walk, seat transition or bite.
          if (msg.player.id !== localPlayer.current.id) {
            setOthers((prev) => ({ ...prev, [msg.player.id]: msg.player }));
          }
          break;
        }
        case "error": {
          if (msg.code === "SEAT_TAKEN" && msg.seatId === localPlayer.current.seatId) stand();
          break;
        }
        case "player_left": {
          setOthers((prev) => {
            const next = { ...prev };
            delete next[msg.id];
            return next;
          });
          break;
        }
        case "chat": {
          setRawChat((prev) => {
            if (prev.some((m) => m.id === msg.message.id)) return prev;
            return [...prev.slice(-29), msg.message];
          });
          break;
        }
        case "ns_state_updated": {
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
          const key = `${msg.namespace}:${msg.event}`;
          const listeners = eventListenersRef.current.get(key);
          if (listeners) {
            for (const fn of listeners) {
              fn(msg.payload, {
                senderId: msg.senderId,
                timestamp: msg.timestamp,
              });
            }
          }
          break;
        }
      }
    });

    return () => {
      socketRef.current = null;
      sock.close();
    };
  }, [room, join, localPlayer, patchLocal, stand]);

  const sendChat = useCallback(
    (text: string) => {
      const cleaned = text.trim().slice(0, 180);
      if (!cleaned) return;
      if (socketRef.current?.readyState === WebSocket.OPEN) {
        sendSocket({ type: "chat", text: cleaned });
      } else {
        // Offline / solo fallback so spatial chat works locally even without PartyKit
        const localMsg: SpatialChatMessage = {
          id: `local-${Date.now()}`,
          senderId: selfId,
          senderName: selfPlayer.name,
          text: cleaned,
          position: [...selfPlayer.position] as Vec3,
          timestamp: Date.now(),
        };
        setRawChat((prev) => [...prev.slice(-29), localMsg]);
      }
    },
    [selfId, selfPlayer.name, selfPlayer.position, sendSocket],
  );

  const setNamespaceState = useCallback(
    (namespace: string, key: string, value: unknown) => {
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
    [sendSocket],
  );

  const emitNamespaceEvent = useCallback(
    (namespace: string, event: string, payload: unknown) => {
      if (socketRef.current?.readyState === WebSocket.OPEN) {
        sendSocket({ type: "ns_event", namespace, event, payload });
      } else {
        const listeners = eventListenersRef.current.get(
          `${namespace}:${event}`,
        );
        if (listeners) {
          for (const fn of listeners) {
            fn(payload, { senderId: selfId, timestamp: Date.now() });
          }
        }
      }
    },
    [selfId, sendSocket],
  );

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

  const switchRoom = useCallback(
    (slug: string) => {
      const destination = rooms.find((candidate) => candidate.slug === slug);
      if (!destination || destination === room) return;
      enterRoom(destination);
      // A reload in place must not follow a stale deep link back to the
      // first room. Preserve unrelated parameters such as the cafe style.
      const url = new URL(window.location.href);
      if (url.searchParams.has("room") || url.searchParams.has("interactable")) {
        url.searchParams.delete("interactable");
        url.searchParams.set("room", slug);
        window.history.replaceState(window.history.state, "", url);
      }
    },
    [rooms, room, enterRoom],
  );

  // Annotate chat with 3D spatial distance & clarity
  const spatialChat: SpatialChatEntry[] = useMemo(() => {
    return rawChat
      .map((m) => {
        const senderPos = players[m.senderId]?.position ?? m.position;
        const dist = distance3D(selfPlayer.position, senderPos);
        let clarity = 1;
        if (dist > FULL_CLARITY_RADIUS) {
          clarity = Math.max(
            0,
            1 -
              (dist - FULL_CLARITY_RADIUS) /
                (HEARING_RADIUS - FULL_CLARITY_RADIUS),
          );
        }
        return { ...m, distance: dist, clarity };
      })
      .filter((m) => m.clarity > 0.05 || m.senderId === selfId);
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
      if (nowTick - entry.timestamp < 8000) {
        map[entry.senderId] = entry;
      }
    }
    return map;
  }, [spatialChat, nowTick]);

  const nearestInteractable = useMemo(() => {
    let best: InteractableDefinition | null = null;
    let bestDist = Number.POSITIVE_INFINITY;
    for (const item of roomInteractables) {
      const radius = item.interactionRadius ?? 2.8;
      const dist = distance3D(selfPlayer.position, item.position);
      if (dist <= radius && dist < bestDist) {
        best = item;
        bestDist = dist;
      }
    }
    return best;
  }, [roomInteractables, selfPlayer.position]);

  const order = selfPlayer.order;
  const counter = roomInteractables.find((item) => item.slug === order?.source);
  useEffect(() => {
    if (order && disabledSlugs.has(order.source)) updateProfile({ order: null });
  }, [disabledSlugs, order, updateProfile]);

  const canCollect = !!(
    counter && order?.phase === "ready" && !selfPlayer.heldItem &&
    distance3D(selfPlayer.position, counter.position) <= (counter.interactionRadius ?? 2.8)
  );
  const collectOrder = useCallback(() => {
    if (!canCollect || !order || localPlayer.current.order !== order) return;
    updateProfile({ heldItem: order.item, order: null });
  }, [canCollect, localPlayer, order, updateProfile]);

  // Resolve deep links before mounting the canvas or exposing a spawn.
  if (!room) return null;

  const value: WorldContextValue = {
    roomSlug: activeRoom.slug,
    activeRoom,
    rooms,
    roomInteractables,
    disabledSlugs,
    selfId,
    selfPlayer,
    players,
    connected,
    spatialChat,
    latestBubbleByPlayer,
    hearingRadius: HEARING_RADIUS,
    roomState,
    activeInteractableSlug,
    overlaySection,
    panelOnLeft: selfPlayer.position[0] > (floor.bounds.minX + floor.bounds.maxX) / 2,
    setActiveInteractableSlug,
    activePortalPrompt,
    setActivePortalPrompt,
    nearestInteractable,
    switchRoom,
    reloadInPlace,
    floor,
    walkInput,
    localPlayer,
    moveLocalPlayer,
    nearestSeat,
    toggleSeat,
    setWorking,
    consumables,
    taste,
    tasting,
    canCollect,
    collectOrder,
    updateProfile,
    sendChat,
    setNamespaceState,
    emitNamespaceEvent,
    subscribeNamespaceEvent,
  };

  return (
    <WorldContext.Provider value={value}>{children}</WorldContext.Provider>
  );
}

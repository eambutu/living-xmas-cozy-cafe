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
  ServerMessage,
  SpatialChatMessage,
  Vec3,
} from "../../party/protocol";
import type {
  InteractableDefinition,
  PortalDefinition,
  RoomDefinition,
  SpatialChatEntry,
} from "@/sdk/types";
import { ALL_INTERACTABLES, ALL_ROOMS } from "./generated-content";
import { consumeReloadSnapshot, saveReloadSnapshot } from "./reloadSnapshot";

const HEARING_RADIUS = 12;
const FULL_CLARITY_RADIUS = 5;
const PARTY_NAME = "cozy-room-server";

const SWEATER_COLORS = [
  "#b84137",
  "#3e6955",
  "#486785",
  "#dc9042",
  "#97435a",
  "#387779",
];

const HAT_COLORS = ["#b33732", "#365f4d", "#d78d37", "#576786", "#a63946"];

function randomFrom<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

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

export interface SpawnPose {
  roomSlug: string;
  position: Vec3;
  rotationY: number;
}

export interface WorldContextValue {
  roomSlug: string;
  activeRoom: RoomDefinition;
  rooms: RoomDefinition[];
  roomInteractables: InteractableDefinition[];
  disabledSlugs: Set<string>;
  selfId: string;
  selfPlayer: PlayerState;
  spawnPose: SpawnPose;
  players: Record<string, PlayerState>;
  connected: boolean;
  spatialChat: SpatialChatEntry[];
  latestBubbleByPlayer: Record<string, SpatialChatEntry>;
  hearingRadius: number;
  roomState: Record<string, Record<string, unknown>>;
  activeInteractableSlug: string | null;
  setActiveInteractableSlug: (slug: string | null) => void;
  activePortalPrompt: PortalDefinition | null;
  setActivePortalPrompt: (portal: PortalDefinition | null) => void;
  nearestInteractable: InteractableDefinition | null;
  switchRoom: (slug: string) => void;
  reloadInPlace: () => void;
  moveLocalPlayer: (position: Vec3, rotationY: number) => void;
  updateProfile: (patch: {
    name?: string;
    heldItem?: string | null;
    role?: string | null;
  }) => void;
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
  const [roomSlug, setRoomSlug] = useState<string>(
    defaultRoom?.slug ?? "tavern",
  );

  const activeRoom = useMemo(
    () => rooms.find((r) => r.slug === roomSlug) ?? defaultRoom,
    [rooms, roomSlug, defaultRoom],
  );

  const roomInteractables = useMemo(
    () =>
      ALL_INTERACTABLES.filter(
        (item) =>
          item.roomSlug === activeRoom.slug && !disabledSlugs.has(item.slug),
      ),
    [activeRoom.slug, disabledSlugs],
  );

  const [selfId, setSelfId] = useState<string>("local-guest");
  const [connected, setConnected] = useState(false);

  const localPlayerRef = useRef({
    name: "Guest",
    color: SWEATER_COLORS[0],
    hatColor: HAT_COLORS[0],
    position: (activeRoom?.spawnPosition ?? [0, 0, 3]) as Vec3,
    rotationY: 0,
    heldItem: null as string | null,
    role: null as string | null,
  });

  const restoredPoseRef = useRef<SpawnPose | null>(null);
  const didInitMountRef = useRef(false);

  const [spawnPose, setSpawnPose] = useState<SpawnPose>(() => ({
    roomSlug: defaultRoom?.slug ?? "tavern",
    position: [...(defaultRoom?.spawnPosition ?? ([0, 0, 3] as Vec3))],
    rotationY: 0,
  }));

  const [players, setPlayers] = useState<Record<string, PlayerState>>(() => ({
    "local-guest": {
      id: "local-guest",
      name: localPlayerRef.current.name,
      color: localPlayerRef.current.color,
      hatColor: localPlayerRef.current.hatColor,
      position: localPlayerRef.current.position,
      rotationY: 0,
      heldItem: null,
      role: null,
      joinedAt: 0,
    },
  }));

  // Restore reload-in-place snapshot if present, otherwise assign a random guest handle & winter colors
  useEffect(() => {
    if (didInitMountRef.current) return;
    didInitMountRef.current = true;

    const restored = consumeReloadSnapshot();
    if (restored) {
      const targetRoom =
        ALL_ROOMS.find((r) => r.slug === restored.roomSlug) ?? defaultRoom;
      const bounds = targetRoom?.bounds;
      const clampedPos: Vec3 = bounds
        ? [
            Math.max(bounds.minX, Math.min(bounds.maxX, restored.position[0])),
            restored.position[1],
            Math.max(bounds.minZ, Math.min(bounds.maxZ, restored.position[2])),
          ]
        : [...restored.position];
      const targetSlug = targetRoom?.slug ?? "tavern";
      const pose: SpawnPose = {
        roomSlug: targetSlug,
        position: clampedPos,
        rotationY: restored.rotationY,
      };

      localPlayerRef.current = {
        name: restored.name,
        color: restored.color,
        hatColor: restored.hatColor,
        position: [...clampedPos],
        rotationY: restored.rotationY,
        heldItem: restored.heldItem,
        role: restored.role,
      };
      restoredPoseRef.current = pose;
      setSpawnPose(pose);
      if (targetSlug !== roomSlug) {
        setRoomSlug(targetSlug);
      }
      setPlayers((prev) => {
        const cur = prev["local-guest"];
        if (!cur) return prev;
        return {
          ...prev,
          "local-guest": {
            ...cur,
            name: restored.name,
            color: restored.color,
            hatColor: restored.hatColor,
            position: clampedPos,
            rotationY: restored.rotationY,
            heldItem: restored.heldItem,
            role: restored.role,
            joinedAt: Date.now(),
          },
        };
      });
      return;
    }

    const nextName = `Guest-${Math.floor(100 + Math.random() * 900)}`;
    const nextColor = randomFrom(SWEATER_COLORS);
    const nextHat = randomFrom(HAT_COLORS);
    localPlayerRef.current = {
      ...localPlayerRef.current,
      name: nextName,
      color: nextColor,
      hatColor: nextHat,
    };
    setPlayers((prev) => {
      const cur = prev["local-guest"];
      if (!cur) return prev;
      return {
        ...prev,
        "local-guest": {
          ...cur,
          name: nextName,
          color: nextColor,
          hatColor: nextHat,
          joinedAt: Date.now(),
        },
      };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [rawChat, setRawChat] = useState<SpatialChatMessage[]>([]);
  const [roomState, setRoomState] = useState<
    Record<string, Record<string, unknown>>
  >({});
  const [activeInteractableSlug, setActiveInteractableSlug] = useState<
    string | null
  >(null);
  const [activePortalPrompt, setActivePortalPrompt] =
    useState<PortalDefinition | null>(null);

  const socketRef = useRef<PartySocket | null>(null);
  const lastMoveSentRef = useRef<number>(0);
  const eventListenersRef = useRef<Map<string, Set<EventHandler>>>(new Map());
  const pendingInteractableRef = useRef<{
    slug: string;
    roomSlug: string;
  } | null>(null);

  // Support deep-linking via ?room=<slug>&interactable=<slug> for testing & screenshot capture
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const requestedInteractable = params.get("interactable");
    const requestedRoom = params.get("room");

    if (requestedInteractable) {
      const target = ALL_INTERACTABLES.find(
        (item) => item.slug === requestedInteractable,
      );
      if (target) {
        pendingInteractableRef.current = {
          slug: target.slug,
          roomSlug: target.roomSlug,
        };
        if (target.roomSlug !== roomSlug) {
          setRoomSlug(target.roomSlug);
        }
        return;
      }
    }

    if (requestedRoom && ALL_ROOMS.some((r) => r.slug === requestedRoom)) {
      setRoomSlug(requestedRoom);
    }
    // Intentionally run once on client mount to honor initial query params
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Fetch runtime kill-switch once on mount
  useEffect(() => {
    let active = true;
    fetch("/api/kill-switch")
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { disabled?: string[] } | null) => {
        if (active && data?.disabled) {
          const disabled = new Set(data.disabled);
          setDisabledSlugs(disabled);
          setActiveInteractableSlug((cur) =>
            cur && disabled.has(cur) ? null : cur,
          );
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

  // Connect to PartyKit room whenever roomSlug changes
  useEffect(() => {
    const restoredForRoom =
      restoredPoseRef.current?.roomSlug === activeRoom.slug
        ? restoredPoseRef.current
        : null;
    if (restoredForRoom) {
      restoredPoseRef.current = null;
    }
    const spawn: Vec3 = restoredForRoom
      ? ([...restoredForRoom.position] as Vec3)
      : ([...(activeRoom?.spawnPosition ?? ([0, 0, 3] as Vec3))] as Vec3);
    const initialRotationY = restoredForRoom?.rotationY ?? 0;

    localPlayerRef.current = {
      ...localPlayerRef.current,
      position: spawn,
      rotationY: initialRotationY,
    };
    const pendingInteractable = pendingInteractableRef.current;
    if (pendingInteractable && pendingInteractable.roomSlug === activeRoom.slug) {
      pendingInteractableRef.current = null;
      setActiveInteractableSlug(pendingInteractable.slug);
    } else {
      setActiveInteractableSlug(null);
    }
    setActivePortalPrompt(null);
    setRawChat([]);
    setRoomState({});

    const sock = new PartySocket({
      host: getPartyHost(),
      party: PARTY_NAME,
      room: activeRoom.slug,
    });
    socketRef.current = sock;

    sock.addEventListener("open", () => {
      setConnected(true);
      const current = localPlayerRef.current;
      sock.send(
        JSON.stringify({
          type: "join",
          name: current.name,
          color: current.color,
          hatColor: current.hatColor,
          position: current.position,
          rotationY: current.rotationY,
          heldItem: current.heldItem,
          role: current.role,
        } satisfies ClientMessage),
      );
    });

    sock.addEventListener("close", () => {
      setConnected(false);
    });

    sock.addEventListener("message", (evt) => {
      let msg: ServerMessage;
      try {
        msg = JSON.parse(String(evt.data)) as ServerMessage;
      } catch {
        return;
      }

      switch (msg.type) {
        case "welcome": {
          setSelfId(msg.selfId);
          setPlayers((prev) => {
            const current = localPlayerRef.current;
            const selfFallback: PlayerState = prev[msg.selfId] ?? {
              id: msg.selfId,
              name: current.name,
              color: current.color,
              hatColor: current.hatColor,
              position: current.position,
              rotationY: current.rotationY,
              heldItem: current.heldItem,
              role: current.role,
              joinedAt: Date.now(),
            };
            return { ...msg.players, [msg.selfId]: msg.players[msg.selfId] ?? selfFallback };
          });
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
          setPlayers((prev) => ({
            ...prev,
            [msg.player.id]: msg.player,
          }));
          break;
        }
        case "player_left": {
          setPlayers((prev) => {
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
      sock.close();
      socketRef.current = null;
    };
  }, [activeRoom.slug, activeRoom.spawnPosition]);

  const selfPlayer: PlayerState = useMemo(() => {
    const current = localPlayerRef.current;
    return (
      players[selfId] ?? {
        id: selfId,
        name: current.name,
        color: current.color,
        hatColor: current.hatColor,
        position: current.position,
        rotationY: current.rotationY,
        heldItem: current.heldItem,
        role: current.role,
        joinedAt: Date.now(),
      }
    );
  }, [players, selfId]);

  const moveLocalPlayer = useCallback(
    (position: Vec3, rotationY: number) => {
      localPlayerRef.current.position = [...position];
      localPlayerRef.current.rotationY = rotationY;
      setPlayers((prev) => {
        const current = localPlayerRef.current;
        const cur = prev[selfId] ?? {
          id: selfId,
          name: current.name,
          color: current.color,
          hatColor: current.hatColor,
          position,
          rotationY,
          heldItem: current.heldItem,
          role: current.role,
          joinedAt: Date.now(),
        };
        return {
          ...prev,
          [selfId]: { ...cur, position, rotationY },
        };
      });

      const now = performance.now();
      if (now - lastMoveSentRef.current >= 50) {
        lastMoveSentRef.current = now;
        sendSocket({ type: "move", position, rotationY });
      }
    },
    [selfId, sendSocket],
  );

  const updateProfile = useCallback(
    (patch: { name?: string; heldItem?: string | null; role?: string | null }) => {
      if (patch.name !== undefined) {
        localPlayerRef.current.name = patch.name.trim().slice(0, 24) || "Guest";
      }
      if (patch.heldItem !== undefined) {
        localPlayerRef.current.heldItem = patch.heldItem;
      }
      if (patch.role !== undefined) {
        localPlayerRef.current.role = patch.role;
      }
      setPlayers((prev) => {
        const cur = prev[selfId];
        if (!cur) return prev;
        return {
          ...prev,
          [selfId]: {
            ...cur,
            name:
              patch.name !== undefined ? localPlayerRef.current.name : cur.name,
            heldItem:
              patch.heldItem !== undefined ? patch.heldItem : cur.heldItem,
            role: patch.role !== undefined ? patch.role : cur.role,
          },
        };
      });
      sendSocket({ type: "update_profile", ...patch });
    },
    [selfId, sendSocket],
  );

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
      const target = rooms.find((r) => r.slug === slug);
      if (!target) return;
      restoredPoseRef.current = null;
      setSpawnPose({
        roomSlug: target.slug,
        position: [...target.spawnPosition],
        rotationY: 0,
      });
      setRoomSlug(slug);
    },
    [rooms],
  );

  const reloadInPlace = useCallback(() => {
    saveReloadSnapshot({
      roomSlug: activeRoom.slug,
      position: selfPlayer.position,
      rotationY: selfPlayer.rotationY,
      name: selfPlayer.name,
      color: selfPlayer.color,
      hatColor: selfPlayer.hatColor,
      heldItem: selfPlayer.heldItem,
      role: selfPlayer.role,
    });
    window.location.reload();
  }, [activeRoom.slug, selfPlayer]);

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

  const value: WorldContextValue = {
    roomSlug: activeRoom.slug,
    activeRoom,
    rooms,
    roomInteractables,
    disabledSlugs,
    selfId,
    selfPlayer,
    spawnPose,
    players,
    connected,
    spatialChat,
    latestBubbleByPlayer,
    hearingRadius: HEARING_RADIUS,
    roomState,
    activeInteractableSlug,
    setActiveInteractableSlug,
    activePortalPrompt,
    setActivePortalPrompt,
    nearestInteractable,
    switchRoom,
    reloadInPlace,
    moveLocalPlayer,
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

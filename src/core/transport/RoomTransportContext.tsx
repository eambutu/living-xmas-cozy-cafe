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
import { growDiscoBall } from "../../../party/disco-ball";
import {
  EMOTE_EVENT,
  EMOTE_NAMESPACE,
  HEARTBEAT_INTERVAL_MS,
  KICKED_CLOSE_CODE,
  PROP_COOLDOWN_MS,
  ROOM_SWITCH_CODE,
  SOCKET_BACKOFF,
  type ClientMessage,
  type ServerMessage,
  type Vec3,
  type WorldTicket,
} from "../../../party/protocol";
import { COUNTER_CLOSED_CODE, COUNTER_CLOSED_KEY, sharedCounter } from "../../../party/servings";
import type { BeachMatch } from "../../../party/volleyball";
import type { InteractableDefinition, RoomDefinition } from "@/sdk/types";
import {
  INTERACTABLE_LOADERS,
  ROOM_LOADERS,
  type ContentLoader,
} from "../../generated-content-loaders";
import { interactablesFor } from "../floor";

const PARTY_NAME = "cozy-room-server";
const KILL_SWITCH_RETRY_MS = [2_000, 5_000, 15_000];
const KILL_SWITCH_TIMEOUT_MS = 10_000;

function immediateAvatarCue(namespace: string, event: string) {
  return (namespace === EMOTE_NAMESPACE && event === EMOTE_EVENT) ||
    (namespace === "skating-rink" && event === "trick") ||
    (namespace === "idea-intake" && event === "wisp");
}

export type EventHandler = (
  payload: unknown,
  meta: { senderId: string; timestamp: number; position?: Vec3 },
) => void;

export interface RoomTransportHooks {
  getSenderPosition?: (senderId: string) => Vec3 | undefined;
  getLocalPlayerPosition?: () => Vec3;
  flushWalkingPosition?: () => void;
  onOfflineLightSwitch?: (on: boolean) => void;
}

export interface RoomTransport {
  roomSlug: string;
  room: RoomDefinition | null;
  activeRoom: RoomDefinition;
  defaultRoom: RoomDefinition;
  rooms: RoomDefinition[];
  allRooms: RoomDefinition[];
  allInteractables: InteractableDefinition[];
  roomInteractables: InteractableDefinition[];
  disabledSlugs: Set<string>;
  selfId: string;
  connected: boolean;
  ticket: WorldTicket | null;
  serverNow: () => number;
  send: (msg: ClientMessage) => boolean;
  subscribeMessage: <T extends ServerMessage["type"]>(
    type: T,
    handler: (msg: Extract<ServerMessage, { type: T }>) => void,
  ) => () => void;
  subscribeOpen: (handler: () => void) => () => void;
  subscribeClose: (handler: (welcomed: boolean, code?: number) => void) => () => void;
  subscribeRoomEnter: (handler: (destination: RoomDefinition) => void) => () => void;
  enterTransportRoom: (destination: RoomDefinition) => void;
  setConnectEnabled: (enabled: boolean) => void;
  registerHooks: (hooks: RoomTransportHooks) => void;
  // Namespaced SDK primitives
  roomState: Record<string, Record<string, unknown>>;
  setRoomState: React.Dispatch<
    React.SetStateAction<Record<string, Record<string, unknown>>>
  >;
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

const RoomTransportContext = createContext<RoomTransport | null>(null);

export function useRoomTransport(): RoomTransport {
  const ctx = useContext(RoomTransportContext);
  if (!ctx) {
    throw new Error(
      "useRoomTransport must be used inside <RoomTransportProvider>",
    );
  }
  return ctx;
}

export function getPartyHost(): string {
  if (process.env.NEXT_PUBLIC_PARTYKIT_HOST) {
    return process.env.NEXT_PUBLIC_PARTYKIT_HOST;
  }
  if (typeof window !== "undefined") {
    return `${window.location.hostname}:1999`;
  }
  return "127.0.0.1:1999";
}

function sameSlugs(a: Set<string>, b: Set<string>) {
  return a.size === b.size && [...a].every((slug) => b.has(slug));
}

interface TransportContent {
  disabledSlugs: Set<string>;
  serverDate: React.RefObject<((utc: number) => void) | null>;
  refreshKillSwitch: React.RefObject<(() => void) | null>;
  allRooms: RoomDefinition[];
  allInteractables: InteractableDefinition[];
}

// Community modules are only fetched and run once the kill switch has
// answered successfully, and never for a disabled slug. Until then, or if
// the first answer fails, the world stays closed and keeps retrying.
export function RoomTransportProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [disabledSlugs, setDisabledSlugs] = useState<Set<string> | null>(null);
  const [unreachable, setUnreachable] = useState(false);
  const [loadedRooms, setLoadedRooms] = useState<Map<string, RoomDefinition>>(
    new Map(),
  );
  const [loadedInteractables, setLoadedInteractables] = useState<
    Map<string, InteractableDefinition>
  >(new Map());
  const [loading, setLoading] = useState(true);
  const requested = useRef(new Map<string, Promise<void>>());
  const serverDate = useRef<((utc: number) => void) | null>(null);
  const refreshKillSwitch = useRef<(() => void) | null>(null);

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
      const controller = (inFlight = new AbortController());
      const timeout = window.setTimeout(
        () => controller.abort(),
        KILL_SWITCH_TIMEOUT_MS,
      );
      try {
        const response = await fetch("/api/kill-switch", {
          cache: "no-store",
          signal: controller.signal,
        });
        // A partial (503) list only adds to a list that already succeeded.
        const usable = response.ok || (known && response.status === 503);
        const data = usable ? await response.json() : null;
        if (controller.signal.aborted) throw new Error("Kill switch timed out");
        if (
          !Array.isArray(data?.disabled) ||
          !data.disabled.every((slug: unknown) => typeof slug === "string")
        ) {
          throw new Error("Kill switch unavailable");
        }
        serverDate.current?.(Date.parse(response.headers.get("Date") ?? ""));
        const disabled = new Set<string>(data.disabled);
        known = true;
        attempts = 0;
        setUnreachable(false);
        setDisabledSlugs((previous) => {
          if (!previous) return disabled;
          if (data.partial) return new Set([...previous, ...disabled]);
          return sameSlugs(previous, disabled) ? previous : disabled;
        });
      } catch {
        if (stopped || inFlight !== controller || known) return;
        // Fail closed: keep community content unloaded until an answer arrives.
        setUnreachable(true);
        retry = window.setTimeout(
          refresh,
          KILL_SWITCH_RETRY_MS[
            Math.min(attempts++, KILL_SWITCH_RETRY_MS.length - 1)
          ],
        );
      } finally {
        window.clearTimeout(timeout);
        if (inFlight === controller) inFlight = undefined;
      }
    }
    void refresh();
    refreshKillSwitch.current = () => {
      if (known && !inFlight) void refresh();
    };
    // Refresh on return to the tab and within one minute while visible.
    const timer = window.setInterval(() => known && refresh(), 60_000);
    const onVisible = () => known && refresh();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      refreshKillSwitch.current = null;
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
            (module) =>
              store((previous) => new Map(previous).set(slug, module.default)),
            (error) => {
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
    () => Object.keys(ROOM_LOADERS).flatMap((slug) => loadedRooms.get(slug) ?? []),
    [loadedRooms],
  );
  const allInteractables = useMemo(
    () =>
      Object.keys(INTERACTABLE_LOADERS).flatMap(
        (slug) => loadedInteractables.get(slug) ?? [],
      ),
    [loadedInteractables],
  );

  const open =
    disabledSlugs && !loading && allRooms.some((r) => !disabledSlugs.has(r.slug));
  if (!open) {
    const message = unreachable
      ? "The cafe is checking which corners are open. Trying again shortly…"
      : disabledSlugs && !loading
        ? "The cafe is closed for a moment. Please check back soon."
        : "Warming up the cafe…";
    return (
      <main className="grid h-dvh w-screen place-items-center bg-stone-950 px-6 text-center text-amber-100/80">
        <p role="status" data-testid="world-gate">
          {message}
        </p>
      </main>
    );
  }

  return (
    <RoomTransportSession
      disabledSlugs={disabledSlugs}
      serverDate={serverDate}
      refreshKillSwitch={refreshKillSwitch}
      allRooms={allRooms}
      allInteractables={allInteractables}
    >
      {children}
    </RoomTransportSession>
  );
}

function RoomTransportSession({
  children,
  disabledSlugs,
  serverDate,
  refreshKillSwitch,
  allRooms,
  allInteractables,
}: TransportContent & { children: React.ReactNode }) {
  const rooms = useMemo(
    () => allRooms.filter((r) => !disabledSlugs.has(r.slug)),
    [allRooms, disabledSlugs],
  );
  const defaultRoom = useMemo(
    () => rooms.find((r) => r.slug === "tavern") ?? rooms[0],
    [rooms],
  );
  const [room, setRoom] = useState<RoomDefinition | null>(null);
  const activeRoom = room ?? defaultRoom;
  const roomInteractables = useMemo(
    () => interactablesFor(allInteractables, activeRoom, disabledSlugs),
    [allInteractables, activeRoom, disabledSlugs],
  );

  const [connectEnabled, setConnectEnabled] = useState(false);
  const [connected, setConnected] = useState(false);
  // Intentional room changes detach the old socket before close, keeping
  // the world session alive until the new room announces its player ID.
  const [ticket, setTicket] = useState<WorldTicket | null>(null);
  const [selfId, setSelfId] = useState("local-guest");
  const selfIdRef = useRef("local-guest");
  const [roomState, setRoomState] = useState<
    Record<string, Record<string, unknown>>
  >({});
  const nextOfflineSwitch = useRef(0);

  const socketRef = useRef<PartySocket | null>(null);
  const eventListenersRef = useRef<Map<string, Set<EventHandler>>>(new Map());
  const messageListenersRef = useRef<
    Map<ServerMessage["type"], Set<(msg: ServerMessage) => void>>
  >(new Map());
  const openListenersRef = useRef<Set<() => void>>(new Set());
  const closeListenersRef = useRef<Set<(welcomed: boolean, code?: number) => void>>(new Set());
  const roomEnterListenersRef = useRef<Set<(destination: RoomDefinition) => void>>(new Set());
  const hooksRef = useRef<RoomTransportHooks>({});

  const registerHooks = useCallback((hooks: RoomTransportHooks) => {
    hooksRef.current = hooks;
  }, []);

  // Anchor UTC to elapsed time so a device clock correction can't jump the sky.
  // Keep the estimate through room changes until the next welcome.
  const serverOrigin = useRef<number | undefined>(undefined);
  const serverNow = useCallback(
    () =>
      serverOrigin.current === undefined
        ? Date.now()
        : serverOrigin.current + performance.now(),
    [],
  );
  // A welcome or join echo queued before sleep can arrive after the tab
  // refresh, even when the browser reports a short round trip.
  const syncServerTime = useCallback(
    (utc: number, elapsed = performance.now()) => {
      const origin = utc - elapsed;
      if (
        Number.isFinite(origin) &&
        (serverOrigin.current === undefined || origin > serverOrigin.current)
      ) {
        serverOrigin.current = origin;
      }
    },
    [],
  );

  // Some browsers pause performance.now() during sleep. Catch up from the
  // kill switch's uncached responses, allowing for whole-second HTTP dates.
  useEffect(() => {
    serverDate.current = (utc) => {
      if (serverOrigin.current !== undefined && utc > serverNow() + 1000) {
        syncServerTime(utc);
      }
    };
    return () => {
      serverDate.current = null;
    };
  }, [serverDate, serverNow, syncServerTime]);

  const send = useCallback((msg: ClientMessage) => {
    const sock = socketRef.current;
    if (sock && sock.readyState === WebSocket.OPEN) {
      sock.send(JSON.stringify(msg));
      return true;
    }
    return false;
  }, []);

  const subscribeMessage = useCallback(
    <T extends ServerMessage["type"]>(
      type: T,
      handler: (msg: Extract<ServerMessage, { type: T }>) => void,
    ) => {
      let set = messageListenersRef.current.get(type);
      if (!set) {
        set = new Set();
        messageListenersRef.current.set(type, set);
      }
      const wrapped = handler as (msg: ServerMessage) => void;
      set.add(wrapped);
      return () => {
        set?.delete(wrapped);
      };
    },
    [],
  );

  const subscribeOpen = useCallback((handler: () => void) => {
    openListenersRef.current.add(handler);
    return () => {
      openListenersRef.current.delete(handler);
    };
  }, []);

  const subscribeClose = useCallback(
    (handler: (welcomed: boolean, code?: number) => void) => {
      closeListenersRef.current.add(handler);
      return () => {
        closeListenersRef.current.delete(handler);
      };
    },
    [],
  );

  const subscribeRoomEnter = useCallback(
    (handler: (destination: RoomDefinition) => void) => {
      roomEnterListenersRef.current.add(handler);
      return () => {
        roomEnterListenersRef.current.delete(handler);
      };
    },
    [],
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

  // Detach the departing socket synchronously before committing the new room
  // so no late messages from the old room can repopulate state and cleanup
  // closes it with ROOM_SWITCH_CODE.
  const enterTransportRoom = useCallback((destination: RoomDefinition) => {
    socketRef.current = null;
    selfIdRef.current = "local-guest";
    setSelfId("local-guest");
    setRoom(destination);
    setRoomState({});
    nextOfflineSwitch.current = 0;
    setConnected(false);
    for (const listener of roomEnterListenersRef.current) {
      listener(destination);
    }
  }, []);

  const roomReady = room !== null && connectEnabled;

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
    let joinStarted = 0;

    sock.addEventListener("open", () => {
      if (socketRef.current !== sock) return;
      setConnected(true);
      joinStarted = performance.now();
      for (const listener of openListenersRef.current) {
        listener();
      }
    });

    sock.addEventListener("close", (event) => {
      if (socketRef.current !== sock) return;
      if (event.code === KICKED_CLOSE_CODE) {
        sock.close(1000);
      }
      setTicket(null);
      setConnected(false);
      const wasWelcomed = welcomed;
      welcomed = false;
      for (const listener of closeListenersRef.current) {
        listener(wasWelcomed, event.code);
      }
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
        case "presence":
          setTicket(msg);
          break;
        case "welcome":
          selfIdRef.current = msg.selfId;
          setSelfId(msg.selfId);
          welcomed = true;
          if (msg.serverTime !== undefined) {
            syncServerTime(msg.serverTime);
          }
          setRoomState(msg.roomState);
          if (
            room.slug === "tavern" &&
            msg.roomState[sharedCounter]?.[COUNTER_CLOSED_KEY] === true
          ) {
            refreshKillSwitch.current?.();
          }
          break;
        case "player_joined":
          // The welcome is one-way. Refine its estimate using the midpoint
          // of our join round trip so transit time doesn't shift every log,
          // and recover if initial shader compilation delayed welcome.
          if (welcomed) {
            const received = performance.now();
            if (msg.player.id === selfIdRef.current && received - joinStarted < 1000) {
              syncServerTime(msg.player.joinedAt, (joinStarted + received) / 2);
            } else {
              syncServerTime(msg.player.joinedAt, received);
            }
          }
          break;
        case "ns_state_updated":
          if (msg.serverTime !== undefined) syncServerTime(msg.serverTime);
          // A timed bear return can carry the previous guest's senderId.
          if (
            room.slug === "beach" &&
            msg.namespace === "beach" &&
            msg.key === "match"
          ) {
            const ball = (msg.value as BeachMatch | null)?.ball;
            if (ball?.hitterId === msg.senderId) {
              eventListenersRef.current
                .get("beach:bump")
                ?.forEach((fn) =>
                  fn(ball, {
                    senderId: msg.senderId,
                    timestamp: ball.launchedAt,
                  }),
                );
            }
          }
          setRoomState((prev) => {
            if (
              room.slug === "tavern" &&
              msg.senderId === "server" &&
              msg.namespace === sharedCounter &&
              msg.key === COUNTER_CLOSED_KEY &&
              typeof msg.value === "boolean" &&
              prev[sharedCounter]?.[COUNTER_CLOSED_KEY] !== msg.value
            ) {
              refreshKillSwitch.current?.();
            }
            return {
              ...prev,
              [msg.namespace]: {
                ...(prev[msg.namespace] ?? {}),
                [msg.key]: msg.value,
              },
            };
          });
          break;
        case "error":
          if (msg.code === COUNTER_CLOSED_CODE) {
            refreshKillSwitch.current?.();
          }
          break;
        case "ns_event": {
          syncServerTime(msg.timestamp);
          // Avatar cues play immediately. A late echo could restart a finished gesture.
          if (msg.senderId === selfIdRef.current && immediateAvatarCue(msg.namespace, msg.event)) {
            break;
          }
          const key = `${msg.namespace}:${msg.event}`;
          const listeners = eventListenersRef.current.get(key);
          if (listeners) {
            const position = hooksRef.current.getSenderPosition?.(msg.senderId);
            for (const fn of listeners) {
              fn(msg.payload, {
                senderId: msg.senderId,
                timestamp: msg.timestamp,
                position,
              });
            }
          }
          break;
        }
      }

      const listeners = messageListenersRef.current.get(msg.type);
      if (listeners) {
        for (const fn of listeners) {
          fn(msg);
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
  }, [roomReady, room, syncServerTime, refreshKillSwitch]);

  const setNamespaceState = useCallback(
    (namespace: string, key: string, value: unknown) => {
      if ((namespace === "skating-rink" && key === "hockey") || (namespace === "tennis" && key === "match")) return;
      if (
        activeRoom.slug === "tavern" &&
        namespace === "tavern" &&
        key === "candles"
      ) {
        return;
      }
      // Only show a live request once the room accepts it, in server order.
      const discoBall = namespace === "basement" && key === "discoBall";
      if (
        (discoBall ||
          (namespace === "arcade-disco" && key === "song") ||
          (namespace === "cafe-cat" && key === "visit")) &&
        socketRef.current?.readyState === WebSocket.OPEN
      ) {
        send({ type: "ns_state_set", namespace, key, value });
        return;
      }
      if (discoBall) {
        if (value !== "grow") return;
        const now = serverNow();
        setRoomState((prev) => ({
          ...prev,
          basement: { ...prev.basement, discoBall: growDiscoBall(prev.basement?.discoBall, now) },
        }));
        return;
      }
      if (namespace === activeRoom.slug && key === "overheadLightsOn") {
        if (typeof value !== "boolean") return;
        // Follow server order so simultaneous clicks and rate-limited
        // inputs can't leave a guest seeing a different room.
        if (socketRef.current?.readyState === WebSocket.OPEN) {
          send({ type: "ns_state_set", namespace, key, value });
          return;
        }
        const now = performance.now();
        if (now < nextOfflineSwitch.current) return;
        nextOfflineSwitch.current = now + PROP_COOLDOWN_MS;
        hooksRef.current.onOfflineLightSwitch?.(value);
      }
      // Optimistic local update
      setRoomState((prev) => ({
        ...prev,
        [namespace]: {
          ...(prev[namespace] ?? {}),
          [key]: value,
        },
      }));
      send({ type: "ns_state_set", namespace, key, value });
    },
    [activeRoom.slug, send, serverNow],
  );

  const emitNamespaceEvent = useCallback(
    (namespace: string, event: string, payload: unknown) => {
      if (socketRef.current?.readyState === WebSocket.OPEN) {
        const avatarCue = immediateAvatarCue(namespace, event);
        // A walk uses undefined until its final, unthrottled move sends
        // null. Flush any pending step first so observers see it in order.
        if (avatarCue || (namespace === "town-square" && event === "smooch") ||
          (namespace === "skating-rink" && event === "hockey") ||
          (namespace === "tennis" && event === "play")) {
          hooksRef.current.flushWalkingPosition?.();
        }
        send({ type: "ns_event", namespace, event, payload });
        // Court poses start on input. Their echoes carry the same start time.
        const court =
          activeRoom.slug === "beach" &&
          namespace === "beach" &&
          (event === "jump" || event === "bump" || event === "block" || event === "spikeWindup" || event === "serveToss");
        if (!avatarCue && !court) {
          return;
        }
      }
      const listeners = eventListenersRef.current.get(`${namespace}:${event}`);
      if (listeners) {
        const position = hooksRef.current.getLocalPlayerPosition?.();
        for (const fn of listeners) {
          fn(payload, {
            senderId: selfIdRef.current,
            timestamp: Date.now(),
            position,
          });
        }
      }
    },
    [send, activeRoom.slug],
  );

  const value = useMemo<RoomTransport>(
    () => ({
      roomSlug: activeRoom.slug,
      room,
      activeRoom,
      defaultRoom,
      rooms,
      allRooms,
      allInteractables,
      roomInteractables,
      disabledSlugs,
      selfId,
      connected,
      ticket,
      serverNow,
      send,
      subscribeMessage,
      subscribeOpen,
      subscribeClose,
      subscribeRoomEnter,
      enterTransportRoom,
      setConnectEnabled,
      registerHooks,
      roomState,
      setRoomState,
      setNamespaceState,
      emitNamespaceEvent,
      subscribeNamespaceEvent,
    }),
    [
      activeRoom,
      room,
      defaultRoom,
      rooms,
      allRooms,
      allInteractables,
      roomInteractables,
      disabledSlugs,
      selfId,
      connected,
      ticket,
      serverNow,
      send,
      subscribeMessage,
      subscribeOpen,
      subscribeClose,
      subscribeRoomEnter,
      enterTransportRoom,
      registerHooks,
      roomState,
      setNamespaceState,
      emitNamespaceEvent,
      subscribeNamespaceEvent,
    ],
  );

  return (
    <RoomTransportContext.Provider value={value}>
      {children}
    </RoomTransportContext.Provider>
  );
}

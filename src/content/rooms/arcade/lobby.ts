"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useEmitRoomEvent, useRoomEvent, useRoomLiveState, useWorld } from "@sdk";

export const LOBBY_TTL_MS = 10_000;
export const HEARTBEAT_MS = 3_500;
export const SNAP_INTERVAL_MS = 85;
export const WAIT_FOR_P2_MS = 4_000;
export const HOST_TIMEOUT_MS = 4_000;
export const CHEER_COOLDOWN_MS = 1_000;

export const CHEER_KINDS = ["go", "nice", "whoa", "gg"] as const;
export type CheerKind = typeof CHEER_KINDS[number];

export const CHEER_LABELS: Record<CheerKind, string> = {
  go: "Go!",
  nice: "Nice!",
  whoa: "Whoa!",
  gg: "GG!",
};

export function isCheerKind(value: unknown): value is CheerKind {
  return typeof value === "string" && (CHEER_KINDS as readonly string[]).includes(value);
}

export interface CheerEvent {
  kind: CheerKind;
  name: string;
}

export interface RematchEvent {
  action: "request" | "cancel";
  name: string;
}

export type LobbyRole = "p1" | "p2" | "spectator";
export type LobbyPhase = "idle" | "waiting" | "playing" | "paused" | "over";

export interface LobbyMember {
  id: string;
  name: string;
  ts: number;
}

export interface CabinetLobby {
  p1: LobbyMember | null;
  p2: LobbyMember | null;
  spectators: LobbyMember[];
  phase: LobbyPhase;
  waitUntil?: number;
  score?: number;
  status?: string;
}

export interface GameSnapshot {
  t: number;
  phase: "playing" | "paused" | "over";
  score: number;
  lives?: number;
  status: string;
  players: 1 | 2;
  p1Name: string;
  p2Name?: string;
  winner?: string;
  data: unknown;
}

export interface PlayerInputEvent {
  axis?: number;
  turn?: "left" | "right" | "up" | "down";
}

interface SlotEvent {
  action: "join" | "leave" | "spectate";
  role: LobbyRole;
  member: LobbyMember;
}

export const EMPTY_LOBBY: CabinetLobby = {
  p1: null,
  p2: null,
  spectators: [],
  phase: "idle",
};

const explicitWords = ["nsfw", "casino", "porn", "xxxsex", "fuck", "shit", "bitch", "nudes"];
const separatedWords = explicitWords.flatMap(word => [
  [...word].join("[^\\p{L}\\s]*"),
  [...word].join("[^\\p{L}]+"),
]);
const explicit = new RegExp("(^|[^\\p{L}])(" + separatedWords.join("|") + ")($|[^\\p{L}])", "iu");
const regions = new Intl.DisplayNames("en", { type: "region", fallback: "none" });

function resemblesLink(text: string) {
  if (/https?:|www\.|@|\.(?:com|net|org|app|dev|xyz|info|biz|shop|store|link|site|online|xxx)\b/.test(text)) return true;
  for (const [, code] of text.matchAll(/\.([a-z]{2})\b/g)) {
    if (regions.of(code.toUpperCase())) return true;
  }
  return false;
}

export function safeDisplayName(value: string): string {
  const name = value.normalize("NFKC").replace(/[\p{Cc}\p{Cf}]/gu, "").trim().slice(0, 24);
  const folded = name.normalize("NFD").toLowerCase().replace(/\p{M}/gu, "");
  const compact = folded.replace(/[^\p{L}\p{N}]/gu, "");
  if (!name || resemblesLink(folded) ||
      /buynow|promocode|freecrypto|onlyfans/.test(compact) || explicit.test(folded)) {
    return "Guest";
  }
  return name;
}

export function safeStatusText(value: unknown): string {
  if (typeof value !== "string") return "";
  const clean = value.normalize("NFKC").replace(/[\p{Cc}\p{Cf}]/gu, "").trim().slice(0, 32);
  if (!clean) return "";
  const folded = clean.normalize("NFD").toLowerCase().replace(/\p{M}/gu, "");
  const compact = folded.replace(/[^\p{L}\p{N}]/gu, "");
  if (resemblesLink(folded) ||
      /buynow|promocode|freecrypto|onlyfans/.test(compact) || explicit.test(folded)) {
    return "";
  }
  return clean;
}

export function shortName(name: string, maxLen = 12): string {
  const clean = safeDisplayName(name);
  return clean.length > maxLen ? clean.slice(0, maxLen - 1) + "…" : clean;
}

function isMember(value: unknown): value is LobbyMember {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Record<string, unknown>;
  return typeof candidate.id === "string" && candidate.id.length > 0 &&
    typeof candidate.name === "string" && typeof candidate.ts === "number";
}

export function pruneLobby(
  raw: unknown,
  now: number,
  connectedIds?: Set<string>,
  selfId?: string,
): CabinetLobby {
  const source = (raw && typeof raw === "object" ? raw : EMPTY_LOBBY) as Partial<CabinetLobby>;
  const alive = (member: unknown): LobbyMember | null => {
    if (!isMember(member)) return null;
    if (now - member.ts > LOBBY_TTL_MS) return null;
    if (connectedIds && connectedIds.size > 0 && member.id !== selfId && !connectedIds.has(member.id)) {
      return null;
    }
    return member;
  };

  const p1 = alive(source.p1);
  const rawP2 = alive(source.p2);
  const p2 = rawP2 && (!p1 || rawP2.id !== p1.id) ? rawP2 : null;
  const taken = new Set<string>();
  if (p1) taken.add(p1.id);
  if (p2) taken.add(p2.id);

  const spectators: LobbyMember[] = [];
  if (Array.isArray(source.spectators)) {
    for (const entry of source.spectators) {
      const valid = alive(entry);
      if (!valid || taken.has(valid.id)) continue;
      taken.add(valid.id);
      spectators.push(valid);
      if (spectators.length >= 16) break;
    }
  }

  const rawPhase = source.phase;
  const phase: LobbyPhase = p1 && (
    rawPhase === "waiting" || rawPhase === "playing" || rawPhase === "paused" || rawPhase === "over"
  ) ? rawPhase : "idle";

  return {
    p1,
    p2,
    spectators,
    phase,
    waitUntil: phase === "waiting" && typeof source.waitUntil === "number" ? source.waitUntil : undefined,
    score: typeof source.score === "number" ? source.score : undefined,
    status: typeof source.status === "string" ? source.status : undefined,
  };
}

function withMember(
  base: CabinetLobby,
  member: LobbyMember,
  target: LobbyRole | "remove",
): CabinetLobby {
  const p1 = base.p1?.id === member.id ? null : base.p1;
  const p2 = base.p2?.id === member.id ? null : base.p2;
  const spectators = base.spectators.filter(entry => entry.id !== member.id);

  if (target === "p1") {
    return { ...base, p1: member, p2, spectators };
  }
  if (target === "p2") {
    return { ...base, p1, p2: member, spectators };
  }
  if (target === "spectator") {
    return { ...base, p1, p2, spectators: [...spectators.slice(-15), member] };
  }
  const nextPhase = !p1 ? "idle" : base.phase;
  return {
    ...base,
    p1,
    p2,
    spectators,
    phase: nextPhase,
    waitUntil: nextPhase === "waiting" ? base.waitUntil : undefined,
  };
}

export function useCabinetPresence(slug: string) {
  const [rawLobby] = useRoomLiveState<CabinetLobby>(slug, "lobby", EMPTY_LOBBY);
  const { players, selfId, connected } = useWorld();
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 2000);
    return () => window.clearInterval(id);
  }, []);

  const connectedIds = useMemo(() => {
    if (!connected) return undefined;
    return new Set(Object.keys(players));
  }, [connected, players]);

  return useMemo(
    () => pruneLobby(rawLobby, now, connectedIds, selfId),
    [rawLobby, now, connectedIds, selfId],
  );
}

export function useCabinetLobby(slug: string, maxPlayers: 1 | 2) {
  const [rawLobby, setRawLobby] = useRoomLiveState<CabinetLobby>(slug, "lobby", EMPTY_LOBBY);
  const emit = useEmitRoomEvent(slug);
  const { players, selfId, selfPlayer, connected } = useWorld();
  const [now, setNow] = useState(() => Date.now());

  const selfName = selfPlayer?.name?.trim() || "Guest";
  const desiredRoleRef = useRef<LobbyRole>("spectator");
  const lobbyRef = useRef<CabinetLobby | null>(null);
  const lastRawRef = useRef<CabinetLobby>(rawLobby);
  const selfInfoRef = useRef({ id: selfId, name: selfName, connectedIds: undefined as Set<string> | undefined });
  const emitRef = useRef(emit);
  emitRef.current = emit;

  const connectedIds = useMemo(() => {
    if (!connected) return undefined;
    return new Set(Object.keys(players));
  }, [connected, players]);

  const lobby = useMemo(
    () => pruneLobby(rawLobby, now, connectedIds, selfId),
    [rawLobby, now, connectedIds, selfId],
  );

  // Refresh lobbyRef on first render and whenever authoritative room state
  // changes, without clobbering immediate slot events during local renders.
  if (lobbyRef.current === null || rawLobby !== lastRawRef.current) {
    lastRawRef.current = rawLobby;
    lobbyRef.current = lobby;
  } else {
    lobbyRef.current = pruneLobby(lobbyRef.current, now, connectedIds, selfId);
  }
  selfInfoRef.current = { id: selfId, name: selfName, connectedIds };

  const role: LobbyRole = lobby.p1?.id === selfId
    ? "p1"
    : lobby.p2?.id === selfId
      ? "p2"
      : "spectator";

  const commit = useCallback((transform: (current: CabinetLobby, ts: number) => CabinetLobby) => {
    const ts = Date.now();
    const { id, connectedIds: ids } = selfInfoRef.current;
    const fresh = pruneLobby(lobbyRef.current ?? EMPTY_LOBBY, ts, ids, id);
    const next = transform(fresh, ts);
    lobbyRef.current = next;
    setNow(ts);
    setRawLobby(next);
  }, [setRawLobby]);
  const commitRef = useRef(commit);
  commitRef.current = commit;

  // Merge slot events immediately so concurrent heartbeats never clobber another guest's join.
  useRoomEvent<SlotEvent>(slug, "slot", (payload, meta) => {
    if (meta.senderId === selfInfoRef.current.id || !payload || !isMember(payload.member)) return;
    const ts = Date.now();
    const fresh = pruneLobby(lobbyRef.current ?? EMPTY_LOBBY, ts, selfInfoRef.current.connectedIds, selfInfoRef.current.id);
    if (payload.action === "leave") {
      lobbyRef.current = withMember(fresh, payload.member, "remove");
    } else if (payload.action === "join") {
      if (payload.role === "p1" && (!fresh.p1 || fresh.p1.id === payload.member.id)) {
        lobbyRef.current = withMember(fresh, payload.member, "p1");
      } else if (payload.role === "p2" && maxPlayers === 2 && (!fresh.p2 || fresh.p2.id === payload.member.id)) {
        lobbyRef.current = withMember(fresh, payload.member, "p2");
      }
    } else if (payload.action === "spectate") {
      lobbyRef.current = withMember(fresh, payload.member, "spectator");
    }
  });

  // Join as spectator on mount, heartbeat periodically, and leave cleanly on unmount.
  useEffect(() => {
    desiredRoleRef.current = "spectator";
    const joinAsSpectator = () => {
      const { id, name } = selfInfoRef.current;
      if (!id) return;
      const member: LobbyMember = { id, name, ts: Date.now() };
      commitRef.current(current => withMember(current, member, "spectator"));
      emitRef.current("slot", { action: "spectate", role: "spectator", member } satisfies SlotEvent);
    };
    joinAsSpectator();

    const heartbeat = window.setInterval(() => {
      const ts = Date.now();
      setNow(ts);
      const { id, name } = selfInfoRef.current;
      if (!id) return;
      const member: LobbyMember = { id, name, ts };
      const desired = desiredRoleRef.current;
      commitRef.current(current => {
        if (desired === "p1" && (!current.p1 || current.p1.id === id)) {
          return withMember(current, member, "p1");
        }
        if (desired === "p2" && maxPlayers === 2 && (!current.p2 || current.p2.id === id)) {
          return withMember(current, member, "p2");
        }
        desiredRoleRef.current = "spectator";
        return withMember(current, member, "spectator");
      });
    }, HEARTBEAT_MS);

    return () => {
      window.clearInterval(heartbeat);
      const { id, name } = selfInfoRef.current;
      if (!id) return;
      const wasActiveHost = lobbyRef.current.p1?.id === id &&
        (lobbyRef.current.phase === "playing" || lobbyRef.current.phase === "waiting" || lobbyRef.current.phase === "paused");
      if (wasActiveHost) {
        emitRef.current("host-left", { id });
      }
      const member: LobbyMember = { id, name, ts: Date.now() };
      emitRef.current("slot", { action: "leave", role: desiredRoleRef.current, member } satisfies SlotEvent);
      commitRef.current(current => withMember(current, member, "remove"));
    };
  }, [slug, maxPlayers]);

  // Recover if a concurrent stale heartbeat temporarily dropped our claimed seat.
  useEffect(() => {
    const desired = desiredRoleRef.current;
    if (desired === "spectator") return;
    const { id, name } = selfInfoRef.current;
    if (!id) return;
    const droppedP1 = desired === "p1" && !lobby.p1;
    const droppedP2 = desired === "p2" && maxPlayers === 2 && !lobby.p2 &&
      lobby.phase !== "playing" && lobby.phase !== "paused";
    if (!droppedP1 && !droppedP2) return;
    const timer = window.setTimeout(() => {
      const ts = Date.now();
      const member: LobbyMember = { id, name, ts };
      commitRef.current(current => {
        if (desired === "p1" && (!current.p1 || current.p1.id === id)) {
          return withMember(current, member, "p1");
        }
        if (desired === "p2" && maxPlayers === 2 && (!current.p2 || current.p2.id === id)) {
          return withMember(current, member, "p2");
        }
        return current;
      });
    }, 250);
    return () => window.clearTimeout(timer);
  }, [lobby, maxPlayers]);

  const joinSlot = useCallback((): LobbyRole | null => {
    const { id, name } = selfInfoRef.current;
    if (!id) return null;
    const ts = Date.now();
    const fresh = pruneLobby(lobbyRef.current, ts, selfInfoRef.current.connectedIds, id);
    const locked = fresh.phase === "playing" || fresh.phase === "paused";
    let target: LobbyRole | null = null;
    if (!fresh.p1 || fresh.p1.id === id) {
      target = "p1";
    } else if (maxPlayers === 2 && !locked && (!fresh.p2 || fresh.p2.id === id)) {
      target = "p2";
    }
    if (!target) return null;
    desiredRoleRef.current = target;
    const member: LobbyMember = { id, name, ts };
    commitRef.current(current => withMember(current, member, target!));
    emitRef.current("slot", { action: "join", role: target, member } satisfies SlotEvent);
    return target;
  }, [maxPlayers]);

  const leaveSlot = useCallback(() => {
    const { id, name } = selfInfoRef.current;
    if (!id) return;
    const wasActiveHost = lobbyRef.current.p1?.id === id &&
      (lobbyRef.current.phase === "playing" || lobbyRef.current.phase === "waiting" || lobbyRef.current.phase === "paused");
    if (wasActiveHost) {
      emit("host-left", { id });
    }
    desiredRoleRef.current = "spectator";
    const member: LobbyMember = { id, name, ts: Date.now() };
    commit(current => {
      const next = withMember(current, member, "spectator");
      if (!next.p1) {
        return { ...next, phase: "idle", waitUntil: undefined };
      }
      return next;
    });
    emit("slot", { action: "spectate", role: "spectator", member } satisfies SlotEvent);
  }, [commit, emit]);

  const updatePhase = useCallback((
    phase: LobbyPhase,
    extra?: { waitUntil?: number; score?: number; status?: string },
  ) => {
    const { id, name } = selfInfoRef.current;
    if (!id) return;
    commit(current => {
      if (current.p1?.id !== id) return current;
      return {
        ...current,
        p1: { id, name, ts: Date.now() },
        phase,
        waitUntil: phase === "waiting" ? extra?.waitUntil : undefined,
        score: extra?.score ?? current.score,
        status: extra?.status ?? current.status,
      };
    });
  }, [commit]);

  const rosterLocked = lobby.phase === "playing" || lobby.phase === "paused";
  const canJoin = (role === "spectator" && (!lobby.p1 || (maxPlayers === 2 && !rosterLocked && !lobby.p2))) ||
    (role === "p2" && !lobby.p1);

  return {
    lobby,
    role,
    canJoin,
    selfId,
    selfName,
    joinSlot,
    leaveSlot,
    updatePhase,
  };
}

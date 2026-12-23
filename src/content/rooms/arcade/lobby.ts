"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useEmitRoomEvent, useRoomEvent, useRoomLiveState, useWorld } from "@sdk";

export const LOBBY_TTL_MS = 10_000;
export const HEARTBEAT_MS = 3_500;
export const SNAP_INTERVAL_MS = 85;
export const WAIT_FOR_P2_MS = 4_000;
export const HOST_TIMEOUT_MS = 4_000;
export const CHEER_COOLDOWN_MS = 1_000;
const MAX_SPECTATORS = 16;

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

export interface SlotEvent {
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
    const nextPhase = !p1 ? "idle" : base.phase;
    return {
      ...base,
      p1,
      p2,
      spectators: [...spectators.slice(-(MAX_SPECTATORS - 1)), member],
      phase: nextPhase,
      waitUntil: nextPhase === "waiting" ? base.waitUntil : undefined,
    };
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

function memberTimestamp(lobby: CabinetLobby, id: string): number {
  if (lobby.p1?.id === id) return lobby.p1.ts;
  if (lobby.p2?.id === id) return lobby.p2.ts;
  const spec = lobby.spectators.find(entry => entry.id === id);
  return spec ? spec.ts : -Infinity;
}

export function reconcileLobby(
  raw: unknown,
  slots: Iterable<SlotEvent>,
  now: number,
  maxPlayers: 1 | 2,
  connectedIds?: Set<string>,
  selfId?: string,
): CabinetLobby {
  let merged = pruneLobby(raw, now, connectedIds, selfId);
  const latestByMember = new Map<string, SlotEvent>();
  for (const record of slots) {
    if (!record || !isMember(record.member)) continue;
    const prev = latestByMember.get(record.member.id);
    if (!prev || record.member.ts >= prev.member.ts) {
      latestByMember.set(record.member.id, record);
    }
  }
  const ordered = Array.from(latestByMember.values()).sort((a, b) => {
    const aRank = a.action === "join" ? 1 : 0;
    const bRank = b.action === "join" ? 1 : 0;
    if (aRank !== bRank) return aRank - bRank;
    return a.member.ts - b.member.ts;
  });
  for (const record of ordered) {
    const { action, role, member } = record;
    if (now - member.ts > LOBBY_TTL_MS) continue;
    if (connectedIds && connectedIds.size > 0 && member.id !== selfId && !connectedIds.has(member.id)) {
      continue;
    }
    const existingTs = memberTimestamp(merged, member.id);
    if (action === "leave") {
      if (member.ts >= existingTs) {
        merged = withMember(merged, member, "remove");
      }
      continue;
    }
    if (action === "join") {
      if (member.ts < existingTs) continue;
      if (role === "p1" && (!merged.p1 || merged.p1.id === member.id)) {
        merged = withMember(merged, member, "p1");
      } else if (role === "p2" && maxPlayers === 2 && (!merged.p2 || merged.p2.id === member.id)) {
        merged = withMember(merged, member, "p2");
      }
      continue;
    }
    if (action === "spectate") {
      if (member.ts < existingTs) continue;
      merged = withMember(merged, member, "spectator");
    }
  }
  return merged;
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
  const [slotVersion, setSlotVersion] = useState(0);

  const selfName = selfPlayer?.name?.trim() || "Guest";
  const desiredRoleRef = useRef<LobbyRole>("spectator");
  const slotEventsRef = useRef<Map<string, SlotEvent>>(new Map());
  const selfInfoRef = useRef({ id: selfId, name: selfName, connectedIds: undefined as Set<string> | undefined });
  const emitRef = useRef(emit);
  emitRef.current = emit;

  const connectedIds = useMemo(() => {
    if (!connected) return undefined;
    return new Set(Object.keys(players));
  }, [connected, players]);

  const rawPruned = useMemo(
    () => pruneLobby(rawLobby, now, connectedIds, selfId),
    [rawLobby, now, connectedIds, selfId],
  );

  const lobby = useMemo(() => {
    void slotVersion;
    return reconcileLobby(rawLobby, slotEventsRef.current.values(), now, maxPlayers, connectedIds, selfId);
  }, [rawLobby, slotVersion, now, maxPlayers, connectedIds, selfId]);

  const lobbyRef = useRef<CabinetLobby>(lobby);
  lobbyRef.current = lobby;
  selfInfoRef.current = { id: selfId, name: selfName, connectedIds };

  const role: LobbyRole = lobby.p1?.id === selfId
    ? "p1"
    : lobby.p2?.id === selfId
      ? "p2"
      : "spectator";

  const recordSlot = useCallback((event: SlotEvent, ts: number) => {
    const map = slotEventsRef.current;
    const prev = map.get(event.member.id);
    if (prev && prev.member.ts > event.member.ts) return;
    map.set(event.member.id, event);
    if (map.size > 32) {
      for (const [id, entry] of map) {
        if (ts - entry.member.ts > LOBBY_TTL_MS) map.delete(id);
      }
      while (map.size > 64) {
        const oldest = map.keys().next().value;
        if (oldest === undefined) break;
        map.delete(oldest);
      }
    }
  }, []);

  const commit = useCallback((transform: (current: CabinetLobby, ts: number) => CabinetLobby) => {
    const ts = Date.now();
    const { id, connectedIds: ids } = selfInfoRef.current;
    const fresh = reconcileLobby(lobbyRef.current, slotEventsRef.current.values(), ts, maxPlayers, ids, id);
    const next = transform(fresh, ts);
    lobbyRef.current = next;
    setNow(ts);
    setRawLobby(next);
  }, [maxPlayers, setRawLobby]);
  const commitRef = useRef(commit);
  commitRef.current = commit;

  const announceRole = useCallback(() => {
    const ts = Date.now();
    const { id, name } = selfInfoRef.current;
    if (!id) return;
    const member: LobbyMember = { id, name, ts };
    const desired = desiredRoleRef.current;
    let appliedRole: LobbyRole = "spectator";
    commitRef.current(current => {
      if (desired === "p1" && (!current.p1 || current.p1.id === id)) {
        appliedRole = "p1";
        return withMember(current, member, "p1");
      }
      if (desired === "p2" && maxPlayers === 2 && (!current.p2 || current.p2.id === id)) {
        appliedRole = "p2";
        return withMember(current, member, "p2");
      }
      desiredRoleRef.current = "spectator";
      appliedRole = "spectator";
      return withMember(current, member, "spectator");
    });
    const event: SlotEvent = appliedRole === "spectator"
      ? { action: "spectate", role: "spectator", member }
      : { action: "join", role: appliedRole, member };
    recordSlot(event, ts);
    emitRef.current("slot", event);
  }, [maxPlayers, recordSlot]);
  const announceRoleRef = useRef(announceRole);
  announceRoleRef.current = announceRole;

  // Merge slot events immediately so concurrent heartbeats never clobber another guest's join or spectator presence.
  useRoomEvent<SlotEvent>(slug, "slot", (payload, meta) => {
    if (!meta.senderId || meta.senderId === selfInfoRef.current.id || !payload || !isMember(payload.member)) return;
    if (payload.member.id !== meta.senderId) return;
    const ts = Date.now();
    recordSlot(payload, ts);
    lobbyRef.current = reconcileLobby(
      lobbyRef.current,
      slotEventsRef.current.values(),
      ts,
      maxPlayers,
      selfInfoRef.current.connectedIds,
      selfInfoRef.current.id,
    );
    setSlotVersion(v => v + 1);
  });

  // Join as spectator on mount, heartbeat with jitter, and leave cleanly on unmount.
  useEffect(() => {
    slotEventsRef.current.clear();
    desiredRoleRef.current = "spectator";
    announceRoleRef.current();

    let heartbeatTimer = 0;
    const scheduleHeartbeat = () => {
      const jitter = Math.floor(Math.random() * 450);
      heartbeatTimer = window.setTimeout(() => {
        announceRoleRef.current();
        scheduleHeartbeat();
      }, HEARTBEAT_MS + jitter);
    };
    scheduleHeartbeat();

    return () => {
      window.clearTimeout(heartbeatTimer);
      const { id, name } = selfInfoRef.current;
      if (!id) return;
      const wasActiveHost = lobbyRef.current.p1?.id === id &&
        (lobbyRef.current.phase === "playing" || lobbyRef.current.phase === "waiting" || lobbyRef.current.phase === "paused");
      if (wasActiveHost) {
        emitRef.current("host-left", { id });
      }
      const ts = Date.now();
      const member: LobbyMember = { id, name, ts };
      const leaveEvent: SlotEvent = { action: "leave", role: desiredRoleRef.current, member };
      recordSlot(leaveEvent, ts);
      emitRef.current("slot", leaveEvent);
      commitRef.current(current => withMember(current, member, "remove"));
    };
  }, [slug, maxPlayers, recordSlot]);

  // Re-announce immediately once PartyServer welcome assigns our real guest ID.
  useEffect(() => {
    if (!connected || !selfId || selfId === "local-guest") return;
    announceRoleRef.current();
  }, [slug, maxPlayers, connected, selfId]);

  // Recover if a concurrent stale write temporarily dropped our claimed seat or spectator entry.
  useEffect(() => {
    const desired = desiredRoleRef.current;
    const { id } = selfInfoRef.current;
    if (!id) return;
    const droppedP1 = desired === "p1" && !rawPruned.p1;
    const droppedP2 = desired === "p2" && maxPlayers === 2 && !rawPruned.p2 &&
      rawPruned.phase !== "playing" && rawPruned.phase !== "paused";
    const droppedSpectator = desired === "spectator" &&
      rawPruned.spectators.length < MAX_SPECTATORS &&
      !rawPruned.spectators.some(entry => entry.id === id);
    if (!droppedP1 && !droppedP2 && !droppedSpectator) return;
    const timer = window.setTimeout(() => {
      announceRoleRef.current();
    }, 250);
    return () => window.clearTimeout(timer);
  }, [rawPruned, maxPlayers, connected, selfId]);

  const joinSlot = useCallback((): LobbyRole | null => {
    const { id, name } = selfInfoRef.current;
    if (!id) return null;
    const ts = Date.now();
    const fresh = reconcileLobby(lobbyRef.current, slotEventsRef.current.values(), ts, maxPlayers, selfInfoRef.current.connectedIds, id);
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
    const event: SlotEvent = { action: "join", role: target, member };
    recordSlot(event, ts);
    commitRef.current(current => withMember(current, member, target!));
    emitRef.current("slot", event);
    return target;
  }, [maxPlayers, recordSlot]);

  const leaveSlot = useCallback(() => {
    const { id, name } = selfInfoRef.current;
    if (!id) return;
    const wasActiveHost = lobbyRef.current.p1?.id === id &&
      (lobbyRef.current.phase === "playing" || lobbyRef.current.phase === "waiting" || lobbyRef.current.phase === "paused");
    if (wasActiveHost) {
      emit("host-left", { id });
    }
    desiredRoleRef.current = "spectator";
    const ts = Date.now();
    const member: LobbyMember = { id, name, ts };
    const event: SlotEvent = { action: "spectate", role: "spectator", member };
    recordSlot(event, ts);
    commit(current => withMember(current, member, "spectator"));
    emit("slot", event);
  }, [commit, emit, recordSlot]);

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

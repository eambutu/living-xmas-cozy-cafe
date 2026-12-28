"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  MenuAction, MenuRule, MenuSheet, MenuTabs, TouchPad, useCozySfx, useEmitRoomEvent, useGameInput,
  usePersistentState, useRoomEvent, useWorld,
  type GameDirection, type InteractableOverlayProps, type TouchPadAction,
} from "@sdk";
import {
  CHEER_COOLDOWN_MS, CHEER_KINDS, CHEER_LABELS, HOST_TIMEOUT_MS, SNAP_INTERVAL_MS, WAIT_FOR_P2_MS,
  isCheerKind, safeDisplayName, safeStatusText, shortName, useCabinetLobby,
  type CheerEvent, type CheerKind, type GameSnapshot, type PlayerInputEvent, type RematchEvent,
} from "./lobby";
import styles from "./play.module.css";

export type Painter = (canvas: CanvasRenderingContext2D, time: number) => void;
export type Direction = GameDirection;

export interface GameOptions {
  players?: 1 | 2;
}

export interface Round {
  score: number;
  lives?: number;
  status: string;
  finished: boolean;
  winner?: "p1" | "p2" | "draw";
  p1Score?: number;
  p2Score?: number;
  turn?: (direction: Direction) => void;
  turnP2?: (direction: Direction) => void;
  step: (seconds: number, axis: number, axis2?: number) => void;
  draw: Painter;
  snapshot: () => unknown;
}

interface PlayProps extends InteractableOverlayProps {
  eyebrow?: string;
  title: string;
  hint: string;
  fourWay?: boolean;
  maxPlayers?: 1 | 2;
  multiplayerMode?: "coop" | "versus";
  createGame: (options?: GameOptions) => Round;
  attract: Painter;
  drawSnapshot: (canvas: CanvasRenderingContext2D, data: unknown, time: number) => void;
}

export interface ScoreEntry {
  name: string;
  score: number;
}

export interface WinEntry {
  name: string;
  wins: number;
  matches: number;
}

interface ActiveCheer {
  id: number;
  name: string;
  kind: CheerKind;
}

const leaderboardName = safeDisplayName;

function teamLeaderboardName(p1: string, p2: string) {
  const a = leaderboardName(p1).slice(0, 10).trim();
  const b = leaderboardName(p2).slice(0, 10).trim();
  return leaderboardName(`${a} & ${b}`);
}

// Public KV can contain older or malformed entries. Project just the two
// fields we display before merging with a concurrent player's score.
export function topFive(value: ScoreEntry[], additions: ScoreEntry[] = []) {
  const valid = Array.isArray(value) ? value.filter(entry =>
    typeof entry?.name === "string" && Number.isSafeInteger(entry.score) && entry.score > 0
  ) : [];
  // A retry after a lost PUT response can see the original score already
  // committed. Each distinct name/score pair occupies at most one place.
  const leaders: ScoreEntry[] = [];
  for (const entry of [...valid, ...additions].sort((a, b) => b.score - a.score)) {
    const name = leaderboardName(entry.name);
    if (leaders.some(row => row.name === name && row.score === entry.score)) continue;
    leaders.push({ name, score: entry.score });
    if (leaders.length === 5) break;
  }
  return leaders;
}

export function mergeWins(
  value: WinEntry[],
  winnerName: string | null,
  participants: string[],
): WinEntry[] {
  const byName = new Map<string, WinEntry>();
  if (Array.isArray(value)) {
    for (const entry of value) {
      if (typeof entry?.name !== "string") continue;
      const wins = Number.isSafeInteger(entry.wins) && entry.wins >= 0 ? entry.wins : 0;
      const matches = Number.isSafeInteger(entry.matches) && entry.matches >= wins ? entry.matches : wins;
      const name = leaderboardName(entry.name);
      const existing = byName.get(name);
      if (existing) {
        existing.wins = Math.max(existing.wins, wins);
        existing.matches = Math.max(existing.matches, matches);
      } else if (matches > 0 || wins > 0) {
        byName.set(name, { name, wins, matches });
      }
    }
  }

  const uniqueParticipants = new Set(participants.map(leaderboardName));
  for (const name of uniqueParticipants) {
    const row = byName.get(name) ?? { name, wins: 0, matches: 0 };
    row.matches += 1;
    byName.set(name, row);
  }
  if (winnerName) {
    const name = leaderboardName(winnerName);
    const row = byName.get(name) ?? { name, wins: 0, matches: 0 };
    row.wins += 1;
    if (row.matches < row.wins) row.matches = row.wins;
    byName.set(name, row);
  }

  return [...byName.values()]
    .sort((a, b) => b.wins - a.wins || a.matches - b.matches || a.name.localeCompare(b.name))
    .slice(0, 12);
}

// A write may fail after the sheet unmounts. Keep the retry list scoped
// to the cabinet for the life of this page, including fast reopens.
const unsavedByCabinet = new Map<string, ScoreEntry[]>();
const listeners = new Set<() => void>();
function subscribe(notify: () => void) {
  listeners.add(notify);
  return () => { listeners.delete(notify); };
}

function setRetries(slug: string, entries: ScoreEntry[]) {
  if (entries.length) unsavedByCabinet.set(slug, entries);
  else unsavedByCabinet.delete(slug);
  for (const notify of listeners) notify();
}

const actionKeys = { " ": "toggle" } as const;
const actions = {
  ready: "Start",
  waiting: "Start Solo",
  playing: "Pause",
  paused: "Resume",
  over: "Restart",
};
type Phase = keyof typeof actions;

interface Handlers {
  toggle: () => void;
  reset: () => void;
  steer: (direction: Direction) => void;
  pause: () => void;
}

export function Play({
  eyebrow = "Backroom Arcade",
  slug, title, hint, fourWay, maxPlayers = 1, multiplayerMode, createGame, attract, drawSnapshot, onClose,
}: PlayProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const handlers = useRef<Handlers | null>(null);
  const [phase, setPhase] = useState<Phase>("ready");
  const [waitSecs, setWaitSecs] = useState(0);
  const [hostLeftNotice, setHostLeftNotice] = useState(false);
  const [p2RematchRequested, setP2RematchRequested] = useState(false);
  const [selfRematchSent, setSelfRematchSent] = useState(false);
  const [boardTab, setBoardTab] = useState<"scores" | "wins">("scores");
  const [cheers, setCheers] = useState<ActiveCheer[]>([]);
  const [cheerCooldown, setCheerCooldown] = useState(false);
  const [hud, setHud] = useState({ score: 0, status: "", lives: undefined as number | undefined, winner: "" });

  const sfx = useCozySfx();
  const emit = useEmitRoomEvent(slug);
  const { players } = useWorld();
  const playersRef = useRef(players);
  playersRef.current = players;
  const { lobby, role, canJoin, selfId, selfName, joinSlot, leaveSlot, updatePhase } = useCabinetLobby(slug, maxPlayers);
  const board = usePersistentState<ScoreEntry[]>(slug, "highscores", []);
  const winsBoard = usePersistentState<WinEntry[]>(slug, "wins", []);
  const leaders = topFive(board.value);
  const winLeaders = mergeWins(winsBoard.value, null, []).filter(row => row.wins > 0).slice(0, 5);
  const unsaved = useSyncExternalStore(subscribe, () => unsavedByCabinet.get(slug), () => undefined);

  const isPlayer = role === "p1" || role === "p2";
  const cheerIdRef = useRef(0);
  const cheerTimersRef = useRef<number[]>([]);
  const lastCheerSentRef = useRef(0);
  const lastCheerSfxRef = useRef(0);
  const lastCheerBySenderRef = useRef<Map<string, number>>(new Map());
  const lastBoardRefreshRef = useRef(0);
  const boardRefreshTimerRef = useRef<number | null>(null);
  const p2RematchRequestedRef = useRef(false);
  p2RematchRequestedRef.current = p2RematchRequested;
  const prevMirrorRef = useRef<{ phase: string; score: number; lives?: number }>({
    phase: "ready",
    score: 0,
    lives: undefined,
  });

  const pushCheer = useCallback((name: string, kind: CheerKind) => {
    const id = ++cheerIdRef.current;
    const cleanName = shortName(name, 10);
    setCheers(prev => [...prev.slice(-2), { id, name: cleanName, kind }]);
    const timer = window.setTimeout(() => {
      setCheers(prev => prev.filter(item => item.id !== id));
      cheerTimersRef.current = cheerTimersRef.current.filter(t => t !== timer);
    }, 2400);
    cheerTimersRef.current.push(timer);
    const now = performance.now();
    if (now - lastCheerSfxRef.current >= 900) {
      lastCheerSfxRef.current = now;
      feedback.current.sfx.playSoftChime();
    }
  }, []);

  useEffect(() => () => {
    for (const timer of cheerTimersRef.current) window.clearTimeout(timer);
    cheerTimersRef.current = [];
    if (boardRefreshTimerRef.current !== null) {
      window.clearTimeout(boardRefreshTimerRef.current);
      boardRefreshTimerRef.current = null;
    }
  }, []);

  const requestRematch = useCallback(() => {
    if (roleRef.current !== "p2" || selfRematchSent) return;
    setSelfRematchSent(true);
    emit("rematch", { action: "request", name: safeDisplayName(selfNameRef.current) } satisfies RematchEvent);
    feedback.current.sfx.playSwitchClick(true);
  }, [emit, selfRematchSent]);

  const input = useGameInput({
    scopeRef: canvas,
    directions: !isPlayer ? "none" : fourWay ? "four-way" : "horizontal",
    actionKeys,
    onDirection: direction => handlers.current?.steer(direction),
    onAction: id => {
      if (id === "join") {
        const joined = joinSlot();
        if (joined) {
          setHostLeftNotice(false);
          setP2RematchRequested(false);
          setSelfRematchSent(false);
          if (joined === "p1") handlers.current?.reset();
          canvas.current?.focus({ preventScroll: true });
        }
        return;
      }
      if (id === "rematch") {
        requestRematch();
        return;
      }
      if (roleRef.current === "p2" && phaseRef.current === "over") {
        requestRematch();
        return;
      }
      handlers.current?.toggle();
    },
    onBlur: () => handlers.current?.pause(),
  });

  useEffect(() => {
    if (!isPlayer) input.clear();
  }, [input, isPlayer]);

  // Clear rematch flags if P2 leaves or role changes.
  useEffect(() => {
    if (!lobby.p2) setP2RematchRequested(false);
    if (role !== "p2") setSelfRematchSent(false);
  }, [lobby.p2, role]);

  // Refs for real-time netcode without restarting the animation loop.
  const roleRef = useRef(role);
  const lobbyRef = useRef(lobby);
  const selfNameRef = useRef(selfName);
  const phaseRef = useRef(phase);
  const remoteAxisRef = useRef(0);
  const remoteTurnRef = useRef<Direction[]>([]);
  const roundP2IdRef = useRef<string | null>(null);
  const mirrorSnapRef = useRef<GameSnapshot | null>(null);
  const mirrorSnapAtRef = useRef(0);
  const lastInputSentRef = useRef(0);
  const lastSentAxisRef = useRef(0);

  roleRef.current = role;
  lobbyRef.current = lobby;
  selfNameRef.current = selfName;
  phaseRef.current = phase;

  async function submit(entries: ScoreEntry[]) {
    const saved = await board.save(current => topFive(current, entries));
    if (!saved) {
      setRetries(slug, topFive(unsavedByCabinet.get(slug) ?? [], entries));
      return false;
    }
    return true;
  }

  async function submitWin(winnerName: string | null, participants: string[]) {
    await winsBoard.save(current => mergeWins(current, winnerName, participants));
  }

  // Keep a running round independent of profile, mute and KV rerenders.
  const feedback = useRef<{
    sfx: typeof sfx;
    emit: typeof emit;
    updatePhase: typeof updatePhase;
    finish: (round: Round, players: 1 | 2, p1Name: string, p2Name?: string) => void;
  }>({ sfx, emit, updatePhase, finish: () => {} });

  useLayoutEffect(() => {
    feedback.current = {
      sfx,
      emit,
      updatePhase,
      finish(round, activePlayers, p1Name, p2Name) {
        const tasks: Promise<unknown>[] = [];
        if (activePlayers === 2 && multiplayerMode === "coop" && p2Name) {
          const team = teamLeaderboardName(p1Name, p2Name);
          if (round.score > 0) {
            tasks.push(submit([{ name: team, score: round.score }]));
          }
        } else if (activePlayers === 2 && multiplayerMode === "versus" && p2Name) {
          let winnerName: string | null = null;
          if (round.winner === "p2") {
            winnerName = p2Name;
          } else if (round.winner === "p1") {
            winnerName = p1Name;
          } else if (round.winner !== "draw") {
            const p1s = round.p1Score ?? 0;
            const p2s = round.p2Score ?? 0;
            if (p2s > p1s) winnerName = p2Name;
            else if (p1s > p2s) winnerName = p1Name;
          }
          const scoreEntries: ScoreEntry[] = [];
          if (typeof round.p1Score === "number" || typeof round.p2Score === "number") {
            if ((round.p1Score ?? 0) > 0) scoreEntries.push({ name: p1Name || "Guest", score: round.p1Score ?? 0 });
            if ((round.p2Score ?? 0) > 0) scoreEntries.push({ name: p2Name || "Guest", score: round.p2Score ?? 0 });
          } else if (round.score > 0) {
            scoreEntries.push({ name: winnerName ?? teamLeaderboardName(p1Name, p2Name), score: round.score });
          }
          if (scoreEntries.length > 0) {
            tasks.push(submit(scoreEntries));
          }
          tasks.push(submitWin(winnerName, [p1Name, p2Name]));
        } else if (round.score > 0) {
          tasks.push(submit([{ name: p1Name || "Guest", score: round.score }]));
        }
        if (tasks.length > 0) {
          void Promise.allSettled(tasks).then(() => {
            emit("board-updated", { at: Date.now() });
          });
        }
      },
    };
  });

  // Receive live leaderboard refresh notifications from the cabinet host (throttled with trailing refresh).
  useRoomEvent<{ at?: number }>(slug, "board-updated", (_payload, meta) => {
    if (meta.senderId === selfId) return;
    const hostId = lobbyRef.current.p1?.id;
    if (!hostId || meta.senderId !== hostId) return;
    const runRefresh = () => {
      lastBoardRefreshRef.current = performance.now();
      void board.refresh();
      if (multiplayerMode === "versus") {
        void winsBoard.refresh();
      }
    };
    const elapsed = performance.now() - lastBoardRefreshRef.current;
    if (elapsed >= 3_000) {
      if (boardRefreshTimerRef.current !== null) {
        window.clearTimeout(boardRefreshTimerRef.current);
        boardRefreshTimerRef.current = null;
      }
      runRefresh();
    } else if (boardRefreshTimerRef.current === null) {
      boardRefreshTimerRef.current = window.setTimeout(() => {
        boardRefreshTimerRef.current = null;
        runRefresh();
      }, 3_000 - elapsed);
    }
  });

  // Receive spectator cheers (verified roster + attribution + per-sender cooldown).
  useRoomEvent<CheerEvent>(slug, "cheer", (payload, meta) => {
    if (meta.senderId === selfId || !meta.senderId || !payload || typeof payload !== "object") return;
    if (!isCheerKind(payload.kind)) return;
    const currentLobby = lobbyRef.current;
    if (meta.senderId === currentLobby.p1?.id || meta.senderId === currentLobby.p2?.id) return;
    const spectator = currentLobby.spectators.find(s => s.id === meta.senderId);
    if (!spectator) return;
    const now = performance.now();
    const lastFromSender = lastCheerBySenderRef.current.get(meta.senderId) ?? 0;
    if (now - lastFromSender < CHEER_COOLDOWN_MS) return;
    if (lastCheerBySenderRef.current.size > 64) {
      lastCheerBySenderRef.current.clear();
    }
    lastCheerBySenderRef.current.set(meta.senderId, now);
    const verifiedName = playersRef.current[meta.senderId]?.name ?? spectator.name;
    pushCheer(safeDisplayName(verifiedName), payload.kind);
  });

  // Receive P2 rematch requests on P1.
  useRoomEvent<RematchEvent>(slug, "rematch", (payload, meta) => {
    if (meta.senderId === selfId || roleRef.current !== "p1" || !payload || typeof payload !== "object") return;
    const p2Id = lobbyRef.current.p2?.id ?? roundP2IdRef.current;
    if (!p2Id || meta.senderId !== p2Id) return;
    if (payload.action === "request" && phaseRef.current === "over") {
      if (!p2RematchRequestedRef.current) {
        p2RematchRequestedRef.current = true;
        setP2RematchRequested(true);
        feedback.current.sfx.playSoftChime();
      }
    } else if (payload.action === "cancel") {
      p2RematchRequestedRef.current = false;
      setP2RematchRequested(false);
    }
  });

  // Receive host snapshots when spectating or playing as P2.
  useRoomEvent<GameSnapshot>(slug, "snap", (snap, meta) => {
    if (meta.senderId === selfId || !snap || typeof snap !== "object") return;
    if (roleRef.current === "p1") return;
    const p1Id = lobbyRef.current.p1?.id;
    if (!p1Id || meta.senderId !== p1Id) return;
    mirrorSnapRef.current = snap;
    mirrorSnapAtRef.current = performance.now();
    setHostLeftNotice(false);
    const safeLives = typeof snap.lives === "number" && Number.isFinite(snap.lives)
      ? Math.max(0, Math.min(9, Math.floor(snap.lives)))
      : undefined;
    const safeScore = typeof snap.score === "number" && Number.isFinite(snap.score)
      ? Math.max(0, Math.floor(snap.score))
      : 0;
    const safeWinner = snap.winner === "p1" || snap.winner === "p2" || snap.winner === "draw"
      ? snap.winner
      : "";

    // Mute-aware audio cues for P2 following authoritative host snapshots.
    const prev = prevMirrorRef.current;
    if (roleRef.current === "p2") {
      if (prev.phase !== "playing" && snap.phase === "playing") {
        feedback.current.sfx.playCoinBeep();
      } else if (snap.phase === "playing" && safeScore > prev.score) {
        feedback.current.sfx.playSoftChime();
      }
      if (
        (typeof safeLives === "number" && typeof prev.lives === "number" && safeLives < prev.lives) ||
        (prev.phase === "playing" && snap.phase === "over")
      ) {
        feedback.current.sfx.playWoodTap();
      }
    }
    prevMirrorRef.current = { phase: snap.phase, score: safeScore, lives: safeLives };

    setHud({
      score: safeScore,
      status: safeStatusText(snap.status),
      lives: safeLives,
      winner: safeWinner,
    });
    if (snap.phase === "playing") {
      setSelfRematchSent(false);
      setPhase("playing");
    } else if (snap.phase === "paused" || snap.phase === "over") {
      setPhase(snap.phase);
    }
  });

  // Receive P2 inputs on the host (P1) — only from the P2 locked at round start.
  useRoomEvent<PlayerInputEvent>(slug, "input", (remoteInput, meta) => {
    if (roleRef.current !== "p1" || !remoteInput || typeof remoteInput !== "object") return;
    const p2Id = roundP2IdRef.current;
    if (!p2Id || meta.senderId !== p2Id) return;
    if (typeof remoteInput.axis === "number") {
      remoteAxisRef.current = Math.max(-1, Math.min(1, remoteInput.axis));
    }
    if (remoteInput.turn === "left" || remoteInput.turn === "right" || remoteInput.turn === "up" || remoteInput.turn === "down") {
      if (remoteTurnRef.current.length < 4) remoteTurnRef.current.push(remoteInput.turn);
    }
  });

  // Graceful round end when host leaves mid-game.
  useRoomEvent<{ id: string }>(slug, "host-left", (_payload, meta) => {
    if (meta.senderId === selfId || roleRef.current === "p1") return;
    const p1Id = lobbyRef.current.p1?.id;
    if (p1Id && meta.senderId !== p1Id) return;
    mirrorSnapRef.current = null;
    setHostLeftNotice(true);
    setSelfRematchSent(false);
    setPhase("over");
  });

  useLayoutEffect(() => {
    canvas.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    const c = canvas.current!.getContext("2d")!;
    c.setTransform(3, 0, 0, 3, 0, 0);

    let state: Phase = "ready";
    let game = createGame({ players: 1 });
    let activePlayers: 1 | 2 = 1;
    let roundP1Name = selfNameRef.current;
    let roundP2Name: string | undefined;
    let waitDeadline = 0;
    let elapsed = 0;
    let last = performance.now();
    let lastSnapSent = 0;
    let frame = 0;
    let nudge = 0;
    let nudgeTime = 0;
    let pendingAxisTimer: number | null = null;
    let pendingTapAxis = 0;
    const pendingTurns: Direction[] = [];
    let pendingTurnTimer: number | null = null;
    let lastToggleAt = 0;
    const MIN_INPUT_MS = 70;

    function change(next: Phase) {
      input.clear();
      nudgeTime = 0;
      state = next;
      setPhase(next);
      last = performance.now();
    }

    function publish() {
      setHud({
        score: game.score,
        lives: game.lives,
        status: game.status,
        winner: game.winner ?? "",
      });
    }

    function broadcastSnap(snapPhase: "playing" | "paused" | "over") {
      const payload: GameSnapshot = {
        t: Math.round(elapsed * 100) / 100,
        phase: snapPhase,
        score: game.score,
        lives: game.lives,
        status: game.status,
        players: activePlayers,
        p1Name: roundP1Name,
        p2Name: roundP2Name,
        winner: game.winner,
        data: game.snapshot(),
      };
      feedback.current.emit("snap", payload);
      lastSnapSent = performance.now();
    }

    function launchRound() {
      const p2 = maxPlayers === 2 ? lobbyRef.current.p2 : null;
      const hasP2 = Boolean(p2);
      activePlayers = hasP2 ? 2 : 1;
      roundP1Name = lobbyRef.current.p1?.name || selfNameRef.current || "Guest";
      roundP2Name = p2?.name;
      roundP2IdRef.current = p2?.id ?? null;
      remoteAxisRef.current = 0;
      remoteTurnRef.current.length = 0;
      game = createGame({ players: activePlayers });
      elapsed = 0;
      setHostLeftNotice(false);
      setP2RematchRequested(false);
      setSelfRematchSent(false);
      setWaitSecs(0);
      publish();
      feedback.current.sfx.playCoinBeep();
      change("playing");
      feedback.current.updatePhase("playing", { score: 0, status: game.status });
      broadcastSnap("playing");
    }

    function toggle() {
      if (roleRef.current !== "p1") return;
      const now = performance.now();
      if ((state === "playing" || state === "paused") && now - lastToggleAt < 200) return;
      if (state === "playing") {
        lastToggleAt = now;
        change("paused");
        feedback.current.updatePhase("paused", { score: game.score, status: game.status });
        broadcastSnap("paused");
        return;
      }
      if (state === "paused") {
        lastToggleAt = now;
        change("playing");
        feedback.current.updatePhase("playing", { score: game.score, status: game.status });
        broadcastSnap("playing");
        return;
      }
      if (state === "waiting") {
        launchRound();
        return;
      }
      // Starting a new round: in 2P cabinets with an open slot, wait briefly for P2.
      if (maxPlayers === 2 && !lobbyRef.current.p2) {
        waitDeadline = Date.now() + WAIT_FOR_P2_MS;
        setHostLeftNotice(false);
        setWaitSecs(Math.ceil(WAIT_FOR_P2_MS / 1000));
        change("waiting");
        feedback.current.updatePhase("waiting", { waitUntil: waitDeadline });
        return;
      }
      launchRound();
    }

    function sendP2Axis(immediate = false) {
      const axis = input.current.x;
      const emitAxis = axis !== 0 ? axis : pendingTapAxis;
      if (!immediate && emitAxis === lastSentAxisRef.current) return;
      const now = performance.now();
      const wait = MIN_INPUT_MS - (now - lastInputSentRef.current);
      if (wait > 0) {
        if (axis !== 0) pendingTapAxis = axis;
        if (pendingAxisTimer === null) {
          pendingAxisTimer = window.setTimeout(() => {
            pendingAxisTimer = null;
            sendP2Axis(true);
          }, wait);
        }
        return;
      }
      if (pendingAxisTimer !== null) {
        window.clearTimeout(pendingAxisTimer);
        pendingAxisTimer = null;
      }
      pendingTapAxis = 0;
      lastSentAxisRef.current = emitAxis;
      lastInputSentRef.current = now;
      feedback.current.emit("input", { axis: emitAxis } satisfies PlayerInputEvent);
      // If a quick tap was released before we sent it, follow up with neutral 0 after MIN_INPUT_MS.
      if (emitAxis !== 0 && axis === 0) {
        pendingAxisTimer = window.setTimeout(() => {
          pendingAxisTimer = null;
          sendP2Axis(true);
        }, MIN_INPUT_MS);
      }
    }

    function sendP2Turn(direction: Direction) {
      const now = performance.now();
      const wait = MIN_INPUT_MS - (now - lastInputSentRef.current);
      if (wait > 0 || pendingTurns.length > 0) {
        if (pendingTurns.length < 2) pendingTurns.push(direction);
        if (pendingTurnTimer === null) {
          pendingTurnTimer = window.setTimeout(() => {
            pendingTurnTimer = null;
            const next = pendingTurns.shift();
            if (next && roleRef.current === "p2") {
              lastInputSentRef.current = performance.now();
              feedback.current.emit("input", { turn: next } satisfies PlayerInputEvent);
              if (pendingTurns.length > 0) {
                pendingTurnTimer = window.setTimeout(() => {
                  pendingTurnTimer = null;
                  const follow = pendingTurns.shift();
                  if (follow && roleRef.current === "p2") {
                    lastInputSentRef.current = performance.now();
                    feedback.current.emit("input", { turn: follow } satisfies PlayerInputEvent);
                  }
                }, MIN_INPUT_MS);
              }
            }
          }, Math.max(1, wait));
        }
        return;
      }
      lastInputSentRef.current = now;
      feedback.current.emit("input", { turn: direction } satisfies PlayerInputEvent);
    }

    function steer(direction: Direction) {
      if (roleRef.current === "p2") {
        if (fourWay) sendP2Turn(direction);
        return;
      }
      if (roleRef.current !== "p1" || state !== "playing") return;
      game.turn?.(direction);
      if (direction === "left" || direction === "right") {
        // A short tap between animation frames must still move the paddle.
        nudge = direction === "right" ? 1 : -1;
        nudgeTime = 0.065;
      }
    }

    function reset() {
      change("ready");
      setWaitSecs(0);
    }

    function pause() {
      if (roleRef.current === "p2") {
        pendingTapAxis = 0;
        pendingTurns.length = 0;
        if (!fourWay) sendP2Axis();
        return;
      }
      if (roleRef.current === "p1" && state === "playing") {
        change("paused");
        feedback.current.updatePhase("paused", { score: game.score, status: game.status });
        broadcastSnap("paused");
      }
    }

    handlers.current = { toggle, reset, steer, pause };
    const unsubscribeP2Axis = input.subscribe(() => {
      if (roleRef.current === "p2" && !fourWay) sendP2Axis();
    });

    function stepHost(now: number) {
      let dt = Math.min(0.25, Math.max(0, (now - last) / 1000));
      if (now > last) last = now;

      if (roleRef.current !== "p1") return;

      if (state === "waiting") {
        const remaining = waitDeadline - Date.now();
        if (lobbyRef.current.p2 || remaining <= 0) {
          launchRound();
        } else {
          setWaitSecs(Math.max(1, Math.ceil(remaining / 1000)));
        }
        return;
      }
      if (state === "paused") {
        if (now - lastSnapSent >= 1500) {
          broadcastSnap("paused");
        }
        return;
      }
      if (state !== "playing") return;

      const { score, status, lives } = game;
      const axis = input.current.x;
      while (remoteTurnRef.current.length > 0) {
        const turn = remoteTurnRef.current.shift()!;
        game.turnP2?.(turn);
      }
      const axis2 = activePlayers === 2 ? remoteAxisRef.current : 0;
      // Substep fast collisions even on slow displays.
      while (dt > 0 && !game.finished) {
        const step = Math.min(1 / 120, dt);
        game.step(step, axis || (nudgeTime > 0 ? nudge : 0), axis2);
        nudgeTime -= step;
        elapsed += step;
        dt -= step;
      }
      if (game.score > score) feedback.current.sfx.playSoftChime();
      if (lives !== game.lives || game.finished) feedback.current.sfx.playWoodTap();
      if (score !== game.score || status !== game.status || lives !== game.lives) publish();
      if (game.finished) {
        change("over");
        broadcastSnap("over");
        feedback.current.updatePhase("over", { score: game.score, status: game.status });
        feedback.current.finish(game, activePlayers, roundP1Name, roundP2Name);
      } else if (now - lastSnapSent >= SNAP_INTERVAL_MS) {
        broadcastSnap("playing");
      }
    }

    let drewOverGame: Round | null = null;

    function animate(now: number) {
      if (roleRef.current !== "p1") {
        last = now;
        // Spectator or P2 mirrors the host's live snapshots.
        const snap = mirrorSnapRef.current;
        const snapAge = now - mirrorSnapAtRef.current;
        if (snap && (snap.phase === "playing" || snap.phase === "paused")) {
          if (snapAge > HOST_TIMEOUT_MS || !lobbyRef.current.p1) {
            mirrorSnapRef.current = null;
            setHostLeftNotice(true);
            setPhase("over");
          } else {
            drawSnapshot(c, snap.data, snap.t + (snap.phase === "playing" ? Math.min(0.1, snapAge / 1000) : 0));
          }
        } else if (snap && snap.phase === "over") {
          drawSnapshot(c, snap.data, snap.t);
        } else {
          attract(c, now / 1000);
        }
        frame = requestAnimationFrame(animate);
        return;
      }

      // Host (P1) simulation & waiting countdown.
      stepHost(now);
      if (state === "waiting" || state === "ready") {
        attract(c, now / 1000);
        drewOverGame = null;
      } else if (state === "playing" || state === "paused") {
        game.draw(c, elapsed);
        drewOverGame = null;
      } else if (drewOverGame !== game) {
        game.draw(c, elapsed);
        drewOverGame = game;
      }
      frame = requestAnimationFrame(animate);
    }

    // Keep host simulation and snapshots progressing when WebGL slows rAF below 10 FPS.
    const fallbackTick = window.setInterval(() => {
      if (document.hidden || roleRef.current !== "p1") return;
      if (state !== "playing" && state !== "waiting" && state !== "paused") return;
      const now = performance.now();
      if (now - last < 100) return;
      stepHost(now);
    }, 100);

    publish();
    frame = requestAnimationFrame(animate);
    return () => {
      handlers.current = null;
      unsubscribeP2Axis();
      cancelAnimationFrame(frame);
      window.clearInterval(fallbackTick);
      if (pendingAxisTimer !== null) window.clearTimeout(pendingAxisTimer);
      if (pendingTurnTimer !== null) window.clearTimeout(pendingTurnTimer);
      input.clear();
    };
  }, [createGame, attract, drawSnapshot, maxPlayers, fourWay, input]);

  function sendCheer(kind: CheerKind) {
    if (role !== "spectator") return;
    const now = performance.now();
    if (now - lastCheerSentRef.current < CHEER_COOLDOWN_MS) return;
    lastCheerSentRef.current = now;
    setCheerCooldown(true);
    const timer = window.setTimeout(() => {
      setCheerCooldown(false);
      cheerTimersRef.current = cheerTimersRef.current.filter(t => t !== timer);
    }, CHEER_COOLDOWN_MS);
    cheerTimersRef.current.push(timer);
    const name = safeDisplayName(selfName);
    pushCheer(name, kind);
    emit("cheer", { kind, name } satisfies CheerEvent);
  }

  const remoteWaiting = role !== "p1" && lobby.phase === "waiting" && lobby.p1;
  const remoteWaitingSecs = remoteWaiting && lobby.waitUntil
    ? Math.max(1, Math.ceil((lobby.waitUntil - Date.now()) / 1000))
    : 0;

  let bannerText = "";
  if (hostLeftNotice) {
    bannerText = "Host left · round ended";
  } else if (role === "p1" && phase === "waiting") {
    bannerText = `Waiting for Player 2… ${waitSecs}s`;
  } else if (remoteWaiting) {
    bannerText = `Starting in ${remoteWaitingSecs}s · Join as P2!`;
  } else if (phase === "paused") {
    bannerText = "Paused";
  } else if (phase === "over") {
    if (role === "p1" && p2RematchRequested && lobby.p2) {
      bannerText = `${shortName(lobby.p2.name, 10)} wants a rematch!`;
    } else {
      bannerText = hud.winner
        ? `${hud.status} · ${hud.score} pts`
        : `Game over · ${hud.score} pts`;
    }
  } else if (role === "p2" && lobby.phase !== "playing") {
    bannerText = "Ready as P2 · Waiting for P1";
  }

  const p1Label = lobby.p1 ? shortName(lobby.p1.name, 10) : "Open";
  const p2Label = lobby.p2 ? shortName(lobby.p2.name, 10) : "Open";
  const joinLabel = !lobby.p1 ? (role === "p2" ? "Take P1" : "Join") : "Join P2";
  const hasTwoPlayers = Boolean(lobby.p1 && lobby.p2);
  const p1PrimaryLabel = phase === "over" && hasTwoPlayers ? "Rematch" : actions[phase];

  const primaryAction: TouchPadAction = role === "p1"
    ? { id: "toggle", label: p1PrimaryLabel, tone: "primary", mode: "tap" }
    : role === "p2" && phase === "over" && lobby.p1
      ? {
          id: "rematch",
          label: selfRematchSent ? "Rematch Ready" : "Rematch",
          tone: "primary",
          mode: "tap",
          disabled: selfRematchSent,
        }
      : canJoin
        ? { id: "join", label: joinLabel, tone: "primary", mode: "tap" }
        : {
            id: "status",
            label: role === "p2" ? (lobby.phase === "playing" ? "Playing P2" : "Ready P2") : "Watching",
            tone: "primary",
            mode: "tap",
            disabled: true,
          };

  return (
    <MenuSheet title={title} eyebrow={eyebrow} onClose={onClose} className={styles.sheet}>
      <div className={styles.lobby} role="region" aria-label="Cabinet lobby">
        <div className={styles.slots}>
          <span className={role === "p1" ? styles.slotSelf : lobby.p1 ? styles.slotFilled : styles.slotOpen}>
            <b>P1</b> {p1Label}
          </span>
          {maxPlayers === 2 && (
            <span className={role === "p2" ? styles.slotSelf : lobby.p2 ? styles.slotFilled : styles.slotOpen}>
              <b>P2</b> {p2Label}
            </span>
          )}
          {lobby.spectators.length > 0 && (
            <span className={styles.watching} aria-label={`${lobby.spectators.length} watching`}>
              {lobby.spectators.length} watching
            </span>
          )}
        </div>
        <div className={styles.lobbyAction}>
          {canJoin ? (
            <MenuAction onClick={() => {
              const joined = joinSlot();
              if (joined) {
                setHostLeftNotice(false);
                setP2RematchRequested(false);
                setSelfRematchSent(false);
                if (joined === "p1") handlers.current?.reset();
                canvas.current?.focus({ preventScroll: true });
              }
            }}>{joinLabel}</MenuAction>
          ) : isPlayer ? (
            <button type="button" className="menu-key" onClick={() => {
              leaveSlot();
              handlers.current?.reset();
            }}>Spectate</button>
          ) : (
            <span className={styles.spectatorTag}>Watching</span>
          )}
        </div>
      </div>

      <div className={styles.tube}>
        <div className={styles.hud}>
          <span>PTS {String(hud.score).padStart(5, "0")}</span>
          <span>{hud.status}</span>
          {hud.lives !== undefined && <span aria-label={hud.lives + " lives"}>{"♥".repeat(hud.lives)}</span>}
        </div>
        <canvas ref={canvas} tabIndex={0} width={960} height={816} aria-label={title + " game"} />
        {cheers.length > 0 && (
          <div className={styles.cheers} aria-live="polite" aria-label="Spectator cheers feed">
            {cheers.map(item => (
              <span key={item.id} className={styles.cheerPill}>
                <b dir="auto">{item.name}</b> {CHEER_LABELS[item.kind]}
              </span>
            ))}
          </div>
        )}
        {bannerText && (
          <div role="status" className={styles.banner}>
            {bannerText}
          </div>
        )}
      </div>

      <TouchPad
        input={input}
        layout={fourWay ? "four-way" : "horizontal"}
        directionsDisabled={!isPlayer}
        focusTargetRef={canvas}
        actions={[primaryAction]}
      />

      {role === "spectator" && (
        <div className={styles.cheerBar} role="group" aria-label="Spectator cheers">
          <span className={styles.cheerPrompt}>Cheer</span>
          {CHEER_KINDS.map(kind => (
            <button
              key={kind}
              type="button"
              className="menu-key"
              disabled={cheerCooldown}
              aria-label={`Cheer ${CHEER_LABELS[kind]}`}
              onClick={() => sendCheer(kind)}
            >
              {CHEER_LABELS[kind]}
            </button>
          ))}
        </div>
      )}

      <p className="menu-note">{hint}</p>
      <p className="menu-note hidden sm:block">
        {role === "p1"
          ? `Arrows / ${fourWay ? "WASD" : "A D"} to steer · Space to ${p1PrimaryLabel.toLowerCase()}`
          : role === "p2"
            ? phase === "over"
              ? "Space to request rematch"
              : `Arrows / ${fourWay ? "WASD" : "A D"} to steer P2`
            : "Tap Join to take an open seat, or cheer from the sidelines."}
      </p>

      <MenuRule>Leaderboard</MenuRule>
      {multiplayerMode === "versus" && (
        <MenuTabs label="Cabinet leaderboard">
          <button
            type="button"
            className="menu-tab"
            aria-pressed={boardTab === "scores"}
            onClick={() => {
              if (boardTab === "scores") return;
              setBoardTab("scores");
              void board.refresh();
            }}
          >
            Top 5
          </button>
          <button
            type="button"
            className="menu-tab"
            aria-pressed={boardTab === "wins"}
            onClick={() => {
              if (boardTab === "wins") return;
              setBoardTab("wins");
              void winsBoard.refresh();
            }}
          >
            2P Wins
          </button>
        </MenuTabs>
      )}

      {multiplayerMode !== "versus" || boardTab === "scores" ? (
        <>
          {leaders.map(({ name, score }, i) => (
            <div key={i} className={styles.rank}>
              <span>{i + 1}</span><strong dir="auto">{name}</strong><b>{score}</b>
            </div>
          ))}
          {!leaders.length && !board.error && (
            <p className="menu-aside">{board.loading ? "Loading…" : "Be first on the board."}</p>
          )}
          {unsaved ? (
            <button type="button" className="menu-key" disabled={board.saving} onClick={() => {
              setRetries(slug, []);
              void submit(unsaved);
            }}>Retry saving score</button>
          ) : board.error && <button type="button" className="menu-key" onClick={board.refresh}>Reload scores</button>}
        </>
      ) : (
        <>
          {winLeaders.map(({ name, wins, matches }, i) => (
            <div key={i} className={styles.rank}>
              <span>{i + 1}</span>
              <strong dir="auto">{name}</strong>
              <b>{wins}W / {matches}G</b>
            </div>
          ))}
          {!winLeaders.length && !winsBoard.error && (
            <p className="menu-aside">{winsBoard.loading ? "Loading…" : "Finish a 2P match to claim the crown."}</p>
          )}
          {winsBoard.error && <button type="button" className="menu-key" onClick={winsBoard.refresh}>Reload wins</button>}
        </>
      )}
    </MenuSheet>
  );
}

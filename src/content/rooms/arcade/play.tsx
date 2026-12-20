"use client";

import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  MenuAction, MenuRule, MenuSheet, useCozySfx, useEmitRoomEvent, usePersistentState, useRoomEvent,
  type InteractableOverlayProps,
} from "@sdk";
import {
  HOST_TIMEOUT_MS, SNAP_INTERVAL_MS, WAIT_FOR_P2_MS,
  safeDisplayName, safeStatusText, shortName, useCabinetLobby,
  type GameSnapshot, type PlayerInputEvent,
} from "./lobby";
import styles from "./play.module.css";

export type Painter = (canvas: CanvasRenderingContext2D, time: number) => void;
export type Direction = "left" | "right" | "up" | "down";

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
  title: string;
  hint: string;
  fourWay?: boolean;
  maxPlayers?: 1 | 2;
  multiplayerMode?: "coop" | "versus";
  createGame: (options?: GameOptions) => Round;
  attract: Painter;
  drawSnapshot: (canvas: CanvasRenderingContext2D, data: unknown, time: number) => void;
}

interface ScoreEntry {
  name: string;
  score: number;
}

const leaderboardName = safeDisplayName;

function teamLeaderboardName(p1: string, p2: string) {
  const a = leaderboardName(p1).slice(0, 10).trim();
  const b = leaderboardName(p2).slice(0, 10).trim();
  return leaderboardName(`${a} & ${b}`);
}

// Public KV can contain older or malformed entries. Project just the two
// fields we display before merging with a concurrent player's score.
function topFive(value: ScoreEntry[], additions: ScoreEntry[] = []) {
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

const keys = new Map<string, Direction>([
  ["a", "left"], ["arrowleft", "left"], ["d", "right"], ["arrowright", "right"],
  ["w", "up"], ["arrowup", "up"], ["s", "down"], ["arrowdown", "down"],
]);
const arrows = { left: "←", up: "↑", down: "↓", right: "→" };
const actions = {
  ready: "Start",
  waiting: "Start Solo",
  playing: "Pause",
  paused: "Resume",
  over: "Restart",
};
type Phase = keyof typeof actions;

interface Controls {
  toggle: () => void;
  startNow: () => void;
  reset: () => void;
  press: (id: string, direction: Direction) => void;
  release: (id: string) => void;
}

export function Play({
  slug, title, hint, fourWay, maxPlayers = 1, multiplayerMode, createGame, attract, drawSnapshot, onClose,
}: PlayProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const controls = useRef<Controls | null>(null);
  const [phase, setPhase] = useState<Phase>("ready");
  const [waitSecs, setWaitSecs] = useState(0);
  const [hostLeftNotice, setHostLeftNotice] = useState(false);
  const [hud, setHud] = useState({ score: 0, status: "", lives: undefined as number | undefined, winner: "" });

  const sfx = useCozySfx();
  const emit = useEmitRoomEvent(slug);
  const { lobby, role, canJoin, selfId, selfName, joinSlot, leaveSlot, updatePhase } = useCabinetLobby(slug, maxPlayers);
  const board = usePersistentState<ScoreEntry[]>(slug, "highscores", []);
  const leaders = topFive(board.value);
  const unsaved = useSyncExternalStore(subscribe, () => unsavedByCabinet.get(slug), () => undefined);

  // Refs for real-time netcode without restarting the animation loop.
  const roleRef = useRef(role);
  const lobbyRef = useRef(lobby);
  const selfNameRef = useRef(selfName);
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

  async function submit(entries: ScoreEntry[]) {
    const saved = await board.save(current => topFive(current, entries));
    if (!saved) setRetries(slug, topFive(unsavedByCabinet.get(slug) ?? [], entries));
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
        if (round.score <= 0) return;
        if (activePlayers === 2 && multiplayerMode === "coop" && p2Name) {
          void submit([{ name: teamLeaderboardName(p1Name, p2Name), score: round.score }]);
          return;
        }
        if (activePlayers === 2 && multiplayerMode === "versus" && p2Name) {
          let winnerName: string;
          if (round.winner === "p2") {
            winnerName = p2Name;
          } else if (round.winner === "p1") {
            winnerName = p1Name;
          } else {
            const p1s = round.p1Score ?? 0;
            const p2s = round.p2Score ?? 0;
            winnerName = p2s > p1s
              ? p2Name
              : p1s > p2s
                ? p1Name
                : teamLeaderboardName(p1Name, p2Name);
          }
          void submit([{ name: winnerName, score: round.score }]);
          return;
        }
        void submit([{ name: p1Name || "Guest", score: round.score }]);
      },
    };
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
    const safeWinner = snap.winner === "p1" || snap.winner === "p2" || snap.winner === "draw"
      ? snap.winner
      : "";
    setHud({
      score: typeof snap.score === "number" && Number.isFinite(snap.score) ? Math.max(0, Math.floor(snap.score)) : 0,
      status: safeStatusText(snap.status),
      lives: safeLives,
      winner: safeWinner,
    });
    if (snap.phase === "playing" || snap.phase === "paused" || snap.phase === "over") {
      setPhase(snap.phase);
    }
  });

  // Receive P2 inputs on the host (P1) — only from the P2 locked at round start.
  useRoomEvent<PlayerInputEvent>(slug, "input", (input, meta) => {
    if (roleRef.current !== "p1" || !input || typeof input !== "object") return;
    const p2Id = roundP2IdRef.current;
    if (!p2Id || meta.senderId !== p2Id) return;
    if (typeof input.axis === "number") {
      remoteAxisRef.current = Math.max(-1, Math.min(1, input.axis));
    }
    if (input.turn === "left" || input.turn === "right" || input.turn === "up" || input.turn === "down") {
      if (remoteTurnRef.current.length < 4) remoteTurnRef.current.push(input.turn);
    }
  });

  // Graceful round end when host leaves mid-game.
  useRoomEvent<{ id: string }>(slug, "host-left", (_payload, meta) => {
    if (meta.senderId === selfId || roleRef.current === "p1") return;
    const p1Id = lobbyRef.current.p1?.id;
    if (p1Id && meta.senderId !== p1Id) return;
    mirrorSnapRef.current = null;
    setHostLeftNotice(true);
    setPhase("over");
  });

  useLayoutEffect(() => {
    canvas.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    const sheet = canvas.current!.closest(".menu-sheet");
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
    const held = new Map<string, Direction>();
    let nudge = 0;
    let nudgeTime = 0;
    let pendingAxisTimer: number | null = null;
    let pendingTapAxis = 0;
    const pendingTurns: Direction[] = [];
    let pendingTurnTimer: number | null = null;
    let lastToggleAt = 0;
    const MIN_INPUT_MS = 70;

    function change(next: Phase) {
      held.clear();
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
      let axis = 0;
      for (const direction of held.values()) {
        if (direction === "right") axis = 1;
        if (direction === "left") axis = -1;
      }
      if (axis !== 0) pendingTapAxis = axis;
      const emitAxis = axis !== 0 ? axis : pendingTapAxis;
      if (!immediate && emitAxis === lastSentAxisRef.current) return;
      const now = performance.now();
      const wait = MIN_INPUT_MS - (now - lastInputSentRef.current);
      if (wait > 0) {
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

    function press(id: string, direction: Direction) {
      if (roleRef.current === "p2") {
        held.set(id, direction);
        if (fourWay) {
          sendP2Turn(direction);
        } else {
          sendP2Axis(true);
        }
        return;
      }
      if (roleRef.current !== "p1" || state !== "playing") return;
      held.set(id, direction);
      game.turn?.(direction);
      if (direction === "left" || direction === "right") {
        // A short tap between animation frames must still move the paddle.
        nudge = direction === "right" ? 1 : -1;
        nudgeTime = 0.065;
      }
    }

    function release(id: string) {
      held.delete(id);
      if (roleRef.current === "p2" && !fourWay) {
        sendP2Axis(true);
      }
    }

    function reset() {
      change("ready");
      setWaitSecs(0);
    }

    controls.current = { toggle, startNow: launchRound, reset, press, release };

    function key(event: KeyboardEvent) {
      const name = event.key.toLowerCase();
      const direction = keys.get(name);
      if (!direction && name !== " ") return;
      // A held key can be released after tabbing into a different menu.
      if (event.type === "keyup") release(name);
      const target = event.target;
      // Clicking non-focusable artwork or the score bar sends subsequent
      // keystrokes to the body. Other focused UI keeps its own shortcuts.
      if (!(target instanceof HTMLElement)) return;
      if (!(target instanceof HTMLBodyElement) && !sheet?.contains(target)) return;
      if (name === " " && target.closest("button")) return;
      if (event.metaKey || event.ctrlKey || event.altKey ||
        target.closest("input,textarea,select,[contenteditable]")) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.type === "keyup" || event.repeat) return;
      if (direction) press(name, direction);
      else toggle();
    }

    function pause() {
      if (roleRef.current === "p2") {
        held.clear();
        pendingTapAxis = 0;
        pendingTurns.length = 0;
        if (!fourWay) sendP2Axis(true);
        return;
      }
      if (roleRef.current === "p1" && state === "playing") {
        change("paused");
        feedback.current.updatePhase("paused", { score: game.score, status: game.status });
        broadcastSnap("paused");
      }
    }

    function animate(now: number) {
      let dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
      last = now;

      if (roleRef.current !== "p1") {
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
      if (state === "waiting") {
        attract(c, now / 1000);
        const remaining = waitDeadline - Date.now();
        if (lobbyRef.current.p2 || remaining <= 0) {
          launchRound();
        } else {
          setWaitSecs(Math.max(1, Math.ceil(remaining / 1000)));
        }
      } else if (state === "ready") {
        attract(c, now / 1000);
      } else if (state === "paused") {
        game.draw(c, elapsed);
        if (now - lastSnapSent >= 1500) {
          broadcastSnap("paused");
        }
      } else if (state === "playing") {
        const { score, status, lives } = game;
        let axis = 0;
        for (const direction of held.values()) {
          if (direction === "right") axis = 1;
          if (direction === "left") axis = -1;
        }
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
        game.draw(c, elapsed);
        if (game.score > score) feedback.current.sfx.playSoftChime();
        if (lives !== game.lives) feedback.current.sfx.playWoodTap();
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
      frame = requestAnimationFrame(animate);
    }

    publish();
    frame = requestAnimationFrame(animate);
    window.addEventListener("keydown", key, true);
    window.addEventListener("keyup", key, true);
    window.addEventListener("blur", pause);
    return () => {
      controls.current = null;
      cancelAnimationFrame(frame);
      if (pendingAxisTimer !== null) window.clearTimeout(pendingAxisTimer);
      if (pendingTurnTimer !== null) window.clearTimeout(pendingTurnTimer);
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("keyup", key, true);
      window.removeEventListener("blur", pause);
    };
  }, [createGame, attract, drawSnapshot, maxPlayers, fourWay]);

  const directions: Direction[] = fourWay ? ["left", "up", "down", "right"] : ["left", "right"];
  const isPlayer = role === "p1" || role === "p2";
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
    bannerText = hud.winner
      ? `${hud.status} · ${hud.score} pts`
      : `Game over · ${hud.score} pts`;
  } else if (role === "p2" && lobby.phase !== "playing") {
    bannerText = "Ready as P2 · Waiting for P1";
  }

  const p1Label = lobby.p1 ? shortName(lobby.p1.name, 10) : "Open";
  const p2Label = lobby.p2 ? shortName(lobby.p2.name, 10) : "Open";
  const joinLabel = !lobby.p1 ? "Join" : "Join P2";

  return (
    <MenuSheet title={title} eyebrow="Backroom Arcade" onClose={onClose} className={styles.sheet}>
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
                if (joined === "p1") controls.current?.reset();
                canvas.current?.focus({ preventScroll: true });
              }
            }}>{joinLabel}</MenuAction>
          ) : isPlayer ? (
            <button type="button" className="menu-key" onClick={() => {
              leaveSlot();
              controls.current?.reset();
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
        {bannerText && (
          <div role="status" className={styles.banner}>
            {bannerText}
          </div>
        )}
      </div>

      <div className={styles.controls}>
        {directions.map(direction => (
          <button key={direction} type="button" className="menu-key" aria-label={direction}
            disabled={!isPlayer}
            onPointerDown={event => {
              event.preventDefault();
              canvas.current?.focus({ preventScroll: true });
              event.currentTarget.setPointerCapture(event.pointerId);
              controls.current?.press(String(event.pointerId), direction);
            }}
            onLostPointerCapture={event => controls.current?.release(String(event.pointerId))}
            onClick={event => {
              if (event.detail === 0) {
                controls.current?.press("tap", direction);
                controls.current?.release("tap");
              }
            }}
          >{arrows[direction]}</button>
        ))}
        {role === "p1" ? (
          <MenuAction onClick={() => controls.current?.toggle()}>{actions[phase]}</MenuAction>
        ) : canJoin ? (
          <MenuAction onClick={() => {
            const joined = joinSlot();
            if (joined) {
              setHostLeftNotice(false);
              canvas.current?.focus({ preventScroll: true });
            }
          }}>{joinLabel}</MenuAction>
        ) : (
          <MenuAction disabled>{role === "p2" ? (lobby.phase === "playing" ? "Playing P2" : "Ready P2") : "Watching"}</MenuAction>
        )}
      </div>

      <p className="menu-note">{hint}</p>
      <p className="menu-note hidden sm:block">
        {role === "p1"
          ? `Arrows / ${fourWay ? "WASD" : "A D"} to steer · Space to ${actions[phase].toLowerCase()}`
          : role === "p2"
            ? `Arrows / ${fourWay ? "WASD" : "A D"} to steer P2`
            : "Tap Join to take an open seat, or watch live."}
      </p>

      <MenuRule>Top 5</MenuRule>
      {leaders.map(({ name, score }, i) => (
        <div key={i} className={styles.rank}>
          <span>{i + 1}</span><strong dir="auto">{name}</strong><b>{score}</b>
        </div>
      ))}
      {!leaders.length && !board.error && <p className="menu-aside">{board.loading ? "Loading…" : "Be first on the board."}</p>}
      {unsaved ? (
        <button type="button" className="menu-key" disabled={board.saving} onClick={() => {
          setRetries(slug, []);
          void submit(unsaved);
        }}>Retry saving score</button>
      ) : board.error && <button type="button" className="menu-key" onClick={board.refresh}>Reload scores</button>}
    </MenuSheet>
  );
}

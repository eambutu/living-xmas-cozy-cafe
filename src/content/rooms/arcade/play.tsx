"use client";

import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  MenuAction, MenuRule, MenuSheet, useCozySfx, usePersistentState, useWorld,
  type InteractableOverlayProps,
} from "@sdk";
import styles from "./play.module.css";

export type Painter = (canvas: CanvasRenderingContext2D, time: number) => void;
export type Direction = "left" | "right" | "up" | "down";
export interface Round {
  score: number;
  lives?: number;
  status: string;
  finished: boolean;
  turn?: (direction: Direction) => void;
  step: (seconds: number, axis: number) => void;
  draw: Painter;
}

interface PlayProps extends InteractableOverlayProps {
  title: string;
  hint: string;
  fourWay?: boolean;
  createGame: () => Round;
  attract: Painter;
}

interface ScoreEntry {
  name: string;
  score: number;
}

// Match punctuation within a word, or a sequence of individual letters.
// Joining whole words across spaces would also flag names like Shi T. Wang.
const explicitWords = ["nsfw", "casino", "porn", "xxxsex", "fuck", "shit", "bitch", "nudes"];
const separatedWords = explicitWords.flatMap(word => [
  [...word].join("[^\\p{L}\\s]*"),
  [...word].join("[^\\p{L}]+"),
]);
const explicit = new RegExp("(^|[^\\p{L}])(" + separatedWords.join("|") + ")($|[^\\p{L}])", "iu");
const regions = new Intl.DisplayNames("en", { type: "region", fallback: "none" });

function resemblesLink(text: string) {
  if (/https?:|www\.|@|\.(?:com|net|org|app|dev|xyz|info|biz|shop|store|link|site|online|xxx)\b/.test(text)) return true;
  // Keep dotted names like Mei.Wu unless the suffix is a known region.
  for (const [, code] of text.matchAll(/\.([a-z]{2})\b/g)) {
    if (regions.of(code.toUpperCase())) return true;
  }
  return false;
}

function leaderboardName(value: string) {
  const name = value.normalize("NFKC").replace(/[\p{Cc}\p{Cf}]/gu, "").trim().slice(0, 24);
  // Fold accents only for screening. Preserve the player's spelling on the board.
  const folded = name.normalize("NFD").toLowerCase().replace(/\p{M}/gu, "");
  const compact = folded.replace(/[^\p{L}\p{N}]/gu, "");
  if (!name || resemblesLink(folded) ||
      /buynow|promocode|freecrypto|onlyfans/.test(compact) || explicit.test(folded)) {
    return "Guest";
  }
  return name;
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
const actions = { ready: "Start", playing: "Pause", paused: "Resume", over: "Restart" };
type Phase = keyof typeof actions;

interface Controls {
  toggle: () => void;
  press: (id: string, direction: Direction) => void;
  release: (id: string) => void;
}

export function Play({ slug, title, hint, fourWay, createGame, attract, onClose }: PlayProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const controls = useRef<Controls | null>(null);
  const [phase, setPhase] = useState<Phase>("ready");
  const [hud, setHud] = useState({ score: 0, status: "", lives: undefined as number | undefined });
  const { selfPlayer } = useWorld();
  const sfx = useCozySfx();
  const board = usePersistentState<ScoreEntry[]>(slug, "highscores", []);
  const leaders = topFive(board.value);
  const unsaved = useSyncExternalStore(subscribe, () => unsavedByCabinet.get(slug), () => undefined);

  async function submit(entries: ScoreEntry[]) {
    const saved = await board.save(current => topFive(current, entries));
    if (!saved) setRetries(slug, topFive(unsavedByCabinet.get(slug) ?? [], entries));
  }

  // Keep a running round independent of profile, mute and KV rerenders.
  const feedback = useRef<{ sfx: typeof sfx; finish: (score: number) => void }>({ sfx, finish: () => {} });
  useLayoutEffect(() => {
    feedback.current = { sfx, finish(score) {
      if (score > 0) void submit([{ name: selfPlayer?.name || "Guest", score }]);
    } };
  });

  useLayoutEffect(() => {
    canvas.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    const sheet = canvas.current!.closest(".menu-sheet");
    const c = canvas.current!.getContext("2d")!;
    c.setTransform(3, 0, 0, 3, 0, 0);
    let state: Phase = "ready";
    let game = createGame();
    let elapsed = 0;
    let last = performance.now();
    let frame = 0;
    const held = new Map<string, Direction>();
    let nudge = 0;
    let nudgeTime = 0;

    function change(next: Phase) {
      held.clear();
      nudgeTime = 0;
      state = next;
      setPhase(next);
      last = performance.now();
    }
    function toggle() {
      if (state === "playing") return change("paused");
      if (state !== "paused") {
        game = createGame();
        publish();
        elapsed = 0;
        feedback.current.sfx.playCoinBeep();
      }
      change("playing");
    }
    function press(id: string, direction: Direction) {
      if (state !== "playing") return;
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
    }
    controls.current = { toggle, press, release };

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
      if (state === "playing") change("paused");
    }

    function publish() {
      setHud({ score: game.score, lives: game.lives, status: game.status });
    }
    function animate(now: number) {
      let dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
      last = now;
      if (state === "ready") attract(c, now / 1000);
      if (state === "playing") {
        const { score, status, lives } = game;
        let axis = 0;
        for (const direction of held.values()) {
          if (direction === "right") axis = 1;
          if (direction === "left") axis = -1;
        }
        // Substep fast collisions even on slow displays.
        while (dt > 0 && !game.finished) {
          const step = Math.min(1 / 120, dt);
          game.step(step, axis || (nudgeTime > 0 ? nudge : 0));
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
          feedback.current.finish(game.score);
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
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("keyup", key, true);
      window.removeEventListener("blur", pause);
    };
  }, [createGame, attract]);

  const directions: Direction[] = fourWay ? ["left", "up", "down", "right"] : ["left", "right"];
  return (
    <MenuSheet title={title} eyebrow="Backroom Arcade" onClose={onClose} className={styles.sheet}>
      <div className={styles.tube}>
        <div className={styles.hud}>
          <span>PTS {String(hud.score).padStart(5, "0")}</span>
          <span>{hud.status}</span>
          {hud.lives !== undefined && <span aria-label={hud.lives + " lives"}>{"♥".repeat(hud.lives)}</span>}
        </div>
        <canvas ref={canvas} tabIndex={0} width={960} height={816} aria-label={title + " game"} />
        {(phase === "paused" || phase === "over") && (
          <div role="status" className={styles.banner}>
            {phase === "paused" ? "Paused" : "Game over · " + hud.score + " pts"}
          </div>
        )}
      </div>
      <div className={styles.controls}>
        {directions.map(direction => (
          <button key={direction} type="button" className="menu-key" aria-label={direction}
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
        <MenuAction onClick={() => controls.current?.toggle()}>{actions[phase]}</MenuAction>
      </div>
      <p className="menu-note">{hint}</p>
      <p className="menu-note hidden sm:block">Arrows / {fourWay ? "WASD" : "A D"} to steer · Space to {actions[phase].toLowerCase()}</p>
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

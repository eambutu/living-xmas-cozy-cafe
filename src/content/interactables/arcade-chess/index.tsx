"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import {
  defineInteractable, MenuAction, MenuSheet, MenuTabs, Scenery, useCozySfx,
  type InteractableOverlayProps, type Model,
} from "@sdk";
import { bistro } from "../../rooms/arcade/bistro";
import { chooseMove, files, game, isWhite, play, square, type Move } from "./chess";
import { chessboard } from "./model";
import { Piece } from "./Piece";
import styles from "./board.module.css";

const names: Record<string, string> = { p: "pawn", n: "knight", b: "bishop", r: "rook", q: "queen", k: "king" };
const title = "Candlelit Chess";

// The canvas and HUD are separate React roots. Keep one local match until reload.
let match = { state: game(), solo: true };
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function update(change: Partial<typeof match>) {
  match = { ...match, ...change };
  listeners.forEach(listener => listener());
}

function Table() {
  const board = useSyncExternalStore(subscribe, () => match.state.board);
  const build = useCallback((m: Model) => chessboard(m, board), [board]);
  return <Scenery build={build} />;
}

function Play({ onClose }: InteractableOverlayProps) {
  const { state, solo } = useSyncExternalStore(subscribe, () => match);
  const { board, white, moves, check, last, result } = state;
  const [selected, select] = useState<number>();
  const [promotion, setPromotion] = useState<Move[]>([]);
  const { playWoodTap } = useCozySfx();
  const thinking = solo && !white && !result;
  const targets = moves.filter(m => m.from === selected);

  useEffect(() => {
    if (!thinking) return;
    const timer = window.setTimeout(() => {
      if (match.state !== state || !match.solo) return;
      const reply = chooseMove(state);
      if (reply) update({ state: play(state, reply) });
    }, 650);
    return () => window.clearTimeout(timer);
  }, [thinking, state]);

  function clear() {
    select(undefined);
    setPromotion([]);
  }

  function commit(move: Move) {
    clear();
    update({ state: play(state, move) });
    playWoodTap();
  }

  function tap(index: number) {
    const options = targets.filter(m => m.to === index);
    if (options.length > 1) setPromotion(options);
    else if (options.length) commit(options[0]);
    else select(selected === index ? undefined : index);
  }

  const turn = thinking ? "Pip is thinking…" : (white ? "White" : "Black") + " to move";
  const message = result || (check ? "Check · " : "") + turn;
  return (
    <MenuSheet title={title} eyebrow="Backroom Arcade" onClose={onClose} className={styles.sheet}>
      <div className="mb-1.5 flex min-h-6 items-center justify-between gap-2">
        <strong role="status" className="font-serif text-base text-[#214d40]">{message}</strong>
        {last && !result && <span className="menu-note font-mono">{square(last.from)} → {square(last.to)}</span>}
      </div>
      <div className={styles.frame}>
        <div role="group" aria-label="Chessboard" className="grid grid-cols-8 outline outline-[#e9b864]">
          {board.split("").map((piece, i) => {
            const dark = (i % 8 + Math.floor(i / 8)) % 2;
            const empty = piece === ".";
            const label = empty ? "empty" : (isWhite(piece) ? "White " : "Black ") + names[piece.toLowerCase()];
            const target = targets.some(m => m.to === i);
            const recent = last && (i === last.from || i === last.to);
            const active = selected === i;
            const fill = active ? "#f5bb53" : recent ? (dark ? "#b08541" : "#f6d984") : dark ? "#52816a" : "#f6e3bb";
            return (
              <button key={i} type="button" aria-label={square(i) + ", " + label + (target ? ", legal move" : "")}
                aria-pressed={active} disabled={thinking || !!promotion.length || (!target && !moves.some(m => m.from === i))}
                className="relative grid aspect-square w-full touch-manipulation place-items-center text-[9px] font-bold leading-none enabled:hover:brightness-110 focus-visible:z-10"
                style={{ backgroundColor: fill, color: dark && !active ? "#fff8d9" : "#704628" }}
                onClick={() => tap(i)}>
                {i % 8 === 0 && <span className="absolute top-0.5 left-0.5">{8 - i / 8}</span>}
                {i >= 56 && <span className="absolute right-0.5 bottom-0.5">{files[i % 8]}</span>}
                {!empty && <Piece piece={piece} />}
                {target && <span className={empty
                  ? "absolute size-[30%] rounded-full bg-[#803627] ring-2 ring-[#fff2c4]"
                  : "absolute inset-0.5 rounded-full border-[3px] border-[#a83224] ring-1 ring-[#fff2c4]"} />}
              </button>
            );
          })}
        </div>
        {!!promotion.length && (
          <div role="group" aria-label="Promote pawn" className="absolute inset-0 grid place-content-center gap-2 bg-[#351e15bb] text-center text-white">
            <strong>Promote pawn to</strong>
            <div className="flex gap-1">
              {promotion.map(move => (
                <button key={move.promote} type="button" className="size-14 rounded bg-[#f6e3bb]"
                  aria-label={names[move.promote!]} onClick={() => commit(move)}>
                  <Piece piece={white ? move.promote!.toUpperCase() : move.promote!} />
                </button>
              ))}
            </div>
            <MenuAction onClick={clear}>Cancel</MenuAction>
          </div>
        )}
      </div>
      <p className="menu-note my-1.5 text-center">
        {result ? "Reset for another round." : selected !== undefined ? "Choose a marked square to move."
          : solo ? "You play White. Tap a piece to see its moves." : "Take turns on this device."}
      </p>
      <div className="flex gap-2 [&>.menu-tabs]:flex-1 [&_button]:min-h-11">
        <MenuTabs label="Opponent">
          <button type="button" aria-pressed={solo} onClick={() => { clear(); update({ solo: true }); }}>vs Pip (bot)</button>
          <button type="button" aria-pressed={!solo} onClick={() => { clear(); update({ solo: false }); }}>Pass &amp; play</button>
        </MenuTabs>
        <MenuAction onClick={() => { clear(); update({ state: game() }); }}>Reset</MenuAction>
      </div>
    </MenuSheet>
  );
}

export default defineInteractable({
  slug: "arcade-chess",
  roomSlug: "arcade",
  title,
  promptLabel: "Play chess",
  hint: "Try a game against Pip or pass the board between friends at the window table.",
  position: [bistro.x, 0, bistro.z],
  interactionRadius: 2,
  cue: { anchor: [0, 1.6, 0], radii: [0.9, 0.9] },
  Component: Table,
  Overlay: Play,
});

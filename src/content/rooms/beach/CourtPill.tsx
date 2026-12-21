"use client";

import { Html } from "@react-three/drei";
import { useMemo, useState } from "react";
import {
  courtSide, serverId, useCozySfx, useEmitRoomEvent, usePersistentState, useRoomEvent, useWorld,
  plushieName, type BeachMatch, type CourtSide, type VolleyResult,
} from "@sdk";
import { beachRecords, DISPLAY_LIMIT, EMPTY_RECORDS } from "./records";
import { Scoreboard } from "./Scoreboard";

const sides = { west: "West", east: "East" };
const button = "min-h-10 cursor-pointer rounded-full px-2.5 py-2 hover:bg-white/15 focus-visible:outline-2 disabled:cursor-default disabled:opacity-50";
const primary = button + " shrink-0 bg-[#ffdb91] text-[#432619] hover:bg-[#ffeac0]";
const sheet = "mt-2 rounded-2xl border-2 border-[#cfad72] bg-[#fff3d7] p-3 text-[#432619] shadow-md";

// Let Escape reach the HUD after a world interaction without stealing focus from its buttons.
function focusFromBoard(panel: HTMLDivElement | null) {
  if (panel && !panel.parentElement?.contains(document.activeElement)) panel.focus({ preventScroll: true });
}

function Confetti() {
  return (
    <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 motion-reduce:hidden">
      {Array.from({ length: 18 }, (_, i) => (
        <svg key={i} className="absolute overflow-visible" width="10" height="10" style={{ left: (i * 37 % 100) + "%" }}>
          <rect width="5" height="9" fill={["#ffdb87", "#ed865b", "#a3cd95"][i % 3]}>
            <animateTransform attributeName="transform" type="translate" values={"0,0;0," + (90 + i % 5 * 18)} dur="1.4s" fill="freeze" />
            <animate attributeName="opacity" values="1;1;0" dur="1.4s" fill="freeze" />
          </rect>
        </svg>
      ))}
    </div>
  );
}

export function CourtPill({ match, rally, children }: {
  match: BeachMatch | null; rally: number; children?: React.ReactNode;
}) {
  const { players, selfId, selfPlayer, connected } = useWorld();
  const emit = useEmitRoomEvent("beach");
  const { playSoftChime } = useCozySfx();
  const records = usePersistentState("beach", "volleyball-records", EMPTY_RECORDS);
  const leaders = useMemo(() => beachRecords(records.value), [records.value]);
  const [panel, setPanel] = useState<"match" | "records" | null>(null);
  const [size, setSize] = useState<1 | 2>(1);
  const standing = courtSide(selfPlayer.position);
  const team = match?.teams.west.includes(selfId) ? "west" : match?.teams.east.includes(selfId) ? "east" : null;

  useRoomEvent<VolleyResult>("beach", "matchWon", (result, meta) => {
    if (team || standing) playSoftChime();
    // The room nominates just one guest, even when the bears win.
    if (meta.senderId === selfId && (result.players.length || result.winners.length)) {
      void records.save(old => beachRecords(old, result));
    }
  });

  const active = match?.ball;
  const mode = match?.size ?? size;
  const matchLabel = active || team ? "View match" : match ? `Join ${mode}v${mode}` : "Start match";
  const toggleMatch = () => setPanel(panel === "match" ? null : "match");
  const canJoin = connected && standing && !team && !active;
  const serving = match ? serverId(match) : "";
  const serverName = plushieName(serving) ?? players[serving]?.name.slice(0, 12);
  const point = match?.point;
  const join = (side: CourtSide) => {
    emit("court", { action: "join", size: mode, side });
    setPanel(null);
  };
  const hud = (
    <Html calculatePosition={(_, _camera, { width }) => [width / 2, width < 1300 ? 72 : 20]} zIndexRange={[9, 9]}>
      <div
        role="region" aria-label="Beach volleyball" tabIndex={-1}
        className="w-max max-w-[96vw] -translate-x-1/2 text-center text-xs font-bold tabular-nums"
        onPointerDown={event => event.stopPropagation()}
        onClick={event => {
          if (!event.detail || !(event.target instanceof HTMLButtonElement)) return;
          // Pointer-opened panels receive Escape without occupying a keyboard shortcut.
          if (event.target.getAttribute("aria-expanded") === "false") event.currentTarget.focus();
          else if (event.target.hasAttribute("aria-expanded")) event.target.blur();
        }}
        onKeyDown={event => {
          if (event.key === "Escape" && panel) {
            event.stopPropagation();
            setPanel(null);
            if (event.target === event.currentTarget) event.currentTarget.blur();
          }
        }}
      >
        <div className="flex items-center justify-center gap-1 rounded-3xl border-2 border-[#e5bd79] bg-linear-to-b from-[#36624d] to-[#193e34] py-1 pr-1 pl-3 text-[#fff4d9] shadow-md">
          <div role="status" className="min-w-0">
            <div className="font-serif text-sm">
              {active ? `West ${match.score.west}  ·  ${match.score.east} East · Rally ${rally}` :
                match ? `Waiting · ${match.teams.west.length + match.teams.east.length}/${mode * 2}` :
                `Free play · Rally ${rally}`}
            </div>
            {active && (
              <div className="max-w-56 text-[#ffe0a7]">
                {match.winner ? sides[match.winner] + " wins! · Rematch soon" :
                  active.rally ? sides[active.lastSide] + " to return" :
                  <>{point && `+1 ${point.reason} · `}{sides[match.serving]} serve: {serving === selfId ? "You" : serverName ?? "Guest"}</>}
              </div>
            )}
            {team && (!active || standing !== team) && (
              <div>{sides[team]} · {standing === team ? `${mode}v${mode}` : "Move to your side"}</div>
            )}
          </div>
          {team && !active && connected && (
            <button className={primary}
              disabled={!standing} onClick={() => emit("court", { action: "fill" })}>Fill with AI</button>
          )}
          {team ? (
            <button className={button} onClick={() => emit("court", { action: "leave" })}>Leave</button>
          ) : !active && (
            <button className={primary} aria-expanded={panel === "match"} onClick={toggleMatch}>
              {matchLabel}
            </button>
          )}
          <button className={button} aria-expanded={panel === "records"} onClick={() => {
            if (panel !== "records") void records.refresh();
            setPanel(panel === "records" ? null : "records");
          }}>Records</button>
        </div>
        {!active && !panel && children}
        {match?.winner && <Confetti />}
        {panel === "match" && (
          <div ref={focusFromBoard} tabIndex={-1} className={sheet + " max-h-[50dvh] overflow-auto outline-none"}>
            <div className="flex items-center justify-between gap-3">
              <p className="font-serif text-base">First to 7 · Win by 2</p>
              <button className={button + " hover:bg-black/5"} onClick={toggleMatch}>Close</button>
            </div>
            <p className="font-normal">
              {!connected ? "Connect to the room to play a match." :
                active ? "Bump from your side to serve or return." :
                !standing ? "Step inside the court lines to play a match." :
                <>{team ? "Wait" : "Pick a side, then wait"} for players or use <strong>Fill with AI</strong>.</>}
            </p>
            {canJoin && (
              <>
                <div className="my-2" role="group" aria-label="Team size">
                  {([1, 2] as const).map(n => (
                    <button key={n} aria-pressed={mode === n} disabled={!!match && n !== mode}
                      className={button + " min-w-16 aria-pressed:bg-[#e5bd79]"} onClick={() => setSize(n)}>{n}v{n}</button>
                  ))}
                </div>
                {(["west", "east"] as const).map(side => (
                  <button key={side} className={button + " mx-1 bg-[#315440] text-[#fff4d9] hover:bg-[#496a53]"}
                    disabled={match?.teams[side].length === mode} onClick={() => join(side)}>
                    Join {sides[side]}{match && ` · ${match.teams[side].length}/${mode}`}
                  </button>
                ))}
              </>
            )}
          </div>
        )}
        {panel === "records" && (
          <div className={sheet + " grid max-h-[50vh] grid-cols-2 gap-4 overflow-auto"}>
            {(["wins", "rallies"] as const).map(key => (
              <div key={key}>
                <h3 className="mb-1 font-serif text-sm">{key === "wins" ? "Match wins" : "Longest rallies"}</h3>
                {leaders[key].slice(0, DISPLAY_LIMIT).map(({ name, value }) => (
                  <div key={name} className="flex justify-between gap-2 py-0.5"><span className="truncate">{name}</span>{value}</div>
                ))}
                {!leaders[key].length && <p className="font-normal">{records.loading ? "Loading…" : records.error ? "Unavailable" : "No matches yet"}</p>}
              </div>
            ))}
          </div>
        )}
      </div>
    </Html>
  );
  return (
    <>
      <Scoreboard match={match} rally={rally} label={matchLabel} onInteract={toggleMatch} />
      {(standing || team || panel) && hud}
    </>
  );
}

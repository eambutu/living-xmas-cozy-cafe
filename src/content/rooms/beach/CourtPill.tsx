"use client";

import { Html } from "@react-three/drei";
import { useMemo, useRef, useState } from "react";
import {
  MAX_SIDE_TOUCHES, courtSide, serviceSide, serverId, useCourtTips, useCozySfx, useEmitRoomEvent, usePersistentState, useRoomEvent, useWorld,
  plushieName, type BeachMatch, type CourtSide, type MatchCallKind, type VolleyResult,
} from "@sdk";
import { beachRecords, DISPLAY_LIMIT, EMPTY_RECORDS } from "./records";
import { CourtControls } from "./CourtControls";
import { Scoreboard } from "./Scoreboard";

const sides = { west: "West", east: "East" };
const callLabels: Record<MatchCallKind, string> = {
  in: "In",
  "line-in": "Line in",
  out: "Out",
  antenna: "Antenna out",
  net: "Net fault",
  "under-net": "Under net",
  "4-touches": "4 touches",
};
const buttonBase = "shrink-0 cursor-pointer rounded-full px-2.5 py-2 max-[360px]:px-1.5 focus-visible:outline-2 disabled:cursor-default disabled:opacity-50";
const button = buttonBase + " hover:bg-white/15 aria-expanded:bg-white/15";
const primary = buttonBase + " bg-[#ffdb91] text-[#432619] hover:bg-[#ffeac0] aria-expanded:bg-[#ffeac0]";
const sheet = "overflow-y-auto overscroll-contain rounded-2xl border-2 border-[#e5bd79] bg-[#fff6e4] p-3 text-[#432619] shadow-md";

// Let Escape reach the HUD after a world interaction without stealing focus from its buttons.
function focusFromBoard(panel: HTMLDivElement | null) {
  if (panel && !panel.closest("[data-court-dock]")?.contains(document.activeElement)) panel.focus({ preventScroll: true });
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

export function CourtPill({ match, rally, sideTouches = 0, canHit, canBlock, onAction, onHoldChange }: {
  match: BeachMatch | null; rally: number; sideTouches?: number; canHit: boolean; canBlock: boolean;
  onAction?: (action: string) => void; onHoldChange?: (action: string, held: boolean) => void;
}) {
  const scopeRef = useRef<HTMLDivElement>(null);
  const tips = useCourtTips();
  const { players, selfId, selfPlayer, connected } = useWorld();
  const emit = useEmitRoomEvent("beach");
  const { playSoftChime } = useCozySfx();
  const records = usePersistentState("beach", "volleyball-records", EMPTY_RECORDS);
  const leaders = useMemo(() => beachRecords(records.value), [records.value]);
  const [panel, setPanel] = useState<"match" | "records" | null>(null);
  const [size, setSize] = useState<1 | 2>(1);
  const active = match?.ball;
  const inCourt = courtSide(selfPlayer.position);
  const team = match?.teams.west.includes(selfId) ? "west" : match?.teams.east.includes(selfId) ? "east" : null;
  const standing = inCourt ?? (active && team ? serviceSide(selfPlayer.position) : null);

  useRoomEvent<VolleyResult>("beach", "matchWon", (result, meta) => {
    if (team || standing) playSoftChime();
    // The room nominates just one guest, even when the bears win.
    if (meta.senderId === selfId && (result.players.length || result.winners.length)) {
      void records.save(old => beachRecords(old, result));
    }
  });

  const mode = match?.size ?? size;
  const matchLabel = active || team ? "View match" : match ? `Join ${mode}v${mode}` : "Start match";
  const toggleMatch = () => setPanel(panel === "match" ? null : "match");
  const canJoin = connected && inCourt && !team && !active;
  const serving = match ? serverId(match) : "";
  const playerLabel = (id: string | undefined) =>
    !id ? "Guest" : id === selfId ? "You" : (plushieName(id) ?? players[id]?.name.slice(0, 12) ?? "Guest");
  const serverName = playerLabel(serving);
  const point = match?.point;
  const call = match?.call;
  const callPrefix = call
    ? `${callLabels[call.kind]}${call.sideOut ? (match?.size === 2 ? " · Rotate" : " · Side-out") : ""} · `
    : point ? `+1 ${point.reason} · ` : "";
  const join = (side: CourtSide) => {
    emit("court", { action: "join", size: mode, side });
    setPanel(null);
  };
  const hud = (
    // A fullscreen dock must stay visible even when its world origin is behind the guest.
    <Html fullscreen onOcclude={() => {}} calculatePosition={(_, _camera, { width, height }) => [width / 2, height / 2]}
      style={{ pointerEvents: "none" }} zIndexRange={[9, 9]}>
      <div
        data-court-dock role="region" aria-label="Beach volleyball"
        className="pointer-events-auto absolute bottom-[calc(var(--clearance)+env(safe-area-inset-bottom))] left-1/2 flex
          max-h-[calc(100%-var(--clearance)-3.5rem-env(safe-area-inset-bottom)-env(safe-area-inset-top))]
          @container w-[min(34rem,96vw)] -translate-x-1/2 flex-col-reverse gap-2 text-center text-xs font-bold tabular-nums
          [--clearance:10rem] max-sm:[@media(max-height:420px)]:[--clearance:7.5rem]
          sm:w-[min(34rem,100vw-20rem)] sm:[--clearance:5rem]"
        onPointerDown={event => event.stopPropagation()}
        onClick={event => {
          if (!event.detail || !(event.target instanceof HTMLButtonElement)) return;
          // Pointer-opened panels receive Escape without occupying a keyboard shortcut.
          if (event.target.getAttribute("aria-expanded") === "false") scopeRef.current?.focus();
          else if (event.target.hasAttribute("aria-expanded")) event.target.blur();
        }}
        onKeyDown={event => {
          if (panel && (panel === "records" || standing) && event.key.startsWith("Arrow") && !scopeRef.current?.contains(event.target as Node)) {
            event.stopPropagation();
          }
          if (event.key === "Escape" && panel) {
            event.stopPropagation();
            setPanel(null);
            if (event.target === scopeRef.current) scopeRef.current.blur();
          }
        }}
      >
        <div ref={scopeRef} tabIndex={-1} className="relative shrink-0 rounded-[1.25rem] border-2 border-[#e5bd79] bg-linear-to-b from-[#36624d] to-[#193e34] p-1.5 [@media(max-height:420px)]:py-0.5 text-[#fff4d9] shadow-md">
          <div className="flex flex-wrap items-center justify-center gap-1 @max-[26rem]:[&_button]:px-1.5">
            <div role="status" className={`min-w-0 flex-1 wrap-anywhere ${team && !active ? "@max-[26rem]:basis-full" : ""}`}>
              <div className="font-serif text-sm">
                {active ? `West ${match.score.west} · ${match.score.east} East · Rally ${rally}` :
                  match ? `Waiting · ${match.teams.west.length + match.teams.east.length}/${mode * 2}` :
                  <><span className="@max-[23rem]:hidden">Free play · </span>Rally {rally}{sideTouches ? ` · ${sideTouches}/${MAX_SIDE_TOUCHES}` : ""}</>}
              </div>
              {active && (
                <div className="text-[#ffe0a7]">
                  {match.winner ? `${call ? `${callLabels[call.kind]} · ` : ""}${sides[match.winner]} wins! · Rematch soon` :
                    active.rally ? `${sides[active.lastSide]} to return${active.sideTouches ? ` · ${active.sideTouches}/${MAX_SIDE_TOUCHES}` : ""}` :
                    <>{callPrefix}{sides[match.serving]} serve: {serverName}</>}
                </div>
              )}
              {team && (!active || standing !== team) && (
                <div>{sides[team]} · {standing === team ? `${mode}v${mode}` : "Move to your side"}</div>
              )}
            </div>
            {onAction && !active && (
              <button className={button + " text-[#ffe0a7] [@media(max-height:500px)]:hidden"}
                aria-pressed={tips.visible} aria-controls="volleyball-tips" aria-label="Volleyball tips"
                onClick={event => {
                  if (event.detail) event.currentTarget.blur();
                  tips.toggle();
                }}>
                Tips {tips.visible ? "−" : "+"}
              </button>
            )}
            {team && !active && connected && (
              <button className={primary}
                disabled={!inCourt} onClick={() => emit("court", { action: "fill" })}>Fill with AI</button>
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
          {onAction && (
            <CourtControls
              scopeRef={scopeRef}
              scored={!!active}
              serving={!!active && !match.winner && !active.rally && serving === selfId}
              rally={active ? active.rally : rally}
              showTips={tips.visible}
              canHit={canHit}
              canBlock={canBlock}
              panelOpen={panel !== null}
              onAction={onAction}
              onHoldChange={onHoldChange}
            />
          )}
          {match?.winner && <Confetti />}
        </div>
        {panel === "match" && (
          <div ref={focusFromBoard} tabIndex={-1} role="group" aria-label={canJoin ? "Join match" : "Match details"} className={sheet + " outline-none"}>
            <div className="flex items-center justify-between gap-3">
              <p className="font-serif text-base">First to 7 · Win by 2</p>
              <button className={button + " hover:bg-black/5"} onClick={toggleMatch}>Close</button>
            </div>
            <p className="font-normal">
              {!connected ? "Connect to the room to play a match." :
                active && !team ? "Match in progress. Watch the score here until the court is free." :
                active ? "Tap H to serve, or hold H + Space for a jump serve; bump, set, or spike to return." :
                !inCourt ? "Step inside the court lines to play a match." :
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
          <div className={sheet + " grid grid-cols-2 gap-4"} role="group" aria-label="Volleyball records" tabIndex={0}>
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
      {(onAction || standing || team || panel) && hud}
    </>
  );
}

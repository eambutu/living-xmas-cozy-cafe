"use client";

import { Html } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import { useEffect, useRef, useState } from "react";
import type { Group, Mesh } from "three";
import {
  DancingPlush, TENNIS, TouchPad, maplePosition, sampleTennis, tennisContact, tennisServer, tennisSide,
  tennisTeam, tennisTurn, useCozySfx, useEmitRoomEvent, useGameInput, useRoomLiveState, useWorld,
  type CourtSide, type Tennis, type Vec3,
} from "@sdk";

const sides = ["west", "east"] as const;
const label = { west: "West", east: "East" };
const color = { west: "#ff8d68", east: "#72f6e1" };
const key = "min-h-11 min-w-11 cursor-pointer rounded-xl px-2 bg-[#ffefcf] text-[#482c1e] hover:bg-white disabled:opacity-60";

function Racket({ side, lastSwing }: { side: CourtSide; lastSwing: number }) {
  const pivot = useRef<Group>(null);
  const { serverNow } = useWorld();
  const sign = side === "west" ? 1 : -1;
  useFrame(() => {
    const t = Math.max(0, Math.min(1, (serverNow() - lastSwing) / TENNIS.swingMs));
    if (pivot.current) pivot.current.rotation.y = sign * (-0.6 + Math.sin(t * Math.PI) * 2);
  });
  return <>
    <mesh rotation-x={-Math.PI / 2} position-y={0.02}>
      <ringGeometry args={[0.47, 0.52, 28]} />
      <meshBasicMaterial color={color[side]} />
    </mesh>
    <group ref={pivot} position={[sign * 0.34, 0.89, 0.29]}>
      <group rotation-z={-sign * 0.9}>
        <mesh position-y={0.19}>
          <cylinderGeometry args={[0.04, 0.05, 0.44, 8]} />
          <meshStandardMaterial color="#68361e" />
        </mesh>
        <mesh position-y={0.72} scale-y={1.25}>
          <torusGeometry args={[0.28, 0.035, 6, 24]} />
          <meshBasicMaterial color={color[side]} />
        </mesh>
        {[-1, 1].map(direction => (
          <group key={direction} rotation-z={direction * Math.PI / 4}>
            {[-0.12, 0, 0.12].map(offset => (
              <mesh key={offset} position={[direction * 0.509 + offset, 0.509, 0]}>
                <boxGeometry args={[0.013, 0.53, 0.014]} />
                <meshBasicMaterial color="#ffedc4" />
              </mesh>
            ))}
          </group>
        ))}
      </group>
    </group>
  </>;
}

export function Match() {
  const { selfId, selfPlayer, players, serverNow, connected } = useWorld();
  const [game] = useRoomLiveState<Tennis | null>("tennis", "match", null);
  const emit = useEmitRoomEvent("tennis");
  const { playSoftChime, playWoodTap } = useCozySfx();
  const ball = useRef<Mesh>(null);
  const shadow = useRef<Mesh>(null);
  const marker = useRef<SVGCircleElement>(null);
  const pos = useRef<Vec3>([0, 0, 0]);
  const [cue, setCue] = useState("");
  const [swing, setSwing] = useState({ at: -Infinity, feedback: "" });
  const standing = selfPlayer.seatId || selfPlayer.away ? null : tennisSide(selfPlayer.position);
  const team = game && tennisTeam(game, selfId);
  const waiting = game?.phase === "waiting";
  const serving = game?.phase === "serve";
  const active = serving || game?.phase === "rally";
  const server = game && !waiting ? tennisServer(game) : "";
  const turn = game && active ? tennisTurn(game) : null;
  const canSwing = connected && !!team && team === standing && active && team === turn && (!serving || server === selfId);

  const input = useGameInput({
    directions: "none", enabled: canSwing, actionKeys: { h: "drive", j: "wide" },
    onAction(action) {
      const now = serverNow();
      if (!game || now - swing.at < TENNIS.swingMs) return;
      sampleTennis(game, now, pos.current);
      const result = tennisContact(game, selfPlayer, pos.current, now);
      setSwing({ at: now, feedback: result === "early" || result === "late" ? "Too " + result : result });
      playWoodTap();
      emit("play", { action, deadline: game.deadline });
    },
  });

  const previous = useRef(game);
  useEffect(() => {
    if (team && game?.point && !previous.current?.point) playSoftChime();
    if (team && game?.shot && game.shot.hitter !== selfId &&
        game.shot.start !== previous.current?.shot?.start) playWoodTap();
    previous.current = game;
  }, [game, team, selfId, playSoftChime, playWoodTap]);

  useFrame(() => {
    if (!game || waiting || !ball.current || !shadow.current) return;
    const now = serverNow();
    const p = pos.current;
    sampleTennis(game, now, p);
    ball.current.position.set(p[0], p[1], p[2]);
    shadow.current.position.set(p[0], 0.026, p[2]);
    if (marker.current) {
      marker.current.cx.baseVal.value = p[0] * 10;
      marker.current.cy.baseVal.value = p[2] * 10;
    }
    const contact = tennisContact(game, selfPlayer, p, now);
    const next = now - swing.at < TENNIS.swingMs ? swing.feedback :
      contact === "Miss" ? "Move closer" : contact === "Baseline" ? "Go to the ball" :
      contact === "early" || contact === "late" ? "Wait" :
      contact === "Volley" || contact === "Return" ? contact + " now!" : contact;
    if (cue !== next) setCue(next);
  });

  if (!connected || !selfPlayer.name) return null;
  const playerName = (id: string) => id === selfId ? "You" : id === TENNIS.bot ? "Maple" : players[id]?.name.slice(0, 12) || "Guest";
  const position = (id: string, side: CourtSide) =>
    id === TENNIS.bot ? maplePosition(side) : id === selfId ? selfPlayer.position : players[id]?.position;
  const full = game && standing && game.teams[standing].length === game.size;
  const canJoin = !team && standing && (!game || waiting) && !full;
  const score = game && !waiting;
  const status = !game ? "First to 7 · Win by 2" :
    waiting ? "West " + game.teams.west.length + "/" + game.size + " · East " + game.teams.east.length + "/" + game.size :
    "West " + game.score.west + " : " + game.score.east + " East";
  const hint = game?.point ? label[game.point.side] + (game.phase === "won" ? " wins!" : " · " + game.point.reason) :
    (!game || waiting) ? team ? "You: " + label[team] + " · Waiting" :
      full ? "Walk around the net to " + (standing === "west" ? "East →" : "← West") :
      standing ? "Join " + label[standing] : "Step onto the court" :
    team && team !== standing ? "Back to " + label[team] :
    canSwing ? cue :
    serving ? playerName(server) + " to serve" : turn ? label[turn] + " to return" : "";

  return <>
    {game && sides.map(side => game.teams[side].map(id => {
      const p = position(id, side);
      if (!p) return null;
      return <group key={id} position={p}>
        {id === TENNIS.bot && <group rotation-y={side === "west" ? 1.3 : -1.3}>
          <DancingPlush avatarId="honey-bear" color="#cc8547" hatColor="#b13d35" />
        </group>}
        <Racket side={side} lastSwing={id === selfId ? swing.at : game.shot?.hitter === id ? game.shot.start : -Infinity} />
      </group>;
    }))}
    {score && <>
      <mesh ref={ball} name="tennis-ball">
        <sphereGeometry args={[TENNIS.radius, 16, 12]} />
        <meshBasicMaterial color="#e7ff46" />
      </mesh>
      <mesh ref={shadow} rotation-x={-Math.PI / 2}>
        <circleGeometry args={[0.19, 20]} />
        <meshBasicMaterial transparent opacity={0.52} color="#1a1c24" depthWrite={false} />
      </mesh>
      {game.shot && active && <mesh rotation-x={-Math.PI / 2} position={[game.shot.target[0], 0.018, game.shot.target[2]]}>
        <ringGeometry args={[0.31, 0.36, 24]} />
        <meshBasicMaterial color="#f8f790" />
      </mesh>}
    </>}
    <Html fullscreen onOcclude={() => {}} calculatePosition={(_, _camera, { width, height }) => [width / 2, height / 2]}
      style={{ pointerEvents: "none" }} zIndexRange={[9, 9]}>
      <div role="region" aria-label="Tennis" data-court-dock
        onPointerDown={event => event.stopPropagation()}
        className="pointer-events-auto absolute left-1/2 flex w-max max-w-[98vw] -translate-x-1/2 items-center gap-1
          rounded-2xl border-2 border-[#e5bd79] bg-linear-to-b from-[#335e4b] to-[#143531] p-1 text-center text-xs
          font-bold text-[#fff3d3] shadow-md top-[calc(5rem+var(--tutorial-offset,0px)+env(safe-area-inset-top))]
          sm:top-auto sm:bottom-[calc(5rem+env(safe-area-inset-bottom))] sm:[@media(max-height:540px)]:bottom-auto
          sm:[@media(max-height:540px)]:top-[4rem]">
        {score && <svg viewBox="-66 -43 132 86" aria-label="Court radar" className="w-20 min-w-12 rounded-lg bg-[#397194]">
          <path d="M-50 -34H50V34H-50ZM0 -36V36" stroke="#f3d7a9" strokeWidth="2" fill="none" />
          {sides.map(side => game.teams[side].map(id => {
            const p = position(id, side);
            return p && <circle key={id} cx={p[0] * 10} cy={p[2] * 10} r="6" fill={color[side]}
              strokeWidth="3" stroke={id === selfId ? "white" : "none"} />;
          }))}
          <circle ref={marker} r="5" fill="#f4ff4e" />
        </svg>}
        <div className="min-w-0 px-1">
          <div role="status" className="font-serif tabular-nums sm:text-sm">{status}</div>
          <div className={cue.endsWith("!") && canSwing ? "text-[#e7ff46]" : "text-[#ffdc91]"}>{hint}</div>
        </div>
        {canJoin && ([1, 2] as const).map(size => (!game || game.size === size) &&
          <button key={size} className={key} onClick={() => emit("play", { action: "join", size })}>
            {size === 1 ? "Singles" : "Doubles"}
          </button>)}
        {team && waiting && game.size === 1 && team === standing &&
          <button className={key} onClick={() => emit("play", { action: "practice", deadline: game.deadline })}>Play Maple</button>}
        {team && active && <TouchPad input={input} layout="none" label="Tennis shots"
          className="my-0! [&_.touch-pad-actions]:gap-1! [&_button]:min-w-11! [&_button]:px-1! [&_button]:text-xs! [&_button]:cursor-pointer"
          actions={[
            { id: "drive", disabled: !canSwing, label: <>{serving ? "Serve" : "Drive"}<span className="max-sm:hidden"> · H</span></> },
            { id: "wide", disabled: !canSwing, label: <>Wide<span className="max-sm:hidden"> · J</span></> },
          ]} />}
        {team && <button aria-label="Leave tennis" className="min-h-11 min-w-11 cursor-pointer rounded-xl hover:bg-white/15"
          onClick={() => emit("play", { action: "leave" })}>Leave</button>}
      </div>
    </Html>
  </>;
}

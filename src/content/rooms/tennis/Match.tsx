"use client";

import { Html } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import { useEffect, useRef, useState } from "react";
import type { Group, Mesh } from "three";
import {
  DancingPlush, TENNIS, TouchPad, maplePosition, tennisContact, tennisServer, tennisSide,
  tennisTeam, tennisTurn, useCozySfx, useEmitRoomEvent, useGameInput, useRoomLiveState, useWorld,
  type CourtSide, type Tennis, type Vec3,
} from "@sdk";

const sides = ["west", "east"] as const;
const label = { west: "West", east: "East" };
const color = { west: "#ff8d68", east: "#72f6e1" };
const key = "min-h-11 min-w-11 cursor-pointer rounded-xl px-2.5 bg-[#ffefcf] text-[#482c1e] hover:bg-white disabled:cursor-default disabled:opacity-60";

function Racket({ side }: { side: CourtSide }) {
  return <group name={"tennis-racket-" + side}>
    <mesh position-y={0.23}>
      <cylinderGeometry args={[0.042, 0.052, 0.46, 8]} />
      <meshStandardMaterial color="#552d21" />
    </mesh>
    <mesh position-y={0.03}>
      <cylinderGeometry args={[0.057, 0.057, 0.06, 8]} />
      <meshBasicMaterial color={color[side]} />
    </mesh>
    <group position-y={0.81} scale-y={1.25}>
      <mesh>
        <torusGeometry args={[0.28, 0.035, 6, 24]} />
        <meshBasicMaterial color={color[side]} />
      </mesh>
      {[0, Math.PI / 2].map(angle => (
        <group key={angle} rotation-z={angle}>
          {[-0.12, 0, 0.12].map(offset => (
            <mesh key={offset} position-x={offset}>
              <boxGeometry args={[0.014, 2 * Math.sqrt(0.28 ** 2 - offset ** 2), 0.014]} />
              <meshBasicMaterial color="#ffedc4" />
            </mesh>
          ))}
        </group>
      ))}
    </group>
  </group>;
}

function Ball() {
  return <mesh name="tennis-ball">
    <sphereGeometry args={[TENNIS.radius, 16, 12]} />
    <meshBasicMaterial color="#e7ff46" />
    {[-1, 1].map(sign => (
      <mesh key={sign} position-x={sign * 0.09} rotation-y={Math.PI / 2}>
        <torusGeometry args={[0.12, 0.009, 5, 20]} />
        <meshBasicMaterial color="#fffbe1" />
      </mesh>
    ))}
  </mesh>;
}

function CourtsideKit() {
  return <group name="tennis-kit" position={[-5.05, 0, -2.95]} scale={1.12}>
    <mesh rotation-x={-Math.PI / 2} position-y={0.018}>
      <ringGeometry args={[0.48, 0.51, 28]} />
      <meshBasicMaterial color="#ffe2a3" />
    </mesh>
    {sides.map(side => {
      const sign = side === "west" ? 1 : -1;
      return <group key={side} position={[sign * 0.085, 0.025, sign * 0.06]} rotation-z={sign * 0.54}>
        <Racket side={side} />
      </group>;
    })}
    <group position={[-0.28, TENNIS.radius, 0.24]} rotation-z={0.6}><Ball /></group>
  </group>;
}

function PlayerRacket({ side, lastSwing }: { side: CourtSide; lastSwing: number }) {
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
        <Racket side={side} />
      </group>
    </group>
  </>;
}

export function Match() {
  const { selfId, selfPlayer, players, serverNow, connected } = useWorld();
  const [game] = useRoomLiveState<Tennis | null>("tennis", "match", null);
  const emit = useEmitRoomEvent("tennis");
  const { playSoftChime, playWoodTap } = useCozySfx();
  const ball = useRef<Group>(null);
  const shadow = useRef<Mesh>(null);
  const marker = useRef<SVGCircleElement>(null);
  const pos = useRef<Vec3>([0, 0, 0]);
  const [cue, setCue] = useState("");
  const [tips, setTips] = useState(false);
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
      const result = tennisContact(game, selfPlayer, pos.current, now);
      setTips(false);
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
    const contact = tennisContact(game, selfPlayer, p, now);
    ball.current.position.set(p[0], p[1], p[2]);
    shadow.current.position.set(p[0], 0.026, p[2]);
    if (marker.current) {
      marker.current.cx.baseVal.value = p[0] * 10;
      marker.current.cy.baseVal.value = p[2] * 10;
    }
    const next = now - swing.at < TENNIS.swingMs ? swing.feedback :
      contact === "Miss" ? "Move closer" : contact === "Baseline" ? "Go to the ball" :
      contact === "early" || contact === "late" ? "Wait" :
      contact === "Volley" || contact === "Return" ? contact + " now!" : contact;
    if (cue !== next) setCue(next);
  });

  if (!connected || !selfPlayer.name) return <CourtsideKit />;
  const playerName = (id: string) => id === selfId ? "You" : id === TENNIS.bot ? "Maple" : players[id]?.name.slice(0, 12) || "Guest";
  const position = (id: string, side: CourtSide) =>
    id === TENNIS.bot ? maplePosition(side) : id === selfId ? selfPlayer.position : players[id]?.position;
  const full = game && standing && game.teams[standing].length === game.size;
  const canJoin = !team && standing && (!game || waiting) && !full;
  function join(size: 1 | 2, freePlay = false) {
    setTips(false);
    emit("play", { action: "join", size, freePlay });
  }
  const inPlay = game && !waiting;
  const status = !game ? "Frost Pine Tennis" :
    game.freePlay ? "Free play · Rally " + (game.shot?.rally ?? 0) :
    waiting ? "West " + game.teams.west.length + "/" + game.size + " · East " + game.teams.east.length + "/" + game.size :
    "West " + game.score.west + " : " + game.score.east + " East";
  const hint = game?.point && game.freePlay ? game.point.reason + " · Rally over" :
    game?.point ? label[game.point.side] + (game.phase === "won" ? " wins!" : " · " + game.point.reason) :
    (!game || waiting) ? team ? "You: " + label[team] + " · Waiting" :
      full ? "Walk around the net to " + (standing === "west" ? "East →" : "← West") :
      standing ? label[standing] + " · Pick a game" : "Step onto the court" :
    team && team !== standing ? "Back to " + label[team] :
    canSwing ? cue :
    serving ? playerName(server) + " to serve" : turn ? label[turn] + " to return" : "";

  return <>
    {!inPlay && <CourtsideKit />}
    {game && sides.map(side => game.teams[side].map(id => {
      const p = position(id, side);
      if (!p) return null;
      return <group key={id} position={p}>
        {id === TENNIS.bot && <group rotation-y={side === "west" ? 1.3 : -1.3}>
          <DancingPlush avatarId="honey-bear" color="#cc8547" hatColor="#b13d35" />
        </group>}
        <PlayerRacket side={side} lastSwing={id === selfId ? swing.at : game.shot?.hitter === id ? game.shot.start : -Infinity} />
      </group>;
    }))}
    {inPlay && <>
      <group ref={ball}><Ball /></group>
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
      <div role="region" aria-label="Tennis" data-court-dock data-guide={tips}
        onPointerDown={event => event.stopPropagation()}
        className="group pointer-events-auto absolute left-1/2 flex w-max max-w-[96vw] -translate-x-1/2 flex-col items-center gap-1 sm:flex-row
          [@media(max-height:480px)]:flex-row [@media(max-height:480px)]:w-[min(96vw,44rem)]
          min-[460px]:max-sm:[@media(max-height:420px)]:left-[calc(50%+3.75rem)]
          min-[460px]:max-sm:[@media(max-height:420px)]:max-w-[calc(100vw-8.5rem)]
          max-[460px]:[@media(max-height:480px)]:data-[guide=false]:flex-col
          max-sm:[@media(max-height:420px)]:top-[min(100dvh-8.5rem,5rem+var(--tutorial-offset,0px)+env(safe-area-inset-top))]
          rounded-2xl border-2 border-[#e5bd79] bg-linear-to-b from-[#335e4b] to-[#143531] p-1 text-center text-xs
          font-bold text-[#fff3d3] shadow-md top-[calc(5rem+var(--tutorial-offset,0px)+env(safe-area-inset-top))]
          sm:top-auto sm:bottom-[calc(5rem+env(safe-area-inset-bottom))] sm:[@media(max-height:540px)]:bottom-auto
          sm:[@media(max-height:540px)]:top-[4rem]">
        <div className="flex w-full min-w-0 items-center justify-center gap-1 sm:w-auto [@media(max-height:480px)]:flex-1
          [@media(max-height:480px)]:group-data-[guide=true]:flex-none [@media(max-height:480px)]:group-data-[guide=true]:w-auto">
          {inPlay && <svg viewBox="-66 -43 132 86" aria-label="Court radar"
            className="w-16 min-w-12 rounded-lg bg-[#397194] sm:w-20 [@media(max-height:480px)]:w-12
              max-[520px]:[@media(max-height:480px)]:w-10 max-[520px]:[@media(max-height:480px)]:min-w-10">
            <path d="M-50 -34H50V34H-50ZM0 -36V36" stroke="#f3d7a9" strokeWidth="2" fill="none" />
            {sides.map(side => game.teams[side].map(id => {
              const p = position(id, side);
              return p && <circle key={id} cx={p[0] * 10} cy={p[2] * 10} r="6" fill={color[side]}
                strokeWidth="3" stroke={id === selfId ? "white" : "none"} />;
            }))}
            <circle ref={marker} r="5" fill="#f4ff4e" />
          </svg>}
          <div className="contents flex-col [@media(max-height:480px)]:group-data-[guide=true]:flex [@media(max-height:480px)]:group-data-[guide=true]:w-24
            min-[460px]:max-[560px]:[@media(max-height:480px)]:flex [@media(max-height:480px)]:text-[11px] [@media(max-height:480px)]:leading-3">
            <div className="min-w-0 flex-1 wrap-anywhere px-1 sm:flex-initial">
              <div role="status" className={"font-serif tabular-nums sm:text-sm [@media(max-height:480px)]:group-data-[guide=true]:sr-only" +
                (!game ? " [@media(max-height:480px)]:sr-only" : "")}>{status}</div>
              <div data-testid="tennis-cue" className={cue.endsWith("!") && canSwing ? "text-[#e7ff46]" : "text-[#ffdc91]"}>{hint}</div>
            </div>
            <button aria-pressed={tips} aria-controls="tennis-guide"
              className="min-h-11 shrink-0 cursor-pointer rounded-xl px-2 text-[#ffedc4] underline underline-offset-4 hover:bg-white/10 aria-pressed:bg-white/15"
              onClick={event => {
                if (event.detail) event.currentTarget.blur();
                setTips(!tips);
              }}>How to play</button>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1 empty:hidden [@media(max-height:480px)]:order-last [@media(max-height:480px)]:group-data-[guide=true]:[&>button]:hidden">
          {!game && <button className={key + " bg-[#ffda85]!"} disabled={!canJoin}
            onClick={() => join(1, true)}>Free play</button>}
          {!team && (!game || waiting) && ([1, 2] as const).map(size => (!game || game.size === size) &&
            <button key={size} disabled={!canJoin} className={key} onClick={() => join(size)}>
              {size === 1 ? "Singles" : "Doubles"}
            </button>)}
          {team && waiting && game.size === 1 && team === standing &&
            <button className={key} onClick={() => emit("play", { action: "practice", deadline: game.deadline })}>Play Maple</button>}
          {team && active && <TouchPad input={input} layout="none" label="Tennis shots"
            className="my-0! [@media(max-height:480px)]:order-last [&_.touch-pad-actions]:gap-1! [&_button]:min-w-11! [&_button]:px-1! [&_button]:text-xs! [&_button]:cursor-pointer"
            actions={[
              { id: "drive", disabled: !canSwing, label: <>{serving ? "Serve" : "Drive"}<span className="max-sm:hidden"> · H</span></> },
              { id: "wide", disabled: !canSwing, label: <>Wide<span className="max-sm:hidden"> · J</span></> },
            ]} />}
          {team && <button aria-label="Leave tennis" className="min-h-11 min-w-11 cursor-pointer rounded-xl hover:bg-white/15"
            onClick={() => emit("play", { action: "leave" })}>Leave</button>}
        </div>
        <div id="tennis-guide" hidden={!tips} role="region" aria-label="How to play tennis"
          className="absolute left-1/2 top-[calc(100%+0.5rem)] w-[min(23rem,94vw)] -translate-x-1/2
            max-h-[calc(100dvh-14rem-var(--tutorial-offset,0px)-env(safe-area-inset-top)-env(safe-area-inset-bottom))]
            overflow-y-auto overscroll-contain rounded-2xl border-2 border-[#e5bd79] bg-[#fff6e4] p-3 text-left
            text-[13px] leading-snug font-medium text-[#432619] shadow-md sm:[@media(min-height:541px)]:top-auto
            sm:[@media(min-height:541px)]:bottom-[calc(100%+0.5rem)]
            [@media(max-height:480px)]:static [@media(max-height:480px)]:translate-x-0 [@media(max-height:480px)]:p-1 [@media(max-height:480px)]:flex-1
            [@media(max-height:480px)]:max-h-[max(4rem,100dvh-10rem-var(--tutorial-offset,0px)-env(safe-area-inset-top)-env(safe-area-inset-bottom))]">
          <h3 className="mb-2 border-b border-[#dcb97c] pb-1 font-serif text-base font-bold text-[#245444] [@media(max-height:480px)]:hidden">How to play</h3>
          <p><strong>Move</strong> onto either side with WASD or the joystick. Join to equip your racket.</p>
          <p className="my-2"><strong>Free play</strong> with Maple has no score. For Singles or Doubles, join opposite sides with friends. First to 7, win by 2.</p>
          <p><strong>Serve from the baseline.</strong> Stand by the yellow ball. Tap Serve or Drive (H) to hit straight, or Wide (J) to aim across court.</p>
          <p className="mt-2"><strong>Let serves bounce once.</strong> Follow the yellow marker. Swing on “Return now!” or “Volley now!” before the second bounce.</p>
        </div>
      </div>
    </Html>
  </>;
}

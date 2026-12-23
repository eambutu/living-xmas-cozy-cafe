"use client";

import { Html } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import { useEffect, useRef, useState } from "react";
import type { Group, Mesh } from "three";
import {
  DancingPlush, TENNIS, TouchPad, maplePosition, sampleTennis, tennisContact, tennisScore, tennisServeCourt,
  tennisServer, tennisSide, tennisTeam, tennisTurn, useCozySfx, useEmitRoomEvent, useGameInput,
  useRoomLiveState, useWorld, type CourtSide, type ShotType, type Tennis, type Vec3,
} from "@sdk";
import { Ball, color, Equipment, Racket } from "./Equipment";

const sides = ["west", "east"] as const;
const label = { west: "West", east: "East" };
const key = "min-h-11 min-w-11 cursor-pointer rounded-xl px-2.5 bg-[#ffefcf] text-[#482c1e] hover:bg-white disabled:cursor-default disabled:opacity-60";
const TRAIL_COUNT = 6;
const shotColor: Record<ShotType, string> = {
  serve: "#f8f790",
  topspin: "#ffb347",
  slice: "#72f6e1",
  drop: "#ff8d99",
  volley: "#e7ff46",
};
const shotLabel: Record<ShotType, string> = {
  serve: "Serve",
  topspin: "Topspin",
  slice: "Slice",
  drop: "Drop",
  volley: "Volley",
};

function PlayerRacket({ side, lastSwing, shotType }: { side: CourtSide; lastSwing: number; shotType?: ShotType }) {
  const pivot = useRef<Group>(null);
  const { serverNow } = useWorld();
  const sign = side === "west" ? 1 : -1;
  useFrame(() => {
    const t = Math.max(0, Math.min(1, (serverNow() - lastSwing) / TENNIS.swingMs));
    if (!pivot.current) return;
    const swing = Math.sin(t * Math.PI);
    const arc = shotType === "drop" ? 1.1 : shotType === "volley" ? 1.3 : TENNIS.swingArc;
    pivot.current.rotation.y = sign * (-0.6 + swing * arc);
    pivot.current.rotation.x =
      shotType === "topspin" ? -swing * 0.45 :
      shotType === "slice" ? swing * 0.4 :
      shotType === "drop" ? swing * 0.25 : 0;
  });
  return <>
    <mesh rotation-x={-Math.PI / 2} position-y={0.02}>
      <ringGeometry args={[0.47, 0.52, 28]} />
      <meshBasicMaterial color={color[side]} />
    </mesh>
    <group ref={pivot} position={[sign * 0.34, 0.89, 0.29]}>
      <group rotation-z={-sign * TENNIS.racketTilt}>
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
  const trail = useRef<(Mesh | null)[]>([]);
  const trailPos = useRef<Vec3>([0, 0, 0]);
  const marker = useRef<SVGCircleElement>(null);
  const maple = useRef<Group>(null);
  const mapleMarker = useRef<SVGCircleElement>(null);
  const maplePos = useRef<Vec3>([0, 0, 0]);
  const pos = useRef<Vec3>([0, 0, 0]);
  const [cue, setCue] = useState("");
  const [tips, setTips] = useState(false);
  const [swing, setSwing] = useState<{ at: number; feedback: string; type?: ShotType }>({ at: -Infinity, feedback: "" });
  const standing = selfPlayer.seatId || selfPlayer.away ? null : tennisSide(selfPlayer.position);
  const team = game && tennisTeam(game, selfId);
  const waiting = game?.phase === "waiting";
  const serving = game?.phase === "serve";
  const active = serving || game?.phase === "rally";
  const server = game && !waiting ? tennisServer(game) : "";
  const turn = game && active ? tennisTurn(game) : null;
  const canSwing = connected && !!team && team === standing && active && team === turn && (!serving || server === selfId);
  // The first shot-aware referee sent typed balls but no capability flag.
  const legacy = game && !game.supportsShotTypes && !game.shot?.type;

  const input = useGameInput({
    directions: "none", enabled: canSwing, actionKeys: { h: "drive", j: "wide", k: "slice", l: "drop" },
    onAction(requested) {
      const now = serverNow();
      if (!game || (serving && requested === "drop") || now - swing.at < TENNIS.swingMs) return;
      const action = legacy && (requested === "slice" || requested === "drop") ? "drive" : requested;
      const result = tennisContact(game, selfPlayer, pos.current, now);
      setTips(false);
      // Don't spend the swing cooldown on a ball the referee can't accept.
      if (result === "Wait" || result === "Miss" || result === "Baseline" || result === "Let it bounce") return;
      const type: ShotType | undefined =
        serving ? (action === "slice" ? "slice" : "serve") :
        action === "drop" ? "drop" :
        action === "slice" ? "slice" :
        result === "Volley" ? "volley" : "topspin";
      const feedback =
        result === "early" || result === "late" ? "Too " + result :
        result === "Volley" ? (action === "slice" ? "Slice volley" : action === "drop" ? "Drop volley" : "Volley") :
        result === "Serve" ? (action === "slice" ? "Slice serve" : action === "wide" ? "Wide serve" : "Serve") :
        action === "slice" ? "Slice" : action === "drop" ? "Drop" : action === "wide" ? "Wide" : legacy ? "Drive" : "Topspin";
      setSwing({ at: now, feedback, type });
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
    if (maple.current) {
      const side = tennisTeam(game, TENNIS.bot)!;
      const m = maplePosition(side, game, now, maplePos.current);
      maple.current.position.set(m[0], 0, m[2]);
      if (mapleMarker.current) {
        mapleMarker.current.cx.baseVal.value = m[0] * 10;
        mapleMarker.current.cy.baseVal.value = m[2] * 10;
      }
    }
    const p = pos.current;
    const contact = tennisContact(game, selfPlayer, p, now);
    ball.current.position.set(p[0], p[1], p[2]);
    if (game.shot) {
      const dt = Math.max(0, (now - game.shot.start) / 1000);
      const kind = game.shot.type ?? "topspin";
      const dir = Math.sign(game.shot.target[0] - game.shot.origin[0]) || 1;
      const spin = kind === "topspin" ? 14 : kind === "slice" ? -12 : kind === "drop" ? -6 : kind === "volley" ? 4 : 8;
      ball.current.rotation.z = -dt * spin * dir;
      ball.current.rotation.y = kind === "slice" ? dt * 10 * (Math.sign(game.shot.curve || 1)) : 0;
    } else {
      ball.current.rotation.set(0, 0, 0);
    }
    for (let i = 0; i < TRAIL_COUNT; i++) {
      const dot = trail.current[i];
      if (!dot) continue;
      const sampleAt = now - (i + 1) * 45;
      if (game.shot && active && sampleAt > game.shot.start && now < game.deadline) {
        sampleTennis(game, sampleAt, trailPos.current);
        dot.visible = true;
        dot.position.set(trailPos.current[0], trailPos.current[1], trailPos.current[2]);
      } else {
        dot.visible = false;
      }
    }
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

  if (!connected || !selfPlayer.name) return <Equipment game={null} playing={false} />;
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
  const court = game && !game.freePlay && game.served !== undefined && serving ? (tennisServeCourt(game) === "deuce" ? "Deuce" : "Ad") : "";
  const status = !game ? "Frost Pine Tennis" :
    game.freePlay ? "Free play · Rally " + (game.shot?.rally ?? 0) :
    waiting ? "West " + game.teams.west.length + "/" + game.size + " · East " + game.teams.east.length + "/" + game.size :
    tennisScore(game);
  const activeShotType: ShotType = game?.shot?.type ?? (serving ? "serve" : "topspin");
  const activeShotTag = game?.shot?.type && game.shot.type !== "serve" ? shotLabel[game.shot.type] : "";
  const volleyReady = !serving && cue === "Volley now!";
  const serveHint = court && cue === "Serve" ? "Serve · " + court :
    court && cue === "Go to the ball" ? "Serve from " + court :
    !serving && activeShotTag && cue ? activeShotTag + " · " + cue : cue;
  const pointLabel = game?.point && (
    game.point.won === "match" ? label[game.point.side] + " wins!" :
    game.point.won === "set" ? "Set " + label[game.point.side] + " · " + game.point.reason :
    game.point.won === "game" ? "Game " + label[game.point.side] + " · " + game.point.reason :
    label[game.point.side] + " · " + game.point.reason
  );
  const hint = game?.point && game.freePlay ? game.point.reason + " · Rally over" :
    pointLabel ? pointLabel :
    (!game || waiting) ? team ? "You: " + label[team] + " · Waiting" :
      full ? "Walk around the net to " + (standing === "west" ? "East →" : "← West") :
      standing ? label[standing] + " · Pick a game" : "Step onto the court" :
    team && team !== standing ? "Back to " + label[team] :
    canSwing ? serveHint :
    serving ? playerName(server) + " to serve" + (court ? " (" + court + ")" : "") :
    turn ? (activeShotTag ? activeShotTag + " · " : "") + label[turn] + " to return" : "";

  return <>
    <Equipment game={game} playing={!!team} />
    <group name="tennis-match">
      {game && sides.map(side => game.teams[side].map(id => {
        const p = position(id, side);
        if (!p) return null;
        return <group key={id} position={p} ref={id === TENNIS.bot ? maple : undefined}
          name={id === TENNIS.bot ? "tennis-maple" : undefined}>
          {id === TENNIS.bot && <group rotation-y={side === "west" ? 1.3 : -1.3}>
            <DancingPlush avatarId="honey-bear" color="#cc8547" hatColor="#b13d35" />
          </group>}
          <PlayerRacket side={side}
            lastSwing={id === selfId ? swing.at : game.shot?.hitter === id ? game.shot.start : -Infinity}
            shotType={id === selfId ? swing.type : game.shot?.hitter === id ? game.shot.type : undefined} />
        </group>;
      }))}
      {inPlay && <>
        <group ref={ball}><Ball /></group>
        {Array.from({ length: TRAIL_COUNT }, (_, i) => (
          <mesh key={i} ref={el => { trail.current[i] = el; }} visible={false} name={"tennis-trail-" + i}>
            <sphereGeometry args={[0.095 - i * 0.011, 8, 6]} />
            <meshBasicMaterial color={shotColor[activeShotType]} transparent opacity={0.58 - i * 0.075} depthWrite={false} />
          </mesh>
        ))}
        <mesh ref={shadow} rotation-x={-Math.PI / 2}>
          <circleGeometry args={[0.19, 20]} />
          <meshBasicMaterial transparent opacity={0.52} color="#1a1c24" depthWrite={false} />
        </mesh>
        {game.shot && active && <mesh rotation-x={-Math.PI / 2} position={[game.shot.target[0], 0.018, game.shot.target[2]]}>
          <ringGeometry args={[0.31, 0.36, 24]} />
          <meshBasicMaterial color={shotColor[activeShotType]} />
        </mesh>}
      </>}
    </group>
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
              return p && <circle key={id} ref={id === TENNIS.bot ? mapleMarker : undefined}
                aria-label={id === TENNIS.bot ? "Maple" : undefined}
                cx={p[0] * 10} cy={p[2] * 10} r="6" fill={color[side]}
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
              {legacy && team && active && <div>Classic court · Slice and Drop play as drives</div>}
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
            className="my-0! [@media(max-height:480px)]:order-last [&_.touch-pad-actions]:gap-1!
              max-sm:[@media(max-height:480px)]:[&_.touch-pad-actions]:grid! max-sm:[@media(max-height:480px)]:[&_.touch-pad-actions]:grid-cols-2!
              [&_button]:flex-none! [&_button]:min-w-11! [&_button]:px-1.5! [&_button]:text-xs! [&_button]:cursor-pointer"
            actions={[
              { id: "drive", disabled: !canSwing, label: <>{serving ? "Serve" : volleyReady ? "Volley" : legacy ? "Drive" : "Topspin"}<span className="max-sm:hidden"> · H</span></> },
              { id: "wide", disabled: !canSwing, label: <>Wide<span className="max-sm:hidden"> · J</span></> },
              { id: "slice", disabled: !canSwing, label: <>Slice<span className="max-sm:hidden"> · K</span></> },
              { id: "drop", disabled: !canSwing || serving, label: <>Drop<span className="max-sm:hidden"> · L</span></> },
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
          <p><strong>Move</strong> with WASD or the joystick. Grab a racket and ball from the wall by the West bench, or join on either side to equip automatically.</p>
          <p className="my-2"><strong>Free play</strong> with Maple has no score. Singles and Doubles use real tennis scoring (0, 15, 30, 40, Deuce/Ad, 6-game sets with 7-point tiebreaks, best of 3).</p>
          <p><strong>Serve from Deuce/Ad.</strong> Stand by the yellow ball on the right (Deuce) or left (Ad) side of the baseline. Tap Serve or Topspin Drive (H) down the T, Wide (J) out wide, or Slice (K) to curve it.</p>
          <p className="mt-2"><strong>Shot types &amp; volleys.</strong> Let serves bounce once, then mix <strong>Topspin</strong> (H, high kick), <strong>Wide</strong> (J), <strong>Slice</strong> (K, curving low skid), and <strong>Drop</strong> (L, short over the net). Take a rally ball before the bounce for a crisp <strong>Volley</strong>.</p>
        </div>
      </div>
    </Html>
  </>;
}

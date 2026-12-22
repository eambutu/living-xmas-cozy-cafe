"use client";

import { Html } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import { useEffect, useRef, useState } from "react";
import type { Group } from "three";
import {
  GOAL_HALF_WIDTH, PUCK_RADIUS, RINK, TouchPad, hockeyAim, hockeyCooling, hockeyTeam, onHockeyIce, puckAt,
  useCozySfx, useEmitRoomEvent, useGameInput, useRoomLiveState, useWorld, type Hockey, type HockeyTeam,
} from "@sdk";

const colors = { Red: "#c04139", Blue: "#2266ac" };
const teams = ["Red", "Blue"] as const;
const room = "skating-rink";

// Dress the existing garland arches without putting a net across the exits.
function Goal({ team, lit }: { team: HockeyTeam; lit: boolean }) {
  const color = lit ? "#ffda78" : colors[team];
  return (
    <group position-x={(team === "Red" ? -1 : 1) * RINK.w / 2} rotation-y={team === "Red" ? 0 : Math.PI}>
      <mesh rotation-x={-Math.PI / 2}>
        <ringGeometry args={[GOAL_HALF_WIDTH - 0.06, GOAL_HALF_WIDTH, 32, 1, -Math.PI / 2, Math.PI]} />
        <meshBasicMaterial color={color} />
      </mesh>
      <mesh position-x={0.04}>
        <boxGeometry args={[0.08, 0.01, GOAL_HALF_WIDTH * 2]} />
        <meshBasicMaterial color={color} />
      </mesh>
      {[-1, 1].map(side => (
        <group key={side} position-z={side * GOAL_HALF_WIDTH}>
          <mesh position-y={0.72}>
            <cylinderGeometry args={[0.094, 0.094, 1.44, 12]} />
            <meshBasicMaterial color={color} />
          </mesh>
          <mesh position-y={1.13}>
            <cylinderGeometry args={[0.096, 0.096, 0.14, 12]} />
            <meshBasicMaterial color="#fff3d7" />
          </mesh>
        </group>
      ))}
    </group>
  );
}

export function PickupHockey() {
  const { connected, players, selfId, selfPlayer, serverNow } = useWorld();
  const [game] = useRoomLiveState<Hockey | null>(room, "hockey", null);
  const emit = useEmitRoomEvent(room);
  const { playSoftChime, playWoodTap } = useCozySfx();
  const team = game && hockeyTeam(game, selfId);
  const onIce = onHockeyIce(selfPlayer);
  const puck = useRef<Group>(null);
  const arrow = useRef<Group>(null);
  const marker = useRef<SVGCircleElement>(null);
  const [ready, setReady] = useState(false);
  const canShoot = !!team && ready && !game?.goal && connected;
  const input = useGameInput({
    directions: "none", enabled: canShoot, actionKeys: { h: "shoot" },
    onAction: () => emit("hockey", "shoot"),
  });

  const previous = useRef(game);
  useEffect(() => {
    if (team && game?.goal && !previous.current?.goal) playSoftChime();
    else if (team && game?.shot && game.shot.at !== previous.current?.shot?.at) playWoodTap();
    previous.current = game;
  }, [game, team, playSoftChime, playWoodTap]);

  useFrame(() => {
    if (!game || !puck.current || !arrow.current) return;
    const now = serverNow();
    const pos = puckAt(game.shot, now, puck.current.position);
    if (marker.current) {
      const { cx, cy } = marker.current;
      const x = Math.fround(pos.x * 10);
      const y = Math.fround(pos.z * 10);
      if (cx.baseVal.value !== x) cx.baseVal.value = x;
      if (cy.baseVal.value !== y) cy.baseVal.value = y;
    }
    const cooling = hockeyCooling(game.shot, selfId, now);
    const aim = team && !game.goal && !cooling ? hockeyAim(selfPlayer, team, pos) : null;
    arrow.current.visible = aim !== null;
    if (arrow.current.visible !== ready) setReady(arrow.current.visible);
    if (aim !== null) arrow.current.rotation.y = aim;
  });

  if (!connected || !selfPlayer.name) return null;
  return (
    <>
      {game && (
        <group position={[RINK.x, 0.056, RINK.z]} raycast={() => false}>
          {teams.map(side => (
            <group key={side}>
              <Goal team={side} lit={!!game.goal && game.goal !== side} />
              {game.teams[side].map(id => {
                const player = players[id];
                if (!player || !onHockeyIce(player)) return null;
                return (
                  <mesh key={id} rotation-x={-Math.PI / 2}
                    position={[player.position[0] - RINK.x, 0.008, player.position[2] - RINK.z]}>
                    <ringGeometry args={[0.47, 0.55, 28]} />
                    <meshBasicMaterial color={colors[side]} />
                  </mesh>
                );
              })}
            </group>
          ))}
          <group ref={puck} name="hockey-puck">
            <mesh position-y={0.07}>
              <cylinderGeometry args={[PUCK_RADIUS, PUCK_RADIUS, 0.14, 24]} />
              <meshBasicMaterial color="#241c2b" />
            </mesh>
            <mesh rotation-x={-Math.PI / 2} position-y={0.142}>
              <ringGeometry args={[0.105, 0.135, 24]} />
              <meshBasicMaterial color="#ffda78" />
            </mesh>
            <group ref={arrow} visible={false}>
              {[0.34, 0.55, 0.76].map(z => (
                <mesh key={z} position={[0, 0.025, z]} rotation-x={Math.PI / 2}>
                  <coneGeometry args={[0.105, 0.17, 4]} />
                  <meshBasicMaterial color={team ? colors[team] : "#fff3d7"} />
                </mesh>
              ))}
            </group>
          </group>
        </group>
      )}
      {(team || onIce) && (
        <Html fullscreen onOcclude={() => {}} calculatePosition={(_, _camera, { width, height }) => [width / 2, height / 2]}
          style={{ pointerEvents: "none" }} zIndexRange={[9, 9]}>
          <div role="region" aria-label="Pickup hockey" data-court-dock
            onPointerDown={event => event.stopPropagation()}
            className="pointer-events-auto absolute left-1/2 flex w-max max-w-[98vw]
              -translate-x-1/2 items-center gap-1 rounded-[1.25rem] border-2 border-[#e5bd79] bg-linear-to-b from-[#36624d] to-[#193e34]
              p-1 text-center text-xs font-bold text-[#fff4d9] shadow-md top-[calc(5rem+var(--tutorial-offset,0px)+env(safe-area-inset-top))]
              sm:[@media(min-height:540px)]:top-auto sm:[@media(min-height:540px)]:bottom-[calc(5rem+env(safe-area-inset-bottom))]">
            {game && (
              <>
                <svg aria-hidden viewBox="-74 -44 148 88" className="ml-1 w-16 shrink-0 max-[370px]:w-11">
                  <rect x="-70" y="-40" width="140" height="80" rx="12" fill="#d4ecf7" />
                  <path d="M0 -40V40" stroke="#b13d35" strokeWidth="2" />
                  <circle r="11" fill="none" stroke="#b13d35" strokeWidth="2" />
                  {teams.map(side => (
                    <g key={side} fill={colors[side]}>
                      <rect x={side === "Red" ? -73 : 65} y="-10" width="8" height="20" />
                      {game.teams[side].map(id => {
                        const p = players[id];
                        return p && onHockeyIce(p) && (
                          <circle key={id} r={id === selfId ? 8 : 5} stroke={id === selfId ? "#fff3d7" : "none"} strokeWidth="3"
                            cx={(p.position[0] - RINK.x) * 10} cy={(p.position[2] - RINK.z) * 10} />
                        );
                      })}
                    </g>
                  ))}
                  <circle ref={marker} r="6" fill="#241c2b" stroke="#ffda78" strokeWidth="2" />
                </svg>
                <div className="min-w-0 px-1">
                  <div role="status" className="font-serif text-sm tabular-nums">
                    <span className="text-[#ffb7a9]">Red {game.score.Red}</span>
                    {" · "}<span className="text-[#b8e6ff]">{game.score.Blue} Blue</span>
                  </div>
                  <div>{game.goal ? game.goal + " scores!" : team ? "You: " + team + (team === "Red" ? " →" : " ←") : "Pickup hockey"}</div>
                </div>
              </>
            )}
            {team && (
              <TouchPad input={input} layout="none" label="Hockey controls"
                className="my-0! [&_button]:cursor-pointer [&_button]:px-1! [&_button]:text-xs! [&_button:disabled]:opacity-70"
                actions={[{ id: "shoot", disabled: !canShoot, ariaLabel: "Shoot puck",
                  label: canShoot ? <>Shoot<span className="pointer-coarse:hidden"> · H</span></> : game?.goal ? "Faceoff" : "Get close" }]} />
            )}
            <button type="button" aria-label={team ? "Leave hockey" : "Join hockey"}
              className="min-h-11 min-w-11 cursor-pointer rounded-2xl px-2 hover:bg-white/15"
              // Keep the dock still until click: blurring chat can restore the tutorial above it.
              onMouseDown={event => event.preventDefault()}
              onClick={event => {
                if (event.detail) {
                  event.currentTarget.focus({ preventScroll: true });
                  event.currentTarget.blur();
                }
                emit("hockey", team ? "leave" : "join");
              }}>
              {team ? "Leave" : "Join hockey"}
            </button>
          </div>
        </Html>
      )}
    </>
  );
}

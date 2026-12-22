"use client";

import { useCallback, useRef, useState } from "react";
import { useFrame } from "@react-three/fiber";
import type { Group, Vector3 } from "three";
import {
  FirstPersonOnly, paint, plushieName, plushieTurn, RoomPropTarget, useCozySfx, usePainting, useWorld,
  type BeachMatch, type CourtSide, type Vec3,
} from "@sdk";
import { NET_X, soloOpponent } from "./aim";
import type { VolleyballState } from "./Volleyball";

function PracticeSign({ enabled, active, toggle }: {
  enabled: boolean;
  active: boolean;
  toggle: () => void;
}) {
  const status = active ? "PLAYING" : enabled ? "WAITING" : "OFF";
  const face = usePainting(useCallback(() => paint(512, 224, ctx => {
    ctx.fillStyle = active ? "#345944" : "#6f402e";
    ctx.fillRect(0, 0, 512, 224);
    ctx.textAlign = "center";
    ctx.fillStyle = "#fff3d7";
    ctx.font = "bold 64px Georgia";
    ctx.fillText("Solo practice", 256, 77);
    ctx.font = "bold 37px sans-serif";
    ctx.fillStyle = "#ffdb91";
    ctx.fillText("BEAR  ·  " + status, 256, 136);
    ctx.font = "32px sans-serif";
    ctx.fillStyle = "#fff3d7";
    ctx.fillText("Move to aim  /  Bump to dive", 256, 192);
  }), [active, status]));

  return (
    <RoomPropTarget id="beach-practice" position={[-4, 0, 3.85]}
      label={enabled ? "Stop solo practice" : "Start solo practice"}
      cue={{ anchor: [0, 1.63, 0], radii: [0.76, 0.42] }} onInteract={toggle}>
      <mesh position={[0, 0.32, 0.137]}>
        <cylinderGeometry args={[0.08, 0.1, 0.64, 8]} />
        <meshStandardMaterial color="#965334" />
      </mesh>
      <group position={[0, 1, 0]} rotation={[-0.36, 0, 0]}>
        <mesh>
          <boxGeometry args={[1.66, 0.78, 0.14]} />
          <meshStandardMaterial color="#d79f61" />
        </mesh>
        <mesh position={[0, 0, 0.072]}>
          <planeGeometry args={[1.56, 0.68]} />
          <meshBasicMaterial map={face} />
        </mesh>
        <FirstPersonOnly>
          <mesh position-z={-0.072} rotation-y={Math.PI}>
            <planeGeometry args={[1.56, 0.68]} />
            <meshBasicMaterial map={face} />
          </mesh>
        </FirstPersonOnly>
      </group>
    </RoomPropTarget>
  );
}

function PracticeBear({ team, partner = false }: { team?: CourtSide; partner?: boolean }) {
  const accent = team === "west" ? "#247d80" : "#be4934";
  const fur = partner ? "#f8dba7" : "#e4a562";
  return (
    <group>
      {team && (
        <group position={[0, 1.4, 0]}>
          <mesh scale={[1, 0.84, 1]}>
            <sphereGeometry args={[0.34, 14, 10, 0, Math.PI * 2, 0, Math.PI / 2]} />
            <meshStandardMaterial color={accent} />
          </mesh>
          <mesh position={[0, 0.3, 0]}>
            <sphereGeometry args={[0.1, 10, 8]} />
            <meshStandardMaterial color={partner ? "#fff3d7" : "#ffbb44"} />
          </mesh>
          <mesh position={[0, 0, 0.28]} scale={[1, 0.15, 0.76]}>
            <sphereGeometry args={[0.32, 12, 6]} />
            <meshStandardMaterial color={accent} />
          </mesh>
        </group>
      )}
      <mesh position={[0, 0.49, 0]} scale={[1, 1.18, 0.93]}>
        <sphereGeometry args={[0.35, 14, 10]} />
        <meshStandardMaterial color={partner ? "#edc08b" : "#c88450"} />
      </mesh>
      <mesh position={[0, 0.76, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[0.31, 0.09, 8, 20]} />
        <meshStandardMaterial color={accent} />
      </mesh>
      <mesh position={[0, 1.08, 0]}>
        <sphereGeometry args={[0.44, 16, 12]} />
        <meshStandardMaterial color={fur} />
      </mesh>
      {[-1, 1].map(side => (
        <group key={side}>
          <mesh position={[side * 0.32, 1.39, 0]}>
            <sphereGeometry args={[0.15, 10, 8]} />
            <meshStandardMaterial color="#ac633f" />
          </mesh>
          <mesh position={[side * 0.17, 1.13, 0.407]}>
            <sphereGeometry args={[0.044, 8, 6]} />
            <meshStandardMaterial color="#41231c" />
          </mesh>
          <mesh position={[side * 0.19, 0.14, 0.1]} scale={[1, 0.84, 1.25]}>
            <sphereGeometry args={[0.16, 10, 8]} />
            <meshStandardMaterial color="#ac633f" />
          </mesh>
          <mesh position={[side * 0.29, 0.62, 0.31]} rotation={[1.15, 0, side * 0.3]}>
            <capsuleGeometry args={[0.13, 0.3, 4, 8]} />
            <meshStandardMaterial color="#ffe1b4" />
          </mesh>
        </group>
      ))}
      <mesh position={[0, 0.99, 0.4]} scale={[1.35, 1, 0.78]}>
        <sphereGeometry args={[0.14, 12, 8]} />
        <meshStandardMaterial color="#ffe1b4" />
      </mesh>
      <mesh position={[0, 1.04, 0.506]}>
        <sphereGeometry args={[0.053, 8, 6]} />
        <meshStandardMaterial color="#502f24" />
      </mesh>
    </group>
  );
}

const NET_CLEARANCE = 0.49;

export function clampBearX(x: number, side: CourtSide) {
  return side === "east" ? Math.max(NET_X + NET_CLEARANCE, x) : Math.min(NET_X - NET_CLEARANCE, x);
}

function jog(body: Vector3, x: number, z: number, delta: number, side: CourtSide) {
  const dx = clampBearX(x, side) - body.x;
  const dz = z - body.z;
  const distance = Math.hypot(dx, dz);
  const stride = Math.min(1, delta * 4.8 / Math.max(distance, 0.01));
  body.x = clampBearX(body.x + dx * stride, side);
  body.z += dz * stride;
  body.y = distance > 0.1 ? Math.abs(Math.sin(performance.now() * 0.014)) * 0.09 : 0;
}

function CourtBear({ id, side, lane, target }: {
  id: string; side: CourtSide; lane: number; target?: Vec3;
}) {
  const bear = useRef<Group>(null);
  const sign = side === "east" ? 1 : -1;
  const home = NET_X + sign * (lane > 0 ? 1.65 : 3);
  useFrame((_, delta) => {
    if (!bear.current) return;
    jog(bear.current.position, target ? target[0] + sign * 0.5 : home, target?.[2] ?? lane, delta, side);
  });
  return (
    <group name={id} ref={bear} position={[home, 0, lane]} rotation={[0, -sign * 1.16, 0]}>
      <PracticeBear team={side} partner={lane > 0} />
    </group>
  );
}

export function CourtBears({ match }: { match: BeachMatch }) {
  const turn = plushieTurn(match);
  return (["west", "east"] as const).flatMap(side => match.teams[side].map((id, i) =>
    plushieName(id) && (
      <CourtBear key={id} id={id} side={side} lane={match.size === 1 ? 0 : i ? 1.5 : -1.5}
        target={turn?.id === id ? turn.position : undefined} />
    )));
}

export function usePractice(anchorX: number, anchorZ: number, inMatch: boolean, lastLaunch: number) {
  const { selfPlayer, players } = useWorld();
  const { playSwitchClick } = useCozySfx();
  const [enabled, setEnabled] = useState(false);
  const bear = useRef<Group>(null);
  const returned = useRef<number | null>(null);
  // Only the solo guest drives the bear; spectators never publish shots.
  const side = enabled && !inMatch ? soloOpponent(selfPlayer, players, anchorX, anchorZ) : null;
  const east = side === "east";
  const home = NET_X + (east ? 3 : -3);

  function receive(ball: VolleyballState, elapsed: number, pos: Vector3, delta: number) {
    if (!side || !bear.current || !ball.launchedAt || !ball.flightDuration || elapsed >= 5 ||
      returned.current === ball.launchedAt) return false;
    const incoming = (ball.target[0] >= NET_X) === east;
    const moving = elapsed < ball.flightDuration;
    const body = bear.current.position;
    jog(body, incoming ? moving ? ball.target[0] : pos.x : home,
      incoming ? moving ? ball.target[2] : pos.z : 0, delta, side);

    if (!incoming || (pos.x >= NET_X) !== east || elapsed < ball.flightDuration * 0.7 ||
      pos.y > 1.6 || Math.hypot(pos.x - body.x, pos.z - body.z) > 1.25) return false;
    returned.current = ball.launchedAt;
    return true;
  }

  return {
    active: !!side,
    receive,
    models: (
      <>
        <PracticeSign enabled={enabled} active={!!side} toggle={() => {
          // Enabling practice should never serve a ball left by a previous rally.
          if (!enabled) returned.current = lastLaunch;
          setEnabled(!enabled);
          playSwitchClick(!enabled);
        }} />
        {side && (
          <group name="practice-bear" key={side} ref={bear} position={[home, 0, 0]} rotation={[0, east ? -1.05 : 1.05, 0]}>
            <PracticeBear />
          </group>
        )}
      </>
    ),
  };
}

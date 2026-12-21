"use client";

import React, { useCallback, useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { Html } from "@react-three/drei";
import * as THREE from "three";
import {
  NET_X, BALL_RADIUS, GRAVITY, BUMP_REACH, courtSide, serverId, returnAnchor,
  type BeachMatch, type VolleyBall,
  RoomPropTarget,
  TouchPad,
  useGameInput,
  useEmitRoomEvent,
  useRoomEvent,
  useRoomLiveState,
  useWorld,
  type Vec3,
} from "@sdk";
import { createVolleyballTexture } from "./textures";
import { CONTACT_COOLDOWN_MS, useRallyFeedback } from "./RallyFeedback";
import { aimTarget, bumpDuration, canDive, contactHeight, onCourt, returnTarget } from "./aim";
import { usePractice } from "./Practice";
import { CourtPill } from "./CourtPill";
import { Scoreboard } from "./Scoreboard";

const FLIGHT_DURATION = 1.55;
const BUMP_COOLDOWN_MS = 500;

const SAND_MIN_X = -4.6 + BALL_RADIUS;
const SAND_MAX_X = 6.6 - BALL_RADIUS;
const SAND_MIN_Z = -3.2 + BALL_RADIUS;
const SAND_MAX_Z = 3.2 - BALL_RADIUS;

export type VolleyballState = VolleyBall & { hit?: "bump" | "set" | "spike" };

const INITIAL_BALL: VolleyballState = {
  origin: [-1.8, BALL_RADIUS, 0.3],
  target: [-1.8, BALL_RADIUS, 0.3],
  velocity: [0, 0, 0],
  flightDuration: 0,
  launchedAt: 0,
  rally: 0,
  lastSide: "west",
};

function isFiniteVec3(v: unknown): v is Vec3 {
  return (
    Array.isArray(v) &&
    v.length === 3 &&
    typeof v[0] === "number" &&
    typeof v[1] === "number" &&
    typeof v[2] === "number" &&
    Number.isFinite(v[0]) &&
    Number.isFinite(v[1]) &&
    Number.isFinite(v[2])
  );
}

function clampSandVec3(v: Vec3): Vec3 {
  return [
    THREE.MathUtils.clamp(v[0], SAND_MIN_X, SAND_MAX_X),
    THREE.MathUtils.clamp(v[1], BALL_RADIUS, 8),
    THREE.MathUtils.clamp(v[2], SAND_MIN_Z, SAND_MAX_Z),
  ];
}

function sanitizeBallState(raw: unknown): VolleyballState {
  if (!raw || typeof raw !== "object") return INITIAL_BALL;
  const candidate = raw as Partial<VolleyballState>;
  if (
    !isFiniteVec3(candidate.origin) ||
    !isFiniteVec3(candidate.target) ||
    !isFiniteVec3(candidate.velocity)
  ) {
    return INITIAL_BALL;
  }
  const flightDuration =
    typeof candidate.flightDuration === "number" && Number.isFinite(candidate.flightDuration)
      ? THREE.MathUtils.clamp(candidate.flightDuration, 0, 4)
      : 0;
  const launchedAt =
    typeof candidate.launchedAt === "number" && Number.isFinite(candidate.launchedAt) && candidate.launchedAt >= 0
      ? candidate.launchedAt
      : 0;
  const rally =
    typeof candidate.rally === "number" && Number.isFinite(candidate.rally) && candidate.rally >= 0
      ? Math.min(999, Math.floor(candidate.rally))
      : 0;
  const lastSide = candidate.lastSide === "east" ? "east" : "west";

  return {
    hit: candidate.hit === "set" || candidate.hit === "spike" ? candidate.hit : "bump",
    origin: clampSandVec3(candidate.origin),
    target: clampSandVec3(candidate.target),
    velocity: [
      THREE.MathUtils.clamp(candidate.velocity[0], -18, 18),
      THREE.MathUtils.clamp(candidate.velocity[1], -18, 18),
      THREE.MathUtils.clamp(candidate.velocity[2], -18, 18),
    ],
    flightDuration,
    launchedAt,
    rally,
    lastSide,
  };
}

function computeRestPosition(state: VolleyballState): [number, number] {
  const { origin, velocity, flightDuration } = state;
  if (flightDuration <= 0.01) {
    return [origin[0], origin[2]];
  }
  const landX = origin[0] + velocity[0] * flightDuration;
  const landZ = origin[2] + velocity[2] * flightDuration;
  const impactVy = Math.abs(velocity[1] - GRAVITY * flightDuration);
  const b1Vy = impactVy * 0.36;
  const b1Dur = (2 * b1Vy) / GRAVITY;
  const b1EndX = THREE.MathUtils.clamp(landX + velocity[0] * 0.18 * b1Dur, SAND_MIN_X, SAND_MAX_X);
  const b1EndZ = THREE.MathUtils.clamp(landZ + velocity[2] * 0.18 * b1Dur, SAND_MIN_Z, SAND_MAX_Z);
  const b2Vy = b1Vy * 0.36;
  const b2Dur = (2 * b2Vy) / GRAVITY;
  const restX = THREE.MathUtils.clamp(b1EndX + velocity[0] * 0.08 * b2Dur, SAND_MIN_X, SAND_MAX_X);
  const restZ = THREE.MathUtils.clamp(b1EndZ + velocity[2] * 0.08 * b2Dur, SAND_MIN_Z, SAND_MAX_Z);
  return [restX, restZ];
}

function sampleBallPosition(
  state: VolleyballState,
  elapsed: number,
  out: THREE.Vector3,
): { inAir: boolean; falling: boolean } {
  const { origin, velocity, flightDuration } = state;
  if (flightDuration <= 0.01 || elapsed <= 0) {
    out.set(origin[0], Math.max(BALL_RADIUS, origin[1]), origin[2]);
    return { inAir: false, falling: false };
  }

  // Primary parabolic arc over the net
  if (elapsed < flightDuration) {
    const x = origin[0] + velocity[0] * elapsed;
    const z = origin[2] + velocity[2] * elapsed;
    const y = Math.max(
      BALL_RADIUS,
      origin[1] + velocity[1] * elapsed - 0.5 * GRAVITY * elapsed * elapsed,
    );
    out.set(
      THREE.MathUtils.clamp(x, SAND_MIN_X, SAND_MAX_X),
      y,
      THREE.MathUtils.clamp(z, SAND_MIN_Z, SAND_MAX_Z),
    );
    return { inAir: true, falling: velocity[1] < GRAVITY * elapsed };
  }

  // First damped bounce on soft beach sand
  const landX = origin[0] + velocity[0] * flightDuration;
  const landZ = origin[2] + velocity[2] * flightDuration;
  const impactVy = Math.abs(velocity[1] - GRAVITY * flightDuration);
  const b1Vy = impactVy * 0.36;
  const b1Dur = (2 * b1Vy) / GRAVITY;
  const t1 = elapsed - flightDuration;

  if (t1 < b1Dur && b1Dur > 0.06) {
    const x = THREE.MathUtils.clamp(landX + velocity[0] * 0.18 * t1, SAND_MIN_X, SAND_MAX_X);
    const z = THREE.MathUtils.clamp(landZ + velocity[2] * 0.18 * t1, SAND_MIN_Z, SAND_MAX_Z);
    const y = BALL_RADIUS + b1Vy * t1 - 0.5 * GRAVITY * t1 * t1;
    out.set(x, Math.max(BALL_RADIUS, y), z);
    return { inAir: true, falling: b1Vy < GRAVITY * t1 };
  }

  // Second tiny hop before resting on the sand
  const b1EndX = THREE.MathUtils.clamp(landX + velocity[0] * 0.18 * b1Dur, SAND_MIN_X, SAND_MAX_X);
  const b1EndZ = THREE.MathUtils.clamp(landZ + velocity[2] * 0.18 * b1Dur, SAND_MIN_Z, SAND_MAX_Z);
  const b2Vy = b1Vy * 0.36;
  const b2Dur = (2 * b2Vy) / GRAVITY;
  const t2 = t1 - b1Dur;

  if (t2 < b2Dur && b2Dur > 0.04) {
    const x = THREE.MathUtils.clamp(b1EndX + velocity[0] * 0.08 * t2, SAND_MIN_X, SAND_MAX_X);
    const z = THREE.MathUtils.clamp(b1EndZ + velocity[2] * 0.08 * t2, SAND_MIN_Z, SAND_MAX_Z);
    const y = BALL_RADIUS + b2Vy * t2 - 0.5 * GRAVITY * t2 * t2;
    out.set(x, Math.max(BALL_RADIUS, y), z);
    return { inAir: false, falling: false };
  }

  const restX = THREE.MathUtils.clamp(b1EndX + velocity[0] * 0.08 * b2Dur, SAND_MIN_X, SAND_MAX_X);
  const restZ = THREE.MathUtils.clamp(b1EndZ + velocity[2] * 0.08 * b2Dur, SAND_MIN_Z, SAND_MAX_Z);
  out.set(restX, BALL_RADIUS, restZ);
  return { inAir: false, falling: false };
}

// Observe rather than capture movement: the walk controller still owns WASD.
// A quick W + H can arrive before the next movement frame updates the avatar.
function useAimKeys() {
  const held = useRef(new Set<string>());
  useEffect(() => {
    const keys = held.current;
    function press(event: KeyboardEvent) {
      if (event.repeat || event.ctrlKey || event.altKey || event.metaKey) return;
      if (event.target instanceof HTMLElement && event.target.closest("input,textarea,select,[contenteditable]")) return;
      const key = event.key.toLowerCase();
      if (["w", "a", "s", "d", "arrowup", "arrowdown", "arrowleft", "arrowright"].includes(key)) keys.add(key);
    }
    const release = (event: KeyboardEvent) => keys.delete(event.key.toLowerCase());
    const reset = () => keys.clear();
    window.addEventListener("keydown", press);
    window.addEventListener("keyup", release);
    window.addEventListener("blur", reset);
    window.addEventListener("focusin", reset);
    return () => {
      window.removeEventListener("keydown", press);
      window.removeEventListener("keyup", release);
      window.removeEventListener("blur", reset);
      window.removeEventListener("focusin", reset);
    };
  }, []);
  return held;
}

export function BeachVolleyball({ net }: { net: React.RefObject<THREE.PlaneGeometry | null> }) {
  const [rawBall, setBall] = useRoomLiveState<VolleyballState>(
    "beach",
    "volleyball",
    INITIAL_BALL,
  );
  const [snapshot] = useRoomLiveState<BeachMatch | null>("beach", "match", null);
  const { selfId, selfPlayer, connected, serverNow } = useWorld();
  const match = connected ? snapshot : null;
  const freeBall = useMemo(() => sanitizeBallState(rawBall), [rawBall]);
  const ball = match?.ball ?? freeBall;
  const standing = courtSide(selfPlayer.position);
  const canHit = !match?.ball || (!match.winner && standing === ball.lastSide &&
    (ball.rally ? match.teams[standing].includes(selfId) : serverId(match) === selfId));
  const emitEvent = useEmitRoomEvent("beach");

  const texture = useMemo(() => createVolleyballTexture(), []);
  useEffect(() => () => texture.dispose(), [texture]);

  const rest = useMemo(() => computeRestPosition(ball), [ball]);
  const [anchorX, anchorZ] = match?.ball ? returnAnchor(ball, selfPlayer.position) : rest;

  // Track local launch timestamp for zero-skew animation on live bump events
  const localLaunchRef = useRef<{ launchedAt: number; perfMs: number }>({
    launchedAt: ball.launchedAt,
    perfMs:
      ball.launchedAt > 0
        ? performance.now() - Math.min(8000, Math.max(0, Date.now() - ball.launchedAt))
        : performance.now(),
  });
  const lastLocalBumpRef = useRef(-Infinity);
  const lastDive = useRef(-Infinity);
  const aimKeys = useAimKeys();
  const paws = useRef<THREE.Group>(null);
  const practice = usePractice(anchorX, anchorZ, !!match?.ball, freeBall.launchedAt);
  const lastRemoteEventRef = useRef(0);
  const livePos = useRef(new THREE.Vector3(anchorX, BALL_RADIUS, anchorZ));
  const ballMesh = useRef<THREE.Mesh>(null);
  const shadowMesh = useRef<THREE.Mesh>(null);
  const landing = useMemo(() => {
    // Match scoring uses the full target, even beyond the free-play sand clamp.
    if (match?.ball) return new THREE.Vector3(...match.ball.target);
    const position = new THREE.Vector3();
    sampleBallPosition(ball, ball.flightDuration, position);
    return position;
  }, [ball, match?.ball]);
  const feedback = useRallyFeedback(ball, landing, ballMesh, net, match, serverNow);

  useEffect(() => {
    if (ball.launchedAt !== localLaunchRef.current.launchedAt) {
      const age = ball.launchedAt > 0 ? Math.min(8000, Math.max(0, Date.now() - ball.launchedAt)) : 0;
      localLaunchRef.current = {
        launchedAt: ball.launchedAt,
        perfMs: performance.now() - age,
      };
    }
  }, [ball.launchedAt, match?.ball]);

  useRoomEvent<unknown>("beach", "bump", (rawPayload, meta) => {
    if (match?.ball) return;
    if (selfId && meta.senderId === selfId) return;
    const nowPerf = performance.now();
    if (nowPerf - lastRemoteEventRef.current < CONTACT_COOLDOWN_MS) return;
    lastRemoteEventRef.current = nowPerf;

    const payload = sanitizeBallState(rawPayload);
    localLaunchRef.current = {
      launchedAt: payload.launchedAt,
      perfMs: nowPerf,
    };
  });

  // An event can precede its snapshot. Always sample the displayed launch.
  const elapsedAt = useCallback((nowPerf: number) => {
    if (!ball.launchedAt) return 0;
    const clock = localLaunchRef.current;
    const age = match?.ball ? serverNow() - ball.launchedAt :
      clock.launchedAt === ball.launchedAt ? nowPerf - clock.perfMs : Date.now() - ball.launchedAt;
    return Math.max(0, age / 1000);
  }, [ball.launchedAt, match?.ball, serverNow]);

  const launch = useCallback((bot: boolean) => {
    if (!canHit || (bot && match?.ball)) return false;
    const nowPerf = performance.now();
    const cur = livePos.current;
    const { falling } = sampleBallPosition(ball, elapsedAt(nowPerf), cur);
    const [px, , pz] = selfPlayer.position;
    const onWest = cur.x < NET_X;
    if (match?.ball && onWest !== (standing === "west")) return false;
    let dive = false;
    if (!bot) {
      if (selfPlayer.seatId || nowPerf - lastLocalBumpRef.current < BUMP_COOLDOWN_MS) return false;
      const dist = Math.hypot(px - cur.x, pz - cur.z);
      if (dist > BUMP_REACH) {
        if (match?.ball || (px < NET_X) !== onWest || !onCourt(selfPlayer) ||
          !canDive(dist, cur.y, falling, nowPerf - lastDive.current)) return false;
        dive = true;
        lastDive.current = nowPerf;
        if (paws.current) {
          paws.current.position.set(px, 0.5, pz);
          paws.current.rotation.y = Math.atan2(cur.x - px, cur.z - pz);
        }
      }
      lastLocalBumpRef.current = nowPerf;
    }

    const startX = cur.x;
    const startY = contactHeight(startX, cur.y, BALL_RADIUS);
    const startZ = cur.z;

    // Send the ball cleanly over the net toward the opposite court side
    const nextSide: "west" | "east" = onWest ? "east" : "west";
    const [targetX, targetZ] = bot
      ? returnTarget(onWest, selfPlayer.position)
      : aimTarget(onWest, selfPlayer, !!match?.ball && !ball.rally, aimKeys.current);
    if (match?.ball) {
      emitEvent("court", { action: "bump", deadline: match.deadline, x: targetX, z: targetZ });
      return;
    }
    const duration = bumpDuration(startX, startY, targetX, dive ? 1.9 : FLIGHT_DURATION, BALL_RADIUS, GRAVITY);
    const vx = (targetX - startX) / duration;
    const vz = (targetZ - startZ) / duration;
    const vy = (BALL_RADIUS - startY) / duration + 0.5 * GRAVITY * duration;

    const now = Date.now();
    const isOngoingRally = ball.launchedAt > 0 && now - ball.launchedAt < 5000;
    const rally = isOngoingRally ? ball.rally + 1 : 1;

    const next: VolleyballState = {
      origin: [startX, startY, startZ],
      target: [targetX, BALL_RADIUS, targetZ],
      velocity: [vx, vy, vz],
      flightDuration: duration,
      launchedAt: now,
      rally,
      lastSide: nextSide,
    };

    localLaunchRef.current = { launchedAt: now, perfMs: nowPerf };
    setBall(next);
    emitEvent("bump", next);
  }, [aimKeys, ball, canHit, elapsedAt, emitEvent, match, selfPlayer, setBall, standing]);

  const handleBump = () => launch(false);
  const playing = canHit && !!selfPlayer.name && onCourt(selfPlayer);
  const input = useGameInput({
    enabled: playing, directions: "none", actionKeys: { h: "bump" }, onAction: handleBump,
  });

  useFrame(({ camera }, delta) => {
    const elapsed = elapsedAt(performance.now());
    const clockMatches = !!match?.ball || localLaunchRef.current.launchedAt === ball.launchedAt;
    sampleBallPosition(ball, elapsed, livePos.current);
    feedback.update(elapsed, camera, clockMatches);
    if (practice.receive(ball, elapsed, livePos.current, delta)) launch(true);
    if (paws.current) {
      const phase = (performance.now() - lastDive.current) / 420;
      paws.current.visible = phase < 1;
      if (phase < 1) paws.current.scale.z = 0.5 + Math.sin(Math.PI * phase) * 1.15;
    }

    const localX = livePos.current.x - anchorX;
    const localY = livePos.current.y;
    const localZ = livePos.current.z - anchorZ;

    if (ballMesh.current) {
      ballMesh.current.position.set(localX, localY, localZ);
    }

    if (shadowMesh.current) {
      shadowMesh.current.position.set(localX, 0.025, localZ);
      const heightFactor = THREE.MathUtils.clamp(1 - (localY - BALL_RADIUS) * 0.14, 0.48, 1);
      shadowMesh.current.scale.setScalar(heightFactor);
    }
  });

  const rally = match?.point?.rally ?? ball.rally;
  return (
    <>
      <Scoreboard match={match} rally={rally} />
      <CourtPill match={match} rally={rally} />
      {practice.models}
      <group ref={paws} visible={false}>
        {[-1, 1].map(side => (
          <mesh key={side} position={[side * 0.16, 0, 0.64]} rotation={[Math.PI / 2, 0, 0]}>
            <capsuleGeometry args={[0.13, 0.62, 4, 8]} />
            <meshStandardMaterial color="#ffdfab" />
          </mesh>
        ))}
      </group>
      {playing && (
        <Html fullscreen calculatePosition={(_, __, size) => [size.width / 2, size.height / 2]}
          style={{ pointerEvents: "none" }} zIndexRange={[6, 6]}>
          <div className="pointer-events-auto absolute right-4 bottom-36">
            <TouchPad input={input} layout="none" label="Volleyball" actions={[{ id: "bump", label: match?.ball ? "Bump · H" : "Bump / dive · H" }]} />
          </div>
        </Html>
      )}
      <RoomPropTarget
        id="beach-volleyball"
        label={match?.ball && !ball.rally ? "Serve volleyball" : ball.rally > 1 ? `Bump volleyball (${ball.rally})` : "Bump volleyball"}
        position={[anchorX, 0, anchorZ]}
        interactionRadius={canHit ? (match?.ball ? BUMP_REACH : 2.4) : 0}
        cue={{ anchor: [0, 0.85, 0], radii: [0.68, 0.68] }}
        onInteract={handleBump}
      >
        <mesh name="volleyball" ref={ballMesh} position={[0, BALL_RADIUS, 0]} castShadow>
          <sphereGeometry args={[BALL_RADIUS, 18, 14]} />
          <meshStandardMaterial map={texture} roughness={0.62} />
        </mesh>
        <mesh ref={shadowMesh} position={[0, 0.025, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <circleGeometry args={[0.28, 16]} />
          <meshBasicMaterial color="#4a311e" transparent opacity={0.34} depthWrite={false} />
        </mesh>
      </RoomPropTarget>
      {feedback.effects}
    </>
  );
}

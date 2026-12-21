"use client";

import React, { useCallback, useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import {
  NET_X, BALL_RADIUS, GRAVITY, BUMP_REACH, bumpFlight, courtSide, serverId,
  type BeachMatch, type VolleyBall,
  RoomPropTarget,
  useCozySfx,
  useEmitRoomEvent,
  useRoomEvent,
  useRoomLiveState,
  useWorld,
  type Vec3,
} from "@sdk";
import { createVolleyballTexture } from "./textures";
import { CourtPill } from "./CourtPill";
import { Scoreboard } from "./Scoreboard";

const BUMP_COOLDOWN_MS = 500;
const REMOTE_EVENT_COOLDOWN_MS = 250;

const SAND_MIN_X = -7.2;
const SAND_MAX_X = 7.8;
const SAND_MIN_Z = -4.4;
const SAND_MAX_Z = 4.4;

export type VolleyballState = VolleyBall;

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
): { inAir: boolean; settled: boolean } {
  const { origin, velocity, flightDuration } = state;
  if (flightDuration <= 0.01 || elapsed <= 0) {
    out.set(origin[0], Math.max(BALL_RADIUS, origin[1]), origin[2]);
    return { inAir: false, settled: true };
  }

  // Primary parabolic arc over the net
  if (elapsed < flightDuration) {
    const x = origin[0] + velocity[0] * elapsed;
    const z = origin[2] + velocity[2] * elapsed;
    const y = Math.max(
      BALL_RADIUS,
      origin[1] + velocity[1] * elapsed - 0.5 * GRAVITY * elapsed * elapsed,
    );
    out.set(x, y, z);
    return { inAir: true, settled: false };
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
    return { inAir: true, settled: false };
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
    return { inAir: false, settled: false };
  }

  const restX = THREE.MathUtils.clamp(b1EndX + velocity[0] * 0.08 * b2Dur, SAND_MIN_X, SAND_MAX_X);
  const restZ = THREE.MathUtils.clamp(b1EndZ + velocity[2] * 0.08 * b2Dur, SAND_MIN_Z, SAND_MAX_Z);
  out.set(restX, BALL_RADIUS, restZ);
  return { inAir: false, settled: true };
}

export function BeachVolleyball() {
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
  const { playWoodTap, playSoftChime } = useCozySfx();

  const texture = useMemo(() => createVolleyballTexture(), []);
  useEffect(() => () => texture.dispose(), [texture]);

  // Anchor the RoomPropTarget at the ball's settled resting spot so keyboard reach & halo match where it stops
  const [anchorX, anchorZ] = useMemo(() => match?.ball
    ? [ball.target[0], ball.target[2]] : computeRestPosition(ball), [ball, match]);

  // Track local launch timestamp for zero-skew animation on live bump events
  const localLaunchRef = useRef<{ launchedAt: number; perfMs: number }>({
    launchedAt: ball.launchedAt,
    perfMs:
      ball.launchedAt > 0
        ? performance.now() - Math.min(8000, Math.max(0, Date.now() - ball.launchedAt))
        : performance.now(),
  });
  const lastLocalBumpRef = useRef(0);
  const lastRemoteEventRef = useRef(0);
  const livePos = useRef(new THREE.Vector3(anchorX, BALL_RADIUS, anchorZ));
  const ballMesh = useRef<THREE.Mesh>(null);
  const shadowMesh = useRef<THREE.Mesh>(null);
  const popScale = useRef(1);

  useEffect(() => {
    if (match?.ball && ball.launchedAt) {
      popScale.current = 1.24;
      playWoodTap();
    }
    if (ball.launchedAt !== localLaunchRef.current.launchedAt) {
      const age = ball.launchedAt > 0 ? Math.min(8000, Math.max(0, Date.now() - ball.launchedAt)) : 0;
      localLaunchRef.current = {
        launchedAt: ball.launchedAt,
        perfMs: performance.now() - age,
      };
    }
  }, [ball.launchedAt, match?.ball, playWoodTap]);

  useRoomEvent<unknown>("beach", "bump", (rawPayload, meta) => {
    if (match?.ball) return;
    if (selfId && meta.senderId === selfId) return;
    const nowPerf = performance.now();
    if (nowPerf - lastRemoteEventRef.current < REMOTE_EVENT_COOLDOWN_MS) return;
    lastRemoteEventRef.current = nowPerf;

    const payload = sanitizeBallState(rawPayload);
    localLaunchRef.current = {
      launchedAt: payload.launchedAt,
      perfMs: nowPerf,
    };
    popScale.current = 1.24;
    if (payload.rally > 0 && payload.rally % 5 === 0) {
      playSoftChime();
    } else {
      playWoodTap();
    }
  });

  const handleBump = useCallback(() => {
    if (!canHit) return false;
    const nowPerf = performance.now();
    if (nowPerf - lastLocalBumpRef.current < BUMP_COOLDOWN_MS) return;

    const cur = livePos.current;
    // An input can arrive between the snapshot and the next rendered frame.
    if (match?.ball) sampleBallPosition(ball, ball.rally ? (serverNow() - ball.launchedAt) / 1000 : 0, cur);
    // Only allow bumps when the guest is actually within reach of the ball
    if (selfPlayer) {
      const dist = Math.hypot(selfPlayer.position[0] - cur.x, selfPlayer.position[2] - cur.z);
      if (dist > BUMP_REACH) return;
    }

    const startX = cur.x;
    const startY = Math.max(0.95, Math.min(2.1, cur.y + 0.6));
    const startZ = cur.z;

    // Send the ball cleanly over the net toward the opposite court side
    const onWest = startX < NET_X;
    if (match?.ball && onWest !== (standing === "west")) return false;
    lastLocalBumpRef.current = nowPerf;

    const playerZ = selfPlayer?.position[2] ?? 0;
    const zDrift = THREE.MathUtils.clamp((startZ - playerZ) * 0.75, -1.6, 1.6);
    const jitterX = (Math.random() - 0.5) * 2.0;
    const jitterZ = (Math.random() - 0.5) * 1.4;

    const targetX = onWest
      ? THREE.MathUtils.clamp(4.0 + jitterX, 2.5, 5.7)
      : THREE.MathUtils.clamp(-2.0 + jitterX, -3.7, -0.5);
    const targetZ = THREE.MathUtils.clamp(zDrift + jitterZ, -2.5, 2.5);

    if (match?.ball) {
      // Reaching across the body can send a match return wide of the lines.
      const z = THREE.MathUtils.clamp((startZ - playerZ) * 1.25 + jitterZ, -4.4, 4.4);
      emitEvent("court", { action: "bump", deadline: match.deadline, x: targetX, z });
      return;
    }

    const now = Date.now();
    const isOngoingRally = ball.launchedAt > 0 && now - ball.launchedAt < 5000;
    const rally = isOngoingRally ? ball.rally + 1 : 1;

    const next = bumpFlight([startX, startY, startZ], targetX, targetZ, now, rally);

    localLaunchRef.current = { launchedAt: now, perfMs: nowPerf };
    popScale.current = 1.26;
    if (rally % 5 === 0) {
      playSoftChime();
    } else {
      playWoodTap();
    }
    setBall(next);
    emitEvent("bump", next);
  }, [ball, canHit, emitEvent, match, playSoftChime, playWoodTap, selfPlayer, setBall, standing, serverNow]);

  useFrame((_, delta) => {
    const elapsed = match?.ball && ball.launchedAt ? Math.max(0, (serverNow() - ball.launchedAt) / 1000) :
      ball.launchedAt > 0
        ? Math.max(0, (performance.now() - localLaunchRef.current.perfMs) / 1000)
        : 0;
    const { inAir } = sampleBallPosition(ball, elapsed, livePos.current);

    popScale.current = THREE.MathUtils.damp(popScale.current, 1, 14, delta);

    const localX = livePos.current.x - anchorX;
    const localY = livePos.current.y;
    const localZ = livePos.current.z - anchorZ;

    if (ballMesh.current) {
      ballMesh.current.position.set(localX, localY, localZ);
      const s = popScale.current;
      ballMesh.current.scale.set(s, 2 - s, s);
      if (inAir) {
        ballMesh.current.rotation.z -= ball.velocity[0] * delta * 0.85;
        ballMesh.current.rotation.x += ball.velocity[2] * delta * 0.85;
      }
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
      <RoomPropTarget
        id="beach-volleyball"
        label={match?.ball && !ball.rally ? "Serve volleyball" : ball.rally > 1 ? `Bump volleyball (${ball.rally})` : "Bump volleyball"}
        position={[anchorX, 0, anchorZ]}
        interactionRadius={canHit ? (match?.ball ? BUMP_REACH : 2.4) : 0}
        cue={{ anchor: [0, 0.85, 0], radii: [0.68, 0.68] }}
        onInteract={handleBump}
      >
        <mesh ref={ballMesh} position={[0, BALL_RADIUS, 0]} castShadow>
          <sphereGeometry args={[BALL_RADIUS, 18, 14]} />
          <meshStandardMaterial map={texture} roughness={0.62} />
        </mesh>
        <mesh ref={shadowMesh} position={[0, 0.025, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <circleGeometry args={[0.28, 16]} />
          <meshBasicMaterial color="#4a311e" transparent opacity={0.34} depthWrite={false} />
        </mesh>
      </RoomPropTarget>
    </>
  );
}

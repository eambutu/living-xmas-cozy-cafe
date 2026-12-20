"use client";

import React, { useCallback, useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import {
  RoomPropTarget,
  useCozySfx,
  useEmitRoomEvent,
  useRoomEvent,
  useRoomLiveState,
  useWorld,
  type Vec3,
} from "@sdk";
import { createVolleyballTexture } from "./textures";

const NET_X = 1.0;
const BALL_RADIUS = 0.24;
const GRAVITY = 7.4;

export interface VolleyballState {
  origin: Vec3;
  target: Vec3;
  velocity: Vec3;
  flightDuration: number;
  launchedAt: number;
  rally: number;
  lastSide: "west" | "east";
}

const INITIAL_BALL: VolleyballState = {
  origin: [-1.8, BALL_RADIUS, 0.3],
  target: [-1.8, BALL_RADIUS, 0.3],
  velocity: [0, 0, 0],
  flightDuration: 0,
  launchedAt: 0,
  rally: 0,
  lastSide: "west",
};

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

  // First damped bounce on the sand
  const landX = origin[0] + velocity[0] * flightDuration;
  const landZ = origin[2] + velocity[2] * flightDuration;
  const impactVy = Math.abs(velocity[1] - GRAVITY * flightDuration);
  const b1Vy = impactVy * 0.42;
  const b1Dur = (2 * b1Vy) / GRAVITY;
  const t1 = elapsed - flightDuration;

  if (t1 < b1Dur && b1Dur > 0.06) {
    const x = THREE.MathUtils.clamp(landX + velocity[0] * 0.35 * t1, -7.2, 7.8);
    const z = THREE.MathUtils.clamp(landZ + velocity[2] * 0.35 * t1, -4.4, 4.4);
    const y = BALL_RADIUS + b1Vy * t1 - 0.5 * GRAVITY * t1 * t1;
    out.set(x, Math.max(BALL_RADIUS, y), z);
    return { inAir: true, settled: false };
  }

  // Second tiny hop before resting on the sand
  const b1EndX = THREE.MathUtils.clamp(landX + velocity[0] * 0.35 * b1Dur, -7.2, 7.8);
  const b1EndZ = THREE.MathUtils.clamp(landZ + velocity[2] * 0.35 * b1Dur, -4.4, 4.4);
  const b2Vy = b1Vy * 0.4;
  const b2Dur = (2 * b2Vy) / GRAVITY;
  const t2 = t1 - b1Dur;

  if (t2 < b2Dur && b2Dur > 0.04) {
    const x = THREE.MathUtils.clamp(b1EndX + velocity[0] * 0.14 * t2, -7.2, 7.8);
    const z = THREE.MathUtils.clamp(b1EndZ + velocity[2] * 0.14 * t2, -4.4, 4.4);
    const y = BALL_RADIUS + b2Vy * t2 - 0.5 * GRAVITY * t2 * t2;
    out.set(x, Math.max(BALL_RADIUS, y), z);
    return { inAir: false, settled: false };
  }

  const restX = THREE.MathUtils.clamp(b1EndX + velocity[0] * 0.14 * b2Dur, -7.2, 7.8);
  const restZ = THREE.MathUtils.clamp(b1EndZ + velocity[2] * 0.14 * b2Dur, -4.4, 4.4);
  out.set(restX, BALL_RADIUS, restZ);
  return { inAir: false, settled: true };
}

export function BeachVolleyball({
  onRallyChange,
}: {
  onRallyChange?: (rally: number) => void;
}) {
  const [ball, setBall] = useRoomLiveState<VolleyballState>(
    "beach",
    "volleyball",
    INITIAL_BALL,
  );
  const emitEvent = useEmitRoomEvent("beach");
  const { selfPlayer } = useWorld();
  const { playWoodTap, playSoftChime } = useCozySfx();

  const texture = useMemo(() => createVolleyballTexture(), []);
  useEffect(() => () => texture.dispose(), [texture]);

  // Track local launch timestamp for zero-skew animation on live bump events
  const localLaunchRef = useRef<{ launchedAt: number; perfMs: number }>({
    launchedAt: ball.launchedAt,
    perfMs:
      ball.launchedAt > 0
        ? performance.now() - Math.min(8000, Math.max(0, Date.now() - ball.launchedAt))
        : performance.now(),
  });
  const livePos = useRef(new THREE.Vector3(ball.target[0], BALL_RADIUS, ball.target[2]));
  const ballMesh = useRef<THREE.Mesh>(null);
  const shadowMesh = useRef<THREE.Mesh>(null);
  const popScale = useRef(1);

  useEffect(() => {
    onRallyChange?.(ball.rally);
    if (ball.launchedAt !== localLaunchRef.current.launchedAt) {
      const age = ball.launchedAt > 0 ? Math.min(8000, Math.max(0, Date.now() - ball.launchedAt)) : 0;
      localLaunchRef.current = {
        launchedAt: ball.launchedAt,
        perfMs: performance.now() - age,
      };
    }
  }, [ball.launchedAt, ball.rally, onRallyChange]);

  useRoomEvent<VolleyballState>("beach", "bump", (payload) => {
    localLaunchRef.current = {
      launchedAt: payload.launchedAt,
      perfMs: performance.now(),
    };
    popScale.current = 1.24;
    if (payload.rally > 0 && payload.rally % 5 === 0) {
      playSoftChime();
    } else {
      playWoodTap();
    }
  });

  const handleBump = useCallback(() => {
    const cur = livePos.current;
    const startX = cur.x;
    const startY = Math.max(0.85, Math.min(2.1, cur.y + 0.55));
    const startZ = cur.z;

    // Send the ball over the net toward the opposite court side
    const onWest = startX < NET_X;
    const nextSide: "west" | "east" = onWest ? "east" : "west";

    // Subtle aim bias from player position so two guests can aim cross-court
    const playerZ = selfPlayer?.position[2] ?? 0;
    const zDrift = THREE.MathUtils.clamp((startZ - playerZ) * 0.75, -1.6, 1.6);
    const jitterX = (Math.random() - 0.5) * 2.2;
    const jitterZ = (Math.random() - 0.5) * 1.4;

    const targetX = onWest
      ? THREE.MathUtils.clamp(4.1 + jitterX, 2.5, 5.9)
      : THREE.MathUtils.clamp(-2.1 + jitterX, -3.9, -0.5);
    const targetZ = THREE.MathUtils.clamp(zDrift + jitterZ, -2.5, 2.5);

    const flightDuration = 1.38;
    const vx = (targetX - startX) / flightDuration;
    const vz = (targetZ - startZ) / flightDuration;
    // Solve y(T) = BALL_RADIUS for a high, readable arc over the 2.15 m net
    const vy = (BALL_RADIUS - startY + 0.5 * GRAVITY * flightDuration * flightDuration) / flightDuration;

    const now = Date.now();
    const isOngoingRally = ball.launchedAt > 0 && now - ball.launchedAt < 5000;
    const rally = isOngoingRally ? ball.rally + 1 : 1;

    const next: VolleyballState = {
      origin: [startX, startY, startZ],
      target: [targetX, BALL_RADIUS, targetZ],
      velocity: [vx, vy, vz],
      flightDuration,
      launchedAt: now,
      rally,
      lastSide: nextSide,
    };

    localLaunchRef.current = { launchedAt: now, perfMs: performance.now() };
    popScale.current = 1.26;
    if (rally % 5 === 0) {
      playSoftChime();
    } else {
      playWoodTap();
    }
    setBall(next);
    emitEvent("bump", next);
  }, [ball.launchedAt, ball.rally, emitEvent, playSoftChime, playWoodTap, selfPlayer, setBall]);

  // Anchor the RoomPropTarget at the ball's landing/rest spot so there are zero per-frame React re-renders
  const anchorX = ball.target[0];
  const anchorZ = ball.target[2];

  useFrame((_, delta) => {
    const elapsed =
      ball.launchedAt > 0 ? Math.max(0, (performance.now() - localLaunchRef.current.perfMs) / 1000) : 0;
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

  return (
    <RoomPropTarget
      id="beach-volleyball"
      label={ball.rally > 1 ? `Bump volleyball (${ball.rally})` : "Bump volleyball"}
      position={[anchorX, 0, anchorZ]}
      interactionRadius={2.4}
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
  );
}

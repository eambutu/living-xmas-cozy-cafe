"use client";

import React, { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import {
  BUMP_REACH, NET_X, courtSide, serverId, returnAnchor, type BeachMatch,
  RoomPropTarget,
  useBeachCourt,
  useCozySfx,
  useEmitRoomEvent,
  useRoomEvent,
  useRoomLiveState,
  useWorld,
} from "@sdk";
import { createVolleyballTexture } from "./textures";
import { CourtControls } from "./CourtControls";
import { CourtPill } from "./CourtPill";
import { Scoreboard } from "./Scoreboard";
import {
  BALL_RADIUS, INITIAL_BALL, computeRestPosition, launchBall, sampleBallPosition,
  sanitizeBallState, type Hit, type VolleyballState,
} from "./ball";

export type { VolleyballState } from "./ball";

export function BeachVolleyball() {
  const [rawBall, setBall] = useRoomLiveState<VolleyballState>("beach", "volleyball", INITIAL_BALL);
  const [snapshot] = useRoomLiveState<BeachMatch | null>("beach", "match", null);
  const court = useBeachCourt();
  const { serverNow } = court;
  const { selfId, selfPlayer, connected } = useWorld();
  const match = connected ? snapshot : null;
  const freeBall = useMemo(() => sanitizeBallState(rawBall, serverNow()), [rawBall, serverNow]);
  const ball = match?.ball ?? freeBall;
  const standing = courtSide(selfPlayer.position);
  const canHit = !match?.ball || (!match.winner && standing === ball.lastSide &&
    (ball.rally ? match.teams[standing].includes(selfId) : serverId(match) === selfId));
  const emitEvent = useEmitRoomEvent("beach");
  const { playWoodTap, playSoftChime } = useCozySfx();

  const texture = useMemo(() => createVolleyballTexture(), []);
  useEffect(() => () => texture.dispose(), [texture]);

  const rest = useMemo(() => computeRestPosition(freeBall), [freeBall]);
  const [anchorX, anchorZ] = match?.ball ? returnAnchor(ball, selfPlayer.position) : rest;
  const lastHit = useRef(-Infinity);
  const lastRemoteEvent = useRef(-Infinity);
  const livePos = useRef(new THREE.Vector3(anchorX, BALL_RADIUS, anchorZ));
  const ballMesh = useRef<THREE.Mesh>(null);
  const shadowMesh = useRef<THREE.Mesh>(null);
  const popScale = useRef(1);

  useEffect(() => {
    if (match?.ball?.launchedAt) {
      popScale.current = 1.24;
      playWoodTap();
    }
  }, [match?.ball?.launchedAt, playWoodTap]);

  function feedback(state: VolleyballState) {
    popScale.current = 1.24;
    if (state.hit === "set" || state.rally % 5 === 0) playSoftChime();
    else playWoodTap();
  }

  // Events cue feedback only. Delayed or reordered events must never restart a flight.
  useRoomEvent<unknown>("beach", "bump", (payload, { senderId }) => {
    const now = serverNow();
    if (match?.ball || senderId === selfId || now - lastRemoteEvent.current < 250) return;
    const hit = sanitizeBallState(payload, now);
    if (!hit.launchedAt || now - hit.launchedAt > 1000) return;
    lastRemoteEvent.current = now;
    feedback(hit);
  });

  function hitBall(hit: Hit) {
    if (!canHit || (match?.ball && hit !== "bump")) return;
    const player = hit === "bump" ? selfPlayer.position : court.position();
    if (!player) return;
    const now = serverNow();
    sampleBallPosition(ball, (now - ball.launchedAt) / 1000, livePos.current, !!match?.ball);
    if (match?.ball && (livePos.current.x < NET_X) !== (standing === "west")) return;
    const next = launchBall(hit, ball, livePos.current, player, court.airborne(), now, lastHit.current);
    if (!next) return;
    lastHit.current = now;
    if (match?.ball) {
      // Only the server can launch a match ball, including returns wide of the lines.
      const z = THREE.MathUtils.clamp((livePos.current.z - player[2]) * 1.25 + (Math.random() - 0.5) * 1.4, -4.4, 4.4);
      emitEvent("court", { action: "bump", deadline: match.deadline, x: next.target[0], z });
      return;
    }
    feedback(next);
    setBall(next);
    emitEvent("bump", next);
  }

  function handleAction(action: string) {
    if (action === "jump" && court.jump()) playWoodTap();
    if (action === "set" || action === "spike") hitBall(action);
  }

  useFrame((_, delta) => {
    const elapsed = (serverNow() - ball.launchedAt) / 1000;
    const { inAir } = sampleBallPosition(ball, elapsed, livePos.current, !!match?.ball);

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
      <CourtPill match={match} rally={rally}>
        <CourtControls enabled={court.enabled} onAction={handleAction} />
      </CourtPill>
      <RoomPropTarget
        id="beach-volleyball"
        label={match?.ball && !ball.rally ? "Serve volleyball" : ball.rally > 1 ? `Bump volleyball (${ball.rally})` : "Bump volleyball"}
        position={[anchorX, 0, anchorZ]}
        interactionRadius={canHit ? (match?.ball ? BUMP_REACH : 2.4) : 0}
        cue={{ anchor: [0, 0.85, 0], radii: [0.68, 0.68] }}
        onInteract={() => hitBall("bump")}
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
    </>
  );
}

"use client";

import React, { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { Html } from "@react-three/drei";
import * as THREE from "three";
import {
  BUMP_REACH, NET_X, courtSide, serverId, returnAnchor, type BeachMatch,
  RoomPropTarget,
  TouchPad,
  useGameInput,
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
import { aimTarget, canDive, onCourt, returnTarget } from "./aim";
import { usePractice } from "./Practice";
import { Scoreboard } from "./Scoreboard";
import {
  BALL_RADIUS, INITIAL_BALL, computeRestPosition, launchBall, sampleBallPosition,
  sanitizeBallState, type Hit, type VolleyballState,
} from "./ball";

export type { VolleyballState } from "./ball";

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
  const lastDive = useRef(-Infinity);
  const aimKeys = useAimKeys();
  const paws = useRef<THREE.Group>(null);
  const practice = usePractice(anchorX, anchorZ, !!match?.ball, freeBall.launchedAt);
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

  function hitBall(hit: Hit, bot = false) {
    if (!canHit || selfPlayer.seatId || (match?.ball && (bot || hit !== "bump"))) return;
    const player = hit === "bump" ? selfPlayer.position : court.position();
    if (!player) return;
    const now = serverNow();
    const cur = livePos.current;
    const { falling } = sampleBallPosition(ball, (now - ball.launchedAt) / 1000, cur, !!match?.ball);
    const onWest = cur.x < NET_X;
    if (match?.ball && onWest !== (standing === "west")) return;
    const [px, , pz] = player;
    const dive = hit === "bump" && !bot && !match?.ball && (px < NET_X) === onWest && onCourt(selfPlayer) &&
      canDive(Math.hypot(px - cur.x, pz - cur.z), cur.y, falling, now - lastDive.current);
    const target = bot ? returnTarget(onWest, player)
      : aimTarget(onWest, selfPlayer, !!match?.ball && !ball.rally, aimKeys.current);
    const next = launchBall(hit, ball, cur, player, court.airborne(), now, lastHit.current, { target, dive, bot });
    if (!next) return;
    if (!bot) lastHit.current = now;
    if (dive) {
      lastDive.current = now;
      paws.current?.position.set(px, 0.5, pz);
      if (paws.current) paws.current.rotation.y = Math.atan2(cur.x - px, cur.z - pz);
    }
    if (match?.ball) {
      emitEvent("court", { action: "bump", deadline: match.deadline, x: target[0], z: target[1] });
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

  const playing = canHit && !!selfPlayer.name && onCourt(selfPlayer);
  const input = useGameInput({
    enabled: playing, directions: "none", actionKeys: { h: "bump" }, onAction: () => hitBall("bump"),
  });

  useFrame((_, delta) => {
    const elapsed = (serverNow() - ball.launchedAt) / 1000;
    const { inAir } = sampleBallPosition(ball, elapsed, livePos.current, !!match?.ball);
    if (practice.receive(ball, elapsed, livePos.current, delta)) hitBall("bump", true);
    if (paws.current) {
      const phase = (serverNow() - lastDive.current) / 420;
      paws.current.visible = phase < 1;
      if (phase < 1) paws.current.scale.z = 0.5 + Math.sin(Math.PI * phase) * 1.15;
    }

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

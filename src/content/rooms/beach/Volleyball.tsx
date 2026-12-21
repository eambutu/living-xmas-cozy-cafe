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
import { useRallyFeedback } from "./RallyFeedback";
import { CourtControls } from "./CourtControls";
import { CourtPill } from "./CourtPill";
import { aimTarget, canDive, onCourt, returnTarget } from "./aim";
import { CourtBears, usePractice } from "./Practice";
import { Scoreboard } from "./Scoreboard";
import {
  BALL_RADIUS, HIT_COOLDOWN_MS, INITIAL_BALL, computeRestPosition, launchBall, sampleBallPosition,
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

export function BeachVolleyball({ net }: { net: React.RefObject<THREE.PlaneGeometry | null> }) {
  const [rawBall, setBall] = useRoomLiveState<VolleyballState>("beach", "volleyball", INITIAL_BALL);
  const [snapshot] = useRoomLiveState<BeachMatch | null>("beach", "match", null);
  const court = useBeachCourt();
  const { serverNow } = court;
  const { selfId, selfPlayer, connected } = useWorld();
  const match = connected ? snapshot : null;
  // Match events by wire time; clamp only the local animation clock, once per launch.
  const launchId = rawBall.launchedAt;
  const receivedAt = useMemo(() => launchId ? serverNow() : 0, [launchId, serverNow]);
  const freeBall = useMemo(() => sanitizeBallState(rawBall, receivedAt), [rawBall, receivedAt]);
  const ball = match?.ball ?? freeBall;
  const standing = courtSide(selfPlayer.position);
  const canHit = !match?.ball || (!match.winner && standing === ball.lastSide &&
    (ball.rally ? match.teams[standing].includes(selfId) : serverId(match) === selfId));
  const emitEvent = useEmitRoomEvent("beach");
  const { playWoodTap } = useCozySfx();

  const texture = useMemo(() => createVolleyballTexture(), []);
  useEffect(() => () => texture.dispose(), [texture]);

  const rest = useMemo(() => computeRestPosition(freeBall), [freeBall]);
  const [anchorX, anchorZ] = match?.ball ? returnAnchor(ball, selfPlayer.position) : rest;
  const lastHit = useRef(-Infinity);
  const pendingSpike = useRef<number | null>(null);
  const lastDive = useRef(-Infinity);
  const aimKeys = useAimKeys();
  const paws = useRef<THREE.Group>(null);
  const practice = usePractice(anchorX, anchorZ, !!match?.ball, freeBall.launchedAt);
  const lastRemoteEvent = useRef(-Infinity);
  const livePos = useRef(new THREE.Vector3(anchorX, BALL_RADIUS, anchorZ));
  const ballMesh = useRef<THREE.Mesh>(null);
  const shadowMesh = useRef<THREE.Mesh>(null);
  const landing = useMemo(() => {
    if (match?.ball) return new THREE.Vector3(...match.ball.target);
    const position = new THREE.Vector3();
    sampleBallPosition(ball, ball.flightDuration, position);
    return position;
  }, [ball, match?.ball]);
  const feedback = useRallyFeedback(ball, landing, ballMesh, net, match, serverNow);

  // A delayed live event can cue audio, but never restart the displayed flight.
  useRoomEvent<VolleyballState>("beach", "bump", (payload, { senderId }) => {
    if (match?.ball || senderId === selfId) return;
    if (sanitizeBallState(payload, serverNow()).launchedAt) lastRemoteEvent.current = payload.launchedAt;
  });

  function hitBall(hit: Hit, bot = false) {
    if (!canHit || selfPlayer.seatId || (match?.ball && (bot || hit !== "bump"))) return;
    const player = hit === "bump" ? selfPlayer.position : court.position();
    if (!player) return;
    const now = serverNow();
    // The set cooldown overlaps most of a quick hop. Remember one press for this set only.
    if (hit === "spike" && freeBall.hit === "set" && launchId === lastHit.current &&
        now - lastHit.current < HIT_COOLDOWN_MS && court.airborne()) {
      pendingSpike.current = launchId;
      return;
    }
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
    pendingSpike.current = null;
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
    setBall(next);
    emitEvent("bump", next);
  }

  function handleAction(action: string) {
    if (action === "jump" && court.jump()) {
      pendingSpike.current = null;
      playWoodTap();
    }
    if (action === "set" || action === "spike") hitBall(action);
  }

  const playing = canHit && !!selfPlayer.name && onCourt(selfPlayer);
  const input = useGameInput({
    enabled: playing, directions: "none", actionKeys: { h: "bump" }, onAction: () => hitBall("bump"),
  });

  useFrame(({ camera }, delta) => {
    if (pendingSpike.current !== null) {
      if (match?.ball || pendingSpike.current !== launchId || !court.airborne()) {
        pendingSpike.current = null;
      } else if (serverNow() - lastHit.current >= HIT_COOLDOWN_MS) {
        pendingSpike.current = null;
        hitBall("spike");
      }
    }
    const elapsed = ball.launchedAt ? Math.max(0, (serverNow() - ball.launchedAt) / 1000) : 0;
    sampleBallPosition(ball, elapsed, livePos.current, !!match?.ball);
    feedback.update(elapsed, camera, !match?.ball && lastRemoteEvent.current === launchId);
    if (practice.receive(ball, elapsed, livePos.current, delta)) hitBall("bump", true);
    if (paws.current) {
      const phase = (serverNow() - lastDive.current) / 420;
      paws.current.visible = phase < 1;
      if (phase < 1) paws.current.scale.z = 0.5 + Math.sin(Math.PI * phase) * 1.15;
    }

    const localX = livePos.current.x - anchorX;
    const localY = livePos.current.y;
    const localZ = livePos.current.z - anchorZ;

    ballMesh.current?.position.set(localX, localY, localZ);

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
      {match?.ball && <CourtBears match={match} />}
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
      {feedback.effects}
    </>
  );
}

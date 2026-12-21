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
import { BLOCK_NET_REACH, aimTarget, canBlockAtNet, canDive, onCourt, returnTarget, sameSidePassTarget } from "./aim";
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
      if (["w", "a", "s", "d", "arrowup", "arrowdown", "arrowleft", "arrowright", "shift"].includes(key)) keys.add(key);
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
  const { selfId, selfPlayer, players, connected } = useWorld();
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
  const blockWindowUntil = useRef(-Infinity);
  const blockAnchor = useRef<[number, number]>([NET_X, 0]);
  const blockShield = useRef<THREE.Mesh>(null);

  const texture = useMemo(() => createVolleyballTexture(), []);
  useEffect(() => () => texture.dispose(), [texture]);

  const rest = useMemo(() => computeRestPosition(freeBall), [freeBall]);
  const [anchorX, anchorZ] = match?.ball ? returnAnchor(ball, selfPlayer.position) : rest;
  const lastHit = useRef(-Infinity);
  const pendingSpike = useRef<number | null>(null);
  const lastDive = useRef(-Infinity);
  const aimKeys = useAimKeys();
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

  function sameSideTeammate(onWest: boolean): [number, number, number] | null {
    let best: [number, number, number] | null = null;
    let bestDist = Infinity;
    for (const p of Object.values(players)) {
      if (p.id === selfId || p.seatId || !onCourt(p)) continue;
      if ((p.position[0] < NET_X) !== onWest) continue;
      const d = Math.hypot(p.position[0] - selfPlayer.position[0], p.position[2] - selfPlayer.position[2]);
      if (d < bestDist) {
        bestDist = d;
        best = p.position;
      }
    }
    return best;
  }

  function hitBall(hit: Hit, bot = false, forceOver = false) {
    if (!canHit || selfPlayer.seatId || (match?.ball && (bot || (hit !== "bump" && hit !== "block")))) return;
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
    if (match?.ball && hit === "bump" && onWest !== (standing === "west")) return;
    const [px, , pz] = player;
    const dive = hit === "bump" && !bot && !match?.ball && (px < NET_X) === onWest && onCourt(selfPlayer) &&
      canDive(Math.hypot(px - cur.x, pz - cur.z), cur.y, falling, now - lastDive.current);
    const sendOver = forceOver || bot || dive || !!match?.ball || ball.rally === 0 || practice.active || aimKeys.current.has("shift");
    const target = bot
      ? returnTarget(onWest, player)
      : sendOver
        ? aimTarget(onWest, selfPlayer, !!match?.ball && !ball.rally, aimKeys.current)
        : sameSidePassTarget(onWest, selfPlayer, sameSideTeammate(onWest), aimKeys.current);
    const next = launchBall(hit, ball, cur, player, court.airborne(), now, lastHit.current, { target, dive, bot });
    if (!next) return;
    pendingSpike.current = null;
    if (!bot) lastHit.current = now;
    if (dive) lastDive.current = now;
    if (match?.ball) {
      emitEvent("court", { action: "bump", deadline: match.deadline, x: next.target[0], z: next.target[2] });
      return;
    }
    setBall(next);
    const diveYaw = dive ? Math.atan2(cur.x - px, cur.z - pz) : undefined;
    emitEvent("bump", { ...next, diveYaw, bot });
  }

  function startBlock() {
    if (selfPlayer.seatId || !onCourt(selfPlayer)) return;
    const player = court.position() ?? selfPlayer.position;
    if (Math.abs(player[0] - NET_X) > BLOCK_NET_REACH) return;
    if (!court.airborne()) court.jump();
    const now = serverNow();
    blockWindowUntil.current = now + 650;
    blockAnchor.current = [NET_X + (player[0] < NET_X ? -0.18 : 0.18), player[2]];
    playWoodTap();
  }

  function handleAction(action: string) {
    if (action === "jump" && court.jump()) {
      pendingSpike.current = null;
      playWoodTap();
    }
    if (action === "over") hitBall("bump", false, true);
    if (action === "set" || action === "spike") hitBall(action);
    if (action === "block") startBlock();
  }

  const playing = canHit && !!selfPlayer.name && onCourt(selfPlayer);
  const input = useGameInput({
    enabled: playing, directions: "none", actionKeys: { h: "bump" }, onAction: () => hitBall("bump"),
  });

  useFrame(({ camera }, delta) => {
    const now = serverNow();
    if (pendingSpike.current !== null) {
      if (match?.ball || pendingSpike.current !== launchId || !court.airborne()) {
        pendingSpike.current = null;
      } else if (now - lastHit.current >= HIT_COOLDOWN_MS) {
        pendingSpike.current = null;
        hitBall("spike");
      }
    }
    const elapsed = ball.launchedAt ? Math.max(0, (now - ball.launchedAt) / 1000) : 0;
    const { inAir } = sampleBallPosition(ball, elapsed, livePos.current, !!match?.ball);
    feedback.update(elapsed, camera, !match?.ball && lastRemoteEvent.current === launchId);
    if (practice.receive(ball, elapsed, livePos.current, delta)) hitBall("bump", true);
    const blocking = now < blockWindowUntil.current;
    if (blockShield.current) {
      blockShield.current.visible = blocking;
      if (blocking) {
        blockShield.current.position.set(blockAnchor.current[0], 2.48, blockAnchor.current[1]);
      }
    }
    if (blocking && inAir) {
      const player = court.position() ?? selfPlayer.position;
      if (canBlockAtNet(player[0], player[2], livePos.current.x, livePos.current.y, livePos.current.z, ball.velocity[0])) {
        blockWindowUntil.current = -Infinity;
        hitBall("block");
      }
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
      <mesh ref={blockShield} visible={false} rotation={[0, Math.PI / 2, 0]}>
        <planeGeometry args={[1.45, 0.72]} />
        <meshBasicMaterial color="#ffdf80" transparent opacity={0.32} side={THREE.DoubleSide} depthWrite={false} />
      </mesh>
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
        interactionRadius={canHit && (selfPlayer.position[0] < NET_X) === (anchorX < NET_X) ? (match?.ball ? BUMP_REACH : 2.4) : 0}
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

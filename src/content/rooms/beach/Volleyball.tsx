"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import {
  BUMP_HIT_REACH, BUMP_REACH, JUMP_SERVE_SWING_MS, JUMP_SERVE_TOSS_MAX_MS, MAX_SIDE_TOUCHES, NET_X,
  SERVE_TOSS_HOLD_MS, SERVE_TOSS_MS,
  beachMoveStart, playSide, serveSpot, serverId, serviceSide, serveTossHeight, returnAnchor, type BeachMatch,
  RoomPropTarget,
  useBeachCourt,
  useCozySfx,
  useEmitRoomEvent,
  useRoomEvent,
  useRoomLiveState,
  useWorld,
} from "@sdk";
import { createVolleyballTexture } from "./textures";
import { useRallyFeedback } from "./RallyFeedback";
import { CourtPill } from "./CourtPill";
import { aimTarget, canDive, findTeammate, onCourt, returnTarget, sameSideBumpTarget, shouldBumpSameSide } from "./aim";
import { CourtBears, usePractice } from "./Practice";
import {
  BALL_RADIUS, BLOCK_COOLDOWN_MS, BLOCK_NET_DIST, BLOCK_WINDOW_MS, HIT_COOLDOWN_MS, INITIAL_BALL,
  SPIKE_NET_DIST, SPIKE_WINDUP_MS,
  blockBall, computeRestPosition, hasHitGround, launchBall, sampleBallPosition,
  sanitizeBallState, type Hit, type VolleyballState,
} from "./ball";

export type { VolleyballState } from "./ball";

// Observe rather than capture movement: the walk controller still owns WASD.
// A quick W + H can arrive before the next movement frame updates the avatar.
const ARROW_AIM_KEYS = ["arrowup", "arrowdown", "arrowleft", "arrowright"];

function useAimKeys(firstPerson: boolean) {
  const held = useRef(new Set<string>());
  const firstPersonRef = useRef(firstPerson);
  firstPersonRef.current = firstPerson;
  useEffect(() => {
    if (!firstPerson) return;
    for (const key of ARROW_AIM_KEYS) held.current.delete(key);
  }, [firstPerson]);
  useEffect(() => {
    const keys = held.current;
    function press(event: KeyboardEvent) {
      if (event.repeat || event.ctrlKey || event.altKey || event.metaKey) return;
      if (event.target instanceof HTMLElement && event.target.closest("input,textarea,select,[contenteditable]")) return;
      const key = event.key.toLowerCase();
      if (["w", "a", "s", "d", "shift"].includes(key) ||
        (!firstPersonRef.current && ["arrowup", "arrowdown", "arrowleft", "arrowright"].includes(key))) {
        keys.add(key);
      }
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
  const { selfId, selfPlayer, players, connected } = useWorld();
  const match = connected ? snapshot : null;
  const court = useBeachCourt(!!match?.ball && !match.winner);
  const camera = useThree((state) => state.camera);
  const { serverNow, placeAtServe } = court;
  // Match events by wire time; clamp only the local animation clock, once per launch.
  const launchId = rawBall.launchedAt;
  const receivedAt = useMemo(() => launchId ? serverNow() : 0, [launchId, serverNow]);
  const freeBall = useMemo(() => sanitizeBallState(rawBall, receivedAt), [rawBall, receivedAt]);
  const ball = match?.ball ?? freeBall;
  const standing = playSide(selfPlayer.position);
  const serveKey = match?.ball && !match.winner && !match.ball.rally && serverId(match) === selfId
    ? `${match.deadline}:${match.score.west}:${match.score.east}:${match.serving}:${match.rotation[match.serving]}`
    : null;
  const placedServeKey = useRef<string | null>(null);
  const wasInMatch = useRef(false);
  useEffect(() => {
    if (!serveKey || !match) {
      placedServeKey.current = null;
      return;
    }
    if (placedServeKey.current === serveKey) return;
    placedServeKey.current = serveKey;
    if (selfPlayer.seatId) return;
    const spot = serveSpot(match.serving, match.rotation[match.serving], match.size);
    placeAtServe(spot, match.serving === "west" ? Math.PI / 2 : -Math.PI / 2);
  }, [serveKey, match, selfPlayer.seatId, placeAtServe]);
  useEffect(() => {
    if (!connected) {
      wasInMatch.current = false;
      return;
    }
    const inActiveMatch = !!match?.ball && (match.teams.west.includes(selfId) || match.teams.east.includes(selfId));
    if (wasInMatch.current && !inActiveMatch) {
      const side = serviceSide(selfPlayer.position);
      if (side) {
        const [, , z] = selfPlayer.position;
        placeAtServe([side === "west" ? -4.0 : 6.0, 0, z], side === "west" ? Math.PI / 2 : -Math.PI / 2);
      }
    }
    wasInMatch.current = inActiveMatch;
  }, [connected, match, selfId, placeAtServe, selfPlayer.position]);
  const canHit = !match?.ball || (!match.winner && standing === ball.lastSide &&
    (ball.rally ? match.teams[standing].includes(selfId) : serverId(match) === selfId));
  const canBlock = !match?.ball || (!match.winner && !!standing && match.teams[standing].includes(selfId));
  const emitEvent = useEmitRoomEvent("beach");
  const { playWoodTap } = useCozySfx();

  const texture = useMemo(() => createVolleyballTexture(), []);
  useEffect(() => () => texture.dispose(), [texture]);

  const rest = useMemo(() => computeRestPosition(freeBall), [freeBall]);
  const [anchorX, anchorZ] = match?.ball ? returnAnchor(ball, selfPlayer.position) : rest;
  const lastHit = useRef(-Infinity);
  const spikeWindup = useRef<{ startedAt: number; readyAt: number } | null>(null);
  const spikeWindupTimer = useRef<number | null>(null);
  const resolveSpikeWindupRef = useRef<() => void>(() => {});
  const serveHeld = useRef(false);
  const serveToss = useRef<{
    startedAt: number;
    origin: [number, number, number];
    target: [number, number];
    high: boolean;
    jumped: boolean;
    strikeAt: number;
    struckAt?: number;
    deadline: number;
  } | null>(null);
  const remoteServeToss = useRef<{
    startedAt: number;
    origin: [number, number, number];
    high: boolean;
    deadline: number;
  } | null>(null);
  const lastDive = useRef(-Infinity);
  const lastBlock = useRef(-Infinity);
  const activeBlock = useRef<{ startedAt: number; until: number; x: number; z: number; intercepted?: boolean } | null>(null);
  const remoteBlock = useRef<{ x: number; z: number; at: number } | null>(null);
  const remoteBlockBySender = useRef(new Map<string, number>());
  const aimKeys = useAimKeys(court.firstPerson);
  const blockShield = useRef<THREE.Group>(null);
  const practice = usePractice(anchorX, anchorZ, !!match?.ball, freeBall.launchedAt);
  const lastRemoteEvent = useRef(-Infinity);
  const livePos = useRef(new THREE.Vector3(anchorX, BALL_RADIUS, anchorZ));
  const [ballOnWest, setBallOnWest] = useState(anchorX < NET_X);
  const ballOnWestRef = useRef(anchorX < NET_X);
  const [groundedLaunch, setGroundedLaunch] = useState<number | null>(null);
  const groundedLaunchRef = useRef<number | null>(null);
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

  useRoomEvent<{ at: number; x: number; z: number; high: boolean }>("beach", "serveToss", (payload, { senderId }) => {
    if (senderId === selfId || !match?.ball || match.winner || match.ball.rally || senderId !== serverId(match) || !payload) return;
    if (typeof payload.x !== "number" || !Number.isFinite(payload.x) ||
        typeof payload.z !== "number" || !Number.isFinite(payload.z) ||
        typeof payload.high !== "boolean") return;
    const now = serverNow();
    const at = beachMoveStart(payload.at, now);
    if (at === null || now - at > 1100) return;
    const [bx, , bz] = match.ball.origin;
    remoteServeToss.current = { startedAt: at, origin: [bx, BALL_RADIUS, bz], high: payload.high, deadline: match.deadline };
  });

  useRoomEvent<{ x: number; z: number; at: number }>("beach", "block", (payload, { senderId }) => {
    if (senderId === selfId || !payload) return;
    const sender = players[senderId];
    if (!sender || sender.seatId || !onCourt(sender)) return;
    if (Math.abs(sender.position[0] - NET_X) > BLOCK_NET_DIST) return;
    const now = serverNow();
    const at = beachMoveStart(payload.at, now);
    if (at === null || now - at >= BLOCK_WINDOW_MS) return;
    const prev = remoteBlockBySender.current.get(senderId) ?? -Infinity;
    if (at - prev < BLOCK_COOLDOWN_MS) return;
    remoteBlockBySender.current.set(senderId, at);
    remoteBlock.current = { x: sender.position[0], z: sender.position[2], at };
  });

  function tryInterceptBlock(now: number, cur: THREE.Vector3) {
    const block = activeBlock.current;
    if (!block) return false;
    if (now > block.until) {
      activeBlock.current = null;
      return false;
    }
    if (block.intercepted) return false;
    if (now > block.startedAt + 30 && !court.airborne()) {
      activeBlock.current = null;
      return false;
    }
    const player = court.position() ?? selfPlayer.position;
    const next = blockBall(ball, cur, player, now, lastHit.current);
    if (!next) return false;
    block.intercepted = true;
    lastHit.current = now;
    if (match?.ball) {
      emitEvent("court", { action: "block", deadline: match.deadline });
      return true;
    }
    setBall(next);
    emitEvent("bump", next);
    return true;
  }

  function triggerBlock() {
    if (selfPlayer.seatId) return;
    if (match?.ball && (match.winner || !standing || !match.teams[standing].includes(selfId))) return;
    const player = court.position() ?? selfPlayer.position;
    if (!player || Math.abs(player[0] - NET_X) > BLOCK_NET_DIST) return;
    const now = serverNow();
    if (now - lastBlock.current < BLOCK_COOLDOWN_MS) return;
    if (!court.airborne() && !court.jump()) return;
    playWoodTap();
    lastBlock.current = now;
    activeBlock.current = { startedAt: now, until: now + BLOCK_WINDOW_MS, x: player[0], z: player[2] };
    emitEvent("block", { x: player[0], z: player[2], at: now });
    sampleBallPosition(ball, ball.launchedAt ? Math.max(0, (now - ball.launchedAt) / 1000) : 0, livePos.current, !!match?.ball);
    tryInterceptBlock(now, livePos.current);
  }

  function clearSpikeWindup() {
    spikeWindup.current = null;
    if (spikeWindupTimer.current !== null) {
      window.clearTimeout(spikeWindupTimer.current);
      spikeWindupTimer.current = null;
    }
  }

  useEffect(() => () => clearSpikeWindup(), []);

  function resolveSpikeWindup() {
    const windup = spikeWindup.current;
    if (windup === null) return;
    const now = serverNow();
    if ((match?.ball && (!canHit || !match.ball.rally)) || !court.airborne()) {
      clearSpikeWindup();
      playWoodTap();
    } else if (now >= windup.readyAt) {
      clearSpikeWindup();
      if (!hitBall("spike")) playWoodTap();
    }
  }
  resolveSpikeWindupRef.current = resolveSpikeWindup;

  function startSpikeWindup() {
    if (!canHit || selfPlayer.seatId || (match?.ball && !match.ball.rally) || spikeWindup.current) return;
    const player = court.position();
    if (!player || !court.airborne() || Math.abs(player[0] - NET_X) > SPIKE_NET_DIST) return;
    const now = serverNow();
    if (!match?.ball) {
      const elapsed = freeBall.launchedAt ? Math.max(0, (now - freeBall.launchedAt) / 1000) : Infinity;
      if (!hasHitGround(freeBall, elapsed) && (freeBall.sideTouches ?? 0) >= MAX_SIDE_TOUCHES) return;
    }
    // Wait for the spike wind-up (and any remaining set cooldown) before checking contact.
    const cooldownReady = ball.hit === "set" && now - lastHit.current < HIT_COOLDOWN_MS
      ? lastHit.current + HIT_COOLDOWN_MS : 0;
    const readyAt = Math.max(now + SPIKE_WINDUP_MS, cooldownReady);
    clearSpikeWindup();
    spikeWindup.current = { startedAt: now, readyAt };
    // Fire on time even when software WebGL throttles requestAnimationFrame below PartyServer's wind-up ceiling.
    spikeWindupTimer.current = window.setTimeout(() => {
      spikeWindupTimer.current = null;
      resolveSpikeWindupRef.current();
    }, Math.max(0, Math.ceil(readyAt - now)) + 4);
    emitEvent("spikeWindup", { at: now });
  }

  function hitBall(hit: Hit, bot = false, sendOver = false) {
    if (!canHit || selfPlayer.seatId || (match?.ball && (bot || (!match.ball.rally && hit !== "bump")))) return false;
    const player = hit === "bump" ? selfPlayer.position : court.position();
    if (!player) return false;
    const now = serverNow();
    const cur = livePos.current;
    const elapsed = ball.launchedAt > 0 ? Math.max(0, (now - ball.launchedAt) / 1000) : Infinity;
    const grounded = !match?.ball && hasHitGround(ball, elapsed);
    const { inAir, falling, settled } = sampleBallPosition(ball, elapsed, cur, !!match?.ball);
    const onWest = cur.x < NET_X;
    const hitterWest = player[0] < NET_X;
    if (match?.ball ? onWest !== (standing === "west") : !bot && hitterWest !== onWest) return false;
    const [px, , pz] = player;
    const dive = hit === "bump" && !bot && !match?.ball && hitterWest === onWest && onCourt(selfPlayer) &&
      canDive(Math.hypot(px - cur.x, pz - cur.z), cur.y, falling, now - lastDive.current, grounded ? BUMP_REACH : BUMP_HIT_REACH);
    const sameSide = hit === "bump" && shouldBumpSameSide({
      ball, settled: settled || !inAir || grounded, now, sendOver, bot, soloPractice: practice.active, inMatch: !!match?.ball,
    });
    const walkYaw = court.firstPerson ? camera.rotation.y : 0;
    const target = bot
      ? returnTarget(onWest, player)
      : sameSide
        ? sameSideBumpTarget(hitterWest, selfPlayer, findTeammate(selfPlayer, players, match), aimKeys.current, walkYaw)
        : aimTarget(hitterWest, selfPlayer, !!match?.ball && !ball.rally, aimKeys.current, walkYaw);
    const next = launchBall(hit, ball, cur, player, court.airborne(), now, lastHit.current, {
      target, dive, bot, inMatch: !!match?.ball,
    });
    if (!next) return false;
    clearSpikeWindup();
    if (!bot) lastHit.current = now;
    if (dive) lastDive.current = now;
    if (match?.ball) {
      if (hit === "spike") {
        emitEvent("court", { action: "spike", deadline: match.deadline, at: now });
      } else if (hit === "set") {
        emitEvent("court", { action: "set", deadline: match.deadline });
      } else {
        emitEvent("court", { action: "bump", deadline: match.deadline, x: target[0], z: target[1] });
      }
      return true;
    }
    setBall(next);
    const diveYaw = dive ? Math.atan2(cur.x - px, cur.z - pz) : undefined;
    emitEvent("bump", { ...next, diveYaw, bot });
    return true;
  }

  function startServeToss() {
    if (!match?.ball || match.winner || match.ball.rally || !canHit || selfPlayer.seatId || serveToss.current) return;
    if (serverId(match) !== selfId || standing !== match.ball.lastSide) return;
    const player = selfPlayer.position;
    const [bx, by, bz] = match.ball.origin;
    if (Math.hypot(player[0] - bx, player[2] - bz) > BUMP_REACH) return;
    const now = serverNow();
    const walkYaw = court.firstPerson ? camera.rotation.y : 0;
    serveToss.current = {
      startedAt: now,
      origin: [bx, by, bz],
      target: aimTarget(standing === "west", selfPlayer, true, aimKeys.current, walkYaw),
      high: false,
      jumped: false,
      strikeAt: now + SERVE_TOSS_MS,
      deadline: match.deadline,
    };
    playWoodTap();
    emitEvent("serveToss", { at: now, x: bx, z: bz, high: false });
  }

  function finishServe(jump: boolean, initialTarget: [number, number]) {
    if (!match?.ball || match.winner || match.ball.rally || !canHit || selfPlayer.seatId) return;
    if (serverId(match) !== selfId || standing !== match.ball.lastSide) return;
    const now = serverNow();
    const walkYaw = court.firstPerson ? camera.rotation.y : 0;
    const activelyAiming = aimKeys.current.size > 0 || selfPlayer.walking;
    const target = activelyAiming ? aimTarget(standing === "west", selfPlayer, true, aimKeys.current, walkYaw) : initialTarget;
    lastHit.current = now;
    emitEvent("court", { action: "serve", deadline: match.deadline, x: target[0], z: target[1], jump });
  }

  function pass(hit: "set" | "bump", sendOver = false) {
    if (!canHit || (match?.ball && !match.ball.rally)) return;
    // Scored passes can be rejected silently if the ball moves before receipt.
    const launched = hitBall(hit, false, sendOver);
    if (!launched || match?.ball) court.reach(hit, launched ? "pending" : "miss");
  }

  function handleAction(action: string) {
    if (action === "jump") {
      const toss = serveToss.current;
      if (toss && !toss.jumped && !toss.struckAt && match?.ball && !match.ball.rally && canBlock && court.jump()) {
        const now = serverNow();
        toss.jumped = true;
        toss.high = true;
        toss.strikeAt = now + JUMP_SERVE_SWING_MS;
        emitEvent("serveToss", { at: toss.startedAt, x: toss.origin[0], z: toss.origin[2], high: true });
        playWoodTap();
        return;
      }
      if (canBlock && court.jump()) {
        clearSpikeWindup();
        playWoodTap();
      }
    }
    if (action === "set") pass("set");
    if (action === "spike") startSpikeWindup();
    if (action === "serve") startServeToss();
    if (action === "bump" || action === "send") {
      pass("bump", action === "send" || aimKeys.current.has("shift"));
    }
    if (action === "block") triggerBlock();
  }

  function handleHoldChange(action: string, held: boolean) {
    if (action === "serve") serveHeld.current = held;
  }

  useFrame(({ camera }, delta) => {
    const now = serverNow();
    resolveSpikeWindup();
    const toss = serveToss.current;
    if (toss !== null) {
      if (!match?.ball || match.winner || match.ball.rally || match.deadline !== toss.deadline || !canHit || selfPlayer.seatId ||
          (toss.struckAt !== undefined && now - toss.struckAt > 300)) {
        serveToss.current = null;
      } else if (toss.struckAt === undefined) {
        if (!toss.jumped && !toss.high && serveHeld.current && now - toss.startedAt >= SERVE_TOSS_HOLD_MS) {
          toss.high = true;
          toss.strikeAt = toss.startedAt + JUMP_SERVE_TOSS_MAX_MS;
          emitEvent("serveToss", { at: toss.startedAt, x: toss.origin[0], z: toss.origin[2], high: true });
        }
        if (!toss.jumped && toss.high && !serveHeld.current && now >= toss.startedAt + SERVE_TOSS_MS) {
          toss.strikeAt = now;
        }
        if (now >= toss.strikeAt) {
          toss.struckAt = now;
          finishServe(toss.jumped, toss.target);
        }
      }
    }
    const remoteToss = remoteServeToss.current;
    if (remoteToss !== null) {
      const maxMs = remoteToss.high ? 1100 : 600;
      if (!match?.ball || match.winner || match.ball.rally || match.deadline !== remoteToss.deadline || now - remoteToss.startedAt > maxMs) {
        remoteServeToss.current = null;
      }
    }
    const elapsed = ball.launchedAt ? Math.max(0, (now - ball.launchedAt) / 1000) : 0;
    sampleBallPosition(ball, elapsed, livePos.current, !!match?.ball);
    const localToss = match?.ball && !match.ball.rally ? serveToss.current : null;
    const activeToss = localToss ?? (match?.ball && !match.ball.rally ? remoteServeToss.current : null);
    if (activeToss) {
      const tossY = localToss?.struckAt !== undefined
        ? (localToss.jumped ? 2.75 : 1.95)
        : serveTossHeight((now - activeToss.startedAt) / 1000, activeToss.high);
      livePos.current.set(activeToss.origin[0], tossY, activeToss.origin[2]);
    }
    const liveWest = livePos.current.x < NET_X;
    if (liveWest !== ballOnWestRef.current) {
      ballOnWestRef.current = liveWest;
      setBallOnWest(liveWest);
    }
    const nextGrounded = !match?.ball && freeBall.launchedAt > 0 && hasHitGround(freeBall, elapsed)
      ? freeBall.launchedAt : null;
    if (nextGrounded !== groundedLaunchRef.current) {
      groundedLaunchRef.current = nextGrounded;
      setGroundedLaunch(nextGrounded);
    }
    tryInterceptBlock(now, livePos.current);
    feedback.update(elapsed, camera, !match?.ball && lastRemoteEvent.current === launchId);
    if (practice.receive(ball, elapsed, livePos.current, delta)) hitBall("bump", true);
    if (blockShield.current) {
      const local = activeBlock.current;
      const peer = remoteBlock.current && now - remoteBlock.current.at < BLOCK_WINDOW_MS ? remoteBlock.current : null;
      const cue = local ? { x: local.x, z: local.z, age: now - local.startedAt } : peer ? { x: peer.x, z: peer.z, age: now - peer.at } : null;
      const phase = cue ? cue.age / BLOCK_WINDOW_MS : 1;
      blockShield.current.visible = phase < 1;
      if (cue && phase < 1) {
        const sideSign = cue.x < NET_X ? -1 : 1;
        blockShield.current.position.set(NET_X + sideSign * 0.18, 2.38 + Math.sin(Math.PI * phase) * 0.24, cue.z);
        blockShield.current.scale.set(1, 0.7 + Math.sin(Math.PI * phase) * 0.45, 1);
      }
    }

    // RoomPropTarget can still be rendering the last shot's anchor for one frame.
    const anchor = ballMesh.current?.parent?.position;
    if (!anchor) return;
    const localX = livePos.current.x - anchor.x;
    const localY = livePos.current.y;
    const localZ = livePos.current.z - anchor.z;

    ballMesh.current?.position.set(localX, localY, localZ);

    if (shadowMesh.current) {
      shadowMesh.current.position.set(localX, 0.025, localZ);
      const heightFactor = THREE.MathUtils.clamp(1 - (localY - BALL_RADIUS) * 0.14, 0.48, 1);
      shadowMesh.current.scale.setScalar(heightFactor);
    }
  });

  const freeActive = !match?.ball && freeBall.launchedAt > 0 && freeBall.flightDuration > 0.01 &&
    groundedLaunch !== freeBall.launchedAt;
  const rally = match?.ball ? (match.point?.rally ?? match.ball.rally) : (freeActive ? freeBall.rally : 0);
  const freeSideTouches = freeActive ? (freeBall.sideTouches ?? 0) : 0;
  const sameSideAnchor = (selfPlayer.position[0] < NET_X) === ballOnWest &&
    (!!match?.ball || (selfPlayer.position[0] < NET_X) === (anchorX < NET_X));
  const waitingForServe = !!(match?.ball && !ball.rally);
  const ballVisuals = (
    <>
      <mesh name="volleyball" ref={ballMesh} position={[0, BALL_RADIUS, 0]} castShadow>
        <sphereGeometry args={[BALL_RADIUS, 18, 14]} />
        <meshStandardMaterial map={texture} roughness={0.62} />
      </mesh>
      <mesh ref={shadowMesh} position={[0, 0.025, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <circleGeometry args={[0.28, 16]} />
        <meshBasicMaterial color="#4a311e" transparent opacity={0.34} depthWrite={false} />
      </mesh>
    </>
  );
  return (
    <>
      <CourtPill
        match={match} rally={rally} sideTouches={freeSideTouches}
        canHit={court.enabled && canHit} canBlock={court.enabled && canBlock}
        onAction={court.showControls ? handleAction : undefined}
        onHoldChange={handleHoldChange}
      />
      {practice.models}
      {match?.ball && <CourtBears match={match} />}
      <group ref={blockShield} name="block-shield" visible={false}>
        {[-0.24, 0.24].map(offset => (
          <mesh key={offset} position={[0, 0.14, offset]}>
            <capsuleGeometry args={[0.11, 0.42, 4, 8]} />
            <meshStandardMaterial color="#ffe4aa" emissive="#ffb85c" emissiveIntensity={0.35} transparent opacity={0.85} />
          </mesh>
        ))}
        <mesh position={[0, 0.26, 0]}>
          <boxGeometry args={[0.06, 0.44, 0.96]} />
          <meshBasicMaterial color="#fff3c4" transparent opacity={0.32} depthWrite={false} />
        </mesh>
      </group>
      {waitingForServe ? (
        <group position={[anchorX, 0, anchorZ]}>
          {ballVisuals}
        </group>
      ) : (
        <RoomPropTarget
          id="beach-volleyball"
          label={rally > 1 ? `Bump volleyball (${rally})` : "Bump volleyball"}
          position={[anchorX, 0, anchorZ]}
          interactionRadius={canHit && sameSideAnchor ? (match?.ball || freeActive ? BUMP_HIT_REACH : BUMP_REACH) : 0}
          cue={{ anchor: [0, 0.85, 0], radii: [0.68, 0.68] }}
          onInteract={() => pass("bump")}
        >
          {ballVisuals}
        </RoomPropTarget>
      )}
      {feedback.effects}
    </>
  );
}

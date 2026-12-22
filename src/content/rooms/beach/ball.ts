import { MathUtils, Vector3 } from "three";
import {
  applyBumpTiming, BALL_RADIUS, BEACH_COURT, BEACH_HIT_COOLDOWN_MS, BLOCK_NET_DIST, BLOCK_X_ZONE, BLOCK_Z_REACH,
  BUMP_HIT_REACH, BUMP_REACH, bumpPassQuality, canBumpBall,
  GRAVITY, MAX_SIDE_TOUCHES, NET_BOTTOM, NET_POLE_Z, NET_TOP, NET_X, SPIKE_NET_DIST, SPIKE_REACH,
  SPIKE_SWEET_MIN_HEIGHT, SPIKE_SWEET_MAX_HEIGHT, SPIKE_WINDUP_MS,
  beachMoveStart, blockFlight, canSpikeBall, netImpact, type BumpQuality, type Vec3, type VolleyBall, type VolleyHit,
} from "@sdk";
import { bumpDuration, contactHeight } from "./aim";

export {
  BALL_RADIUS, BEACH_HIT_COOLDOWN_MS as HIT_COOLDOWN_MS, BLOCK_NET_DIST,
  SPIKE_NET_DIST, SPIKE_REACH, SPIKE_SWEET_MIN_HEIGHT, SPIKE_SWEET_MAX_HEIGHT, SPIKE_WINDUP_MS,
};

const { clamp } = MathUtils;
export const BLOCK_WINDOW_MS = 280;
export const BLOCK_COOLDOWN_MS = 950;
const SAND_RESTITUTION_Y = 0.38;
const SAND_BOUNCE_DRAG = 0.56;
const MIN_BOUNCE_VY = 0.42;
const SAND_ROLL_DECEL = 3.6;

// Keep the entire ball inside the chalk, including both sand bounces.
const courtX = (x: number) => clamp(x, BEACH_COURT.minX + BALL_RADIUS, BEACH_COURT.maxX - BALL_RADIUS);
const courtZ = (z: number) => clamp(z, BEACH_COURT.minZ + BALL_RADIUS, BEACH_COURT.maxZ - BALL_RADIUS);
// Allow long/out-of-bounds free-play spikes to sail past the baseline without flying off the island.
const spikeOutX = (x: number) => clamp(x, BEACH_COURT.minX - 1.4, BEACH_COURT.maxX + 1.4);

export type Hit = VolleyHit;
export interface VolleyballState extends VolleyBall {
  hit?: Hit;
}

export const INITIAL_BALL: VolleyballState = {
  origin: [-1.8, BALL_RADIUS, 0.3],
  target: [-1.8, BALL_RADIUS, 0.3],
  velocity: [0, 0, 0],
  flightDuration: 0,
  launchedAt: 0,
  rally: 0,
  lastSide: "west",
};

function isFiniteVec3(v: unknown): v is Vec3 {
  return Array.isArray(v) && v.length === 3 && v.every(Number.isFinite);
}

export function sanitizeBallState(raw: unknown, now: number): VolleyballState {
  if (!raw || typeof raw !== "object") return INITIAL_BALL;
  const { origin, target, velocity, flightDuration, launchedAt: start, rally, lastSide, sideTouches, hit, passQuality } = raw as Partial<VolleyballState>;
  const launchedAt = beachMoveStart(start, now);
  if (!isFiniteVec3(origin) || !isFiniteVec3(target) || !isFiniteVec3(velocity) || launchedAt === null) {
    return INITIAL_BALL;
  }
  const safeHit: Hit =
    hit === "set" || hit === "spike" || hit === "block" || hit === "serve" || hit === "jumpServe" ? hit : "bump";
  const safeQuality: BumpQuality | undefined =
    safeHit === "bump" && (passQuality === "sweet" || passQuality === "early" || passQuality === "late")
      ? passQuality : undefined;
  return {
    origin: [courtX(origin[0]), clamp(origin[1], BALL_RADIUS, 8), courtZ(origin[2])],
    target: [safeHit === "spike" ? spikeOutX(target[0]) : courtX(target[0]), BALL_RADIUS, courtZ(target[2])],
    velocity: [clamp(velocity[0], -18, 18), clamp(velocity[1], -18, 18), clamp(velocity[2], -18, 18)],
    flightDuration: typeof flightDuration === "number" && Number.isFinite(flightDuration)
      ? clamp(flightDuration, 0, 4) : 0,
    launchedAt,
    rally: typeof rally === "number" && Number.isFinite(rally) ? clamp(Math.floor(rally), 0, 999) : 0,
    lastSide: lastSide === "east" ? "east" : "west",
    sideTouches: typeof sideTouches === "number" && Number.isFinite(sideTouches)
      ? clamp(Math.floor(sideTouches), 0, MAX_SIDE_TOUCHES) : 0,
    hit: safeHit,
    ...(safeQuality ? { passQuality: safeQuality } : {}),
  };
}

export function groundContactTime(state: VolleyballState, match = false): number {
  const { velocity: [, vy], flightDuration: duration } = state;
  if (duration <= 0.01) return 0;
  const impact = netImpact(state);
  const netCeiling = match ? NET_TOP + BALL_RADIUS : NET_TOP - 0.05;
  const hitsNetMesh = impact !== null &&
    impact.position[1] <= netCeiling &&
    impact.position[1] + BALL_RADIUS >= NET_BOTTOM &&
    (impact.kind === "mesh" ||
      (impact.kind === "antenna" && Math.abs(impact.position[2]) <= NET_POLE_Z));
  if (!hitsNetMesh) return duration;
  const ry = clamp(impact.position[1], BALL_RADIUS, 8);
  const vyAtNet = vy - GRAVITY * impact.time;
  const rvy = Math.min(vyAtNet * 0.25, 0.8);
  const dropTime = (rvy + Math.sqrt(rvy * rvy + 2 * GRAVITY * Math.max(0, ry - BALL_RADIUS))) / GRAVITY;
  return impact.time + dropTime;
}

export function hasHitGround(state: VolleyballState, elapsed: number, match = false): boolean {
  if (state.launchedAt <= 0 || state.flightDuration <= 0.01) return true;
  return elapsed >= groundContactTime(state, match);
}

export function launchBall(
  hit: Hit, ball: VolleyballState, cur: Vector3, player: Vec3,
  airborne: boolean, now: number, lastHit: number,
  bump?: { target: [number, number]; dive: boolean; bot: boolean; inMatch?: boolean },
): VolleyballState | null {
  if (!bump?.bot && now - lastHit < BEACH_HIT_COOLDOWN_MS) return null;
  if (!bump?.bot && (player[0] < NET_X) !== (cur.x < NET_X)) return null;
  const elapsed = ball.launchedAt > 0 ? Math.max(0, (now - ball.launchedAt) / 1000) : Infinity;
  const inRally = !hasHitGround(ball, elapsed);
  const inReach = hit === "bump"
    ? canBumpBall([cur.x, cur.y, cur.z], player, inRally ? BUMP_HIT_REACH : BUMP_REACH)
    : Math.hypot(player[0] - cur.x, player[2] - cur.z) <= (inRally ? BUMP_HIT_REACH : BUMP_REACH);
  if (!inReach && !(hit === "bump" && (bump?.bot || bump?.dive))) return null;

  const curSide = cur.x < NET_X ? "west" : "east";
  if (!bump?.bot && inRally && curSide !== ball.lastSide) return null;
  const prevTouches = inRally ? (ball.sideTouches ?? 0) : 0;
  if (!bump?.bot && !bump?.inMatch && prevTouches >= MAX_SIDE_TOUCHES) return null;

  let x = cur.x;
  let y = clamp(cur.y + 0.6, 0.95, 2.1);
  let z = cur.z;
  let targetX: number;
  let targetZ: number;
  let duration: number;
  let passQuality: BumpQuality | undefined;
  if (hit === "spike") {
    if (!canSpikeBall([cur.x, cur.y, cur.z], player, airborne)) return null;
    const oppSign = player[0] < NET_X ? 1 : -1;
    const netDist = Math.abs(player[0] - NET_X);
    x = player[0];
    z = player[2];
    if (cur.y < SPIKE_SWEET_MIN_HEIGHT) {
      // Too low: drive into the net mesh so netImpact rebounds it short on the hitter's own side.
      y = cur.y;
      targetX = NET_X + oppSign * 2.4;
      targetZ = clamp(cur.z, -2.5, 2.5);
      duration = 0.42 + Math.max(0, netDist - 0.5) * 0.1;
    } else if (cur.y > SPIKE_SWEET_MAX_HEIGHT) {
      // Too high: mistimed swing sails long / out of bounds past the opponent's baseline.
      y = cur.y;
      targetX = NET_X + oppSign * 6.6;
      targetZ = clamp(cur.z, -2.5, 2.5);
      duration = 0.92 + Math.max(0, netDist - 1.25) * 0.16;
    } else {
      // Sweet spot: strike overhead towards the far baseline, scaling flight time for off-net spikes.
      y = Math.max(3.35, cur.y);
      targetX = NET_X + oppSign * 4;
      targetZ = clamp(cur.z, -2, 2);
      duration = 0.58 + Math.max(0, netDist - 1.25) * 0.16;
    }
  } else if (hit === "set") {
    targetX = x;
    targetZ = z;
    duration = 1.85;
  } else {
    if (!bump) return null;
    const vy = inRally ? ball.velocity[1] - GRAVITY * elapsed : 0;
    passQuality = !inRally || bump.bot ? "sweet" : bumpPassQuality(cur.y, vy);
    const adjusted = applyBumpTiming([x, cur.y, z], bump.target[0], bump.target[1], passQuality);
    targetX = adjusted.x;
    targetZ = adjusted.z;
    const sameSide = (x < NET_X) === (targetX < NET_X);
    y = sameSide ? clamp(cur.y + 0.6, 0.95, 2.1) : contactHeight(x, cur.y, BALL_RADIUS);
    const baseDuration = sameSide
      ? (bump.dive ? 1.9 : 1.65)
      : bumpDuration(x, y, targetX, bump.dive ? 1.9 : 1.55, BALL_RADIUS, GRAVITY);
    duration = Math.max(sameSide ? 1.35 : 1.25, baseDuration * adjusted.durationScale);
  }
  x = courtX(x);
  z = courtZ(z);
  const vy = (BALL_RADIUS - y + 0.5 * GRAVITY * duration * duration) / duration;
  const sameSide = (x < NET_X) === (targetX < NET_X);
  return {
    origin: [x, y, z],
    target: [targetX, BALL_RADIUS, targetZ],
    velocity: [(targetX - x) / duration, vy, (targetZ - z) / duration],
    flightDuration: duration,
    launchedAt: now,
    rally: inRally ? Math.min(999, ball.rally + 1) : 1,
    lastSide: targetX < NET_X ? "west" : "east",
    sideTouches: sameSide ? prevTouches + 1 : 0,
    hit,
    ...(passQuality ? { passQuality } : {}),
  };
}

function sampleSandBounces(
  startX: number, startZ: number, vx: number, vz: number, impactVy: number,
  elapsedAfterLanding: number, out: Vector3, match: boolean, clampX: (x: number) => number = courtX,
) {
  let px = match ? startX : clampX(startX);
  let pz = match ? startZ : courtZ(startZ);
  let remaining = Math.max(0, elapsedAfterLanding);
  let speed = impactVy;
  let hvx = vx;
  let hvz = vz;

  for (let i = 0; i < 3; i++) {
    speed *= SAND_RESTITUTION_Y;
    hvx *= SAND_BOUNCE_DRAG;
    hvz *= SAND_BOUNCE_DRAG;
    if (speed < MIN_BOUNCE_VY) break;
    const length = (2 * speed) / GRAVITY;
    const dt = Math.min(remaining, length);
    px = match ? px + hvx * dt : clampX(px + hvx * dt);
    pz = match ? pz + hvz * dt : courtZ(pz + hvz * dt);
    if (remaining < length) {
      out.set(px, BALL_RADIUS + speed * remaining - 0.5 * GRAVITY * remaining * remaining, pz);
      return { inAir: i === 0, settled: false, falling: i === 0 && speed < GRAVITY * remaining };
    }
    remaining -= length;
  }

  const hSpeed = Math.hypot(hvx, hvz);
  if (hSpeed > 0.04) {
    const rollTime = hSpeed / SAND_ROLL_DECEL;
    const dt = Math.min(remaining, rollTime);
    const dist = hSpeed * dt - 0.5 * SAND_ROLL_DECEL * dt * dt;
    px = match ? px + (hvx / hSpeed) * dist : clampX(px + (hvx / hSpeed) * dist);
    pz = match ? pz + (hvz / hSpeed) * dist : courtZ(pz + (hvz / hSpeed) * dist);
    if (remaining < rollTime) {
      out.set(px, BALL_RADIUS, pz);
      return { inAir: false, settled: false, falling: false };
    }
  }

  out.set(px, BALL_RADIUS, pz);
  return { inAir: false, settled: true, falling: false };
}

export function sampleBallPosition(state: VolleyballState, elapsed: number, out: Vector3, match = false) {
  const { origin, velocity: [vx, vy, vz], flightDuration: duration } = state;
  if (duration <= 0.01) {
    out.set(origin[0], BALL_RADIUS, origin[2]);
    return { inAir: false, settled: true, falling: false };
  }

  const impact = netImpact(state);
  const netCeiling = match ? NET_TOP + BALL_RADIUS : NET_TOP - 0.05;
  const hitsNetMesh = impact !== null &&
    impact.position[1] <= netCeiling &&
    impact.position[1] + BALL_RADIUS >= NET_BOTTOM &&
    (impact.kind === "mesh" ||
      (impact.kind === "antenna" && Math.abs(impact.position[2]) <= NET_POLE_Z));

  if (hitsNetMesh && elapsed >= impact.time) {
    const sideSign = vx > 0 ? -1 : 1;
    const rx = NET_X + sideSign * (BALL_RADIUS + 0.03);
    const ry = clamp(impact.position[1], BALL_RADIUS, 8);
    const rz = match ? impact.position[2] : courtZ(impact.position[2]);
    const rvx = -vx * 0.22;
    const vyAtNet = vy - GRAVITY * impact.time;
    const rvy = Math.min(vyAtNet * 0.25, 0.8);
    const rvz = vz * 0.35;
    const dropTime = (rvy + Math.sqrt(rvy * rvy + 2 * GRAVITY * Math.max(0, ry - BALL_RADIUS))) / GRAVITY;
    const dt = elapsed - impact.time;
    if (dt < dropTime) {
      const dx = rx + rvx * dt;
      const dz = rz + rvz * dt;
      out.set(
        match ? dx : courtX(dx),
        clamp(ry + rvy * dt - 0.5 * GRAVITY * dt * dt, BALL_RADIUS, 8),
        match ? dz : courtZ(dz),
      );
      return { inAir: true, settled: false, falling: rvy < GRAVITY * dt };
    }
    return sampleSandBounces(
      rx + rvx * dropTime,
      rz + rvz * dropTime,
      rvx,
      rvz,
      Math.abs(rvy - GRAVITY * dropTime),
      dt - dropTime,
      out,
      match,
    );
  }

  const t = clamp(elapsed, 0, duration);
  const longSpike = !match && state.hit === "spike" &&
    (state.target[0] < BEACH_COURT.minX || state.target[0] > BEACH_COURT.maxX);
  const clampX = longSpike ? spikeOutX : courtX;
  // Match shots can go wide; PartyServer awards the point at first contact.
  const rawX = origin[0] + vx * t;
  const rawZ = origin[2] + vz * t;
  const x = match ? rawX : clampX(rawX);
  const z = match ? rawZ : courtZ(rawZ);
  if (elapsed < duration) {
    out.set(x, clamp(origin[1] + vy * t - 0.5 * GRAVITY * t * t, BALL_RADIUS, 8), z);
    return { inAir: true, settled: false, falling: vy < GRAVITY * t };
  }

  // Soft beach sand bounces with horizontal drag followed by rolling deceleration.
  return sampleSandBounces(x, z, vx, vz, Math.abs(vy - GRAVITY * duration), elapsed - duration, out, match, clampX);
}

export function canBlockBall(
  ball: VolleyballState, cur: Vector3, blocker: Vec3, now: number, lastHit: number,
) {
  if (now - lastHit < BEACH_HIT_COOLDOWN_MS) return false;
  if (!ball.launchedAt || ball.flightDuration <= 0.01) return false;
  if (Math.abs(blocker[0] - NET_X) > BLOCK_NET_DIST) return false;
  const blockerWest = blocker[0] < NET_X;
  if ((ball.origin[0] < NET_X) === blockerWest) return false;
  if (blockerWest ? ball.velocity[0] >= -0.5 : ball.velocity[0] <= 0.5) return false;
  const impact = netImpact(ball);
  if (
    impact &&
    impact.position[1] <= NET_TOP - 0.05 &&
    impact.position[1] + BALL_RADIUS >= NET_BOTTOM &&
    (impact.kind === "mesh" ||
      (impact.kind === "antenna" && Math.abs(impact.position[2]) <= NET_POLE_Z))
  ) {
    return false;
  }
  return Math.abs(cur.x - NET_X) <= BLOCK_X_ZONE &&
    Math.abs(cur.z - blocker[2]) <= BLOCK_Z_REACH &&
    cur.y >= 1.65 && cur.y <= 3.75;
}

export function blockBall(
  ball: VolleyballState, cur: Vector3, blocker: Vec3, now: number, lastHit: number,
): VolleyballState | null {
  if (!canBlockBall(ball, cur, blocker, now, lastHit)) return null;
  const elapsed = ball.launchedAt > 0 ? Math.max(0, (now - ball.launchedAt) / 1000) : Infinity;
  const rally = !hasHitGround(ball, elapsed) ? Math.min(999, ball.rally + 1) : 1;
  return blockFlight(
    ball,
    [courtX(cur.x), cur.y, courtZ(cur.z)],
    blocker[0] < NET_X ? "west" : "east",
    blocker[2],
    now,
    rally,
  );
}

export function computeRestPosition(state: VolleyballState): [number, number] {
  const rest = new Vector3();
  sampleBallPosition(state, Infinity, rest);
  return [rest.x, rest.z];
}

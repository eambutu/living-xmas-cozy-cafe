import { MathUtils, Vector3 } from "three";
import { BALL_RADIUS, BEACH_COURT, BUMP_REACH, GRAVITY, NET_X, beachMoveStart, type Vec3, type VolleyBall } from "@sdk";
import { blockDeflectTarget, bumpDuration, canBlockAtNet, contactHeight } from "./aim";

export { BALL_RADIUS };

const { clamp } = MathUtils;
const HIT_COOLDOWN_MS = 500;

// Keep the entire ball inside the chalk, including both sand bounces.
const courtX = (x: number) => clamp(x, BEACH_COURT.minX + BALL_RADIUS, BEACH_COURT.maxX - BALL_RADIUS);
const courtZ = (z: number) => clamp(z, BEACH_COURT.minZ + BALL_RADIUS, BEACH_COURT.maxZ - BALL_RADIUS);

export type Hit = "bump" | "set" | "spike" | "block";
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
  const { origin, target, velocity, flightDuration, launchedAt: start, rally, lastSide, hit } = raw as Partial<VolleyballState>;
  const launchedAt = beachMoveStart(start, now);
  if (!isFiniteVec3(origin) || !isFiniteVec3(target) || !isFiniteVec3(velocity) || launchedAt === null) {
    return INITIAL_BALL;
  }
  return {
    origin: [courtX(origin[0]), clamp(origin[1], BALL_RADIUS, 8), courtZ(origin[2])],
    target: [courtX(target[0]), BALL_RADIUS, courtZ(target[2])],
    velocity: [clamp(velocity[0], -18, 18), clamp(velocity[1], -18, 18), clamp(velocity[2], -18, 18)],
    flightDuration: typeof flightDuration === "number" && Number.isFinite(flightDuration)
      ? clamp(flightDuration, 0, 4) : 0,
    launchedAt,
    rally: typeof rally === "number" && Number.isFinite(rally) ? clamp(Math.floor(rally), 0, 999) : 0,
    lastSide: lastSide === "east" ? "east" : "west",
    hit: hit === "set" || hit === "spike" || hit === "block" ? hit : "bump",
  };
}

export function launchBall(
  hit: Hit, ball: VolleyballState, cur: Vector3, player: Vec3,
  airborne: boolean, now: number, lastHit: number,
  bump?: { target: [number, number]; dive: boolean; bot: boolean },
): VolleyballState | null {
  if (!bump?.bot && hit !== "block" && now - lastHit < HIT_COOLDOWN_MS) return null;
  const inReach = Math.hypot(player[0] - cur.x, player[2] - cur.z) <= BUMP_REACH;
  if (!inReach && hit !== "block" && !(hit === "bump" && (bump?.bot || bump?.dive))) return null;

  let x = cur.x;
  let y = clamp(cur.y + 0.6, 0.95, 2.1);
  let z = cur.z;
  let targetX: number;
  let targetZ: number;
  let duration: number;
  if (hit === "block") {
    if (!canBlockAtNet(player[0], player[2], cur.x, cur.y, cur.z, ball.velocity[0])) return null;
    const blockerOnWest = player[0] < NET_X;
    x = NET_X + (blockerOnWest ? -0.24 : 0.24);
    y = Math.max(2.55, cur.y);
    z = cur.z;
    [targetX, targetZ] = blockDeflectTarget(blockerOnWest, cur.z, player[2]);
    duration = 0.68;
  } else if (hit === "spike") {
    if (!airborne || Math.abs(player[0] - NET_X) > 1.25) return null;
    // Strike overhead towards the far baseline, clearing the tape even at full reach.
    x = player[0];
    y = Math.max(3.35, cur.y);
    z = player[2];
    targetX = NET_X + (x < NET_X ? 4 : -4);
    targetZ = clamp(cur.z, -2, 2);
    duration = 0.58;
  } else if (hit === "set") {
    targetX = x;
    targetZ = z;
    duration = 1.85;
  } else {
    if (!bump) return null;
    [targetX, targetZ] = bump.target;
    const sameSide = (x < NET_X) === (targetX < NET_X);
    y = sameSide ? clamp(cur.y + 0.6, 0.95, 2.1) : contactHeight(x, cur.y, BALL_RADIUS);
    duration = sameSide
      ? 1.65
      : bumpDuration(x, y, targetX, bump.dive ? 1.9 : 1.55, BALL_RADIUS, GRAVITY);
  }
  x = courtX(x);
  z = courtZ(z);
  const vy = (BALL_RADIUS - y + 0.5 * GRAVITY * duration * duration) / duration;
  return {
    origin: [x, y, z],
    target: [targetX, BALL_RADIUS, targetZ],
    velocity: [(targetX - x) / duration, vy, (targetZ - z) / duration],
    flightDuration: duration,
    launchedAt: now,
    rally: ball.launchedAt > 0 && now - ball.launchedAt < 5000 ? Math.min(999, ball.rally + 1) : 1,
    lastSide: targetX < NET_X ? "west" : "east",
    hit,
  };
}

export function sampleBallPosition(state: VolleyballState, elapsed: number, out: Vector3, match = false) {
  const { origin, velocity: [vx, vy, vz], flightDuration: duration } = state;
  if (duration <= 0.01) {
    out.set(origin[0], BALL_RADIUS, origin[2]);
    return { inAir: false, settled: true, falling: false };
  }
  const t = clamp(elapsed, 0, duration);
  // Match shots can go wide; PartyServer awards the point at first contact.
  const rawX = origin[0] + vx * t;
  const rawZ = origin[2] + vz * t;
  const x = match ? rawX : courtX(rawX);
  const z = match ? rawZ : courtZ(rawZ);
  if (elapsed < duration) {
    out.set(x, clamp(origin[1] + vy * t - 0.5 * GRAVITY * t * t, BALL_RADIUS, 8), z);
    return { inAir: true, settled: false, falling: vy < GRAVITY * t };
  }

  // Two damped bounces. Sampling past both gives the same anchor as the final frame.
  out.set(x, BALL_RADIUS, z);
  if (match) return { inAir: false, settled: true, falling: false };
  let remaining = elapsed - duration;
  let speed = Math.abs(vy - GRAVITY * duration);
  for (let i = 0; i < 2; i++) {
    speed *= 0.36;
    const length = 2 * speed / GRAVITY;
    const travel = Math.min(remaining, length) * (i === 0 ? 0.18 : 0.08);
    out.x = courtX(out.x + vx * travel);
    out.z = courtZ(out.z + vz * travel);
    if (remaining < length) {
      out.y += speed * remaining - 0.5 * GRAVITY * remaining * remaining;
      return { inAir: i === 0, settled: false, falling: i === 0 && speed < GRAVITY * remaining };
    }
    remaining -= length;
  }
  return { inAir: false, settled: true, falling: false };
}

export function computeRestPosition(state: VolleyballState): [number, number] {
  const rest = new Vector3();
  sampleBallPosition(state, Infinity, rest);
  return [rest.x, rest.z];
}

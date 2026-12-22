import type { PlayerState, Vec3 } from "./protocol";

export type Side = "west" | "east";
export const NET_X = 1;
export const NET_TOP = 2.23;
export const NET_BOTTOM = 1.16;
export const NET_HALF_Z = 3.2;
export const NET_POLE_Z = 3.5;
export const COURT_MIN_X = -4.6;
export const COURT_MAX_X = 6.6;
export const COURT_HALF_Z = 3.2;
export const COURT_LINE_HALF = 0.06;
export const BALL_RADIUS = 0.24;
export const GRAVITY = 8.4;
export const BUMP_REACH = 1.9;
export const BUMP_HIT_REACH = 1.65;
export const SERVICE_ZONE_DEPTH = 1.6;
export const BUMP_MAX_HEIGHT = 2.85;
export const BUMP_SWEET_MIN_HEIGHT = 0.65;
export const BUMP_SWEET_MAX_HEIGHT = 2.0;
export const BLOCK_NET_DIST = 1.5;
export const BLOCK_X_ZONE = 0.85;
export const BLOCK_Z_REACH = 1.45;
export const SPIKE_NET_DIST = 2.8;
export const SPIKE_REACH = 1.45;
export const SPIKE_MIN_HEIGHT = 1.65;
export const SPIKE_SWEET_MIN_HEIGHT = 2.15;
export const SPIKE_SWEET_MAX_HEIGHT = 3.65;
export const SPIKE_MAX_HEIGHT = 5.0;
export const SPIKE_WINDUP_MS = 220;
export const SPIKE_WINDUP_MAX_MS = 650;
export const SERVE_TOSS_MS = 380;
export const SERVE_TOSS_HOLD_MS = 160;
export const JUMP_SERVE_TOSS_MAX_MS = 900;
export const JUMP_SERVE_SWING_MS = 180;
export const SERVE_TOSS_PEAK = 2.15;
export const JUMP_SERVE_TOSS_PEAK = 3.25;
export const SERVER_SPIKE_POS_TOLERANCE = 0.65;
export const SERVER_SPIKE_TIMING_TOLERANCE_MS = 40;
const SERVER_SPIKE_HOP_TOLERANCE_MS = 150;
const SERVER_SPIKE_RTT_LOOKBACK_SEC = 0.15;
export const MAX_SIDE_TOUCHES = 3;
const SPIKE_HOP_MS = 800;
const SPIKE_COOLDOWN_MS = 500;
const IDLE_MS = 60_000;

// Colons are not legal in PartyServer connection IDs.
const bearId = (side: Side, slot: number) => `bear:${side}:${slot}`;
const plushies = new Map([
  [bearId("west", 0), "Maple Bot"], [bearId("west", 1), "Honey Bot"],
  [bearId("east", 0), "Cocoa Bot"], [bearId("east", 1), "Mochi Bot"],
]);

export const plushieName = (id: string) => plushies.get(id);

export type VolleyHit = "bump" | "set" | "spike" | "block" | "serve" | "jumpServe";
export type BumpQuality = "sweet" | "early" | "late";
export type PointReason = "net" | "out" | "sand" | "4 touches";

export interface VolleyBall {
  origin: Vec3;
  target: Vec3;
  velocity: Vec3;
  flightDuration: number;
  launchedAt: number;
  rally: number;
  /** Destination, not the team that struck the ball. */
  lastSide: Side;
  /** Touches taken on the current side since crossing the net (0–3; blocks do not increment). */
  sideTouches?: number;
  hit?: VolleyHit;
  passQuality?: BumpQuality;
}

export type MatchCallKind = "in" | "line-in" | "out" | "antenna" | "net" | "under-net" | "4-touches";

export interface MatchCall {
  kind: MatchCallKind;
  side: Side;
  sideOut: boolean;
  rally: number;
  at: Vec3;
}

export interface NetImpact {
  time: number;
  position: Vec3;
  kind: "mesh" | "under" | "antenna";
}

export interface BeachMatch {
  size: 1 | 2;
  teams: Record<Side, string[]>;
  score: Record<Side, number>;
  rotation: Record<Side, number>;
  serving: Side;
  ball: (VolleyBall & { hitterId?: string }) | null;
  point: { side: Side; reason: PointReason; rally: number } | null;
  call?: MatchCall | null;
  longest: number;
  winner: Side | null;
  deadline: number;
}

export interface VolleyResult {
  winners: string[];
  players: string[];
  longest: number;
}

const other = (side: Side) => side === "west" ? "east" : "west";

export function courtSide([x, , z]: Vec3): Side | null {
  if (x < COURT_MIN_X || x > COURT_MAX_X || Math.abs(z) > COURT_HALF_Z) return null;
  return x < NET_X ? "west" : "east";
}

export function serviceSide([x, , z]: Vec3): Side | null {
  if (Math.abs(z) > COURT_HALF_Z) return null;
  if (x >= COURT_MIN_X - SERVICE_ZONE_DEPTH && x < COURT_MIN_X) return "west";
  if (x > COURT_MAX_X && x <= COURT_MAX_X + SERVICE_ZONE_DEPTH) return "east";
  return null;
}

export function playSide(position: Vec3): Side | null {
  return courtSide(position) ?? serviceSide(position);
}

export function serveSpot(side: Side, slot = 0, size: 1 | 2 = 1): Vec3 {
  const z = size === 2 ? (slot === 1 ? 1.1 : -1.1) : 0;
  return [side === "west" ? COURT_MIN_X - 0.75 : COURT_MAX_X + 0.75, 0, z];
}

export function isLineCall([x, , z]: Vec3): boolean {
  if (!courtSide([x, 0, z])) return false;
  return Math.abs(x - COURT_MIN_X) <= COURT_LINE_HALF ||
    Math.abs(x - COURT_MAX_X) <= COURT_LINE_HALF ||
    Math.abs(Math.abs(z) - COURT_HALF_Z) <= COURT_LINE_HALF;
}

export function serverId(match: BeachMatch) {
  return match.teams[match.serving][match.rotation[match.serving]];
}

export function nextServerId(match: BeachMatch, side: Side) {
  const team = match.teams[side];
  if (!team.length) return undefined;
  return team[(match.rotation[side] + 1) % match.size];
}

// The E prompt covers the nearest point along the receiving half of the flight.
// Both the input handler and the room still check reach at the instant of contact.
export function returnAnchor({ origin, target }: VolleyBall, [x, , z]: Vec3): [number, number] {
  const dx = target[0] - origin[0];
  const dz = target[2] - origin[2];
  if (!dx) return [target[0], target[2]];
  const projection = ((x - origin[0]) * dx + (z - origin[2]) * dz) / (dx * dx + dz * dz);
  const sameSide = (origin[0] < NET_X) === (target[0] < NET_X);
  const t = Math.min(1, Math.max(sameSide ? 0 : (NET_X - origin[0]) / dx, projection));
  return [origin[0] + t * dx, origin[2] + t * dz];
}

export function flightDurationFor(origin: Vec3, x: number, z: number, sameSide: boolean) {
  const dist = Math.hypot(x - origin[0], z - origin[2]);
  if (sameSide) return Math.max(1.28, Math.min(1.65, 1.28 + dist * 0.1));
  return Math.max(1.25, Math.min(1.85, 1.15 + dist * 0.065));
}

export function serveTossHeight(elapsedSec: number, high: boolean): number {
  const startY = 0.85;
  const peakY = high ? JUMP_SERVE_TOSS_PEAK : SERVE_TOSS_PEAK;
  const duration = high ? 0.95 : 0.48;
  const t = Math.max(0, Math.min(elapsedSec, duration));
  const u = t / duration;
  return startY + (peakY - startY) * 4 * u * (1 - u);
}

export function serveFlight(
  origin: Vec3, x: number, z: number, now: number, jump: boolean,
): VolleyBall {
  const ox = origin[0];
  const oy = jump ? 2.75 : 1.95;
  const oz = origin[2];
  const dist = Math.hypot(x - ox, z - oz);
  let t = jump
    ? Math.max(0.86, Math.min(1.16, 0.78 + dist * 0.042))
    : Math.max(1.22, Math.min(1.68, 1.12 + dist * 0.06));
  const clearance = NET_TOP + BALL_RADIUS + 0.08;
  const f = x !== ox ? (NET_X - ox) / (x - ox) : 0;
  if (f > 0 && f < 1) {
    const lift = clearance - (oy * (1 - f) + BALL_RADIUS * f);
    if (lift > 0) t = Math.max(t, Math.sqrt((2 * lift) / (GRAVITY * f * (1 - f))));
  }
  t = Math.min(2.1, t);
  return {
    origin: [ox, oy, oz],
    target: [x, BALL_RADIUS, z],
    velocity: [
      (x - ox) / t,
      (BALL_RADIUS - oy + 0.5 * GRAVITY * t * t) / t,
      (z - oz) / t,
    ],
    flightDuration: t,
    launchedAt: now,
    rally: 1,
    lastSide: x < NET_X ? "west" : "east",
    sideTouches: 0,
    hit: jump ? "jumpServe" : "serve",
  };
}

export function canBumpBall(ballPos: Vec3, player: Vec3, maxReach = BUMP_HIT_REACH): boolean {
  return Math.hypot(player[0] - ballPos[0], player[2] - ballPos[2]) <= maxReach &&
    ballPos[1] <= BUMP_MAX_HEIGHT;
}

export function bumpPassQuality(height: number, vy: number): BumpQuality {
  if (height > BUMP_SWEET_MAX_HEIGHT || vy > 0.6) return "early";
  if (height < BUMP_SWEET_MIN_HEIGHT) return "late";
  return "sweet";
}

export function applyBumpTiming(
  origin: Vec3,
  targetX: number,
  targetZ: number,
  quality: BumpQuality,
): { x: number; z: number; durationScale: number } {
  if (quality === "sweet") return { x: targetX, z: targetZ, durationScale: 1 };
  const keep = quality === "early" ? 0.82 : 0.84;
  const sameSide = (origin[0] < NET_X) === (targetX < NET_X);
  let x = origin[0] + (targetX - origin[0]) * keep;
  if (!sameSide) {
    const oppSign = origin[0] < NET_X ? 1 : -1;
    x = oppSign > 0 ? Math.max(NET_X + 1.15, x) : Math.min(NET_X - 1.15, x);
  }
  const z = Math.max(-2.35, Math.min(2.35, targetZ * keep));
  return { x, z, durationScale: quality === "early" ? 0.9 : 1.18 };
}

export function bumpFlight(
  origin: Vec3, x: number, z: number, now: number, rally: number, sideTouches = 0,
  quality: BumpQuality = "sweet",
): VolleyBall {
  const adjusted = applyBumpTiming(origin, x, z, quality);
  const sameSide = (origin[0] < NET_X) === (adjusted.x < NET_X);
  const t = Math.max(sameSide ? 1.35 : 1.25, flightDurationFor(origin, adjusted.x, adjusted.z, sameSide) * adjusted.durationScale);
  return {
    origin, target: [adjusted.x, BALL_RADIUS, adjusted.z],
    velocity: [
      (adjusted.x - origin[0]) / t,
      (BALL_RADIUS - origin[1] + 0.5 * GRAVITY * t * t) / t,
      (adjusted.z - origin[2]) / t,
    ],
    flightDuration: t, launchedAt: now, rally,
    lastSide: adjusted.x < NET_X ? "west" : "east",
    sideTouches,
    hit: "bump",
    passQuality: quality,
  };
}

export function blockFlight(
  ball: Pick<VolleyBall, "velocity" | "hit">,
  contactPos: Vec3,
  blockerSide: Side,
  blockerZ: number,
  now: number,
  rally: number,
  softTarget?: [number, number],
): VolleyBall {
  const oppSign = blockerSide === "west" ? 1 : -1;
  const bx = softTarget
    ? (blockerSide === "west" ? Math.min(contactPos[0], NET_X - 0.16) : Math.max(contactPos[0], NET_X + 0.16))
    : NET_X + oppSign * 0.16;
  const by = Math.max(2.45, Math.min(3.6, contactPos[1]));
  const bz = Math.max(-2.96, Math.min(2.96, contactPos[2]));
  const depth = ball.hit === "spike"
    ? 1.55
    : Math.max(1.35, Math.min(2.4, 2.3 - Math.abs(ball.velocity[0]) * 0.08));
  const targetX = softTarget ? softTarget[0] : NET_X + oppSign * depth;
  const targetZ = softTarget ? softTarget[1] : Math.max(-2.5, Math.min(2.5, bz + (bz - blockerZ) * 0.45));
  const t = softTarget ? 1.35 : ball.hit === "spike" ? 0.62 : 0.78;
  return {
    origin: [bx, by, bz],
    target: [targetX, BALL_RADIUS, targetZ],
    velocity: [
      (targetX - bx) / t,
      (BALL_RADIUS - by + 0.5 * GRAVITY * t * t) / t,
      (targetZ - bz) / t,
    ],
    flightDuration: t,
    launchedAt: now,
    rally,
    lastSide: targetX < NET_X ? "west" : "east",
    // Per volleyball rules, a block touch never counts against the 3-hit limit.
    sideTouches: 0,
    hit: "block",
  };
}

function serve(side: Side, slot = 0, size: 1 | 2 = 1): VolleyBall {
  const z = size === 2 ? (slot === 1 ? 1.1 : -1.1) : 0;
  const spot: Vec3 = [side === "west" ? COURT_MIN_X - 0.35 : COURT_MAX_X + 0.35, BALL_RADIUS, z];
  return {
    origin: spot, target: spot, velocity: [0, 0, 0], flightDuration: 0,
    launchedAt: 0, rally: 0, lastSide: side,
  };
}

function start(size: 1 | 2, teams: BeachMatch["teams"], serving: Side, now: number): BeachMatch {
  return {
    size, teams, serving, ball: teams.west.length === size && teams.east.length === size ? serve(serving, 0, size) : null,
    score: { west: 0, east: 0 }, rotation: { west: 0, east: 0, [other(serving)]: -1 },
    point: null, call: null, longest: 0, winner: null, deadline: now + IDLE_MS,
  };
}

export function leaveCourt(match: BeachMatch | null, id: string): BeachMatch | null {
  if (!match) return null;
  const { west, east } = match.teams;
  if (!west.includes(id) && !east.includes(id)) return match;
  const roster = [...west, ...east];
  if (!roster.some(player => player !== id && !plushieName(player))) return null;
  if (match.ball) {
    if (!roster.some(plushieName)) return null;
    // Keep the current rotation, even if the departing guest was about to serve.
    const side = west.includes(id) ? "west" : "east";
    const team = match.teams[side].map((player, i) => player === id ? bearId(side, i) : player);
    return { ...match, teams: { ...match.teams, [side]: team } };
  }
  return { ...match, teams: { west: west.filter(p => p !== id), east: east.filter(p => p !== id) } };
}

function positionAt({ origin, velocity }: VolleyBall, t: number): Vec3 {
  return [
    origin[0] + velocity[0] * t,
    origin[1] + velocity[1] * t - 0.5 * GRAVITY * t * t,
    origin[2] + velocity[2] * t,
  ];
}

export function netImpact(ball: Pick<VolleyBall, "origin" | "velocity" | "flightDuration">): NetImpact | null {
  const vx = ball.velocity[0];
  if (!vx || ball.flightDuration <= 0.01) return null;
  const crossing = (NET_X - ball.origin[0]) / vx;
  if (crossing < 0 || crossing > ball.flightDuration) return null;
  const position = positionAt(ball as VolleyBall, crossing);
  const [, height, z] = position;
  if (Math.abs(z) > NET_HALF_Z) return { time: crossing, position, kind: "antenna" };
  if (height - BALL_RADIUS <= NET_TOP) {
    return {
      time: crossing,
      position,
      kind: height + BALL_RADIUS < NET_BOTTOM ? "under" : "mesh",
    };
  }
  const halfSpan = BALL_RADIUS / Math.abs(vx);
  const tStart = Math.max(0, crossing - halfSpan);
  const steps = 6;
  for (let i = 0; i <= steps; i++) {
    const t = tStart + ((crossing - tStart) * i) / steps;
    const pos = positionAt(ball as VolleyBall, t);
    const dx = pos[0] - NET_X;
    const dy = pos[1] - NET_TOP;
    if (Math.abs(pos[2]) <= NET_HALF_Z && dx * dx + dy * dy <= BALL_RADIUS * BALL_RADIUS) {
      return { time: t, position: pos, kind: "mesh" };
    }
  }
  return null;
}

export function isNetTapeGraze(ball: Pick<VolleyBall, "origin" | "velocity" | "flightDuration">): boolean {
  if (netImpact(ball)) return false;
  const vx = ball.velocity[0];
  if (!vx || ball.flightDuration <= 0.01) return false;
  const crossing = (NET_X - ball.origin[0]) / vx;
  if (crossing < 0 || crossing > ball.flightDuration) return false;
  const [, height, z] = positionAt(ball as VolleyBall, crossing);
  return Math.abs(z) <= NET_HALF_Z &&
    height - BALL_RADIUS > NET_TOP &&
    height - BALL_RADIUS <= NET_TOP + 0.12;
}

const clampNum = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));

export function freeBallPositionAt(ball: VolleyBall, elapsedSec: number): Vec3 {
  const duration = clampNum(ball.flightDuration, 0, 4);
  const ox = clampNum(ball.origin[0], -4.6 + BALL_RADIUS, 6.6 - BALL_RADIUS);
  const oy = clampNum(ball.origin[1], BALL_RADIUS, 8);
  const oz = clampNum(ball.origin[2], -3.2 + BALL_RADIUS, 3.2 - BALL_RADIUS);
  if (duration <= 0.01) {
    return [ox, BALL_RADIUS, oz];
  }
  const vx = clampNum(ball.velocity[0], -18, 18);
  const vy = clampNum(ball.velocity[1], -18, 18);
  const vz = clampNum(ball.velocity[2], -18, 18);
  const t = Math.max(0, elapsedSec);
  const impact = netImpact({ origin: [ox, oy, oz], velocity: [vx, vy, vz], flightDuration: duration });
  const hitsNetMesh = impact !== null &&
    impact.position[1] <= NET_TOP - 0.05 &&
    impact.position[1] + BALL_RADIUS >= NET_BOTTOM &&
    (impact.kind === "mesh" ||
      (impact.kind === "antenna" && Math.abs(impact.position[2]) <= NET_POLE_Z));
  if (hitsNetMesh && t >= impact.time) {
    const sideSign = vx > 0 ? -1 : 1;
    const rx = NET_X + sideSign * (BALL_RADIUS + 0.03);
    const ry = clampNum(impact.position[1], BALL_RADIUS, 8);
    const rz = clampNum(impact.position[2], -3.2 + BALL_RADIUS, 3.2 - BALL_RADIUS);
    const rvx = -vx * 0.22;
    const vyAtNet = vy - GRAVITY * impact.time;
    const rvy = Math.min(vyAtNet * 0.25, 0.8);
    const rvz = vz * 0.35;
    const dt = t - impact.time;
    return [
      clampNum(rx + rvx * dt, -4.6 + BALL_RADIUS, 6.6 - BALL_RADIUS),
      clampNum(ry + rvy * dt - 0.5 * GRAVITY * dt * dt, BALL_RADIUS, 8),
      clampNum(rz + rvz * dt, -3.2 + BALL_RADIUS, 3.2 - BALL_RADIUS),
    ];
  }
  if (t >= duration) {
    return [
      clampNum(ball.target[0], -4.6 + BALL_RADIUS, 6.6 - BALL_RADIUS),
      BALL_RADIUS,
      clampNum(ball.target[2], -3.2 + BALL_RADIUS, 3.2 - BALL_RADIUS),
    ];
  }
  return [
    clampNum(ox + vx * t, -4.6 + BALL_RADIUS, 6.6 - BALL_RADIUS),
    clampNum(oy + vy * t - 0.5 * GRAVITY * t * t, BALL_RADIUS, 8),
    clampNum(oz + vz * t, -3.2 + BALL_RADIUS, 3.2 - BALL_RADIUS),
  ];
}

export function canSpikeBall(
  ballPos: Vec3,
  playerPos: Vec3,
  airborne: boolean,
  posTolerance = 0,
): boolean {
  if (!airborne) return false;
  if (Math.abs(playerPos[0] - NET_X) > SPIKE_NET_DIST + posTolerance) return false;
  const onWest = playerPos[0] < NET_X;
  const onOwnSide = onWest ? ballPos[0] <= NET_X + posTolerance : ballPos[0] >= NET_X - posTolerance;
  if (!onOwnSide) return false;
  if (ballPos[1] < SPIKE_MIN_HEIGHT || ballPos[1] > SPIKE_MAX_HEIGHT) return false;
  return Math.hypot(playerPos[0] - ballPos[0], playerPos[2] - ballPos[2]) <= SPIKE_REACH + posTolerance;
}

export function canStartSpikeWindup(
  player: Pick<PlayerState, "position" | "seatId">,
  jumpedAt: number | undefined,
  windupAt: number | undefined,
  now: number,
): boolean {
  if (player.seatId || !courtSide(player.position)) return false;
  if (Math.abs(player.position[0] - NET_X) > SPIKE_NET_DIST + SERVER_SPIKE_POS_TOLERANCE) return false;
  if (jumpedAt === undefined) return false;
  const hopAge = now - jumpedAt;
  if (hopAge < 0 || hopAge > SPIKE_HOP_MS + SERVER_SPIKE_TIMING_TOLERANCE_MS) return false;
  if (
    windupAt !== undefined &&
    windupAt >= jumpedAt &&
    now - windupAt < SPIKE_WINDUP_MS - SERVER_SPIKE_TIMING_TOLERANCE_MS
  ) {
    return false;
  }
  return true;
}

export function isVolleyBall(raw: unknown): raw is VolleyBall {
  if (!raw || typeof raw !== "object") return false;
  const b = raw as Partial<VolleyBall>;
  const vec3 = (v: unknown): v is Vec3 =>
    Array.isArray(v) && v.length === 3 && v.every(n => typeof n === "number" && Number.isFinite(n));
  return vec3(b.origin) && vec3(b.target) && vec3(b.velocity) &&
    typeof b.flightDuration === "number" && Number.isFinite(b.flightDuration) &&
    typeof b.launchedAt === "number" && Number.isFinite(b.launchedAt);
}

export function validateServerSpike({
  player,
  prevBall,
  prevBallUpdatedAt,
  jumpedAt,
  windupAt,
  lastSpikeAt,
  now,
}: {
  player: Pick<PlayerState, "position" | "seatId">;
  prevBall: VolleyBall | null;
  prevBallUpdatedAt: number;
  jumpedAt: number | undefined;
  windupAt: number | undefined;
  lastSpikeAt: number | undefined;
  now: number;
}): boolean {
  if (player.seatId || !courtSide(player.position)) return false;
  if (jumpedAt === undefined || windupAt === undefined) return false;
  if (windupAt < jumpedAt - 20) return false;
  const hopAge = now - jumpedAt;
  if (hopAge < 0 || hopAge > SPIKE_HOP_MS + SERVER_SPIKE_HOP_TOLERANCE_MS) return false;
  const windupAge = now - windupAt;
  if (windupAge < SPIKE_WINDUP_MS - SERVER_SPIKE_TIMING_TOLERANCE_MS || windupAge > SPIKE_WINDUP_MAX_MS) {
    return false;
  }
  if (lastSpikeAt !== undefined && now - lastSpikeAt < SPIKE_COOLDOWN_MS - SERVER_SPIKE_TIMING_TOLERANCE_MS) {
    return false;
  }
  if (!prevBall || prevBallUpdatedAt <= 0 || prevBall.flightDuration <= 0.01) return false;
  if ((prevBall.sideTouches ?? 0) >= MAX_SIDE_TOUCHES) return false;
  const elapsed = Math.max(0, (now - prevBallUpdatedAt) / 1000);
  const ballPos = freeBallPositionAt(prevBall, elapsed);
  if (canSpikeBall(ballPos, player.position, true, SERVER_SPIKE_POS_TOLERANCE)) return true;
  if (elapsed > 0) {
    const earlierPos = freeBallPositionAt(prevBall, Math.max(0, elapsed - SERVER_SPIKE_RTT_LOOKBACK_SEC));
    return canSpikeBall(earlierPos, player.position, true, SERVER_SPIKE_POS_TOLERANCE);
  }
  return false;
}

// Resolve the first contact, never a secondary bounce or the clamped resting spot.
export function contact(ball: VolleyBall) {
  const hitterSide: Side = ball.origin[0] < NET_X ? "west" : "east";
  const impact = netImpact(ball);
  if (impact) {
    if (impact.kind === "antenna") {
      return { time: impact.time, side: other(hitterSide), reason: "out", callKind: "antenna", at: impact.position } as const;
    }
    return {
      time: impact.time,
      side: other(hitterSide),
      reason: "net",
      callKind: impact.kind === "under" ? "under-net" : "net",
      at: impact.position,
    } as const;
  }
  const landed = courtSide(ball.target);
  return {
    time: ball.flightDuration,
    side: landed ? other(landed) : other(hitterSide),
    reason: landed ? "sand" : "out",
    callKind: landed ? (isLineCall(ball.target) ? "line-in" : "in") : "out",
    at: ball.target,
  } as const;
}

export function courtAction(
  match: BeachMatch | null, player: Pick<PlayerState, "id" | "position">, payload: unknown, now: number,
): BeachMatch | null {
  if (!payload || typeof payload !== "object") return match;
  const { action, side, size, x, z, deadline, at, jump } = payload as Record<string, unknown>;
  const { id, position } = player;
  if (action === "leave") return leaveCourt(match, id);
  const inCourt = courtSide(position);
  const standing = playSide(position);
  if (!standing || (match && now >= match.deadline)) return match;
  if (action === "fill") {
    if (!inCourt || !match || match.ball || ![...match.teams.west, ...match.teams.east].includes(id)) return match;
    const fill = (side: Side) => Array.from({ length: match.size }, (_, i) =>
      match.teams[side][i] ?? bearId(side, i));
    return start(match.size, { west: fill("west"), east: fill("east") }, "west", now);
  }
  if (action === "join") {
    if (!inCourt || match?.ball || (side !== "west" && side !== "east") || (size !== 1 && size !== 2)) return match;
    const teams = match?.teams ?? { west: [], east: [] };
    if ((match && match.size !== size) || teams[side].length >= size ||
        teams.west.includes(id) || teams.east.includes(id)) return match;
    return start(size, { ...teams, [side]: [...teams[side], id] }, "west", now);
  }
  if (action === "block") {
    if (!match?.ball || match.winner || !match.ball.rally || deadline !== match.deadline) return match;
    const ball = match.ball;
    if (!match.teams[standing].includes(id) || Math.abs(position[0] - NET_X) > BLOCK_NET_DIST) return match;
    const onWest = standing === "west";
    if ((ball.origin[0] < NET_X) === onWest || (onWest ? ball.velocity[0] >= -0.5 : ball.velocity[0] <= 0.5)) return match;
    const elapsed = Math.max(0, (now - ball.launchedAt) / 1000);
    if (elapsed >= ball.flightDuration) return match;
    const contactPos = positionAt(ball, elapsed);
    const [bx, by, bz] = contactPos;
    if (Math.abs(bx - NET_X) > BLOCK_X_ZONE || Math.abs(bz - position[2]) > BLOCK_Z_REACH ||
        by < 1.65 || by > 3.75) return match;
    const hasSoft = typeof x === "number" && Number.isFinite(x) && x >= -4.4 && x <= 6.4 &&
      typeof z === "number" && Number.isFinite(z) && Math.abs(z) <= 3 && (x < NET_X) === onWest;
    const next = blockFlight(
      ball, contactPos, standing, position[2], now, ball.rally + 1,
      hasSoft ? [x as number, z as number] : undefined,
    );
    const longest = plushieName(id) ? match.longest : Math.max(match.longest, next.rally);
    return { ...match, ball: next, point: null, call: null, longest, deadline: now + Math.ceil(contact(next).time * 1000) };
  }
  if (action === "set") {
    if (!match?.ball || match.winner || !match.ball.rally || deadline !== match.deadline) return match;
    const ball = match.ball;
    if (!match.teams[standing].includes(id) || standing !== ball.lastSide) return match;
    const elapsed = Math.max(0, (now - ball.launchedAt) / 1000);
    if (elapsed >= ball.flightDuration) return match;
    const [bx, by, bz] = positionAt(ball, elapsed);
    if ((bx < NET_X) !== (standing === "west") ||
        Math.hypot(position[0] - bx, position[2] - bz) > BUMP_HIT_REACH) return match;
    if ((ball.sideTouches ?? 0) >= MAX_SIDE_TOUCHES) {
      return awardPoint(match, other(standing), "4 touches", "4-touches", [bx, by, bz], ball.rally, now);
    }
    const sx = Math.max(COURT_MIN_X + BALL_RADIUS, Math.min(COURT_MAX_X - BALL_RADIUS, bx));
    const sy = Math.max(0.95, Math.min(2.1, by + 0.6));
    const sz = Math.max(-COURT_HALF_Z + BALL_RADIUS, Math.min(COURT_HALF_Z - BALL_RADIUS, bz));
    const duration = 1.85;
    const vy = (BALL_RADIUS - sy + 0.5 * GRAVITY * duration * duration) / duration;
    const next: VolleyBall = {
      origin: [sx, sy, sz],
      target: [sx, BALL_RADIUS, sz],
      velocity: [0, vy, 0],
      flightDuration: duration,
      launchedAt: now,
      rally: ball.rally + 1,
      lastSide: standing,
      sideTouches: (ball.sideTouches ?? 0) + 1,
      hit: "set",
    };
    const longest = plushieName(id) ? match.longest : Math.max(match.longest, next.rally);
    return { ...match, ball: { ...next, hitterId: id }, point: null, call: null, longest, deadline: now + Math.ceil(contact(next).time * 1000) };
  }
  if (action === "spike") {
    if (!match?.ball || match.winner || !match.ball.rally || deadline !== match.deadline) return match;
    const ball = match.ball;
    if (!match.teams[standing].includes(id) || standing !== ball.lastSide) return match;
    const hasAt = typeof at === "number" && Number.isFinite(at);
    const contactAt = hasAt
      ? Math.max(now - SERVER_SPIKE_RTT_LOOKBACK_SEC * 1000, Math.min(now, at))
      : now;
    const elapsed = Math.max(0, (contactAt - ball.launchedAt) / 1000);
    if (elapsed >= ball.flightDuration) return match;
    const onSide = (pos: Vec3) => (pos[0] < NET_X) === (standing === "west");
    let contactPos = positionAt(ball, elapsed);
    if (!onSide(contactPos) || !canSpikeBall(contactPos, position, true, SERVER_SPIKE_POS_TOLERANCE)) {
      if (hasAt) return match;
      const earlierPos = positionAt(ball, Math.max(0, elapsed - SERVER_SPIKE_RTT_LOOKBACK_SEC));
      if (!onSide(earlierPos) || !canSpikeBall(earlierPos, position, true, SERVER_SPIKE_POS_TOLERANCE)) return match;
      contactPos = earlierPos;
    }
    const [bx, by, bz] = contactPos;
    if ((ball.sideTouches ?? 0) >= MAX_SIDE_TOUCHES) {
      return awardPoint(match, other(standing), "4 touches", "4-touches", [bx, by, bz], ball.rally, now);
    }
    const oppSign = standing === "west" ? 1 : -1;
    const netDist = Math.abs(position[0] - NET_X);
    const sx = Math.max(COURT_MIN_X + BALL_RADIUS, Math.min(COURT_MAX_X - BALL_RADIUS, position[0]));
    const sz = Math.max(-COURT_HALF_Z + BALL_RADIUS, Math.min(COURT_HALF_Z - BALL_RADIUS, position[2]));
    let sy: number;
    let targetX: number;
    let targetZ: number;
    let duration: number;
    if (by < SPIKE_SWEET_MIN_HEIGHT) {
      sy = by;
      targetX = NET_X + oppSign * 2.4;
      targetZ = Math.max(-2.5, Math.min(2.5, bz));
      duration = 0.42 + Math.max(0, netDist - 0.5) * 0.1;
    } else if (by > SPIKE_SWEET_MAX_HEIGHT) {
      sy = by;
      targetX = NET_X + oppSign * 6.6;
      targetZ = Math.max(-2.5, Math.min(2.5, bz));
      duration = 0.92 + Math.max(0, netDist - 1.25) * 0.16;
    } else {
      sy = Math.max(3.35, by);
      targetX = NET_X + oppSign * 4;
      targetZ = Math.max(-2, Math.min(2, bz));
      duration = 0.58 + Math.max(0, netDist - 1.25) * 0.16;
    }
    const vy = (BALL_RADIUS - sy + 0.5 * GRAVITY * duration * duration) / duration;
    const next: VolleyBall = {
      origin: [sx, sy, sz],
      target: [targetX, BALL_RADIUS, targetZ],
      velocity: [(targetX - sx) / duration, vy, (targetZ - sz) / duration],
      flightDuration: duration,
      launchedAt: now,
      rally: ball.rally + 1,
      lastSide: targetX < NET_X ? "west" : "east",
      sideTouches: 0,
      hit: "spike",
    };
    const longest = plushieName(id) ? match.longest : Math.max(match.longest, next.rally);
    return { ...match, ball: { ...next, hitterId: id }, point: null, call: null, longest, deadline: now + Math.ceil(contact(next).time * 1000) };
  }
  if (action === "serve") {
    if (!match?.ball || match.winner || match.ball.rally || deadline !== match.deadline ||
        typeof x !== "number" || !Number.isFinite(x) || x < -7.2 || x > 7.8 ||
        typeof z !== "number" || !Number.isFinite(z) || Math.abs(z) > 4.4) return match;
    const ball = match.ball;
    if (id !== serverId(match) || standing !== ball.lastSide) return match;
    const [bx, , bz] = ball.origin;
    const sameSide = (x < NET_X) === (standing === "west");
    if (sameSide || Math.hypot(position[0] - bx, position[2] - bz) > BUMP_REACH) return match;
    const next = serveFlight(ball.origin, x, z, now, jump === true);
    const longest = plushieName(id) ? match.longest : Math.max(match.longest, next.rally);
    return { ...match, ball: { ...next, hitterId: id }, point: null, call: null, longest, deadline: now + Math.ceil(contact(next).time * 1000) };
  }
  if (action !== "bump" || !match?.ball || match.winner || deadline !== match.deadline ||
      typeof x !== "number" || !Number.isFinite(x) || x < -7.2 || x > 7.8 ||
      typeof z !== "number" || !Number.isFinite(z) || Math.abs(z) > 4.4) return match;
  const ball = match.ball;
  if (!match.teams[standing].includes(id) || standing !== ball.lastSide ||
      (!ball.rally && id !== serverId(match))) return match;
  const elapsed = ball.rally ? (now - ball.launchedAt) / 1000 : 0;
  const [bx, by, bz] = positionAt(ball, elapsed);
  const sameSide = (x < NET_X) === (standing === "west");
  if ((bx < NET_X) !== (standing === "west") ||
      (sameSide && !ball.rally) ||
      !canBumpBall([bx, by, bz], position)) return match;
  if ((ball.sideTouches ?? 0) >= MAX_SIDE_TOUCHES) {
    return awardPoint(match, other(standing), "4 touches", "4-touches", [bx, by, bz], ball.rally, now);
  }
  const nextTouches = sameSide ? (ball.sideTouches ?? 0) + 1 : 0;
  const vy = ball.rally ? ball.velocity[1] - GRAVITY * elapsed : 0;
  const quality: BumpQuality = !ball.rally || plushieName(id) ? "sweet" : bumpPassQuality(by, vy);
  const next = bumpFlight([bx, Math.max(0.95, Math.min(2.1, by + 0.6)), bz], x, z, now, ball.rally + 1, nextTouches, quality);
  // A guest record ends at the last human touch, not a later bear-only exchange.
  const longest = plushieName(id) ? match.longest : Math.max(match.longest, next.rally);
  return { ...match, ball: { ...next, hitterId: id }, point: null, call: null, longest, deadline: now + Math.ceil(contact(next).time * 1000) };
}

// Shared by the room timer and the models. Only the bear covering the landing
// lane moves in; a human partner can still take the ball before the late return.
export function plushieTurn(match: BeachMatch) {
  const ball = match.ball;
  if (!ball || match.winner) return null;
  const slot = match.size === 2 && ball.target[2] > 0 ? 1 : 0;
  const id = ball.rally ? match.teams[ball.lastSide][slot] : serverId(match);
  if (!plushieName(id)) return null;
  if (!ball.rally) return { id, position: ball.origin, at: match.deadline - IDLE_MS + 1800 };
  if ((ball.sideTouches ?? 0) >= MAX_SIDE_TOUCHES) return null;
  if (contact(ball).reason !== "sand") return null;
  const delay = Math.round(ball.flightDuration * 1000 * 0.86);
  return { id, position: positionAt(ball, delay / 1000), at: ball.launchedAt + delay };
}

export function plushieShot(match: BeachMatch, now: number) {
  const turn = plushieTurn(match);
  const ball = match.ball;
  if (!turn || !ball) return null;
  const point = match.score.west + match.score.east;
  // Tire after a few exchanges so a steady receiver can win and two bears
  // never keep a rally alive indefinitely. Wide corners are harder to cover.
  if (ball.rally >= 4 + point % 4 - (Math.abs(ball.target[2]) > 2 ? 2 : 0)) return null;
  const lane = (point + Math.floor(ball.rally / 2)) % 4;
  const depth = [3, 3.6, 2.7, 3.3][lane];
  const x = NET_X + (ball.lastSide === "west" ? depth : -depth);
  const z = [-1.4, 1.7, 0, -1.9][lane];
  const at = Math.max(now, turn.at);
  const next = courtAction(match, turn, { action: "bump", deadline: match.deadline, x, z }, at);
  if (!next?.ball || next === match || contact(next.ball).reason !== "sand") return null;
  return { at, next };
}

function awardPoint(
  match: BeachMatch, side: Side, reason: PointReason, callKind: MatchCallKind, at: Vec3, rally: number, now: number,
): BeachMatch {
  const score = { ...match.score, [side]: match.score[side] + 1 };
  const won = score[side] >= 7 && score[side] - score[other(side)] >= 2;
  const rotation = { ...match.rotation };
  const sideOut = match.serving !== side;
  // Rotate on a side-out. The receiving team's first serve belongs to its first joiner.
  if (sideOut) {
    rotation[side] = (rotation[side] + 1) % match.size;
  }
  return {
    ...match, score, rotation, serving: side, ball: serve(side, rotation[side], match.size),
    point: { side, reason, rally },
    call: { kind: callKind, side, sideOut, rally, at },
    winner: won ? side : null, deadline: now + (won ? 6000 : IDLE_MS),
  };
}

export function finishPlay(match: BeachMatch, now: number): BeachMatch | null {
  if (now < match.deadline) return match;
  if (match.winner) return start(match.size, match.teams, other(match.winner), now);
  if (!match.ball?.rally) return null;
  const { side, reason, callKind, at } = contact(match.ball);
  return awardPoint(match, side, reason, callKind, at, match.ball.rally, now);
}

import type { PlayerState, Vec3 } from "./protocol";

export type Side = "west" | "east";
export const NET_X = 1;
export const BALL_RADIUS = 0.24;
export const GRAVITY = 8.4;
export const BUMP_REACH = 3.2;
const FLIGHT_DURATION = 1.55;
const IDLE_MS = 60_000;

export interface VolleyBall {
  origin: Vec3;
  target: Vec3;
  velocity: Vec3;
  flightDuration: number;
  launchedAt: number;
  rally: number;
  /** Destination, not the team that struck the ball. */
  lastSide: Side;
}

export interface BeachMatch {
  size: 1 | 2;
  teams: Record<Side, string[]>;
  score: Record<Side, number>;
  rotation: Record<Side, number>;
  serving: Side;
  ball: VolleyBall | null;
  point: { side: Side; reason: "net" | "out" | "sand"; rally: number } | null;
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
  if (x < -4.6 || x > 6.6 || Math.abs(z) > 3.2) return null;
  return x < NET_X ? "west" : "east";
}

export function serverId(match: BeachMatch) {
  return match.teams[match.serving][match.rotation[match.serving]];
}

// The E prompt covers the nearest point along the receiving half of the flight.
// Both the input handler and the room still check reach at the instant of contact.
export function returnAnchor({ origin, target }: VolleyBall, [x, , z]: Vec3): [number, number] {
  const dx = target[0] - origin[0];
  const dz = target[2] - origin[2];
  if (!dx) return [target[0], target[2]];
  const projection = ((x - origin[0]) * dx + (z - origin[2]) * dz) / (dx * dx + dz * dz);
  const t = Math.min(1, Math.max((NET_X - origin[0]) / dx, projection));
  return [origin[0] + t * dx, origin[2] + t * dz];
}

export function bumpFlight(origin: Vec3, x: number, z: number, now: number, rally: number): VolleyBall {
  const t = FLIGHT_DURATION;
  return {
    origin, target: [x, BALL_RADIUS, z],
    velocity: [
      (x - origin[0]) / t,
      (BALL_RADIUS - origin[1] + 0.5 * GRAVITY * t * t) / t,
      (z - origin[2]) / t,
    ],
    flightDuration: t, launchedAt: now, rally,
    lastSide: origin[0] < NET_X ? "east" : "west",
  };
}

function serve(side: Side): VolleyBall {
  const spot: Vec3 = [side === "west" ? -3.2 : 5.2, BALL_RADIUS, 0];
  return {
    origin: spot, target: spot, velocity: [0, 0, 0], flightDuration: 0,
    launchedAt: 0, rally: 0, lastSide: side,
  };
}

function start(size: 1 | 2, teams: BeachMatch["teams"], serving: Side, now: number): BeachMatch {
  return {
    size, teams, serving, ball: teams.west.length === size && teams.east.length === size ? serve(serving) : null,
    score: { west: 0, east: 0 }, rotation: { west: 0, east: 0, [other(serving)]: -1 },
    point: null, longest: 0, winner: null, deadline: now + IDLE_MS,
  };
}

export function leaveCourt(match: BeachMatch | null, id: string): BeachMatch | null {
  if (!match) return null;
  const { west, east } = match.teams;
  if (!west.includes(id) && !east.includes(id)) return match;
  if (match.ball || west.length + east.length === 1) return null;
  return { ...match, teams: { west: west.filter(p => p !== id), east: east.filter(p => p !== id) } };
}

function positionAt({ origin, velocity }: VolleyBall, t: number): Vec3 {
  return [
    origin[0] + velocity[0] * t,
    origin[1] + velocity[1] * t - 0.5 * GRAVITY * t * t,
    origin[2] + velocity[2] * t,
  ];
}

// Resolve the first contact, never a secondary bounce or the clamped resting spot.
export function contact(ball: VolleyBall) {
  const crossing = (NET_X - ball.origin[0]) / ball.velocity[0];
  if (crossing >= 0 && crossing <= ball.flightDuration) {
    const [, height, z] = positionAt(ball, crossing);
    if (Math.abs(z) > 3.2) return { time: crossing, side: ball.lastSide, reason: "out" } as const;
    if (height - BALL_RADIUS <= 2.23) return { time: crossing, side: ball.lastSide, reason: "net" } as const;
  }
  const landed = courtSide(ball.target);
  return {
    time: ball.flightDuration,
    side: landed ? other(landed) : ball.lastSide,
    reason: landed ? "sand" : "out",
  } as const;
}

export function courtAction(
  match: BeachMatch | null, player: Pick<PlayerState, "id" | "position">, payload: unknown, now: number,
): BeachMatch | null {
  if (!payload || typeof payload !== "object") return match;
  const { action, side, size, x, z, deadline } = payload as Record<string, unknown>;
  const { id, position } = player;
  if (action === "leave") return leaveCourt(match, id);
  const standing = courtSide(position);
  if (!standing || (match && now >= match.deadline)) return match;
  if (action === "join") {
    if (match?.ball || (side !== "west" && side !== "east") || (size !== 1 && size !== 2)) return match;
    const teams = match?.teams ?? { west: [], east: [] };
    if ((match && match.size !== size) || teams[side].length >= size ||
        teams.west.includes(id) || teams.east.includes(id)) return match;
    return start(size, { ...teams, [side]: [...teams[side], id] }, "west", now);
  }
  if (action !== "bump" || !match?.ball || match.winner || deadline !== match.deadline ||
      typeof x !== "number" || !Number.isFinite(x) || x < -7.2 || x > 7.8 ||
      typeof z !== "number" || !Number.isFinite(z) || Math.abs(z) > 4.4) return match;
  const ball = match.ball;
  if (!match.teams[standing].includes(id) || standing !== ball.lastSide ||
      (!ball.rally && id !== serverId(match))) return match;
  const elapsed = ball.rally ? (now - ball.launchedAt) / 1000 : 0;
  const [bx, by, bz] = positionAt(ball, elapsed);
  if ((bx < NET_X) !== (standing === "west") || (x < NET_X) === (standing === "west") ||
      Math.hypot(position[0] - bx, position[2] - bz) > BUMP_REACH) return match;
  const next = bumpFlight([bx, Math.max(0.95, Math.min(2.1, by + 0.6)), bz], x, z, now, ball.rally + 1);
  return { ...match, ball: next, point: null, deadline: now + Math.ceil(contact(next).time * 1000) };
}

export function finishPlay(match: BeachMatch, now: number): BeachMatch | null {
  if (now < match.deadline) return match;
  if (match.winner) return start(match.size, match.teams, other(match.winner), now);
  if (!match.ball?.rally) return null;
  const { side, reason } = contact(match.ball);
  const score = { ...match.score, [side]: match.score[side] + 1 };
  const won = score[side] >= 7 && score[side] - score[other(side)] >= 2;
  const rotation = { ...match.rotation };
  // Rotate on a side-out. The receiving team's first serve belongs to its first joiner.
  if (match.serving !== side) {
    rotation[side] = (rotation[side] + 1) % match.size;
  }
  const rally = match.ball.rally;
  return {
    ...match, score, rotation, serving: side, ball: serve(side),
    point: { side, reason, rally }, longest: Math.max(match.longest, rally),
    winner: won ? side : null, deadline: now + (won ? 6000 : IDLE_MS),
  };
}

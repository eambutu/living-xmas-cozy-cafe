import type { PlayerState, Vec3 } from "./protocol";
import { bumpPassQuality, canBumpBall, type Side } from "./volleyball";

export const TENNIS = {
  baseline: 5, singles: 2.6, doubles: 3.4, radius: 0.15,
  reach: 2.1, bounceMs: 1150, swingMs: 480, bot: "tennis:maple",
};
const WAIT_MS = 60_000;
const SERVE_MS = 35_000;
const reboundDistance = 1.65;
type Guest = Pick<PlayerState, "id" | "position" | "seatId" | "away">;

interface Shot {
  origin: Vec3;
  target: Vec3;
  start: number;
  bounce: number;
  hitter: string;
  rally: number;
}

export interface Tennis {
  size: 1 | 2;
  freePlay?: boolean;
  teams: Record<Side, string[]>;
  first: Side;
  score: Record<Side, number>;
  phase: "waiting" | "serve" | "rally" | "point" | "won";
  shot: Shot | null;
  point: { side: Side; reason: "Out" | "Two bounces" } | null;
  deadline: number;
}

function other(side: Side) {
  return side === "west" ? "east" : "west";
}

export function tennisSide([x, , z]: Vec3): Side | null {
  if (!(Math.abs(x) >= 0.45 && Math.abs(x) <= 6.5 && Math.abs(z) <= 3.9)) return null;
  return x < 0 ? "west" : "east";
}

export function tennisTeam(game: Tennis, id: string) {
  return game.teams.west.includes(id) ? "west" : game.teams.east.includes(id) ? "east" : null;
}

// Tiebreak: one serve to open, then two each, alternating partners.
export function tennisServer(game: Tennis) {
  const turn = Math.ceil((game.score.west + game.score.east) / 2);
  const side = turn % 2 ? other(game.first) : game.first;
  return game.teams[side][Math.floor(turn / 2) % game.size];
}

export function tennisTurn(game: Tennis) {
  return game.shot ? other(tennisSide(game.shot.origin)!) : tennisTeam(game, tennisServer(game))!;
}

export function maplePosition(side: Side): Vec3 {
  return [side === "west" ? -4.4 : 4.4, 0, -0.8];
}

function out(game: Tennis) {
  return !!game.shot && Math.abs(game.shot.target[0]) > TENNIS.baseline;
}

// Shared deterministic trajectory; only shots, not frames, cross the wire.
export function sampleTennis(game: Tennis, now: number, pos: Vec3) {
  const shot = game.shot;
  if (!shot) {
    pos[0] = tennisTurn(game) === "west" ? -4.9 : 4.9;
    pos[1] = 2.55;
    pos[2] = 0;
    return 0;
  }
  const t = Math.max(0, Math.min(1, (now - shot.start) / (shot.bounce - shot.start)));
  const b = out(game) ? 0 : Math.max(0, Math.min(1, (now - shot.bounce) / TENNIS.bounceMs));
  const [x, y, z] = shot.origin;
  pos[0] = x + (shot.target[0] - x) * t + Math.sign(shot.target[0]) * b * reboundDistance;
  pos[2] = z + (shot.target[2] - z) * t;
  // Even a low volley struck right at the tape must clear the net.
  const net = Math.abs(x / (shot.target[0] - x));
  const lift = Math.max(6, (1.3 - y * (1 - net)) / (net * (1 - net)));
  pos[1] = y * (1 - t) + TENNIS.radius * t + lift * t * (1 - t) + 5 * b * (1 - b);
  // Height derivative in metres per second, including the rising rebound.
  return now < shot.bounce
    ? (TENNIS.radius - y + lift * (1 - 2 * t)) * 1000 / (shot.bounce - shot.start)
    : 5 * (1 - 2 * b) * 1000 / TENNIS.bounceMs;
}

export function tennisContact(game: Tennis, player: Guest, pos: Vec3, now: number) {
  const vy = sampleTennis(game, now, pos);
  if (game.phase !== "rally" && game.phase !== "serve") return "Wait";
  const side = tennisTurn(game);
  if (player.seatId || player.away || tennisTeam(game, player.id) !== side ||
      tennisSide(player.position) !== side || now >= game.deadline) return "Wait";
  const shot = game.shot;
  if (!shot) return player.id === tennisServer(game) && canBumpBall(pos, player.position, 1.45) ? "Serve" : "Baseline";
  if (shot.rally === 1 && now < shot.bounce) return "Let it bounce";
  if (tennisSide(pos) !== side || !canBumpBall(pos, player.position, TENNIS.reach)) return "Miss";
  const quality = bumpPassQuality(pos[1], vy);
  return quality === "sweet" ? (now < shot.bounce ? "Volley" : "Return") : quality;
}

function ready(game: Tennis, now: number): Tennis {
  const bot = tennisServer(game) === TENNIS.bot;
  return { ...game, shot: null, point: null, phase: "serve", deadline: now + (bot ? 1500 : SERVE_MS) };
}

export function leaveTennis(game: Tennis | null, id: string): Tennis | null {
  const side = game && tennisTeam(game, id);
  if (!game || !side) return game;
  if (game.phase !== "waiting" || game.teams.west.length + game.teams.east.length === 1) return null;
  const teams = { ...game.teams, [side]: game.teams[side].filter(p => p !== id) };
  return { ...game, teams, first: teams[game.first].length ? game.first : other(game.first) };
}

function strike(game: Tennis, player: Guest, wide: boolean, now: number): Tennis {
  const origin: Vec3 = [0, 0, 0];
  const cue = tennisContact(game, player, origin, now);
  if (cue === "Wait" || cue === "Miss" || cue === "Baseline" || cue === "Let it bounce") return game;
  const bad = cue === "early" || cue === "late";
  const serve = !game.shot;
  const sign = origin[0] < 0 ? 1 : -1;
  const lane = serve || game.size === 1 ? TENNIS.singles : TENNIS.doubles;
  const targetZ = wide ? (player.position[2] >= 0 ? -1 : 1) * (lane - 0.25) : 0;
  const depth = serve ? 2.75 : bad ? 5.75 : 3.9;
  const bounce = now + (serve ? 1550 : 1350);
  const shot: Shot = {
    origin, target: [sign * depth, TENNIS.radius, targetZ], start: now, bounce,
    hitter: player.id, rally: (game.shot?.rally ?? 0) + 1,
  };
  const receiver = game.teams[other(tennisTurn(game))];
  const botReturns = receiver.includes(TENNIS.bot) &&
    Math.hypot(depth + reboundDistance / 2 - 4.4, targetZ + 0.8) <= TENNIS.reach;
  return { ...game, shot, phase: "rally", deadline: bounce + (bad ? 0 : botReturns ? TENNIS.bounceMs / 2 : TENNIS.bounceMs) };
}

export function tennisAction(game: Tennis | null, player: Guest, payload: unknown, now: number): Tennis | null {
  if (!payload || typeof payload !== "object" || !("action" in payload)) return game;
  if (payload.action === "leave") return leaveTennis(game, player.id);
  const side = tennisSide(player.position);
  if (!side || player.seatId || player.away || (game && now >= game.deadline)) return game;
  if (payload.action === "join") {
    if (!("size" in payload) || (payload.size !== 1 && payload.size !== 2)) return game;
    const freePlay = "freePlay" in payload && payload.freePlay === true;
    if (freePlay && (game || payload.size !== 1)) return game;
    if (game && (game.phase !== "waiting" || game.size !== payload.size ||
        tennisTeam(game, player.id) || game.teams[side].length >= game.size)) return game;
    const next: Tennis = game ?? {
      teams: { west: [], east: [] }, size: payload.size, score: { west: 0, east: 0 },
      first: side, phase: "waiting", shot: null, point: null, deadline: now + WAIT_MS,
    };
    const teams = { ...next.teams, [side]: [...next.teams[side], player.id] };
    const joined = { ...next, teams };
    if (freePlay) {
      teams[other(side)] = [TENNIS.bot];
      return ready({ ...joined, freePlay }, now);
    }
    return teams.west.length + teams.east.length === 2 * next.size ? ready(joined, now) : joined;
  }
  if (!game || !("deadline" in payload) || payload.deadline !== game.deadline) return game;
  if (payload.action === "practice" && game.phase === "waiting" && game.size === 1 &&
      tennisTeam(game, player.id) === side) {
    return ready({ ...game, teams: { ...game.teams, [other(side)]: [TENNIS.bot] } }, now);
  }
  if (payload.action === "drive" || payload.action === "wide") {
    return strike(game, player, payload.action === "wide", now);
  }
  return game;
}

export function tennisTick(game: Tennis, now: number): Tennis | null {
  if (now < game.deadline) return game;
  if (game.phase === "point") return ready(game, now);
  if (game.phase !== "serve" && game.phase !== "rally") return null;
  const receiving = tennisTurn(game);
  const shot = game.shot;
  if (game.teams[receiving].includes(TENNIS.bot) && (!shot ||
      (!out(game) && game.deadline < shot.bounce + TENNIS.bounceMs))) {
    const position = maplePosition(receiving);
    const next = strike(game, { id: TENNIS.bot, position }, (shot?.rally ?? 0) % 3 === 0, game.deadline - 1);
    if (next.shot !== shot) return next;
  }
  if (!shot) return null;
  const side = out(game) ? receiving : other(receiving);
  // With no points accumulated the guest always serves the next practice ball.
  const score = game.freePlay ? game.score : { ...game.score, [side]: game.score[side] + 1 };
  const won = score[side] >= 7 && score[side] - score[other(side)] >= 2;
  return {
    ...game, score, phase: won ? "won" : "point", deadline: now + (won ? 8000 : 2000),
    point: { side, reason: out(game) ? "Out" : "Two bounces" },
  };
}

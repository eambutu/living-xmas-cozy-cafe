import type { PlayerState, Vec3 } from "./protocol";
import { canBumpBall, type Side } from "./volleyball";

export const TENNIS = {
  baseline: 5, singles: 2.6, doubles: 3.4, radius: 0.15,
  reach: 2.1, bounceMs: 1150, swingMs: 480, bot: "tennis:maple",
  racketHead: 0.81, racketTilt: 0.9, swingArc: 2,
};
// H/J and touch all start the same sinusoidal swing at contact. The head
// travels on a horizontal arc; radius × peak angular speed gives m/s.
const swingSpeed = TENNIS.racketHead * Math.sin(TENNIS.racketTilt) *
  TENNIS.swingArc * Math.PI * 1000 / TENNIS.swingMs;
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
  mapleStart?: Vec3;
}

export type ServeCourt = "deuce" | "ad";

export interface Tennis {
  size: 1 | 2;
  freePlay?: boolean;
  teams: Record<Side, string[]>;
  first: Side;
  sets: Record<Side, number>;
  games: Record<Side, number>;
  score: Record<Side, number>;
  tiebreak?: boolean;
  served: number;
  phase: "waiting" | "serve" | "rally" | "point" | "won";
  shot: Shot | null;
  point: { side: Side; reason: "Out" | "Two bounces"; won?: "game" | "set" | "match" } | null;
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

// Standard rotation: one server per game, alternating teams and doubles
// partners. A 6-6 set tiebreak opens with one serve, then two each.
export function tennisServer(game: Tennis) {
  const legacy = game.served === undefined;
  const turn = (game.served ?? 0) + (legacy || game.tiebreak ? Math.ceil((game.score.west + game.score.east) / 2) : 0);
  const side = turn % 2 ? other(game.first) : game.first;
  return game.teams[side][Math.floor(turn / 2) % game.size];
}

export function tennisServeCourt(game: Tennis): ServeCourt {
  return (game.score.west + game.score.east) % 2 === 0 ? "deuce" : "ad";
}

export function tennisServeZ(game: Tennis): number {
  if (game.freePlay || game.served === undefined) return 0;
  const side = tennisTeam(game, tennisServer(game)) ?? game.first;
  const right = side === "west" ? 1 : -1;
  return (tennisServeCourt(game) === "deuce" ? right : -right) * 1.0;
}

const POINT_LABEL = ["0", "15", "30", "40"] as const;

export function tennisScore(game: Tennis): string {
  if (!game.sets || !game.games) return "West " + game.score.west + " : " + game.score.east + " East";
  const sets = "Sets " + game.sets.west + "-" + game.sets.east;
  const games = "Games " + game.games.west + "-" + game.games.east;
  if (game.phase === "won") return "West " + game.games.west + "-" + game.games.east + " East · " + sets;
  if (game.tiebreak) return "Tiebreak " + game.score.west + "-" + game.score.east + " · " + games + " · " + sets;
  const { west, east } = game.score;
  const points = west >= 3 && east >= 3
    ? west === east ? "Deuce" : west > east ? "Ad West" : "Ad East"
    : "West " + (POINT_LABEL[west] ?? west) + "-" + (POINT_LABEL[east] ?? east) + " East";
  return points + " · " + games + " · " + sets;
}

export function tennisTurn(game: Tennis) {
  return game.shot ? other(tennisSide(game.shot.origin)!) : tennisTeam(game, tennisServer(game))!;
}

// Both the referee and the scene follow the same path, even on a quick volley
// that interrupts Maple's recovery. No frame updates cross the wire.
export function maplePosition(side: Side, game?: Tennis, now = 0, pos: Vec3 = [0, 0, 0]): Vec3 {
  const sign = side === "west" ? -1 : 1;
  const shot = game?.shot;
  const serving = game?.phase === "serve" && tennisServer(game) === TENNIS.bot;
  pos[0] = sign * (serving ? 5.45 : 3.7);
  pos[1] = 0;
  pos[2] = serving ? tennisServeZ(game) : -0.6;
  if (!game || !shot?.mapleStart) return pos;
  const receiving = shot.hitter !== TENNIS.bot && !out(game);
  if (receiving) {
    // Line up the racket head with the apex of the first rebound.
    pos[0] = shot.target[0] + sign * (reboundDistance / 2 + 0.85);
    pos[2] += shot.target[2];
  }
  const elapsed = now - shot.start - (receiving ? 0 : TENNIS.swingMs / 2);
  const t = Math.max(0, Math.min(1, elapsed / (shot.bounce - shot.start)));
  const progress = t * t * (3 - 2 * t);
  pos[0] = shot.mapleStart[0] + (pos[0] - shot.mapleStart[0]) * progress;
  pos[2] = shot.mapleStart[2] + (pos[2] - shot.mapleStart[2]) * progress;
  return pos;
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
    pos[2] = tennisServeZ(game);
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
  if (now < shot.start || (now >= shot.bounce && (out(game) || b === 1))) return 0;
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
  if (!shot) {
    const rightHalf = pos[2] === 0 || player.position[2] * pos[2] >= 0;
    return player.id === tennisServer(game) && rightHalf && canBumpBall(pos, player.position, 1.45) ? "Serve" : "Baseline";
  }
  if (shot.rally === 1 && now < shot.bounce) return "Let it bounce";
  if (tennisSide(pos) !== side || !canBumpBall(pos, player.position, TENNIS.reach)) return "Miss";
  // A tennis racket can take a rising ball, unlike a volleyball bump.
  if (pos[1] > 2 || vy > swingSpeed * 0.24) return "early";
  if (pos[1] < 0.4) return "late";
  return now < shot.bounce ? "Volley" : "Return";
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
  const targetZ = serve && !game.freePlay
    ? -Math.sign(origin[2]) * (wide ? lane - 0.35 : 0.45)
    : wide ? (player.position[2] >= 0 ? -1 : 1) * (lane - 0.25) : 0;
  const depth = serve ? 2.75 : bad ? 5.75 : 3.9;
  const distance = Math.hypot(sign * depth - origin[0], targetZ - origin[2]);
  // Keep a playable reaction window on short volleys and long diagonals.
  const flightMs = Math.round(1000 * distance / (swingSpeed * 0.7));
  const bounce = now + (serve ? 1550 : Math.max(1250, Math.min(1650, flightMs)));
  const shot: Shot = {
    origin, target: [sign * depth, TENNIS.radius, targetZ], start: now, bounce,
    hitter: player.id, rally: (game.shot?.rally ?? 0) + 1,
  };
  const bot = tennisTeam(game, TENNIS.bot);
  if (bot) shot.mapleStart = maplePosition(bot, game, now);
  let windowMs = TENNIS.bounceMs;
  if (bot && player.id !== TENNIS.bot) {
    // In scored singles a sustained rally can tire Maple into a late swing.
    const delay = game.freePlay ? 0 : Math.max(0, shot.rally - 4) * 180;
    windowMs = Math.min(windowMs - 40, TENNIS.bounceMs / 2 + delay);
  }
  return { ...game, shot, phase: "rally", deadline: bounce + (bad ? 0 : windowMs) };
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
      teams: { west: [], east: [] }, size: payload.size,
      sets: { west: 0, east: 0 }, games: { west: 0, east: 0 }, score: { west: 0, east: 0 },
      served: 0, first: side, phase: "waiting", shot: null, point: null, deadline: now + WAIT_MS,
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

function scorePoint(game: Tennis, side: Side) {
  if (game.freePlay) {
    return { sets: game.sets, games: game.games, score: game.score, tiebreak: false, served: game.served };
  }
  const opp = other(side);
  const raw = { ...game.score, [side]: game.score[side] + 1 };
  const score = !game.tiebreak && raw.west === 4 && raw.east === 4 ? { west: 3, east: 3 } : raw;
  const needed = game.tiebreak ? 7 : 4;
  if (score[side] < needed || score[side] - score[opp] < 2) {
    return { sets: game.sets, games: game.games, score, tiebreak: !!game.tiebreak, served: game.served };
  }
  const games = { ...game.games, [side]: game.games[side] + 1 };
  const served = game.served + 1;
  const wonSet = !!game.tiebreak || (games[side] >= 6 && games[side] - games[opp] >= 2);
  if (!wonSet) {
    return {
      sets: game.sets, games, score: { west: 0, east: 0 },
      tiebreak: games.west === 6 && games.east === 6, served, won: "game" as const,
    };
  }
  const sets = { ...game.sets, [side]: game.sets[side] + 1 };
  const wonMatch = sets[side] >= 2;
  return {
    sets,
    games: wonMatch ? games : { west: 0, east: 0 },
    score: { west: 0, east: 0 },
    tiebreak: false,
    served,
    won: (wonMatch ? "match" : "set") as "match" | "set",
  };
}

export function tennisTick(game: Tennis, now: number): Tennis | null {
  if (now < game.deadline) return game;
  if (game.phase === "point") return ready(game, now);
  if (game.phase !== "serve" && game.phase !== "rally") return null;
  const receiving = tennisTurn(game);
  const shot = game.shot;
  if (game.teams[receiving].includes(TENNIS.bot) && (!shot ||
      (!out(game) && game.deadline < shot.bounce + TENNIS.bounceMs))) {
    const position = maplePosition(receiving, game, game.deadline - 1);
    const next = strike(game, { id: TENNIS.bot, position }, (shot?.rally ?? 0) % 3 === 0, game.deadline - 1);
    if (next.shot !== shot) return next;
  }
  if (!shot) return null;
  const side = out(game) ? receiving : other(receiving);
  const { sets, games, score, tiebreak, served, won } = scorePoint(game, side);
  const matchWon = won === "match";
  return {
    ...game, sets, games, score, tiebreak: tiebreak || undefined, served,
    phase: matchWon ? "won" : "point", deadline: now + (matchWon ? 8000 : 2000),
    point: { side, reason: out(game) ? "Out" : "Two bounces", ...(won ? { won } : {}) },
  };
}

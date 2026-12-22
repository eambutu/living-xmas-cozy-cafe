import type { PlayerState } from "./protocol";

export const RINK = { x: 0, z: -1.6, w: 14, d: 8 } as const;
export const GOAL_HALF_WIDTH = 1;
export const PUCK_RADIUS = 0.18;
const SHOT_COOLDOWN_MS = 500;
const end = RINK.w / 2 - PUCK_RADIUS;
const rail = RINK.d / 2 - PUCK_RADIUS;
const range = 12;
const slideMs = 3000;

export type HockeyTeam = "Red" | "Blue";
type Point = { x: number; z: number };
type Shot = Point & { dx: number; dz: number; at: number; cooldowns: Record<string, number> };
export interface Hockey {
  teams: Record<HockeyTeam, string[]>;
  score: Record<HockeyTeam, number>;
  shot: Shot | null;
  goal: HockeyTeam | null;
}

export function hockeyTeam(game: Hockey, id: string) {
  return game.teams.Red.includes(id) ? "Red" : game.teams.Blue.includes(id) ? "Blue" : null;
}

export function hockeyCooling(shot: Shot | null, id: string, now: number) {
  return now < (shot?.cooldowns[id] ?? 0);
}

export function leaveHockey(game: Hockey | null, id: string) {
  const team = game && hockeyTeam(game, id);
  if (!game || !team) return game;
  const teams = { ...game.teams, [team]: game.teams[team].filter(member => member !== id) };
  return teams.Red.length + teams.Blue.length ? { ...game, teams } : null;
}

// Fold travel back across both rails, including bank shots through the gate gaps.
function reflect(value: number, limit: number) {
  return limit - Math.abs(Math.abs(value + limit) % (4 * limit) - 2 * limit);
}

// One slide is shorter than the rink, so it can reach only one end line.
function goalDistance(shot: Shot) {
  const distance = (Math.sign(shot.dx) * end - shot.x) / shot.dx;
  const z = reflect(shot.z + shot.dz * distance, rail);
  return distance <= range && Math.abs(z) <= GOAL_HALF_WIDTH - PUCK_RADIUS ? distance : Infinity;
}

/** Rink-local coordinates. Clients and referee sample the same decelerating slide. */
export function puckAt(shot: Shot | null, now: number, out: Point = { x: 0, z: 0 }): Point {
  if (!shot) {
    out.x = out.z = 0;
    return out;
  }
  const t = Math.min(1, Math.max(0, (now - shot.at) / slideMs));
  const distance = Math.min(range * t * (2 - t), goalDistance(shot));
  out.x = reflect(shot.x + shot.dx * distance, end);
  out.z = reflect(shot.z + shot.dz * distance, rail);
  return out;
}

export function goalAt(shot: Shot) {
  const distance = goalDistance(shot);
  return distance === Infinity ? Infinity : shot.at + Math.ceil(slideMs * (1 - Math.sqrt(1 - distance / range)));
}

export function hockeyDeadline(game: Hockey | null) {
  if (!game?.shot) return;
  const at = goalAt(game.shot);
  return Number.isFinite(at) ? at + (game.goal ? 1800 : 0) : undefined;
}

export function hockeyTick(game: Hockey, now: number): Hockey {
  const deadline = hockeyDeadline(game);
  if (!game.shot || deadline === undefined || now < deadline) return game;
  if (game.goal) return { ...game, goal: null, shot: null };
  const goal = game.shot.dx > 0 ? "Red" : "Blue";
  return { ...game, goal, score: { ...game.score, [goal]: game.score[goal] + 1 } };
}

type Guest = Pick<PlayerState, "id" | "position" | "seatId" | "away">;
export function onHockeyIce(player: Guest) {
  const [x, , z] = player.position;
  return !player.away && !player.seatId && Math.abs(x - RINK.x) <= RINK.w / 2 && Math.abs(z - RINK.z) <= RINK.d / 2;
}

export function hockeyAim(player: Guest, team: HockeyTeam, puck: Point) {
  const x = player.position[0] - RINK.x;
  const z = player.position[2] - RINK.z;
  if (!onHockeyIce(player) || Math.hypot(puck.x - x, puck.z - z) > 1.65) return null;
  // Line up level with the puck for a shot on goal; move across it to bank or pass.
  const offset = puck.z - z;
  const direction = team === "Red" ? 1 : -1;
  const dx = direction * Math.max(0.25, end - direction * puck.x);
  const dz = -puck.z + Math.sign(offset) * Math.max(0, Math.abs(offset) - 0.5) * 5;
  return Math.atan2(dx, dz);
}

export function hockeyAction(game: Hockey | null, player: Guest, action: unknown, now: number): Hockey | null {
  const { id } = player;
  if (action === "leave") return leaveHockey(game, id);
  if (!onHockeyIce(player)) return game;
  const team = game && hockeyTeam(game, id);
  if (action === "join" && !team) {
    const current = game ?? { teams: { Red: [], Blue: [] }, score: { Red: 0, Blue: 0 }, shot: null, goal: null };
    const { teams } = current;
    const side = teams.Red.length <= teams.Blue.length ? "Red" : "Blue";
    return { ...current, teams: { ...teams, [side]: [...teams[side], id] } };
  }
  if (!game || !team || action !== "shoot" || game.goal) return game;
  if (game.shot && (now >= goalAt(game.shot) || hockeyCooling(game.shot, id, now))) return game;
  const puck = puckAt(game.shot, now);
  const aim = hockeyAim(player, team, puck);
  if (aim === null) return game;
  // An interception changes the trajectory, not the previous shooter's recovery.
  const cooldowns = { [id]: now + SHOT_COOLDOWN_MS };
  for (const [other, until] of Object.entries(game.shot?.cooldowns ?? {})) {
    if (until > now) cooldowns[other] = until;
  }
  return { ...game, shot: { ...puck, dx: Math.sin(aim), dz: Math.cos(aim), at: now, cooldowns } };
}

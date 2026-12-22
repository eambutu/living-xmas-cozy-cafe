import type { Vec3 } from "./common";

export const SNOWBALL_COOLDOWN_MS = 3000;
export const SNOWBALL_MELT_MS = 45_000;
export const SNOWBALL_WARM_MELT_RATE = 1.5;
export const PILE_REACH = 1.9;

const squarePiles: Vec3[] = [[-1.65, 0, 0.1], [5.7, 0, -0.65]];
const rinkPiles: Vec3[] = [[1.45, 0, 4.45], [-8.5, 0, -3.6]];

export function snowballPiles(room: string): readonly Vec3[] {
  return room === "town-square" ? squarePiles : room === "skating-rink" ? rinkPiles : [];
}

export function hasSnowballs(room: string) {
  return snowballPiles(room).length > 0;
}

export function snowballMeltRate(room: string): number {
  return hasSnowballs(room) ? 1 : SNOWBALL_WARM_MELT_RATE;
}

export function snowballMeltsAt(remainingMs: unknown, room: string, now: number): number | undefined {
  if (typeof remainingMs !== "number" || !Number.isFinite(remainingMs)) return undefined;
  const remaining = Math.min(SNOWBALL_MELT_MS, Math.max(0, remainingMs));
  if (remaining <= 0) return undefined;
  return now + Math.round(remaining / snowballMeltRate(room));
}

export function snowballRemainingMs(meltsAt: number, room: string, now: number): number {
  const remaining = Math.max(0, meltsAt - now);
  return Math.min(SNOWBALL_MELT_MS, remaining * snowballMeltRate(room));
}

export function snowballLife(meltsAt: number, room: string, now: number): number {
  return snowballRemainingMs(meltsAt, room, now) / SNOWBALL_MELT_MS;
}

export function inSnowballRange(from: Vec3, to: Vec3) {
  return Math.hypot(from[0] - to[0], from[2] - to[2]) <= 10;
}

export type SnowballClientMessage =
  | { type: "pickup_snowball" }
  | { type: "aim_snowball" }
  | { type: "drop_snowball" }
  | { type: "throw_snowball"; targetId: string };

export interface Snowball {
  type: "snowball";
  senderId: string;
  targetId: string;
  from: Vec3;
  at: number;
}

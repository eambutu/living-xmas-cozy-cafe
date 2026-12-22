import type { Vec3 } from "./common";

export const SNOWBALL_COOLDOWN_MS = 3000;

export function hasSnowballs(room: string) {
  return room === "town-square" || room === "skating-rink";
}

export function inSnowballRange(from: Vec3, to: Vec3) {
  return Math.hypot(from[0] - to[0], from[2] - to[2]) <= 10;
}

export type SnowballThrow = { type: "throw_snowball"; targetId: string };

export interface Snowball {
  type: "snowball";
  senderId: string;
  targetId: string;
  from: Vec3;
  at: number;
}

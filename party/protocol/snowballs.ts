import type { Vec3 } from "./common";

export const SNOWBALL_COOLDOWN_MS = 3000;
export const PILE_REACH = 1.9;

const squarePiles: Vec3[] = [[-1.65, 0, 0.1], [5.7, 0, -0.65]];
const rinkPiles: Vec3[] = [[1.45, 0, 4.45], [-8.5, 0, -3.6]];

export function snowballPiles(room: string): readonly Vec3[] {
  return room === "town-square" ? squarePiles : room === "skating-rink" ? rinkPiles : [];
}

export function hasSnowballs(room: string) {
  return snowballPiles(room).length > 0;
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

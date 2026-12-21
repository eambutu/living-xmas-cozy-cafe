import type { PlayerState } from "./types";

// Painted sidelines, not the larger walkable sand or spectator seats.
export const BEACH_COURT = Object.freeze({ minX: -4.6, maxX: 6.6, minZ: -3.2, maxZ: 3.2 });
export const BEACH_HOP_MS = 800;

export function onBeachCourt({ position: [x, , z], seatId }: Pick<PlayerState, "position" | "seatId">) {
  return !seatId && x >= BEACH_COURT.minX && x <= BEACH_COURT.maxX &&
    z >= BEACH_COURT.minZ && z <= BEACH_COURT.maxZ;
}

export function beachHopHeight(ageMs: number) {
  const t = ageMs / BEACH_HOP_MS;
  return t > 0 && t < 1 ? 4 * t * (1 - t) : 0;
}

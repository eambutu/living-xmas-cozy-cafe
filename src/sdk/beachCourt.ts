import type { PlayerState } from "./types";

export const BOARDWALK_STEP = Object.freeze({ x: -7.38, width: 0.28 });

// Within the beach's walkable bounds, all ground east of the step is sand.
export function onBeachSand({ position: [x], seatId }: Pick<PlayerState, "position" | "seatId">) {
  return !seatId && x > BOARDWALK_STEP.x + BOARDWALK_STEP.width / 2;
}

// Painted sidelines, not the larger walkable sand or spectator seats.
export const BEACH_COURT = Object.freeze({ minX: -4.6, maxX: 6.6, minZ: -3.2, maxZ: 3.2 });
export const BEACH_SERVICE_DEPTH = 1.6;
export const BEACH_HOP_MS = 800;
export const BEACH_HIT_COOLDOWN_MS = 500;

// A peer's clock estimate may lead ours. Start on receipt rather than
// scheduling a future move; reject timestamps beyond the rally window.
export function beachMoveStart(start: unknown, now: number) {
  if (typeof start !== "number" || !Number.isFinite(start) || start < 0 || start > now + 5000) return null;
  return Math.min(start, now);
}

export function onBeachCourt({ position: [x, , z], seatId }: Pick<PlayerState, "position" | "seatId">) {
  return !seatId && x >= BEACH_COURT.minX && x <= BEACH_COURT.maxX &&
    z >= BEACH_COURT.minZ && z <= BEACH_COURT.maxZ;
}

export function inBeachServiceZone({ position: [x, , z], seatId }: Pick<PlayerState, "position" | "seatId">) {
  return !seatId && z >= BEACH_COURT.minZ && z <= BEACH_COURT.maxZ && (
    (x >= BEACH_COURT.minX - BEACH_SERVICE_DEPTH && x < BEACH_COURT.minX) ||
    (x > BEACH_COURT.maxX && x <= BEACH_COURT.maxX + BEACH_SERVICE_DEPTH)
  );
}

export function beachHopHeight(ageMs: number) {
  const t = ageMs / BEACH_HOP_MS;
  return t > 0 && t < 1 ? 4 * t * (1 - t) : 0;
}

import type { Vec3 } from "./protocol";

// LocalPlayerController walks at 4.6 m/s. Allow some jitter, plus one
// short step such as moving behind the bar counter.
const MAX_SPEED = 4.6 * 1.5;
export const MAX_STRIDE = 6;

export interface Stride {
  budget: number;
  at: number;
}

export function newStride(now: number): Stride {
  return { budget: MAX_STRIDE, at: now };
}

// Advance toward the reported position no faster than a guest can walk.
// Returns how long until the rest of the distance is allowed.
export function stride(from: Vec3, to: Vec3, state: Stride, now: number): { position: Vec3; waitMs: number } {
  state.budget = Math.min(MAX_STRIDE, state.budget + Math.max(0, now - state.at) / 1000 * MAX_SPEED);
  state.at = now;
  const dx = to[0] - from[0];
  const dz = to[2] - from[2];
  const distance = Math.hypot(dx, dz);
  if (distance <= state.budget) {
    state.budget -= distance;
    return { position: to, waitMs: 0 };
  }
  const t = state.budget / distance;
  state.budget = 0;
  return {
    position: [from[0] + dx * t, to[1], from[2] + dz * t],
    waitMs: Math.ceil((distance - distance * t) / MAX_SPEED * 1000),
  };
}

import { MathUtils, type Vector2 } from "three";
import type { Gait, PlayerState, Vec3 } from "@/sdk/types";
import { MAX_STEP, MOVE_SPEED, SPRINT_SPEED, walk, type Floor } from "./floor";

export function canSkateTrick(player: PlayerState, floor: Floor) {
  return floor.room.slug === "skating-rink" && !player.seatId && isSkating(player.gait, player.position, floor);
}

export function isSkating(gait: Gait | undefined, position: Vec3 | { x: number; z: number }, floor: Floor) {
  if (gait !== "skate") return false;
  const x = "x" in position ? position.x : position[0];
  const z = "z" in position ? position.z : position[2];
  return !!floor.room.surfaces?.some(({ kind, area }) => {
    if (kind !== "ice") return false;
    const dx = x - area.x;
    const dz = z - area.z;
    if ("radius" in area) return dx * dx + dz * dz <= area.radius * area.radius;
    const cos = Math.cos(area.rotationY ?? 0);
    const sin = Math.sin(area.rotationY ?? 0);
    return Math.abs(cos * dx - sin * dz) <= area.width / 2 &&
      Math.abs(sin * dx + cos * dz) <= area.depth / 2;
  });
}

/** Integrate a single keyboard or stick deflection, retaining velocity between frames. */
export function advanceStride(
  position: Vec3, velocity: Vector2, { x, z }: { x: number; z: number },
  seconds: number, gait: Gait | undefined, floor: Floor, sprinting = false,
) {
  const speed = (sprinting ? SPRINT_SPEED : MOVE_SPEED) / Math.max(1, Math.hypot(x, z));
  const moving = x !== 0 || z !== 0;
  const steps = Math.max(1, Math.ceil(seconds / MAX_STEP));
  const step = seconds / steps;
  for (let i = 0; i < steps; i++) {
    const skating = isSkating(gait, position, floor);
    const response = skating ? (moving ? 3.5 : 1.8) : (moving ? 18 : 32);
    velocity.x = MathUtils.damp(velocity.x, x * speed, response, step);
    velocity.y = MathUtils.damp(velocity.y, z * speed, response, step);
    if (!moving && velocity.lengthSq() < 0.001) {
      velocity.set(0, 0);
      break;
    }
    const next = walk(position, velocity.x * step, velocity.y * step, floor);
    if (skating && step > 0) {
      // A board removes momentum into it but leaves the slide along its edge.
      velocity.set((next[0] - position[0]) / step, (next[2] - position[2]) / step);
    }
    position = next;
  }
  return position;
}

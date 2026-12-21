import type { Vec3 } from "./protocol";

export const waterCooler = {
  position: [7.07, 0, -5.73] as Vec3,
  interactionRadius: 1.65,
};

export function atCooler([x, y, z]: Vec3) {
  const { position, interactionRadius } = waterCooler;
  return Math.hypot(x - position[0], y - position[1], z - position[2]) <= interactionRadius;
}

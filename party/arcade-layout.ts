import type { Vec3 } from "./protocol";

export const snackTable = { x: -3.1, z: 2.25, width: 0.96, depth: 1.62, rotationY: -0.1 };

// Leave the pastry plate between the two café saucers.
function saucer(end: number): Vec3 {
  const { x, z, rotationY } = snackTable;
  return [
    x + end * (0.12 * Math.cos(rotationY) + 0.55 * Math.sin(rotationY)),
    0.6,
    z + end * (0.55 * Math.cos(rotationY) - 0.12 * Math.sin(rotationY)),
  ];
}

export const arcadeServingSpots: Record<string, Vec3> = {
  "arcade-back": saucer(-1),
  "arcade-front": saucer(1),
};

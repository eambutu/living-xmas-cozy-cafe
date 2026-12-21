import type { Vec3, useCafeCat } from "@sdk";

export const cushion: Vec3 = [-8.3, 0, 7.05];
const home: Vec3 = [cushion[0], 0.175, cushion[2]];
const rug: Vec3 = [-8.45, 0, 8.25];
const takeoff: Vec3 = [-9.49, 0, 7.85];
// The sofa arm is clear of both the reading seats and the shared dishes.
const armrest: Vec3 = [-9.795, 1.1, 6.68];
type Route = NonNullable<ReturnType<typeof useCafeCat>["route"]>;

function rest(point: Vec3, yaw: number) {
  return { point, yaw, moving: false, jumping: false };
}

function move(a: Vec3, b: Vec3, fraction: number, arc = 0) {
  const dx = b[0] - a[0];
  const dz = b[2] - a[2];
  const point: Vec3 = [
    a[0] + dx * fraction,
    a[1] + (b[1] - a[1]) * fraction + 4 * arc * fraction * (1 - fraction),
    a[2] + dz * fraction,
  ];
  return { point, yaw: Math.atan2(dx, dz) - Math.PI / 2, moving: true, jumping: arc > 0 };
}

// Sample by distance, not elapsed frames. New arrivals join the same stride.
function walk({ steps, aisle, length }: Route, fraction: number, returning: boolean) {
  const distance = length * (returning ? 1 - fraction : fraction);
  let from = aisle;
  let previous = 0;
  for (const step of steps) {
    if (distance <= step.distance) {
      const t = (distance - previous) / (step.distance - previous);
      return returning ? move(step.point, from, 1 - t) : move(from, step.point, t);
    }
    from = step.point;
    previous = step.distance;
  }
  return rest(from, 0);
}

/** One 45-second outing, with a common first leg while the room chooses a lap. */
export function outing(t: number, route: Route, lap: boolean) {
  const { aisle, seat } = route;
  if (t < 0.8) return move(home, rug, t / 0.8, 0.24);
  if (t < 2.3) return move(rug, takeoff, (t - 0.8) / 1.5);
  if (t < 3.2) return move(takeoff, armrest, (t - 2.3) / 0.9, 0.58);
  if (t < 8) return rest(armrest, -0.3);
  if (t < 8.9) return move(armrest, takeoff, (t - 8) / 0.9, 0.58);
  if (t < 10.4) return move(takeoff, rug, (t - 8.9) / 1.5);
  if (t < 12) return move(rug, aisle, (t - 10.4) / 1.6);
  // Spend longer on nearby laps rather than sliding there in slow motion.
  const duration = Math.min(12, route.length / 0.9);
  if (t < 12 + duration) return walk(route, (t - 12) / duration, false);
  const approach = route.steps.at(-1)?.point ?? aisle;
  const forward = lap ? 0.39 : 0;
  const perch: Vec3 = [
    seat.x + Math.sin(seat.rotationY) * forward,
    seat.height + (lap ? 0.32 : 0),
    seat.z + Math.cos(seat.rotationY) * forward,
  ];
  if (t < 13 + duration) return move(approach, perch, t - 12 - duration, 0.68);
  if (t < 43 - duration) return rest(perch, seat.rotationY - 0.25);
  if (t < 44 - duration) return move(perch, approach, t - 43 + duration, 0.68);
  if (t < 44) return walk(route, 1 - (44 - t) / duration, true);
  return move(aisle, home, t - 44, 0.25);
}

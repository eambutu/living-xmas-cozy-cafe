import type { Footprint, InteractableDefinition, RoomDefinition, Seat, Vec3 } from "@/sdk/types";

// The sweater and paws are wider than the bear's feet.
const PLAYER_RADIUS = 0.45;
const EPSILON = 1e-7;
export const SEAT_REACH = 1.35;

function collider(shape: Footprint) {
  // A circle is a point expanded by its radius. For a box, use its closest
  // point in local space, so walking around a corner follows a rounded arc.
  const box = "width" in shape;
  const angle = box ? shape.rotationY ?? 0 : 0;
  return {
    x: shape.x,
    z: shape.z,
    cos: Math.cos(angle),
    sin: Math.sin(angle),
    halfWidth: box ? shape.width / 2 : 0,
    halfDepth: box ? shape.depth / 2 : 0,
    radius: PLAYER_RADIUS + (box ? 0 : shape.radius),
  };
}

export function buildFloor(room: RoomDefinition, items: InteractableDefinition[]) {
  const obstacles = (room.obstacles ?? []).map(collider);
  const seats: Seat[] = [...(room.seats ?? [])];
  for (const item of items) {
    const [x, y, z] = item.position;
    const shapes = item.obstacles ?? room.interactableObstacles?.[item.slug] ?? [];
    for (const shape of shapes) {
      obstacles.push(collider({ ...shape, x: x + shape.x, z: z + shape.z }));
    }
    for (const seat of item.seats ?? []) {
      seats.push({
        ...seat,
        id: item.slug + "." + seat.id,
        x: x + seat.x,
        z: z + seat.z,
        height: y + seat.height,
      });
    }
  }
  return { bounds: room.bounds, obstacles, seats };
}

export type Floor = ReturnType<typeof buildFloor>;

export function findSeat(
  [x, , z]: Vec3,
  floor: Floor,
  occupied?: ReadonlySet<string | null | undefined>,
): Seat | null {
  let best: Seat | null = null;
  let distance = SEAT_REACH;
  for (const seat of floor.seats) {
    if (occupied?.has(seat.id)) continue;
    const d = Math.hypot(x - seat.x, z - seat.z);
    if (d <= distance) {
      best = seat;
      distance = d;
    }
  }
  return best;
}

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

// Project out only the normal component of a blocked step. On a straight
// edge this preserves the entire free axis, including for rotated furniture.
function overlaps(position: Vec3, floor: Floor, slide: boolean) {
  let blocked = false;
  for (const shape of floor.obstacles) {
    const { x, z, cos, sin, halfWidth, halfDepth, radius } = shape;
    const dx = position[0] - x;
    const dz = position[2] - z;
    const u = cos * dx - sin * dz;
    const v = sin * dx + cos * dz;
    const du = u - clamp(u, -halfWidth, halfWidth);
    const dv = v - clamp(v, -halfDepth, halfDepth);
    const distanceSq = du * du + dv * dv;
    if (distanceSq >= radius * radius - EPSILON) continue;
    if (!slide || distanceSq === 0) return true;
    const push = radius / Math.sqrt(distanceSq) - 1;
    position[0] += (cos * du + sin * dv) * push;
    position[2] += (cos * dv - sin * du) * push;
    blocked = true;
  }
  return blocked;
}

export function canStand(position: Vec3, floor: Floor) {
  const [x, , z] = position;
  const { minX, maxX, minZ, maxZ } = floor.bounds;
  return x >= minX && x <= maxX && z >= minZ && z <= maxZ && !overlaps(position, floor, false);
}

/** A previous deployment may have moved furniture onto a saved position. */
export function restorePosition([x, y, z]: Vec3, floor: Floor, spawn: Vec3): Vec3 {
  const { minX, maxX, minZ, maxZ } = floor.bounds;
  const target: Vec3 = [clamp(x, minX, maxX), y, clamp(z, minZ, maxZ)];
  return canStand(target, floor) ? target : spawn;
}

export function walk(position: Vec3, dx: number, dz: number, floor: Floor): Vec3 {
  const next: Vec3 = [...position];
  const { minX, maxX, minZ, maxZ } = floor.bounds;
  // Short steps cannot tunnel through thin rails, even on slow frames.
  const steps = Math.ceil(Math.hypot(dx, dz) / (PLAYER_RADIUS / 3));
  for (let i = 0; i < steps; i++) {
    const x = next[0];
    const z = next[2];
    next[0] = clamp(x + dx / steps, minX, maxX);
    next[2] = clamp(z + dz / steps, minZ, maxZ);
    if (!overlaps(next, floor, true)) continue;
    // A corner can push us back against a second obstacle or the room edge.
    next[0] = clamp(next[0], minX, maxX);
    next[2] = clamp(next[2], minZ, maxZ);
    overlaps(next, floor, true);
    if (!canStand(next, floor)) {
      next[0] = x;
      next[2] = z;
      break;
    }
  }
  return next;
}

// Two clear waypoints can still straddle a rounded corner. Project both
// endpoints onto the outward normal at the midpoint's closest obstacle
// point. The whole segment must stay on the clear side of that tangent.
function clearSegment(start: Vec3, end: Vec3, floor: Floor) {
  const hx = (end[0] - start[0]) / 2;
  const hz = (end[2] - start[2]) / 2;
  const halfLength = Math.hypot(hx, hz);
  for (const { x, z, cos, sin, halfWidth, halfDepth, radius } of floor.obstacles) {
    const dx = start[0] + hx - x;
    const dz = start[2] + hz - z;
    const u = cos * dx - sin * dz;
    const v = sin * dx + cos * dz;
    const du = u - clamp(u, -halfWidth, halfWidth);
    const dv = v - clamp(v, -halfDepth, halfDepth);
    const distanceSq = du * du + dv * dv;
    if (distanceSq >= (radius + halfLength) ** 2) continue;
    if (distanceSq < radius * radius - EPSILON) return false;
    const projection = du * (cos * hx - sin * hz) + dv * (sin * hx + cos * hz);
    if (distanceSq - Math.abs(projection) < radius * Math.sqrt(distanceSq) - EPSILON) return false;
  }
  return true;
}

// Plan only on click. Search for a clear approach to the cushion, never a
// path through its collider. Keep the route in reverse order for pop().
export function seatRoute(start: Vec3, seat: Seat, floor: Floor) {
  type Step = { point: Vec3; previous?: Step };
  const queue: Step[] = [{ point: start }];
  const seen = new Set(["0,0"]);
  const spacing = 0.18;
  const directions = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
  for (const step of queue) {
    const [x, y, z] = step.point;
    if (Math.hypot(x - seat.x, z - seat.z) <= SEAT_REACH) {
      const route: Vec3[] = [];
      for (let node = step; node.previous; node = node.previous) route.push(node.point);
      return route;
    }
    // Bound the work even in a very large community room.
    if (seen.size > 16000) break;
    for (const [dx, dz] of directions) {
      const point: Vec3 = [x + dx * spacing, y, z + dz * spacing];
      const cell = Math.round((point[0] - start[0]) / spacing) + "," + Math.round((point[2] - start[2]) / spacing);
      if (seen.has(cell)) continue;
      if (!clearSegment(step.point, point, floor)) continue;
      seen.add(cell);
      if (canStand(point, floor)) queue.push({ point, previous: step });
    }
  }
  return null;
}

// Consume as many short grid segments as one frame allows. Only a partial
// segment needs a new position, using the same collision slide as WASD.
export function followRoute(start: Vec3, route: Vec3[], remaining: number, floor: Floor) {
  let next = start;
  while (remaining > 0 && route.length) {
    const point = route[route.length - 1];
    const x = point[0] - next[0];
    const z = point[2] - next[2];
    const distance = Math.hypot(x, z);
    const destination = distance > remaining
      ? walk(next, x * remaining / distance, z * remaining / distance, floor)
      : point;
    if (next !== start && !clearSegment(start, destination, floor)) return next;
    if (distance > remaining) return destination;
    next = point;
    remaining -= distance;
    route.pop();
  }
  return next;
}

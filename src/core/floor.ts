import { snowballPiles } from "../../party/protocol/snowballs";
import type { Footprint, InteractableDefinition, PortalDefinition, RoomDefinition, Seat, Vec3 } from "@/sdk/types";

// The sweater and paws are wider than the bear's feet.
const PLAYER_RADIUS = 0.45;
const EPSILON = 1e-7;
export const MOVE_SPEED = 4.6;
export const SPRINT_MULTIPLIER = 1.6;
export const SPRINT_SPEED = MOVE_SPEED * SPRINT_MULTIPLIER;
export const MAX_STEP = 0.075;
export const MAX_FRAME = 0.5;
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

export function toWorld([x, y, z]: Vec3, local: Vec3): Vec3 {
  return [x + local[0], y + local[1], z + local[2]];
}

export function interactablesFor(all: InteractableDefinition[], room: RoomDefinition, disabled: Set<string>) {
  return all.filter(
    (item) => item.roomSlug === room.slug && !disabled.has(item.slug),
  );
}

export function buildFloor(room: RoomDefinition, items: InteractableDefinition[]) {
  const obstacles = (room.colliders ?? room.obstacles ?? []).map(collider);
  for (const [x, , z] of snowballPiles(room.slug)) obstacles.push(collider({ x, z, radius: 0.46 }));
  const fallbacks = Object.entries(room.interactableFallbacks ?? {})
    .filter(([slug]) => !items.some(item => item.slug === slug));
  for (const [, fallback] of fallbacks) obstacles.push(collider(fallback.collider));
  const seats: Seat[] = [...(room.seats ?? [])];
  for (const item of items) {
    const [x, y, z] = item.position;
    const shapes = item.colliders ?? item.obstacles ?? room.interactableObstacles?.[item.slug] ?? [];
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
        lookTarget: seat.lookTarget && toWorld(item.position, seat.lookTarget),
      });
    }
  }
  return { room, bounds: room.bounds, obstacles, seats, fallbacks };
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

function inwardAngle(portal: PortalDefinition, { bounds }: Floor) {
  const [x, , z] = portal.position;
  const { minX, minZ, maxX, maxZ } = bounds;
  // Local +Z is the front of the door. Infer the nearest wall for rooms
  // that omit the rotation, or that place the door facing outside.
  const angle = portal.rotationY;
  if (angle !== undefined && (minX + maxX - 2 * x) * Math.sin(angle) +
    (minZ + maxZ - 2 * z) * Math.cos(angle) > EPSILON) return angle;
  const nearest = Math.min(x - minX, maxX - x, z - minZ, maxZ - z);
  if (nearest === x - minX) return Math.PI / 2;
  if (nearest === maxX - x) return -Math.PI / 2;
  return nearest === z - minZ ? 0 : Math.PI;
}

// Doors sit beyond the walkable wall. Test intent at the reachable sill,
// not at the model or anywhere in the much wider prompt radius.
export function walkingThroughDoor(
  start: Vec3, position: Vec3, portal: PortalDefinition, floor: Floor, intent: { x: number; z: number } | "floor-tap",
) {
  const { minX, maxX, minZ, maxZ } = floor.bounds;
  const x = position[0] - clamp(portal.position[0], minX, maxX);
  const z = position[2] - clamp(portal.position[2], minZ, maxZ);
  const angle = inwardAngle(portal, floor);
  const sin = Math.sin(angle);
  const cos = Math.cos(angle);
  if (Math.abs(x * cos - z * sin) > 0.72 || Math.abs(x * sin + z * cos) > 0.2) return false;
  // A tap selects the sill itself, not the route planner's last grid step.
  if (intent === "floor-tap") return true;
  const forward = -(intent.x * sin + intent.z * cos);
  if (forward <= 0.5 * Math.hypot(intent.x, intent.z)) return false;
  // At the wall, walk() clips the outward step, leaving only stick drift.
  // Accept near-straight steering, but not a diagonal slide along the wall.
  if (Math.abs(intent.x * cos - intent.z * sin) <= forward * 0.25) return true;
  const dx = position[0] - start[0];
  const dz = position[2] - start[2];
  return -(dx * sin + dz * cos) > 0.5 * Math.hypot(dx, dz);
}

export function doorwayArrival(room: RoomDefinition, from: string, floor: Floor) {
  const { minX, maxX, minZ, maxZ } = floor.bounds;
  for (const portal of room.portals ?? []) {
    if (portal.targetRoomSlug !== from) continue;
    const rotationY = inwardAngle(portal, floor);
    const dx = Math.sin(rotationY);
    const dz = Math.cos(rotationY);
    const [x, , z] = portal.position;
    // Try the mat first, then look around a plant or other furnishing.
    for (const depth of [0.9, 1.35, 1.8, 2.25]) {
      for (const side of [0, -0.45, 0.45, -0.9, 0.9]) {
        const position: Vec3 = [
          clamp(x + dx * depth + dz * side, minX, maxX),
          room.spawnPosition[1],
          clamp(z + dz * depth - dx * side, minZ, maxZ),
        ];
        if (canStand(position, floor)) return { position, rotationY };
      }
    }
  }
  return null;
}

function clampPosition([x, y, z]: Vec3, floor: Floor): Vec3 {
  const { minX, maxX, minZ, maxZ } = floor.bounds;
  return [clamp(x, minX, maxX), y, clamp(z, minZ, maxZ)];
}

export function atThreshold(position: Vec3, threshold: Vec3) {
  return Math.hypot(position[0] - threshold[0], position[2] - threshold[2]) <= PLAYER_RADIUS;
}

// A doorway can be in prompt range across a solid counter. Check the
// approach before playing the door sound, including with reduced motion.
export function doorwayApproach(start: Vec3, portal: PortalDefinition, floor: Floor) {
  const threshold = clampPosition(portal.position, floor);
  const dx = threshold[0] - start[0];
  const dz = threshold[2] - start[2];
  // A slide around a corner depends on how the stride is split across
  // frames. Only offer the timed walk when the entire straight path fits.
  const steps = Math.ceil(Math.hypot(dx, dz) / (PLAYER_RADIUS / 2));
  let previous = start;
  for (let i = 1; i <= steps; i++) {
    const next: Vec3 = i === steps ? threshold : [start[0] + dx * i / steps, start[1], start[2] + dz * i / steps];
    if (!canStand(next, floor) || !clearSegment(previous, next, floor)) return null;
    previous = next;
  }
  const rotationY = Math.atan2(portal.position[0] - start[0], portal.position[2] - start[2]);
  return { dx, dz, rotationY, threshold };
}

/** A previous deployment may have moved furniture onto a saved position. */
export function restorePosition(position: Vec3, floor: Floor, spawn: Vec3): Vec3 {
  const target = clampPosition(position, floor);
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

// Both endpoints are clear and a frame travels less than PLAYER_RADIUS.
// Such a short segment cannot cross the box itself. Its closest approach
// is at an endpoint or the projection of a rounded corner onto the segment.
// A circle is the same test with one corner at the center.
function clearSegment(start: Vec3, end: Vec3, floor: Floor) {
  const dx = end[0] - start[0];
  const dz = end[2] - start[2];
  const lengthSq = dx * dx + dz * dz;
  if (lengthSq === 0) return true;
  const length = Math.sqrt(lengthSq);
  for (const { x, z, cos, sin, halfWidth, halfDepth, radius } of floor.obstacles) {
    const u = cos * (start[0] - x) - sin * (start[2] - z);
    const v = sin * (start[0] - x) + cos * (start[2] - z);
    if (Math.abs(u) > halfWidth + radius + length || Math.abs(v) > halfDepth + radius + length) continue;
    const du = cos * dx - sin * dz;
    const dv = sin * dx + cos * dz;
    const corners = halfWidth || halfDepth ? 4 : 1;
    for (let i = 0; i < corners; i++) {
      const a = u + (i & 1 ? halfWidth : -halfWidth);
      const b = v + (i & 2 ? halfDepth : -halfDepth);
      const t = clamp(-(a * du + b * dv) / lengthSq, 0, 1);
      if ((a + t * du) ** 2 + (b + t * dv) ** 2 < radius * radius - EPSILON) return false;
    }
  }
  return true;
}

export function seatRoute(start: Vec3, seat: Seat, floor: Floor) {
  return planRoute(start, floor, ([x, , z]) => Math.hypot(x - seat.x, z - seat.z) <= SEAT_REACH);
}

export function nearbySeats(
  [x, , z]: Vec3,
  floor: Floor,
  occupied?: ReadonlySet<string | null | undefined>,
  maxDistance = 3.2,
): Seat[] {
  return floor.seats
    .filter((seat) => !occupied?.has(seat.id) && Math.hypot(x - seat.x, z - seat.z) <= maxDistance)
    .sort((a, b) => Math.hypot(x - a.x, z - a.z) - Math.hypot(x - b.x, z - b.z));
}

export function portalRoute(start: Vec3, portal: PortalDefinition, floor: Floor) {
  const threshold = clampPosition(portal.position, floor);
  return planRoute(start, floor, (point) =>
    Math.hypot(point[0] - threshold[0], point[2] - threshold[2]) <= 1.8 && !!doorwayApproach(point, portal, floor),
  );
}

// Stop at conversational distance on the nearest reachable side, including
// when the guest is seated inside a furniture footprint.
export function guestRoute(start: Vec3, target: Vec3, others: Vec3[], floor: Floor) {
  return planRoute(start, floor, ([x, , z]) => {
    const distance = Math.hypot(x - target[0], z - target[2]);
    return distance >= 1 && distance <= 1.45 &&
      others.every(([px, , pz]) => Math.hypot(x - px, z - pz) >= 2 * PLAYER_RADIUS);
  });
}

// A station needs an exact standing spot. Join it from a nearby grid cell
// with the same short, collision-checked segment used between cells.
export function stationRoute(start: Vec3, spot: Vec3, floor: Floor) {
  if (!canStand(spot, floor)) return null;
  const route = planRoute(start, floor, (point) =>
    Math.hypot(point[0] - spot[0], point[2] - spot[2]) <= 0.3 && clearSegment(point, spot, floor),
  );
  if (route && (start[0] !== spot[0] || start[2] !== spot[2])) route.unshift(spot);
  return route;
}

export function floorRoute(start: Vec3, spot: Vec3, floor: Floor) {
  if (Math.hypot(spot[0] - start[0], spot[2] - start[2]) < 0.15) return null;
  return stationRoute(start, spot, floor);
}

// Plan only on click. Keep the route in reverse order for pop().
function planRoute(start: Vec3, floor: Floor, reached: (point: Vec3) => boolean) {
  type Step = { point: Vec3; previous?: Step };
  const queue: Step[] = [{ point: start }];
  const seen = new Set(["0,0"]);
  const spacing = 0.18;
  const directions = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
  for (const step of queue) {
    const [x, y, z] = step.point;
    if (reached(step.point)) {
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
      if (!canStand(point, floor)) {
        seen.add(cell);
        continue;
      }
      if (!clearSegment(step.point, point, floor)) continue;
      seen.add(cell);
      queue.push({ point, previous: step });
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

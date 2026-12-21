import type { PlayerState } from "@sdk";

export const NET_X = 1;
export const BUMP_REACH = 3.2;
const DIVE_REACH = 4.35;
const DIVE_COOLDOWN_MS = 3000;

type Guest = Pick<PlayerState, "position" | "seatId">;

export function onCourt({ position: [x, , z], seatId }: Guest) {
  return !seatId && Math.abs(x - NET_X) <= 5.6 && Math.abs(z) <= 3.2;
}

export function soloOpponent(
  self: PlayerState,
  players: Record<string, PlayerState>,
) {
  if (!onCourt(self) || Object.values(players).some(p => p.id !== self.id && onCourt(p))) return null;
  return self.position[0] < NET_X ? "east" : "west";
}

// Leave space for both damped bounces inside the painted lines.
function target(onWest: boolean, depth: number, z: number): [number, number] {
  const boundedDepth = Math.max(1.5, Math.min(4.45, depth));
  return [NET_X + (onWest ? boundedDepth : -boundedDepth), Math.max(-2.35, Math.min(2.35, z))];
}

export function returnTarget(onWest: boolean, [x, , z]: PlayerState["position"]) {
  return target(onWest, Math.abs(x - NET_X), z);
}

// Both WASD and the walk stick set heading with atan2(x, z). The final
// movement update has seatId=null; don't aim with stale facing at rest.
export function aimTarget(
  onWest: boolean,
  player: Pick<PlayerState, "rotationY" | "seatId" | "walking">,
): [number, number] {
  const moving = player.walking && player.seatId === undefined;
  const x = moving ? Math.sin(player.rotationY) : 0;
  const z = moving ? Math.cos(player.rotationY) : 0;
  const scale = Math.max(Math.abs(x), Math.abs(z)) || 1;
  return target(onWest, 3 + (onWest ? 1.5 : -1.5) * x / scale, 2.35 * z / scale);
}

export function canDive(
  distance: number,
  height: number,
  descending: boolean,
  sinceDiveMs: number,
) {
  return distance > BUMP_REACH && distance <= DIVE_REACH &&
    height <= 1.35 && descending && sinceDiveMs >= DIVE_COOLDOWN_MS;
}

// At fraction f of the flight, height above the line joining the endpoints
// is g*T²*f*(1-f)/2. Short shots from the baseline need extra hang time.
export function bumpDuration(
  startX: number, startY: number, targetX: number, minimum: number,
  radius: number, gravity: number,
) {
  const f = (NET_X - startX) / (targetX - startX);
  if (f <= 0 || f >= 1) return minimum;
  const lift = 2.25 + radius - (startY * (1 - f) + radius * f);
  return Math.max(minimum, Math.sqrt(2 * Math.max(0, lift) / (gravity * f * (1 - f))));
}

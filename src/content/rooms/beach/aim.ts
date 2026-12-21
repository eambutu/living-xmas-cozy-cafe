import type { PlayerState } from "@sdk";

export const NET_X = 1;
export const BUMP_REACH = 3.2;
const DIVE_REACH = 4.35;
const DIVE_COOLDOWN_MS = 3000;
export const BLOCK_NET_REACH = 1.45;
export const BLOCK_BALL_X_WINDOW = 1.15;
export const BLOCK_BALL_Z_REACH = 1.55;
export const BLOCK_MIN_HEIGHT = 1.65;

type Guest = Pick<PlayerState, "position" | "seatId">;

export function onCourt({ position: [x, , z], seatId }: Guest) {
  return !seatId && Math.abs(x - NET_X) <= 5.6 && Math.abs(z) <= 3.2;
}

export function soloOpponent(
  self: PlayerState,
  players: Record<string, PlayerState>,
  anchorX: number,
  anchorZ: number,
) {
  if (!onCourt(self)) return null;
  for (const p of Object.values(players)) {
    if (p.id === self.id || p.seatId) continue;
    // The ball's interaction prompt also reaches guests outside the lines.
    if (onCourt(p) || Math.hypot(p.position[0] - anchorX, p.position[2] - anchorZ) <= BUMP_REACH) return null;
  }
  return self.position[0] < NET_X ? "east" : "west";
}

function aimDirection(
  player: Pick<PlayerState, "rotationY" | "seatId" | "walking">,
  keys?: ReadonlySet<string>,
): [number, number] {
  const moving = player.walking && player.seatId === undefined;
  const held = (key: string, arrow: string) => keys?.has(key) || keys?.has(arrow) ? 1 : 0;
  const dx = held("d", "arrowright") - held("a", "arrowleft");
  const dz = held("s", "arrowdown") - held("w", "arrowup");
  const x = dx || dz ? dx : moving ? Math.sin(player.rotationY) : 0;
  const z = dx || dz ? dz : moving ? Math.cos(player.rotationY) : 0;
  const scale = Math.max(Math.abs(x), Math.abs(z)) || 1;
  return [x / scale, z / scale];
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
  matchServe = false,
  keys?: ReadonlySet<string>,
): [number, number] {
  const [nx, nz] = aimDirection(player, keys);
  // A scored serve starts 4.2m back and has a fixed 1.55s server arc.
  const depth = 3 + (onWest ? 1.5 : -1.5) * nx;
  return target(onWest, matchServe ? Math.max(2.4, depth) : depth, 2.35 * nz);
}

// Pop a rally bump high near the net on the hitter's own side (1.2-1.8m off NET_X),
// biased toward a same-side teammate or directional aim so they can Set -> Spike.
export function sameSidePassTarget(
  onWest: boolean,
  player: Pick<PlayerState, "position" | "rotationY" | "seatId" | "walking">,
  teammate?: PlayerState["position"] | null,
  keys?: ReadonlySet<string>,
): [number, number] {
  const [nx, nz] = aimDirection(player, keys);
  const towardNet = onWest ? nx : -nx;
  const depth = Math.max(1.2, Math.min(1.8, 1.5 - 0.3 * towardNet));
  const baseZ = teammate ? teammate[2] : player.position[2];
  const passZ = Math.max(-2.1, Math.min(2.1, baseZ + nz * (teammate ? 0.65 : 1.15)));
  return [NET_X + (onWest ? -depth : depth), passZ];
}

export function canBlockAtNet(
  playerX: number,
  playerZ: number,
  ballX: number,
  ballY: number,
  ballZ: number,
  vx: number,
): boolean {
  if (Math.abs(playerX - NET_X) > BLOCK_NET_REACH) return false;
  const blockerOnWest = playerX < NET_X;
  const incoming = blockerOnWest ? vx < -0.5 : vx > 0.5;
  if (!incoming) return false;
  return (
    Math.abs(ballX - NET_X) <= BLOCK_BALL_X_WINDOW &&
    ballY >= BLOCK_MIN_HEIGHT &&
    Math.abs(ballZ - playerZ) <= BLOCK_BALL_Z_REACH
  );
}

export function blockDeflectTarget(
  blockerOnWest: boolean,
  ballZ: number,
  playerZ: number,
): [number, number] {
  const depth = 2.1;
  const z = Math.max(-2.35, Math.min(2.35, ballZ + (ballZ - playerZ) * 0.45));
  return [NET_X + (blockerOnWest ? depth : -depth), z];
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

const TAPE_HALF_WIDTH = 0.025;
const TAPE_CLEARANCE = 2.25;

export function contactHeight(x: number, y: number, radius: number) {
  const distance = Math.max(0, Math.abs(x - NET_X) - TAPE_HALF_WIDTH - radius);
  return Math.max(0.95, Math.min(2.1, y + 0.6), TAPE_CLEARANCE + radius - distance);
}

// The arc is concave, so clearing both edges of the tape (plus the ball's
// radius) clears the entire span. Contact inside that span is raised above it.
export function bumpDuration(
  startX: number, startY: number, targetX: number, minimum: number,
  radius: number, gravity: number,
) {
  const margin = radius + TAPE_HALF_WIDTH;
  let duration = minimum;
  for (const edge of [NET_X - margin, NET_X + margin]) {
    const f = (edge - startX) / (targetX - startX);
    if (f <= 0 || f >= 1) continue;
    const lift = TAPE_CLEARANCE + radius - (startY * (1 - f) + radius * f);
    duration = Math.max(duration, Math.sqrt(2 * Math.max(0, lift) / (gravity * f * (1 - f))));
  }
  return duration;
}

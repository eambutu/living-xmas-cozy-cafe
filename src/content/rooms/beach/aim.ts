import { BUMP_HIT_REACH, BUMP_REACH, MAX_SIDE_TOUCHES, type BeachMatch, type PlayerState, type VolleyBall } from "@sdk";

export { BUMP_HIT_REACH, BUMP_REACH };
export const NET_X = 1;
export const DIVE_REACH = 2.85;
const DIVE_COOLDOWN_MS = 3000;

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

// Leave space for both damped bounces inside the painted lines.
function target(onWest: boolean, depth: number, z: number): [number, number] {
  const boundedDepth = Math.max(1.5, Math.min(4.45, depth));
  return [NET_X + (onWest ? boundedDepth : -boundedDepth), Math.max(-2.35, Math.min(2.35, z))];
}

export function returnTarget(onWest: boolean, [x, , z]: PlayerState["position"]) {
  return target(onWest, Math.abs(x - NET_X), z);
}

function aimVector(
  player: Pick<PlayerState, "rotationY" | "seatId" | "walking">,
  keys: ReadonlySet<string> | undefined,
  walkYaw: number,
): [number, number] {
  const moving = player.walking && player.seatId === undefined;
  const held = (key: string, arrow: string) => keys?.has(key) || keys?.has(arrow) ? 1 : 0;
  const dx = held("d", "arrowright") - held("a", "arrowleft");
  const dz = held("s", "arrowdown") - held("w", "arrowup");
  // Raw keys are camera-relative in first person; stick travel is already world-relative.
  const sin = Math.sin(walkYaw);
  const cos = Math.cos(walkYaw);
  const x = dx || dz ? dx * cos + dz * sin : moving ? Math.sin(player.rotationY) : 0;
  const z = dx || dz ? dz * cos - dx * sin : moving ? Math.cos(player.rotationY) : 0;
  const scale = Math.max(Math.abs(x), Math.abs(z)) || 1;
  return [x / scale, z / scale];
}

// Both WASD and the walk stick set heading with atan2(x, z). The final
// movement update has seatId=null; don't aim with stale facing at rest.
export function aimTarget(
  onWest: boolean,
  player: Pick<PlayerState, "rotationY" | "seatId" | "walking">,
  matchServe = false,
  keys?: ReadonlySet<string>,
  walkYaw = 0,
): [number, number] {
  const [ax, az] = aimVector(player, keys, walkYaw);
  // A scored serve starts behind the baseline and has a fixed 1.55s server arc.
  const depth = 3 + (onWest ? 1.5 : -1.5) * ax;
  return target(onWest, matchServe ? Math.max(2.4, depth) : depth, 2.35 * az);
}

// Keep a rally bump on the hitter's own side near the net (~1.2–1.8m off NET_X)
// so a teammate can step in with Set (J) -> Spike (K).
export function sameSideBumpTarget(
  onWest: boolean,
  player: Pick<PlayerState, "rotationY" | "seatId" | "walking">,
  teammate?: Pick<PlayerState, "position"> | null,
  keys?: ReadonlySet<string>,
  walkYaw = 0,
): [number, number] {
  const side = onWest ? -1 : 1;
  const [ax, az] = aimVector(player, keys, walkYaw);
  const aimed = ax !== 0 || az !== 0;
  let depth = 1.5;
  let z = 0;
  if (aimed) {
    depth = Math.max(1.2, Math.min(1.8, 1.5 + side * 0.3 * ax));
    z = teammate ? teammate.position[2] * 0.35 + az * 1.65 : az * 2;
  } else if (teammate) {
    depth = Math.max(1.2, Math.min(1.8, Math.abs(teammate.position[0] - NET_X)));
    z = teammate.position[2];
  }
  return [NET_X + side * depth, Math.max(-2.2, Math.min(2.2, z))];
}

export function findTeammate(
  self: Pick<PlayerState, "id" | "position">,
  players: Record<string, PlayerState>,
  match?: BeachMatch | null,
): PlayerState | null {
  const selfWest = self.position[0] < NET_X;
  if (match?.ball) {
    const team = selfWest ? match.teams.west : match.teams.east;
    for (const id of team) {
      if (id === self.id) continue;
      const mate = players[id];
      if (mate && !mate.seatId && onCourt(mate) && (mate.position[0] < NET_X) === selfWest) return mate;
    }
    return null;
  }
  let best: PlayerState | null = null;
  let bestDist = Infinity;
  for (const p of Object.values(players)) {
    if (p.id === self.id || p.seatId || !onCourt(p)) continue;
    if ((p.position[0] < NET_X) !== selfWest) continue;
    const dist = Math.hypot(p.position[0] - self.position[0], p.position[2] - self.position[2]);
    if (dist < bestDist) {
      best = p;
      bestDist = dist;
    }
  }
  return best;
}

export function shouldBumpSameSide({
  ball, settled, now, sendOver = false, bot = false, soloPractice = false, inMatch = false,
}: {
  ball: Pick<VolleyBall, "rally" | "launchedAt" | "sideTouches">;
  settled: boolean;
  now: number;
  sendOver?: boolean;
  bot?: boolean;
  soloPractice?: boolean;
  inMatch?: boolean;
}) {
  if (sendOver || bot || soloPractice) return false;
  if (!ball.rally) return false;
  if (!inMatch && (!ball.launchedAt || settled || now - ball.launchedAt >= 5000)) return false;
  if ((ball.sideTouches ?? 0) >= MAX_SIDE_TOUCHES - 1) return false;
  return true;
}

export function canDive(
  distance: number,
  height: number,
  descending: boolean,
  sinceDiveMs: number,
  minReach = BUMP_HIT_REACH,
) {
  return distance > minReach && distance <= DIVE_REACH &&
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

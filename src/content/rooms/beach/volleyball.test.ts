import { Vector3 } from "three";
import {
  NET_X,
  aimTarget,
  blockDeflectTarget,
  canBlockAtNet,
  sameSidePassTarget,
} from "./aim";
import { INITIAL_BALL, launchBall, sanitizeBallState, type VolleyballState } from "./ball";

// Run with:
// pnpm exec tsc src/content/rooms/beach/volleyball.test.ts --module commonjs --target es2022 --moduleResolution node --skipLibCheck --outDir /tmp/beach-test
// node /tmp/beach-test/content/rooms/beach/volleyball.test.js
function check(ok: boolean, reason: string) {
  if (!ok) throw new Error(reason);
}

// 1. Default rally bumps stay on hitter's own side 1.2-1.8m off NET_X
for (const onWest of [true, false]) {
  const player = {
    position: [onWest ? -2.2 : 4.2, 0, 0.4] as [number, number, number],
    rotationY: 0,
    walking: false,
  };
  const [px, pz] = sameSidePassTarget(onWest, player);
  const distFromNet = onWest ? NET_X - px : px - NET_X;
  check(distFromNet >= 1.2 - 1e-6 && distFromNet <= 1.8 + 1e-6, "Pass depth stays 1.2-1.8m off net");
  check((px < NET_X) === onWest, "Pass stays on hitter's own side");
  check(Math.abs(pz) <= 2.1, "Pass lateral coordinate stays inside court");

  const teammate: [number, number, number] = [onWest ? -1.4 : 3.4, 0, -1.5];
  const [, teammateBiasZ] = sameSidePassTarget(onWest, player, teammate);
  check(teammateBiasZ < 0, "Pass biases toward same-side teammate");
}

// 2. Over-net override sends ball across NET_X
const [eastX] = aimTarget(true, { walking: false, rotationY: 0 });
const [westX] = aimTarget(false, { walking: false, rotationY: 0 });
check(eastX > NET_X, "West over-net bump crosses to east");
check(westX < NET_X, "East over-net bump crosses to west");

// 3. Net blocking intercepts incoming attacks and deflects back onto opponent's court
check(canBlockAtNet(0.2, 0.3, 1.3, 2.5, 0.4, -7.5), "West blocker intercepts incoming westward attack");
check(!canBlockAtNet(0.2, 0.3, 1.3, 2.5, 0.4, 7.5), "Blocker does not block outgoing ball");
check(!canBlockAtNet(-1.2, 0.3, 1.3, 2.5, 0.4, -7.5), "Blocker too far from net cannot block");

const incoming: VolleyballState = {
  ...INITIAL_BALL,
  origin: [3.2, 2.8, 0.4],
  target: [-2.0, 0.24, 0.4],
  velocity: [-8.5, -1.2, 0],
  flightDuration: 0.6,
  launchedAt: 1000,
  rally: 3,
  lastSide: "west",
  hit: "spike",
};
const deflected = launchBall(
  "block",
  incoming,
  new Vector3(1.2, 2.4, 0.5),
  [0.2, 0, 0.2],
  true,
  1300,
  0,
);
check(Boolean(deflected), "Block launches a deflected ball");
if (deflected) {
  check(deflected.hit === "block", "Deflected ball has hit=block");
  check(deflected.lastSide === "east", "Deflected ball returns to east side");
  const [expectedX] = blockDeflectTarget(true, 0.5, 0.2);
  check(deflected.target[0] === expectedX && deflected.target[0] > NET_X, "Deflected target is on opponent side");
  check(sanitizeBallState(deflected, 1300).hit === "block", "sanitizeBallState preserves hit=block");
}

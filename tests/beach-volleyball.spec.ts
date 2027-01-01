import { expect, test, type Page } from "@playwright/test";
import { Vector3 } from "three";
import { unstable_dev } from "wrangler";
import { RELOAD_SNAPSHOT_KEY } from "../src/core/features/presence/reloadSnapshot";
import { solveArmIk } from "../src/core/avatars/armIk";
import { CourtPose } from "../src/core/avatars/courtPose";
import { eyeLevel } from "../src/core/avatars/eyeLevel";
import { BEACH_COURT, beachHopHeight, beachMoveStart, onBeachCourt, onBeachSand } from "../src/sdk/beachCourt";
import {
  BALL_RADIUS, INITIAL_BALL, SPIKE_NET_DIST, SPIKE_REACH, SPIKE_SWEET_MIN_HEIGHT, SPIKE_SWEET_MAX_HEIGHT, SPIKE_WINDUP_MS,
  blockBall, canBlockBall, computeRestPosition, launchBall, sampleBallPosition, sanitizeBallState,
} from "../src/content/rooms/beach/ball";
import {
  canSpikeBall, canStartSpikeWindup, contact as volleyContact, courtSide, netImpact, validateServerSpike,
} from "../party/volleyball";
import { connectToParty, observeWorld, pauseBeforeWalking, project, waitForParty } from "./world";

test("walkable sand includes the sidelines but not seats or the boardwalk step", () => {
  expect(onBeachSand({ position: [-7.25, 0, 0] })).toBe(false);
  expect(onBeachSand({ position: [-7.23, 0, 0] })).toBe(true);
  expect(onBeachSand({ position: [7, 0, 4] })).toBe(true);
  expect(onBeachSand({ position: [7, 0, 4], seatId: "lounger" })).toBe(false);
});

test("the hop is confined to standing guests on the chalk and hits share reach and cooldown", () => {
  expect(onBeachCourt({ position: [-4.6, 0, 3.2] })).toBe(true);
  expect(onBeachCourt({ position: [6.61, 0, 0] })).toBe(false);
  expect(onBeachCourt({ position: [0, 0, -3.21] })).toBe(false);
  expect(onBeachCourt({ position: [0, 0, 0], seatId: "bench" })).toBe(false);
  expect([0, 400, 800].map(beachHopHeight)).toEqual([0, 1, 0]);
  const ball = new Vector3(...INITIAL_BALL.origin);
  expect(launchBall("set", INITIAL_BALL, ball, [2, 0, 0], false, 1000, 0)).toBeNull();
  expect(launchBall("set", INITIAL_BALL, ball, [0, 0, 0], false, 1000, 501)).toBeNull();
  expect(launchBall("spike", INITIAL_BALL, ball, [0, 0, 0], false, 1000, 0)).toBeNull();
  expect(launchBall("spike", INITIAL_BALL, ball, [-2, 0, 0], true, 1000, 0)).toBeNull();
});

test("spikes require close horizontal reach, midair height, and own-side ball position", () => {
  const player: [number, number, number] = [0.2, 0, 0];
  const pass = launchBall("set", INITIAL_BALL, new Vector3(0.2, 0.5, 0), player, false, 1000, 0)!;
  // Close enough, midair, on the spiker's own side -> connects.
  expect(canSpikeBall([0.2, 3.0, 0.8], player, true)).toBe(true);
  expect(launchBall("spike", pass, new Vector3(0.2, 3.0, 0.8), player, true, 2000, 1000)).not.toBeNull();
  // Beyond SPIKE_REACH (even though within BUMP_REACH) -> misses.
  expect(canSpikeBall([0.2, 3.0, SPIKE_REACH + 0.2], player, true)).toBe(false);
  expect(launchBall("spike", pass, new Vector3(0.2, 3.0, SPIKE_REACH + 0.2), player, true, 2000, 1000)).toBeNull();
  // Ball on the opponent's side of the net -> misses.
  expect(canSpikeBall([1.2, 3.0, 0], player, true)).toBe(false);
  expect(launchBall("spike", pass, new Vector3(1.2, 3.0, 0), player, true, 2000, 1000)).toBeNull();
  // Ball too low (on sand / below net reach) or too high -> misses.
  expect(canSpikeBall([0.2, BALL_RADIUS, 0], player, true)).toBe(false);
  expect(canSpikeBall([0.2, 1.4, 0], player, true)).toBe(false);
  expect(canSpikeBall([0.2, 5.2, 0], player, true)).toBe(false);
  expect(launchBall("spike", pass, new Vector3(0.2, 1.4, 0), player, true, 2000, 1000)).toBeNull();
});

test("server spike validation enforces jump, wind-up duration, cooldown, and server-tracked ball reach", () => {
  const nearNet = { position: [0.2, 0, 0] as [number, number, number] };
  const farPlayer = { position: [0.2, 0, 2.5] as [number, number, number] };
  const setBall = launchBall("set", INITIAL_BALL, new Vector3(0.2, 0.5, 0), nearNet.position, false, 1000, 0)!;

  expect(canStartSpikeWindup(nearNet, undefined, undefined, 1300)).toBe(false);
  expect(canStartSpikeWindup(nearNet, 1100, undefined, 1300)).toBe(true);
  expect(canStartSpikeWindup(nearNet, 1100, 1200, 1300)).toBe(false);
  expect(canStartSpikeWindup({ position: [-1.5, 0, 0] }, 1100, undefined, 1300)).toBe(true);
  expect(canStartSpikeWindup({ position: [-2.5, 0, 0] }, 1100, undefined, 1300)).toBe(false);

  // Missing wind-up or premature spike before SPIKE_WINDUP_MS -> rejected.
  expect(validateServerSpike({
    player: nearNet, prevBall: setBall, prevBallUpdatedAt: 1000,
    jumpedAt: 1100, windupAt: undefined, lastSpikeAt: undefined, now: 1500,
  })).toBe(false);
  expect(validateServerSpike({
    player: nearNet, prevBall: setBall, prevBallUpdatedAt: 1000,
    jumpedAt: 1100, windupAt: 1300, lastSpikeAt: undefined, now: 1380,
  })).toBe(false);
  // Out of reach of server-tracked ball -> rejected.
  expect(validateServerSpike({
    player: farPlayer, prevBall: setBall, prevBallUpdatedAt: 1000,
    jumpedAt: 1100, windupAt: 1300, lastSpikeAt: undefined, now: 1300 + SPIKE_WINDUP_MS,
  })).toBe(false);
  // Ball already settled on the sand -> rejected.
  expect(validateServerSpike({
    player: nearNet, prevBall: setBall, prevBallUpdatedAt: 1000,
    jumpedAt: 3100, windupAt: 3200, lastSpikeAt: undefined, now: 3200 + SPIKE_WINDUP_MS,
  })).toBe(false);
  // Fourth touch on the same side -> rejected.
  expect(validateServerSpike({
    player: nearNet, prevBall: { ...setBall, sideTouches: 3 }, prevBallUpdatedAt: 1000,
    jumpedAt: 1100, windupAt: 1300, lastSpikeAt: undefined, now: 1300 + SPIKE_WINDUP_MS,
  })).toBe(false);
  // Valid jump -> wind-up -> wait SPIKE_WINDUP_MS -> in reach -> accepted.
  expect(validateServerSpike({
    player: nearNet, prevBall: setBall, prevBallUpdatedAt: 1000,
    jumpedAt: 1100, windupAt: 1300, lastSpikeAt: undefined, now: 1300 + SPIKE_WINDUP_MS,
  })).toBe(true);
});

test("a peer 400 ms behind still sees the hop and set without scheduling a future launch", () => {
  const start = beachMoveStart(1400, 1000)!;
  expect(beachHopHeight(1400 - start)).toBe(1);
  const pos = new Vector3(...INITIAL_BALL.origin);
  const pass = launchBall("set", INITIAL_BALL, pos, [0, 0, 0], false, 1400, 0)!;
  expect(sanitizeBallState(pass, 1000)).toEqual({ ...pass, launchedAt: 1000 });
  expect(sanitizeBallState(pass, 1700)).toEqual(pass);
  expect(beachMoveStart(Infinity, 1000)).toBeNull();
});

test("high sets stay put; spikes clear the tape both ways and stop inside the lines", () => {
  const pos = new Vector3(...INITIAL_BALL.origin);
  const pass = launchBall("set", INITIAL_BALL, pos, [0, 0, 0], false, 1000, 500)!;
  sampleBallPosition(pass, 0.9, pos);
  expect(pos.y).toBeGreaterThan(4);
  expect(computeRestPosition(pass)).toEqual([pos.x, pos.z]);
  for (const side of [-1, 1]) {
    const x = 1 + side * 1.25;
    pos.set(x, 3, 3.2);
    const sidePass = { ...pass, lastSide: side === -1 ? "west" as const : "east" as const };
    const spike = launchBall("spike", sidePass, pos, [x, 0, 3.2], true, 2000, 1000)!;
    expect(spike.velocity[1]).toBeLessThan(0);
    expect(spike.flightDuration).toBeLessThan(0.65);
    sampleBallPosition(spike, (1 - x) / spike.velocity[0], pos);
    expect(pos.y - BALL_RADIUS).toBeGreaterThan(2.23);
    expect(sampleBallPosition(spike, 3, pos).settled).toBe(true);
    expect((pos.x - 1) * side).toBeLessThan(0);
    expect(pos.y).toBe(BALL_RADIUS);
    expect(computeRestPosition(spike)).toEqual([pos.x, pos.z]);
  }

  const bad = { ...pass, origin: [99, 8, -80], velocity: [-99, 99, 99], flightDuration: 40 };
  expect(sanitizeBallState({ ...bad, launchedAt: 1e14 }, 1000)).toBe(INITIAL_BALL);
  const safe = sanitizeBallState(bad, 1000);
  for (let t = 0; t <= 10; t += 0.1) {
    sampleBallPosition(safe, t, pos);
    expect(onBeachCourt({ position: pos.toArray() })).toBe(true);
    expect(pos.z + BALL_RADIUS).toBeLessThanOrEqual(BEACH_COURT.maxZ);
  }
  expect(pos.y).toBe(BALL_RADIUS);
  expect(computeRestPosition(safe)).toEqual([pos.x, pos.z]);
});

test("off-net spikes scale flight to clear the net, mistimed spikes fault into net or long, and cross-net hits are blocked", () => {
  const pass = launchBall("set", INITIAL_BALL, new Vector3(-1.5, 0.5, 0), [-1.5, 0, 0], false, 1000, 0)!;
  const pos = new Vector3();

  // 1. Off-net spikes up to SPIKE_NET_DIST (2.8m) connect and clear the net tape cleanly; beyond misses.
  for (const side of [-1, 1]) {
    const x = 1 + side * SPIKE_NET_DIST;
    const sidePass = { ...pass, lastSide: side === -1 ? "west" as const : "east" as const };
    const sweet = launchBall("spike", sidePass, new Vector3(x, 2.9, 0.2), [x, 0, 0], true, 2000, 1000)!;
    expect(sweet).not.toBeNull();
    expect(sweet.flightDuration).toBeGreaterThan(0.58);
    expect(sweet.velocity[1]).toBeLessThan(0);
    sampleBallPosition(sweet, (1 - x) / sweet.velocity[0], pos);
    expect(pos.y - BALL_RADIUS).toBeGreaterThan(2.23);
    expect(courtSide(sweet.target)).toBe(side === -1 ? "east" : "west");

    // Beyond SPIKE_NET_DIST misses.
    const tooFarX = 1 + side * (SPIKE_NET_DIST + 0.15);
    expect(launchBall("spike", sidePass, new Vector3(tooFarX, 2.9, 0), [tooFarX, 0, 0], true, 2000, 1000)).toBeNull();
  }

  // 2. Mistimed spikes: too low (< 2.15m) drives into the net mesh and rebounds short on hitter's side;
  //    too high (> 3.65m) sails long / out of bounds past opponent's baseline even after sanitizeBallState.
  for (const side of [-1, 1]) {
    const x = 1 + side * 1.4;
    const hitterSide = side === -1 ? "west" : "east";
    const sidePass = { ...pass, lastSide: hitterSide as "west" | "east" };
    const lowSpike = launchBall(
      "spike", sidePass, new Vector3(x, SPIKE_SWEET_MIN_HEIGHT - 0.2, 0.1), [x, 0, 0], true, 2000, 1000,
    )!;
    expect(lowSpike).not.toBeNull();
    expect(netImpact(lowSpike)?.kind).toBe("mesh");
    sampleBallPosition(lowSpike, 3, pos);
    expect(courtSide(pos.toArray())).toBe(hitterSide);
    expect(Math.abs(pos.x - 1)).toBeLessThanOrEqual(2);

    const highSpike = launchBall(
      "spike", sidePass, new Vector3(x, SPIKE_SWEET_MAX_HEIGHT + 0.35, 0.1), [x, 0, 0], true, 2000, 1000,
    )!;
    expect(highSpike).not.toBeNull();
    const safeHigh = sanitizeBallState(highSpike, 2000);
    expect(courtSide(safeHigh.target)).toBeNull();
    expect(volleyContact(safeHigh).reason).toBe("out");
    sampleBallPosition(safeHigh, safeHigh.flightDuration, pos);
    expect(courtSide(pos.toArray())).toBeNull();
  }

  // 3. Cannot bump, set, or spike across NET_X, while practice bots and net blocks still work.
  const eastBall = new Vector3(1.3, 2.8, 0);
  const westPlayer: [number, number, number] = [0.6, 0, 0];
  expect(launchBall("bump", pass, eastBall, westPlayer, false, 2000, 1000, { target: [3, 0], dive: false, bot: false })).toBeNull();
  expect(launchBall("set", pass, eastBall, westPlayer, false, 2000, 1000)).toBeNull();
  expect(launchBall("spike", pass, eastBall, westPlayer, true, 2000, 1000)).toBeNull();
  expect(launchBall("bump", pass, eastBall, westPlayer, false, 2000, 1000, { target: [-2, 0], dive: false, bot: true })).not.toBeNull();

  // Net block still intercepts an incoming attack crossing NET_X.
  const eastPass = { ...pass, lastSide: "east" as const };
  const incoming = launchBall("spike", eastPass, new Vector3(2.0, 2.9, 0), [2.0, 0, 0], true, 2000, 1000)!;
  expect(canBlockBall(incoming, new Vector3(1.2, 2.6, 0), [0.3, 0, 0], 2200, 1000)).toBe(true);
  expect(blockBall(incoming, new Vector3(1.2, 2.6, 0), [0.3, 0, 0], 2200, 1000)).not.toBeNull();
});

test("shots hitting the net mesh rebound onto the hitter's side and sand bounces roll to rest", () => {
  const pos = new Vector3();
  const netBall = {
    origin: [-1, 1.5, 0] as [number, number, number],
    target: [3, BALL_RADIUS, 0] as [number, number, number],
    velocity: [4, 2.94, 0] as [number, number, number],
    flightDuration: 1,
    launchedAt: 1000,
    rally: 1,
    lastSide: "east" as const,
  };
  sampleBallPosition(netBall, 0.75, pos);
  expect(pos.x).toBeLessThan(1);
  const settled = sampleBallPosition(netBall, 4, pos);
  expect(settled.settled).toBe(true);
  expect(pos.x).toBeLessThan(1);
  expect(pos.y).toBe(BALL_RADIUS);
  expect(computeRestPosition(netBall)).toEqual([pos.x, pos.z]);

  // Sand bounces decay smoothly and roll before settling.
  const lob = {
    origin: [-2, 1.05, 0] as [number, number, number],
    target: [4, BALL_RADIUS, 0] as [number, number, number],
    velocity: [4, 5.76, 0] as [number, number, number],
    flightDuration: 1.5,
    launchedAt: 1000,
    rally: 1,
    lastSide: "east" as const,
  };
  const bounce1 = new Vector3();
  const bounce2 = new Vector3();
  sampleBallPosition(lob, 1.85, bounce1);
  sampleBallPosition(lob, 2.35, bounce2);
  expect(bounce1.y).toBeGreaterThan(BALL_RADIUS + 0.15);
  expect(bounce2.y).toBeLessThan(bounce1.y);
  expect(sampleBallPosition(lob, 3.2, pos).settled).toBe(true);
  expect(pos.x).toBeGreaterThan(4);
  expect(pos.y).toBe(BALL_RADIUS);
});

function courtPaw(pose: CourtPose, side: number, tip = new Vector3(side * 0.446, 0.517, 0.083)) {
  const shoulder = new Vector3(side * 0.3, 0.78, 0);
  pose.apply(side, tip, shoulder);
  solveArmIk(shoulder, tip, side, new Vector3());
  return tip;
}

for (const gesture of ["bump", "set", "spike", "dive", "block"]) {
  test(`${gesture} keeps both paws at plush length through windup, contact and release`, () => {
    const pose = new CourtPose();
    const hit = gesture === "dive" ? { hit: "bump", diveYaw: 1 } : { hit: gesture };
    pose.play({ ...hit, launchedAt: 1000 }, 1000, 800);
    for (const side of [-1, 1]) {
      const shoulder = new Vector3(side * 0.3, 0.78, 0);
      let longest = 0;
      let shortest = Infinity;
      let previous: Vector3 | undefined;
      for (let age = 0; age <= 490; age++) {
        pose.update(1000 + age, true);
        const stride = new Vector3(side * 0.446, 0.637, side * 0.29 + 0.083);
        const paw = courtPaw(pose, side, stride);
        if (previous && (age === 1 || age === 490)) expect(paw.distanceTo(previous)).toBeLessThan(0.001);
        previous = paw;
        const length = paw.distanceTo(shoulder);
        longest = Math.max(longest, length);
        shortest = Math.min(shortest, length);
      }
      expect(longest).toBeLessThanOrEqual(0.36 + 1e-6);
      expect(shortest).toBeGreaterThanOrEqual(0.31 - 1e-6);
    }
  });
}

test("court gestures ignore stale hits, grounded spikes, practice returns and duplicate echoes", () => {
  const pose = new CourtPose();
  for (const payload of [
    { hit: "set", launchedAt: 100 }, { hit: "spike", launchedAt: 1000 },
    { hit: "bump", launchedAt: 1000, bot: true }, { hit: "set", launchedAt: Infinity },
  ]) {
    pose.play(payload, 1000, -Infinity);
    pose.update(1140, true);
    expect(pose.weight).toBe(0);
  }
  const hit = { hit: "set", launchedAt: 1200 };
  pose.play(hit, 1000, -Infinity);
  pose.play(hit, 1150, -Infinity);
  pose.update(1260, true);
  expect(courtPaw(pose, 1).y).toBeGreaterThan(1);
  pose.update(1270, false);
  pose.update(1280, true);
  expect(pose.weight).toBe(0);
  expect(pose.rock).toBe(0);
});

test("rapid hit events cannot restart a pose before the shared hit cooldown", () => {
  const pose = new CourtPose();
  pose.play({ launchedAt: 1400 }, 1000, -Infinity);
  for (let now = 1050; now < 1500; now += 50) {
    pose.play({ hit: "set", launchedAt: now + 400 }, now, -Infinity);
  }
  pose.update(1499, true);
  expect(pose.weight).toBe(0);
  pose.play({ hit: "set", launchedAt: 1900 }, 1500, -Infinity);
  pose.update(1765, true);
  expect(courtPaw(pose, 1).y).toBeGreaterThan(1);
});

test("a first-person miss yields to contact and never carries into third person", () => {
  const pose = new CourtPose();
  pose.reach("bump", 1000, "miss");
  pose.update(1220, true, true);
  expect(courtPaw(pose, 1).x).toBeLessThan(0.14);
  pose.play({ hit: "set", launchedAt: 1230 }, 1230, -Infinity);
  pose.reach("bump", 1300, "miss");
  pose.update(1495, true, true);
  const set = courtPaw(pose, 1);
  expect(set.x).toBeCloseTo(0.35);
  expect(set.y).toBeGreaterThan(1);
  pose.update(1495, true);
  expect(courtPaw(pose, 1).x).toBeCloseTo(0.46);
  pose.reach("set", 1800, "miss");
  pose.update(1950, true, true);
  expect(pose.weight).toBeGreaterThan(0);
  pose.update(1960, true);
  pose.update(1970, true, true);
  expect(pose.weight).toBe(0);
});

test("alternating misses switch gestures without repeated taps restarting the swing", () => {
  const pose = new CourtPose();
  pose.reach("bump", 1000, "miss");
  pose.reach("set", 1150, "miss");
  pose.update(1415, true, true);
  expect(courtPaw(pose, 1).y).toBeGreaterThan(1);
  pose.reach("bump", 1420, "miss");
  pose.update(1640, true, true);
  expect(courtPaw(pose, 1).x).toBeLessThan(0.14);
  pose.reach("bump", 1650, "miss");
  pose.update(1920, true, true);
  expect(pose.weight).toBe(0);
});

test("a match confirmation does not replay a first-person reach", () => {
  const pose = new CourtPose();
  pose.reach("set", 1000, "pending");
  pose.play({ hit: "set", hitterId: "me", launchedAt: 1140 }, 1200, -Infinity);
  pose.update(1265, true, true);
  expect(courtPaw(pose, 1).y).toBeGreaterThan(1);
  pose.update(1500, true, true);
  expect(pose.weight).toBe(0);
});

test("a delayed match reply cannot replay a finished reach or hide a later free-play hit", () => {
  const pose = new CourtPose();
  pose.reach("bump", 1000, "pending");
  pose.update(1500, true, true);
  expect(pose.weight).toBe(0);
  pose.play({ hit: "bump", hitterId: "me", launchedAt: 1300 }, 1510, -Infinity);
  pose.update(1520, true, true);
  expect(pose.weight).toBe(0);

  pose.reach("set", 1900, "pending");
  pose.play({ hit: "set", launchedAt: 2500 }, 2500, -Infinity);
  pose.update(2765, true, true);
  expect(courtPaw(pose, 1).y).toBeGreaterThan(1);
});

test("a missed block can follow a hit and does not suppress the next legal hit", () => {
  const pose = new CourtPose();
  pose.play({ hit: "set", launchedAt: 1000 }, 1000, -Infinity);
  pose.brace(1200, 1200);
  pose.update(1300, true);
  expect(courtPaw(pose, 1).x).toBeGreaterThan(0.54);
  pose.play({ hit: "bump", launchedAt: 1500 }, 1500, -Infinity);
  pose.brace(1200, 1510);
  pose.update(1600, true);
  expect(courtPaw(pose, 1).x).toBeLessThan(0.2);
});

test("block contact consumes the hit cooldown without restarting the brace", () => {
  const pose = new CourtPose();
  pose.brace(1000, 1000);
  pose.play({ hit: "block", launchedAt: 1300 }, 1300, -Infinity);
  pose.play({ hit: "set", launchedAt: 1500 }, 1500, -Infinity);
  pose.update(1600, true);
  expect(pose.weight).toBe(0);
});

test("a peer sees a legal quick spike even if the set arrived late", () => {
  const pose = new CourtPose();
  pose.play({ hit: "set", launchedAt: 1400 }, 1100, -Infinity);
  pose.play({ hit: "spike", launchedAt: 1900 }, 1500, 1200);
  pose.update(1630, true);
  expect(courtPaw(pose, 1).y - courtPaw(pose, -1).y).toBeGreaterThan(0.24);
  pose.update(1760, true);
  expect(courtPaw(pose, 1).z).toBeGreaterThan(0.3);
  expect(pose.rock).toBeGreaterThan(0.2);
});

test("a dive faces the contact point then releases to the current heading", () => {
  const pose = new CourtPose();
  pose.play({ launchedAt: 1000, diveYaw: 0 }, 1000, -Infinity);
  pose.update(1120, true);
  expect(pose.turn(Math.PI)).toBeCloseTo(-Math.PI);
  expect(pose.turn(2 * Math.PI - 0.1)).toBeCloseTo(0.1);
  pose.update(1390, true);
  expect(pose.turn(1)).toBeCloseTo(-0.5);
  pose.update(1500, true);
  expect(pose.turn(1)).toBe(0);
});

test("a pass lifts both paws then releases them to the current stride", () => {
  const pose = new CourtPose();
  pose.play({ launchedAt: 1000 }, 1080, -Infinity);
  const hand = (age: number) => {
    pose.update(1000 + age, true);
    return courtPaw(pose, 1, new Vector3(0.45, 0.59, -0.2));
  };
  expect(hand(90).y).toBeLessThan(0.65);
  expect(hand(220).y).toBeGreaterThan(0.87);
  expect(hand(390).z).toBeLessThan(hand(220).z);
  expect(hand(500).distanceTo(new Vector3(0.45, 0.59, -0.2))).toBeLessThan(1e-6);
});

test("same-side bumps pop high on the hitter's court and net blocks stuff incoming attacks back", () => {
  const cur = new Vector3(-2.4, 0.9, 0.2);
  const pass = launchBall("bump", INITIAL_BALL, cur, [-2.2, 0, 0.2], false, 1000, 0, {
    target: [-0.5, 0.4], dive: false, bot: false,
  })!;
  expect(pass.lastSide).toBe("west");
  expect(pass.flightDuration).toBe(1.65);
  const apex = new Vector3();
  sampleBallPosition(pass, pass.flightDuration / 2, apex);
  expect(apex.y).toBeGreaterThan(3.2);

  for (const blockerWest of [true, false]) {
    const oppSign = blockerWest ? 1 : -1;
    const attackStart = 1 + oppSign * 1.1;
    const attackPos = new Vector3(attackStart, 3.1, 0.5);
    const attackPass = { ...pass, lastSide: oppSign < 0 ? "west" as const : "east" as const };
    const spike = launchBall("spike", attackPass, attackPos, [attackStart, 0, 0.5], true, 2000, 1000)!;
    const crossTime = (1 - spike.origin[0]) / spike.velocity[0];
    const atNet = new Vector3();
    sampleBallPosition(spike, crossTime, atNet);
    const blocker: [number, number, number] = [1 - oppSign * 0.6, 0, 0.3];

    expect(canBlockBall(spike, atNet, [1 - oppSign * 2.2, 0, 0.3], 2300, 0)).toBe(false);
    expect(canBlockBall(spike, atNet, [1 + oppSign * 0.6, 0, 0.3], 2300, 0)).toBe(false);
    expect(canBlockBall(spike, atNet, blocker, 2300, 2100)).toBe(false);

    const stuffed = blockBall(spike, atNet, blocker, 2300, 1000)!;
    expect(stuffed.hit).toBe("block");
    expect(stuffed.sideTouches).toBe(0);
    expect(stuffed.lastSide).toBe(blockerWest ? "east" : "west");
    expect((stuffed.target[0] - 1) * oppSign).toBeGreaterThan(1.2);
    expect(stuffed.flightDuration).toBeLessThan(0.75);
    expect(sanitizeBallState(stuffed, 2300).hit).toBe("block");
    const rest = computeRestPosition(stuffed);
    expect(onBeachCourt({ position: [rest[0], 0, rest[1]] })).toBe(true);
  }
});

const standingEyeLevel = eyeLevel("honey-bear");
test.use({ hasTouch: true, viewport: { width: 390, height: 640 } });

async function enter(page: Page, x: number, z: number, heldItem: string | null = null) {
  await observeWorld(page, "volleyball");
  await page.addInitScript(({ key, x, z, heldItem }) => {
    sessionStorage.setItem(key, JSON.stringify({
      roomSlug: "beach", position: [x, 0, z], rotationY: x === 0 ? -0.38 : -0.8, name: x === 0 ? "Pip" : "Jun",
      avatarId: "honey-bear",
      color: "#387779", hatColor: "#97435a", heldItem, savedAt: Date.now(),
    }));
  }, { key: RELOAD_SNAPSHOT_KEY, x, z, heldItem });
  await page.goto("/?room=beach");
  await page.waitForFunction(() => !!window.cafeScene);
}

test("court dock keeps action labels on one line at phone, tablet and desktop widths", async ({ page }) => {
  await page.routeWebSocket("**/parties/cozy-room-server/**", socket => socket.close());
  await enter(page, -1.8, -2);
  const dock = page.getByRole("region", { name: "Beach volleyball" });
  const buttons = dock.getByRole("group", { name: "Volleyball controls" }).getByRole("button");
  await expect(buttons).toHaveCount(6);
  const compact = ["Bump", "Jump", "Set", "Spike", "Send", "Block"];
  const full = ["Bump / dive", "Jump", "Set", "Spike", "Send over", "Block"];
  const shortcuts = ["Bump / dive · H", "Jump · Space", "Set · J", "Spike · K", "Send over · G", "Block · L"];
  for (const [width, height, labels] of [
    [320, 568, compact], [360, 640, full], [390, 844, full], [640, 480, compact],
    [768, 1024, full], [816, 600, shortcuts], [1280, 720, shortcuts],
  ] as const) {
    await page.setViewportSize({ width, height });
    await expect(dock).toBeInViewport({ ratio: 1 });
    await expect(buttons).toHaveText(labels, { useInnerText: true });
    await expect(dock.getByRole("status")).toHaveText(/Rally 0$/, { useInnerText: true });
    await page.screenshot({ path: `smoke-screenshots/court-dock-${width}.png` });
    const issues = await buttons.evaluateAll(buttons => buttons.filter(button => {
      const text = document.createRange();
      text.selectNodeContents(button);
      const box = button.getBoundingClientRect();
      return new Set(Array.from(text.getClientRects(), rect => rect.y)).size !== 1 ||
        button.scrollWidth > button.clientWidth || box.width < 44 || box.height < 44;
    }).map(button => button.textContent));
    expect(issues, `Wrapped, clipped or undersized controls at ${width}px`).toEqual([]);
  }
});

test("volleyball tips collapse locally without hiding the controls", async ({ page }) => {
  test.setTimeout(90_000);
  await page.routeWebSocket("**/parties/cozy-room-server/**", socket => socket.close());
  await enter(page, -1.8, -1.5);
  const dock = page.getByRole("region", { name: "Beach volleyball" });
  const tips = dock.locator("#volleyball-tips");
  const toggle = dock.getByRole("button", { name: "Volleyball tips" });
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect(tips).toBeVisible();
  const expanded = (await dock.boundingBox())!;
  await toggle.tap();
  await expect(tips).toBeHidden();
  expect((await dock.boundingBox())!.height).toBeLessThan(expanded.height);
  await expect(dock.getByRole("group", { name: "Volleyball controls" }).getByRole("button")).toHaveCount(6);
  await page.screenshot({ path: "smoke-screenshots/volleyball-compact.png" });
  await page.reload();
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await expect(tips).toBeHidden();
  await dock.getByRole("button", { name: "Bump / dive · H" }).tap();
  await expect(dock).toContainText("Rally 1");
  await page.setViewportSize({ width: 1152, height: 600 });
  await toggle.press("Space");
  await expect(tips).toBeVisible();
  await page.reload();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect(tips).toBeVisible();
  await page.screenshot({ path: "smoke-screenshots/volleyball-tips.png" });
});

test("short phones keep court actions clear of the walk zone", async ({ page }) => {
  await page.routeWebSocket("**/parties/cozy-room-server/**", socket => socket.close());
  await enter(page, -1.8, -1.5);
  const dock = page.getByRole("region", { name: "Beach volleyball" });
  const bump = dock.getByRole("button", { name: "Bump / dive · H" });
  for (const [width, height] of [[480, 320], [390, 320], [390, 520], [320, 480]]) {
    await page.setViewportSize({ width, height });
    await expect(dock).toBeInViewport({ ratio: 1 });
    const box = (await dock.boundingBox())!;
    const zone = (await page.locator("[data-walk-zone]").boundingBox())!;
    expect(box.y + box.height).toBeLessThan(zone.y);
    await expect.poll(async () => (await project(page, [-1.8, 0, 0.3])).y).toBeLessThan(box.y);
    await bump.tap({ trial: true });
  }
  await bump.tap();
  await expect(dock).toContainText("Rally 1");
  await page.setViewportSize({ width: 390, height: 320 });
  const chat = page.getByRole("textbox", { name: "Spatial chat" });
  await chat.focus();
  await expect(page.locator("#chat-command-tip")).toBeInViewport({ ratio: 1 });
  await chat.blur();
  await page.setViewportSize({ width: 320, height: 640 });
  await chat.tap();
  await page.getByRole("button", { name: "Expand chat" }).tap();
  const collapse = page.getByRole("button", { name: "Collapse chat" });
  for (const height of [640, 320]) {
    await page.setViewportSize({ width: 390, height });
    await expect(collapse).toBeInViewport({ ratio: 1 });
    await dock.getByRole("button", { name: "Records" }).tap({ trial: true });
    await bump.tap({ trial: true });
  }
  await collapse.tap();
  await page.setViewportSize({ width: 320, height: 640 });
  await chat.fill("Great serve!");
  await chat.press("Enter");
  await page.getByRole("button", { name: "Emotes", exact: true }).tap();
  const picker = page.getByRole("group", { name: "Choose an emote" });
  await expect(picker).toBeInViewport({ ratio: 1 });
  await page.setViewportSize({ width: 560, height: 640 });
  const emotes = (await picker.boundingBox())!;
  const log = page.getByRole("log", { name: "Nearby spatial chat" });
  await expect(log).toBeVisible();
  expect(emotes.x + emotes.width).toBeLessThan((await log.boundingBox())!.x);
});

async function firstPersonPose(page: Page) {
  return page.evaluate(() => {
    const arms = window.cafeScene.getObjectByName("first-person-court-arms")!;
    const actor = window.cafeScene.getObjectByName("local-player")!;
    const camera = window.cafeCamera;
    const sides = ["left", "right"];
    const points = sides.map(side => {
      const paw = arms.getObjectByName(`${side}-paw`)!;
      return paw.getWorldPosition(paw.position.clone()).project(camera);
    });
    const reach = sides.map(side => {
      const upper = arms.getObjectByName(`${side}-upper-arm`)!;
      const forearm = arms.getObjectByName(`${side}-forearm`)!;
      // The two segment midpoints are half a shoulder-to-paw span apart.
      return 2 * upper.position.distanceTo(forearm.position);
    });
    const scale = arms.getObjectByName("right-paw")!.getWorldScale(arms.scale.clone());
    return {
      height: camera.position.y,
      hop: actor.getObjectByName("pose")!.position.y,
      body: actor.visible,
      arms: arms.visible,
      paws: points.map(p => Math.max(Math.abs(p.x), Math.abs(p.y), Math.abs(p.z)) < 1),
      spread: Math.abs(points[1].x - points[0].x),
      lift: Math.min(points[0].y, points[1].y),
      reach,
      aspect: Math.abs(scale.x / scale.y),
    };
  });
}

function expectPlushArms(pose: Awaited<ReturnType<typeof firstPersonPose>>) {
  expect(pose.aspect).toBeCloseTo(1);
  for (const span of pose.reach) {
    expect(span).toBeGreaterThanOrEqual(0.31 - 1e-6);
    expect(span).toBeLessThanOrEqual(0.36 + 1e-6);
  }
}

test("out-of-reach sets push up and touch bumps gather low without a hit", async ({ page }) => {
  await page.clock.install();
  const hits: string[] = [];
  await page.routeWebSocket("**/parties/cozy-room-server/**", socket => {
    socket.onMessage(raw => {
      const frame = JSON.parse(String(raw));
      if (frame.namespace === "beach" && (frame.type === "ns_state_set" || frame.type === "ns_event")) {
        hits.push(frame.key ?? frame.event);
      }
    });
  });
  await enter(page, 5.4, -3);
  const controls = page.getByRole("group", { name: "Volleyball controls" });
  await expect(controls).toBeVisible();
  await page.keyboard.press("f");
  await page.waitForFunction((y) => window.cafeCamera.position.y === y, standingEyeLevel);
  await pauseBeforeWalking(page);
  await page.keyboard.press("j");
  await page.clock.fastForward(155);
  const ready = await firstPersonPose(page);
  await page.clock.fastForward(110);
  const set = await firstPersonPose(page);
  expect(set).toMatchObject({ body: false, arms: true, paws: [true, true] });
  expectPlushArms(set);
  expect(set.lift).toBeGreaterThan(ready.lift);
  expect(set.spread).toBeLessThan(ready.spread);
  await page.screenshot({ path: "smoke-screenshots/first-person-set-reach.png" });
  await page.clock.fastForward(250);
  expect((await firstPersonPose(page)).arms).toBe(false);
  await controls.getByRole("button", { name: /Bump/ }).tap();
  await page.clock.fastForward(95);
  const low = await firstPersonPose(page);
  await page.clock.fastForward(125);
  const bump = await firstPersonPose(page);
  expect(bump).toMatchObject({ body: false, arms: true, paws: [true, true] });
  expectPlushArms(bump);
  expect(bump.lift).toBeGreaterThan(low.lift);
  expect(bump.lift).toBeLessThan(set.lift);
  expect(bump.spread).toBeLessThan(set.spread / 2);
  await page.screenshot({ path: "smoke-screenshots/first-person-bump-reach.png" });
  await page.clock.fastForward(300);
  expect((await firstPersonPose(page)).arms).toBe(false);
  await expect(page.getByRole("region", { name: "Beach volleyball" })).toContainText("Rally 0");
  expect(hits).toEqual([]);
});

test("match passes show a reach even when the server ignores the request", async ({ page }) => {
  await page.clock.install();
  const actions: string[] = [];
  await page.routeWebSocket("**/parties/cozy-room-server/**", socket => {
    socket.onMessage(raw => {
      const frame = JSON.parse(String(raw));
      if (frame.type === "join") {
        const match = {
          size: 1, teams: { west: ["me"], east: ["peer"] }, serving: "east",
          score: { west: 0, east: 0 }, rotation: { west: 0, east: 0 },
          ball: { ...INITIAL_BALL, rally: 1, lastSide: "west" }, deadline: Date.now() + 30000,
          point: null, winner: null, longest: 1,
        };
        socket.send(JSON.stringify({
          type: "welcome", selfId: "me", players: {}, recentChat: [], roomState: { beach: { match } },
        }));
      }
      if (frame.type === "ns_event" && frame.event === "court") actions.push(frame.payload.action);
    });
  });
  await enter(page, -1.8, -0.5);
  await expect(page.getByRole("region", { name: "Beach volleyball" }).getByRole("status")).toContainText("Rally 1");
  await page.keyboard.press("f");
  await page.waitForFunction((y) => window.cafeCamera.position.y === y, standingEyeLevel);
  await pauseBeforeWalking(page);
  for (const key of ["j", "h"]) {
    await page.keyboard.press(key);
    await page.clock.fastForward(250);
    expect(await firstPersonPose(page)).toMatchObject({ arms: true, paws: [true, true] });
    await page.clock.fastForward(300);
    expect((await firstPersonPose(page)).arms).toBe(false);
  }
  expect(actions).toEqual(["set", "bump"]);
});

test("touch bump brings both paws into view and a jump returns to eye level", async ({ page }) => {
  await page.clock.install();
  await page.routeWebSocket("**/parties/cozy-room-server/**", socket => socket.close());
  await enter(page, -1.8, -0.5, "Hot Cocoa");
  await page.getByRole("button", { name: "Menu", exact: true }).tap();
  await page.getByRole("switch", { name: "First-person view", exact: true }).tap();
  await page.waitForFunction((y) => window.cafeCamera.position.y === y, standingEyeLevel);
  await pauseBeforeWalking(page);
  const controls = page.getByRole("group", { name: "Volleyball controls" });
  await controls.getByRole("button", { name: /Bump/ }).tap();
  await page.clock.fastForward(225);
  const bump = await firstPersonPose(page);
  expect(bump).toMatchObject({ body: false, arms: true, paws: [true, true] });
  expectPlushArms(bump);
  await page.screenshot({ path: "smoke-screenshots/first-person-bump.png" });
  await controls.getByRole("button", { name: "Jump" }).tap();
  await page.clock.fastForward(400);
  expect(await firstPersonPose(page)).toMatchObject({ height: expect.closeTo(standingEyeLevel + 1), hop: expect.closeTo(1), arms: false });
  await page.clock.fastForward(500);
  expect(await firstPersonPose(page)).toMatchObject({ height: standingEyeLevel, hop: 0, arms: false });
});

test("a quick set, jump and spike connects once after wind-up and set cooldown", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 640 });
  await page.clock.install();
  const hits: string[] = [];
  const windups: number[] = [];
  await page.routeWebSocket("**/parties/cozy-room-server/**", socket => {
    socket.onMessage(raw => {
      const message = JSON.parse(String(raw));
      if (message.type === "join") {
        socket.send(JSON.stringify({
          type: "ns_state_updated", namespace: "beach", key: "volleyball",
          value: { ...INITIAL_BALL, origin: [-0.4, BALL_RADIUS, 0.3], target: [-0.4, BALL_RADIUS, 0.3] },
          senderId: "server",
        }));
      }
      if (message.type === "ns_event" && message.namespace === "beach" && message.event === "spikeWindup") {
        windups.push(message.payload.at);
      }
      if (message.type === "ns_state_set" && message.namespace === "beach" && message.key === "volleyball") {
        hits.push(message.value.hit);
      }
    });
  });
  await enter(page, 0, 0.3);
  await expect(page.getByRole("button", { name: "Spike" })).toBeVisible();
  await page.keyboard.press("f");
  await page.waitForFunction((y) => window.cafeCamera.position.y === y, standingEyeLevel);
  await pauseBeforeWalking(page);
  await page.keyboard.press("j");
  await expect.poll(() => hits).toEqual(["set"]);
  await page.clock.fastForward(100);
  await page.keyboard.press("Space");
  await page.clock.fastForward(180);
  const set = await firstPersonPose(page);
  expect(set).toMatchObject({ body: false, arms: true, paws: [true, true] });
  expectPlushArms(set);
  expect(set.height).toBeCloseTo(standingEyeLevel + set.hop);
  await page.screenshot({ path: "smoke-screenshots/first-person-set.png" });
  await page.keyboard.press("k");
  await expect.poll(() => windups).toHaveLength(1);
  // Not yet connected during the wind-up / set cooldown window.
  await page.clock.fastForward(200);
  expect(hits).toEqual(["set"]);
  await page.clock.fastForward(40);
  await expect.poll(() => hits).toEqual(["set", "spike"]);
  await page.clock.fastForward(185);
  const spike = await firstPersonPose(page);
  expect(spike).toMatchObject({ body: false, arms: true, paws: [expect.any(Boolean), true] });
  expectPlushArms(spike);
  await page.screenshot({ path: "smoke-screenshots/first-person-spike.png" });
  await page.clock.fastForward(115);
  const x = await page.evaluate(() => {
    const ball = window.cafeScene.getObjectByName("volleyball")!;
    return ball.getWorldPosition(ball.position.clone()).x;
  });
  expect(x).toBeGreaterThan(1);
  expect(hits).toHaveLength(2);
  await page.clock.fastForward(500);
  expect(await firstPersonPose(page)).toMatchObject({ height: standingEyeLevel, arms: false });
  await page.keyboard.press("f");
  await page.clock.fastForward(50);
  expect(await page.evaluate(() => !!window.cafeScene.getObjectByName("first-person-court-arms"))).toBe(false);
});

test("two guests share the hop, set, spike, resting spot, bump, dive and block over PartyServer", async ({ page, browser, baseURL }) => {
  test.setTimeout(120_000);
  const worker = await unstable_dev("party/room.ts", {
    port: 0, persist: false, logLevel: "error",
    experimental: { disableExperimentalWarning: true, disableDevRegistry: true },
  });
  const peerContext = await browser.newContext({ baseURL, hasTouch: true, viewport: { width: 1280, height: 800 } });
  try {
    const peer = await peerContext.newPage();
    const guests = [page, peer];
    const junX = 5.2;
    for (const [i, tab] of guests.entries()) {
      await connectToParty(tab, worker.port);
      // Pip can set the first ball, but needs a dive for Jun's deep return.
      await enter(tab, i ? junX : 0, i ? -1.4 : -1.0);
      await waitForParty(tab, "beach");
    }
    await Promise.all(guests.map(tab => tab.waitForFunction(() =>
      window.cafeScene.getObjectByName("players:beach")?.children.length === 2)));
    const dock = page.getByRole("region", { name: "Beach volleyball" });
    const controls = dock.getByRole("group", { name: "Volleyball controls" });
    await expect(dock).toBeInViewport({ ratio: 1 });
    const box = (await dock.boundingBox())!;
    expect((await project(page, [0, 0, -2.3])).y).toBeLessThan(box.y);
    expect(box.x + box.width / 2).toBeCloseTo(page.viewportSize()!.width / 2, 0);
    expect(box.y + box.height).toBeLessThan((await page.locator("[data-walk-zone]").boundingBox())!.y);
    await expect(controls.getByRole("button")).toHaveText([
      "Bump / dive · H", "Jump · Space", "Set · J", "Spike · K", "Send over · G", "Block · L",
    ]);
    expect(await controls.getByRole("button").evaluateAll(buttons =>
      buttons.every(button => button.scrollWidth <= button.clientWidth &&
        button.getBoundingClientRect().top === buttons[0].getBoundingClientRect().top),
    )).toBe(true);
    await page.screenshot({ path: "smoke-screenshots/beach-volleyball.png" });
    const chat = page.getByRole("textbox", { name: "Spatial chat" });
    await chat.fill("A long message to fill the nearby chat log. ".repeat(4));
    await chat.press("Enter");
    await chat.focus();
    const log = page.getByRole("log", { name: "Nearby spatial chat" });
    await expect(log).toBeVisible();
    expect(box.y + box.height).toBeLessThan((await log.boundingBox())!.y);
    await controls.getByRole("button", { name: "Spike" }).tap({ trial: true });
    await chat.blur();
    for (const [trigger, label] of [["Start match", "Join match"], ["Records", "Volleyball records"]]) {
      await dock.getByRole("button", { name: trigger }).tap();
      const panel = dock.getByRole("group", { name: label });
      await expect(panel).toBeInViewport({ ratio: 1 });
      const popover = (await panel.boundingBox())!;
      expect(popover.y + popover.height).toBeLessThan(box.y);
      await page.keyboard.press("Escape");
      await expect(panel).toBeHidden();
    }

    // Keep the stepped clock ahead of real HTTP Date updates throughout the rally.
    const start = Date.now() + 90_000;
    const step = (ms: number) => Promise.all(guests.map(tab => tab.evaluate(time => {
      performance.now = () => time - performance.timeOrigin;
      return new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    }, start + ms)));
    const read = (tab: Page) => tab.evaluate(() => {
      const scene = window.cafeScene;
      const ball = scene.getObjectByName("volleyball")!;
      const pip = scene.getObjectByName("players:beach")!.children
        .map(group => group.getObjectByName("pose")!).find(pose => pose.parent!.position.x === 0)!;
      const pos = ball.getWorldPosition(ball.position.clone());
      return { x: pos.x, y: pos.y, hop: pip.position.y, floor: pip.parent!.position.y };
    });
    const paws = (tab: Page, x = 0) => tab.evaluate(x => {
      const actor = window.cafeScene.getObjectByName("players:beach")!.children
        .map(group => group.getObjectByName("pose")!.parent!).find(actor => actor.position.x === x)!;
      const left = actor.getObjectByName("left-paw")!.position;
      const right = actor.getObjectByName("right-paw")!.position;
      const length = Math.max(Math.hypot(left.x + 0.3, left.y - 0.78, left.z),
        Math.hypot(right.x - 0.3, right.y - 0.78, right.z));
      return { length, height: Math.min(left.y, right.y), lead: right.y - left.y,
        width: right.x - left.x, reach: Math.min(left.z, right.z), floor: actor.position.y };
    }, x);
    // Place the resting ball within spike reach of Pip near the net before the rally begins.
    const setupSocket = new WebSocket(`ws://127.0.0.1:${worker.port}/parties/cozy-room-server/beach`);
    await new Promise<void>(resolve => setupSocket.addEventListener("open", () => resolve(), { once: true }));
    setupSocket.send(JSON.stringify({ type: "join", name: "Ref", position: [-4, 0, 0] }));
    await new Promise(resolve => setTimeout(resolve, 100));
    setupSocket.send(JSON.stringify({
      type: "ns_state_set", namespace: "beach", key: "volleyball",
      value: { ...INITIAL_BALL, origin: [-0.6, BALL_RADIUS, -1.8], target: [-0.6, BALL_RADIUS, -1.8] },
    }));
    await new Promise(resolve => setTimeout(resolve, 100));
    setupSocket.close();
    await step(0);
    await page.keyboard.press("k");
    await page.keyboard.press("j");
    for (const tab of guests) {
      await expect(tab.getByRole("region", { name: "Beach volleyball" })).toContainText("Rally 1");
    }
    await step(265);
    for (const tab of guests) {
      await expect.poll(async () => (await paws(tab)).height, { timeout: 15_000 }).toBeGreaterThan(1);
      expect((await paws(tab)).length).toBeLessThanOrEqual(0.360001);
      expect((await paws(tab, junX)).height).toBeLessThan(0.7);
    }
    await peer.screenshot({ path: "smoke-screenshots/peer-set.png" });
    await step(600);
    await controls.getByRole("button", { name: "Jump" }).tap();
    await step(850);
    for (const tab of guests) {
      await expect.poll(() => read(tab)).toMatchObject({ x: -0.6, floor: 0 });
      await expect.poll(async () => (await read(tab)).y).toBeGreaterThan(4);
      await expect.poll(async () => (await read(tab)).hop).toBeGreaterThan(0.75);
    }
    // Start a fresh set, jump, and spike wind-up with keyboard presses so PartyServer's
    // real-time hop, wind-up, and flight timers stay in sync under software WebGL.
    // Wait past PartyServer's 750 ms real-time jump cooldown from the earlier hop before setting up the spike.
    await page.waitForTimeout(800);
    await step(1600);
    await page.keyboard.press("j");
    await expect(page.getByRole("region", { name: "Beach volleyball" })).toContainText("Rally 2");
    await Promise.all(guests.map(tab => tab.evaluate(time => {
      performance.now = () => time - performance.timeOrigin;
    }, start + 2700)));
    await page.keyboard.press("Space");
    await page.evaluate(time => {
      performance.now = () => time - performance.timeOrigin;
    }, start + 2750);
    await page.keyboard.press("k");
    const windupReadyAt = Date.now() + SPIKE_WINDUP_MS - 10;
    await Promise.all([
      peer.evaluate(time => {
        performance.now = () => time - performance.timeOrigin;
      }, start + 3000),
      page.evaluate(({ hold, fire, readyAt }) => {
        performance.now = () => (Date.now() >= readyAt ? fire : hold) - performance.timeOrigin;
      }, { hold: start + 2750, fire: start + 3000, readyAt: windupReadyAt }),
    ]);
    await expect(peer.getByRole("region", { name: "Beach volleyball" })).toContainText("Rally 3", { timeout: 15_000 });
    await step(3130);
    for (const tab of guests) {
      await expect.poll(async () => (await paws(tab)).lead).toBeGreaterThan(0.24);
      expect((await paws(tab)).length).toBeLessThanOrEqual(0.360001);
      expect((await read(tab)).hop).toBeGreaterThan(0.5);
    }
    await peer.screenshot({ path: "smoke-screenshots/peer-spike.png" });
    await step(3300);
    for (const tab of guests) {
      await expect.poll(async () => (await read(tab)).x).toBeGreaterThan(1);
      expect((await read(tab)).y).toBeGreaterThan(BALL_RADIUS);
      expect((await paws(tab)).lead).toBeLessThan(0.15);
    }
    await step(5000);
    for (const tab of guests) {
      await expect.poll(() => read(tab)).toMatchObject({ y: BALL_RADIUS, hop: 0 });
      await expect(tab.getByRole("region", { name: "Beach volleyball" })).toContainText("Free play · Rally 0");
    }
    expect(await read(peer)).toEqual(await read(page));
    expect((await read(peer)).x).toBeGreaterThan(5);
    await page.setViewportSize({ width: 1280, height: 800 });
    await peer.getByRole("button", { name: "Bump / dive · H" }).tap();
    await expect(page.getByRole("region", { name: "Beach volleyball" })).toContainText("Rally 1");
    await step(5240);
    for (const tab of guests) {
      await expect.poll(async () => (await paws(tab, junX)).width).toBeLessThan(0.4);
      expect((await paws(tab, junX)).reach).toBeGreaterThan(0.29);
      expect((await paws(tab, junX)).length).toBeLessThanOrEqual(0.360001);
    }
    await page.screenshot({ path: "smoke-screenshots/peer-bump.png" });
    await step(6480);
    await page.getByRole("button", { name: "Bump / dive · H" }).tap();
    await expect(peer.getByRole("region", { name: "Beach volleyball" })).toContainText("Rally 2");
    await step(6600);
    for (const tab of guests) {
      await expect.poll(async () => (await paws(tab)).reach).toBeGreaterThan(0.32);
      expect((await paws(tab)).width).toBeGreaterThan(0.8);
      expect((await paws(tab)).length).toBeLessThanOrEqual(0.360001);
      expect((await paws(tab)).floor).toBe(0);
    }
    await peer.screenshot({ path: "smoke-screenshots/peer-dive.png" });
    await step(7080);
    for (const tab of guests) {
      await expect.poll(async () => (await paws(tab)).reach).toBeLessThan(0.2);
    }
    await page.keyboard.press("l");
    await step(7330);
    for (const tab of guests) {
      await expect.poll(async () => (await paws(tab)).width).toBeGreaterThan(1.06);
      expect((await paws(tab)).height).toBeGreaterThan(0.98);
      expect((await paws(tab)).length).toBeLessThanOrEqual(0.360001);
      expect((await read(tab)).hop).toBeGreaterThan(0.75);
    }
    await peer.screenshot({ path: "smoke-screenshots/peer-block.png" });
  } finally {
    await peerContext.close();
    await worker.stop();
  }
});

test.describe("desktop sand controls", () => {
  test.use({ hasTouch: false, viewport: { width: 1280, height: 800 } });

  test("walking off court keeps the dock until the boardwalk", async ({ page }) => {
    await page.routeWebSocket("**/parties/cozy-room-server/**", () => {});
    await enter(page, -4.4, 0);
    const dock = page.getByRole("region", { name: "Beach volleyball" });
    const controls = dock.getByRole("group", { name: "Volleyball controls" });
    const jump = controls.getByRole("button", { name: "Jump" });
    await expect(jump).toBeEnabled();
    await page.keyboard.down("a");
    await page.waitForFunction(() => window.cafeScene.getObjectByName("local-player")!.position.x < -4.7);
    await page.keyboard.up("a");
    await expect(jump).toBeDisabled();
    await expect(controls.locator("button:disabled")).toHaveCount(6);
    await expect(dock).toContainText("Step inside the court lines");
    await page.screenshot({ path: "smoke-screenshots/volleyball-sand-desktop.png" });
    await page.keyboard.down("a");
    await expect(dock).toHaveCount(0);
    await page.keyboard.up("a");
    await page.keyboard.down("d");
    await page.waitForFunction(() => window.cafeScene.getObjectByName("local-player")!.position.x > -7.0);
    await page.keyboard.up("d");
    await expect(jump).toBeDisabled();
    await page.keyboard.down("d");
    await expect(jump).toBeEnabled();
    await page.keyboard.up("d");
  });
});

test("off-court guests keep normal keyboard input with the volleyball pad visible", async ({ page }) => {
  await page.clock.install();
  await page.routeWebSocket("**/parties/cozy-room-server/**", () => {});
  await enter(page, -1.8, 3.3);
  const controls = page.getByRole("group", { name: "Volleyball controls" });
  await expect(controls).toBeVisible();
  await expect(controls.locator("button:disabled")).toHaveCount(6);
  expect(await page.evaluate(() => [" ", "j", "k", "l", "h", "g"].every(key =>
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key, cancelable: true, bubbles: true })),
  ))).toBe(true);
  await page.keyboard.down("w");
  await expect(controls.getByRole("button", { name: "Jump" })).toBeEnabled();
  await page.keyboard.up("w");
  const emotes = page.getByRole("button", { name: "Emotes", exact: true });
  await emotes.click();
  await page.keyboard.press("Escape");
  await expect(emotes).toBeFocused();
  await page.keyboard.down("g");
  await expect(page.getByRole("button", { name: "Send over · G" })).toHaveAttribute("data-pressed", "true");
  await page.keyboard.up("g");
  const chat = page.getByRole("textbox", { name: "Spatial chat" });
  await chat.pressSequentially("gh");
  await expect(chat).toHaveValue("gh");
  const records = page.getByRole("button", { name: "Records" });
  await records.click();
  const panel = page.getByRole("group", { name: "Volleyball records" });
  await panel.focus();
  expect(await panel.evaluate(element => [" ", "ArrowUp", "ArrowDown"].every(key =>
    element.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })),
  ))).toBe(true);
  await page.keyboard.press("Escape");
  await expect(records).toHaveAttribute("aria-expanded", "false");
  await records.focus();
  await page.keyboard.press("Enter");
  await expect(chat).toBeFocused();
  await expect(records).toHaveAttribute("aria-expanded", "false");
  await records.focus();
  await page.keyboard.press("Space");
  await expect(records).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Escape");
  await expect(records).toBeFocused();
  await page.keyboard.down("h");
  await expect(page.getByRole("button", { name: "Bump / dive · H" })).toHaveAttribute("data-pressed", "true");
  await page.keyboard.up("h");
  await page.keyboard.press("Space");
  await expect(records).toHaveAttribute("aria-expanded", "true");
  await records.click();
  await expect(records).not.toBeFocused();
  const menu = page.getByRole("button", { name: "Menu", exact: true });
  await menu.press("Space");
  const menuPanel = page.getByRole("region", { name: "Cafe menu" });
  const roomsToggle = menuPanel.locator("summary", { hasText: "Rooms" });
  await roomsToggle.press("Space");
  await expect(menuPanel.getByRole("button", { name: "The Hearth & Mug Tavern" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menuPanel).toBeHidden();
  const tips = page.getByRole("button", { name: "Volleyball tips" });
  await tips.click();
  await expect(tips).not.toBeFocused();
  await pauseBeforeWalking(page);
  await page.keyboard.press("Space");
  await page.clock.fastForward(400);
  await expect.poll(() => page.evaluate(() =>
    window.cafeScene.getObjectByName("local-player")!.getObjectByName("pose")!.position.y,
  )).toBeGreaterThan(0.9);
});

test("spike wind-up pose stays within plush arm reach and does not block the follow-up spike", () => {
  const pose = new CourtPose();
  pose.windupSpike(1000, 1000, 900);
  for (const side of [-1, 1]) {
    const shoulder = new Vector3(side * 0.3, 0.78, 0);
    for (let age = 1; age <= 489; age += 20) {
      pose.update(1000 + age, true);
      const paw = courtPaw(pose, side);
      const length = paw.distanceTo(shoulder);
      expect(length).toBeLessThanOrEqual(0.36 + 1e-6);
      expect(length).toBeGreaterThanOrEqual(0.31 - 1e-6);
    }
  }
  pose.update(1140, true);
  expect(courtPaw(pose, 1).y - courtPaw(pose, -1).y).toBeGreaterThan(0.15);
  pose.play({ hit: "spike", launchedAt: 1220 }, 1220, 900);
  pose.update(1480, true);
  expect(pose.rock).toBeGreaterThan(0.2);
});

test("PartyServer enforces spike wind-up and reach, rejecting premature or distant spikes", async () => {
  const worker = await unstable_dev("party/room.ts", {
    port: 0, persist: false, logLevel: "error",
    experimental: { disableExperimentalWarning: true, disableDevRegistry: true },
  });
  const spiker = new WebSocket(`ws://127.0.0.1:${worker.port}/parties/cozy-room-server/beach`);
  const peer = new WebSocket(`ws://127.0.0.1:${worker.port}/parties/cozy-room-server/beach`);
  const spikerHits: string[] = [];
  const peerHits: string[] = [];
  const peerEvents: string[] = [];
  const waitOpen = (ws: WebSocket) => new Promise<void>(resolve => ws.addEventListener("open", () => resolve(), { once: true }));
  spiker.addEventListener("message", event => {
    const frame = JSON.parse(String(event.data));
    if (frame.type === "ns_state_updated" && frame.key === "volleyball" && frame.value?.hit) {
      spikerHits.push(frame.value.hit);
    }
  });
  peer.addEventListener("message", event => {
    const frame = JSON.parse(String(event.data));
    if (frame.type === "ns_state_updated" && frame.key === "volleyball" && frame.value?.hit) {
      peerHits.push(frame.value.hit);
    }
    if (frame.type === "ns_event" && frame.namespace === "beach") {
      peerEvents.push(frame.event === "bump" ? `bump:${frame.payload?.hit}` : frame.event);
    }
  });
  const send = (ws: WebSocket, msg: unknown) => ws.send(JSON.stringify(msg));
  const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
  try {
    await Promise.all([waitOpen(spiker), waitOpen(peer)]);
    send(spiker, { type: "join", name: "Pip", position: [0.2, 0, 0] });
    send(peer, { type: "join", name: "Jun", position: [4, 0, 0] });
    await pause(80);

    const setBall = launchBall("set", INITIAL_BALL, new Vector3(0.2, 0.5, 0), [0.2, 0, 0], false, Date.now(), 0)!;
    const spikeBall = launchBall("spike", setBall, new Vector3(0.2, 3.0, 0), [0.2, 0, 0], true, Date.now() + 600, 0)!;

    // Set the ball near (0.2, 0).
    send(spiker, { type: "ns_state_set", namespace: "beach", key: "volleyball", value: setBall });
    await expect.poll(() => peerHits).toEqual(["set"]);

    // 1. Jump + instant spike WITHOUT wind-up -> rejected by server, restores "set" to spiker, never relayed to peer.
    send(spiker, { type: "ns_event", namespace: "beach", event: "jump", payload: Date.now() });
    await pause(40);
    send(spiker, { type: "ns_state_set", namespace: "beach", key: "volleyball", value: spikeBall });
    send(spiker, { type: "ns_event", namespace: "beach", event: "bump", payload: spikeBall });
    await pause(80);
    expect(peerHits).toEqual(["set"]);
    expect(peerEvents).not.toContain("bump:spike");
    expect(spikerHits.at(-1)).toBe("set");

    // 2. Start wind-up, then attempt spike too early (50ms < SPIKE_WINDUP_MS) -> rejected.
    send(spiker, { type: "ns_event", namespace: "beach", event: "spikeWindup", payload: { at: Date.now() } });
    await pause(50);
    send(spiker, { type: "ns_state_set", namespace: "beach", key: "volleyball", value: spikeBall });
    await pause(80);
    expect(peerHits).toEqual(["set"]);
    expect(peerEvents).toContain("spikeWindup");

    // 3. Wait out the rest of the wind-up (~200ms more, total ~330ms >= SPIKE_WINDUP_MS) while in reach -> accepted!
    await pause(120);
    send(spiker, { type: "ns_state_set", namespace: "beach", key: "volleyball", value: spikeBall });
    send(spiker, { type: "ns_event", namespace: "beach", event: "bump", payload: spikeBall });
    await expect.poll(() => peerHits).toEqual(["set", "spike"]);
    await expect.poll(() => peerEvents).toContain("bump:spike");

    // 4. Out-of-reach spike: move ball to z = 2.6 while spiker is at z = 0, full wind-up -> rejected!
    const farSet = launchBall("set", INITIAL_BALL, new Vector3(0.2, 0.5, 2.6), [0.2, 0, 2.6], false, Date.now(), 0)!;
    send(peer, { type: "ns_state_set", namespace: "beach", key: "volleyball", value: farSet });
    await expect.poll(() => peerHits).toEqual(["set", "spike", "set"]);
    await pause(650);
    send(spiker, { type: "ns_event", namespace: "beach", event: "jump", payload: Date.now() });
    await pause(40);
    send(spiker, { type: "ns_event", namespace: "beach", event: "spikeWindup", payload: { at: Date.now() } });
    await pause(SPIKE_WINDUP_MS + 30);
    send(spiker, { type: "ns_state_set", namespace: "beach", key: "volleyball", value: spikeBall });
    await pause(80);
    expect(peerHits).toEqual(["set", "spike", "set"]);
  } finally {
    spiker.close();
    peer.close();
    await worker.stop();
  }
});

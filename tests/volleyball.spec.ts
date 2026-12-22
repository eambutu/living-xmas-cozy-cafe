import { once } from "node:events";
import { expect, test, type Page } from "@playwright/test";
import { unstable_dev } from "wrangler";
import {
  BUMP_HIT_REACH, BUMP_MAX_HEIGHT, BUMP_REACH, COURT_MAX_X, COURT_MIN_X, bumpFlight, bumpPassQuality, canBumpBall,
  contact, courtAction, finishPlay, flightDurationFor, isLineCall, isNetTapeGraze, JUMP_SERVE_TOSS_PEAK, leaveCourt,
  MAX_SIDE_TOUCHES, netImpact, nextServerId, plushieShot, plushieTurn, returnAnchor, SERVE_TOSS_PEAK, serveFlight,
  serveSpot, serverId, serveTossHeight, type BeachMatch, type Side,
} from "../party/volleyball";
import { CourtPose } from "../src/core/avatars/courtPose";
import { beachRecords, EMPTY_RECORDS } from "../src/content/rooms/beach/records";
import {
  BLOCK_WINDOW_MS, blockBall, groundContactTime, hasHitGround, INITIAL_BALL, launchBall, sanitizeBallState,
} from "../src/content/rooms/beach/ball";
import { shouldBumpSameSide } from "../src/content/rooms/beach/aim";
import { Vector3 } from "three";
import { RELOAD_SNAPSHOT_KEY } from "../src/core/features/presence/reloadSnapshot";
import { clickPoint, connectToParty, observeWorld, project, waitForParty, watchRender } from "./world";

function guest(id: string, side: Side) {
  return { id, position: [side === "west" ? -2 : 4, 0, 0] as [number, number, number] };
}

function serverGuest(match: BeachMatch, id = serverId(match)) {
  return { id, position: serveSpot(match.serving, match.rotation[match.serving], match.size) };
}

function join(match: BeachMatch | null, side: Side, id: string, size = 1) {
  return courtAction(match, guest(id, side), { action: "join", side, size }, 1000)!;
}

function hit(match: BeachMatch, id: string, x: number, z = 0, time = match.deadline - 5000) {
  const actor = match.ball && !match.ball.rally
    ? serverGuest(match, id)
    : guest(id, x > 1 ? "west" : "east");
  return courtAction(match, actor,
    { action: "bump", deadline: match.deadline, x, z }, time)!;
}

function score(match: BeachMatch, fault = false) {
  const flight = hit(match, serverId(match), match.serving === "west" ? 4 : -2, fault ? 3.21 : 0);
  return finishPlay(flight, flight.deadline)!;
}

test("bumps require horizontal and vertical range, block window is tight, and bump timing changes pass quality", () => {
  expect(BLOCK_WINDOW_MS).toBeLessThanOrEqual(300);

  // Horizontal and vertical bump reach checks (tightened so distant players cannot pass/send over).
  expect(BUMP_REACH).toBeLessThanOrEqual(2.0);
  expect(BUMP_HIT_REACH).toBeLessThanOrEqual(1.7);
  const player: [number, number, number] = [-2, 0, 0];
  expect(canBumpBall([-2, 1.2, 0], player)).toBe(true);
  expect(canBumpBall([-2 - 2.0, 1.2, 0], player)).toBe(false);
  expect(canBumpBall([-2 - BUMP_HIT_REACH - 0.1, 1.2, 0], player)).toBe(false);
  expect(canBumpBall([-2, BUMP_MAX_HEIGHT + 0.1, 0], player)).toBe(false);

  // Free-play launchBall rejects out-of-range (including 2.0m away) and too-high bumps/sets.
  const incoming = launchBall("bump", INITIAL_BALL, new Vector3(-2, 0.24, 0), player, false, 1000, 0, {
    target: [4, 0], dive: false, bot: false,
  })!;
  expect(launchBall("bump", INITIAL_BALL, new Vector3(-2 - 2.0, 0.24, 0), player, false, 1000, 0, {
    target: [4, 0], dive: false, bot: false,
  })).toBeNull();
  const incomingWest = { ...incoming, lastSide: "west" as const, launchedAt: 1000, flightDuration: 1.5, velocity: [0, 6.2, 0] as [number, number, number] };
  expect(launchBall("bump", incomingWest, new Vector3(-2 - 2.0, 1.1, 0), player, false, 2000, 1000, {
    target: [4, 0], dive: false, bot: false,
  })).toBeNull();
  expect(launchBall("set", incomingWest, new Vector3(-2 - 2.0, 1.1, 0), player, false, 2000, 1000)).toBeNull();
  expect(launchBall("bump", incomingWest, new Vector3(-2 - BUMP_HIT_REACH - 0.2, 1.1, 0), player, false, 2000, 1000, {
    target: [-0.5, 0], dive: false, bot: false,
  })).toBeNull();
  expect(launchBall("bump", incomingWest, new Vector3(-2, BUMP_MAX_HEIGHT + 0.2, 0), player, false, 2000, 1000, {
    target: [-0.5, 0], dive: false, bot: false,
  })).toBeNull();

  // Timing changes pass quality (sweet vs early vs late).
  expect(bumpPassQuality(1.1, -2.5)).toBe("sweet");
  expect(bumpPassQuality(2.2, -1.0)).toBe("early");
  expect(bumpPassQuality(1.1, 2.0)).toBe("early");
  expect(bumpPassQuality(0.4, -3.0)).toBe("late");

  const sweet = launchBall("bump", incomingWest, new Vector3(-2, 1.1, 0), player, false, 2000, 1000, {
    target: [4.2, 1.5], dive: false, bot: false,
  })!;
  const early = launchBall("bump", incomingWest, new Vector3(-2, 2.2, 0), player, false, 2000, 1000, {
    target: [4.2, 1.5], dive: false, bot: false,
  })!;
  const late = launchBall("bump", incomingWest, new Vector3(-2, 0.4, 0), player, false, 2000, 1000, {
    target: [4.2, 1.5], dive: false, bot: false,
  })!;
  expect(sweet.passQuality).toBe("sweet");
  expect(early.passQuality).toBe("early");
  expect(late.passQuality).toBe("late");
  expect(sweet.target[0]).toBeCloseTo(4.2, 2);
  expect(early.target[0]).toBeLessThan(sweet.target[0]);
  expect(late.target[0]).toBeLessThan(sweet.target[0]);
  expect(early.flightDuration).toBeLessThan(sweet.flightDuration);
  expect(late.flightDuration).toBeGreaterThan(sweet.flightDuration);

  // Scored-match server courtAction enforces bump height/reach and records passQuality.
  let match = join(join(null, "west", "a"), "east", "b");
  match = courtAction(match, serverGuest(match), {
    action: "serve", deadline: match.deadline, x: 4, z: 0, jump: false,
  }, 2000)!;
  const ball = match.ball!;
  // Falling through the sweet spot on east side -> clean sweet pass; distant player (2.0m away) is rejected.
  const sweetAt = ball.launchedAt + Math.round(ball.flightDuration * 850);
  expect(courtAction(match, { id: "b", position: [6.4, 0, 2.0] }, {
    action: "bump", deadline: match.deadline, x: -2, z: 0,
  }, sweetAt)).toBe(match);
  const returned = courtAction(match, guest("b", "east"), {
    action: "bump", deadline: match.deadline, x: -2, z: 0,
  }, sweetAt)!;
  expect(returned.ball?.passQuality).toBe("sweet");

  // High set on east side directly above player b (same side, <1m horizontal, y > BUMP_MAX_HEIGHT) -> rejected by height cap.
  const setMatch = courtAction(match, guest("b", "east"), {
    action: "set", deadline: match.deadline,
  }, sweetAt)!;
  const setBall = setMatch.ball!;
  expect(setBall.hit).toBe("set");
  const apexAt = setBall.launchedAt + Math.round(setBall.flightDuration * 450);
  expect(courtAction(setMatch, guest("b", "east"), {
    action: "bump", deadline: setMatch.deadline, x: -2, z: 0,
  }, apexAt)).toBe(setMatch);
});

test("standing serves and jump serves clear the net, toss higher on hold, and enforce server rules", () => {
  expect(serveTossHeight(0, false)).toBeCloseTo(0.85, 2);
  expect(serveTossHeight(0.24, false)).toBeCloseTo(SERVE_TOSS_PEAK, 2);
  expect(serveTossHeight(0.475, true)).toBeCloseTo(JUMP_SERVE_TOSS_PEAK, 2);
  expect(serveTossHeight(0.475, true)).toBeGreaterThan(serveTossHeight(0.24, false));

  let match = join(join(null, "west", "a"), "east", "b");
  // Match serve spawns behind the service line (baseline), and distant in-court players cannot serve it.
  expect(serveSpot("west")[0]).toBeLessThan(COURT_MIN_X);
  expect(serveSpot("east")[0]).toBeGreaterThan(COURT_MAX_X);
  expect(match.ball?.origin[0]).toBeLessThan(COURT_MIN_X);
  expect(courtAction(match, guest("a", "west"), {
    action: "serve", deadline: match.deadline, x: 4, z: 0, jump: false,
  }, 2000)).toBe(match);
  const standing = courtAction(match, serverGuest(match), {
    action: "serve", deadline: match.deadline, x: 4, z: 0, jump: false,
  }, 2000)!;
  expect(standing.ball?.hit).toBe("serve");
  expect(standing.ball?.rally).toBe(1);
  expect(standing.ball?.sideTouches).toBe(0);
  expect(standing.ball?.origin[1]).toBeCloseTo(1.95, 2);
  expect(netImpact(standing.ball!)).toBeNull();

  const jump = courtAction(match, serverGuest(match), {
    action: "serve", deadline: match.deadline, x: 4, z: 0, jump: true,
  }, 2000)!;
  expect(jump.ball?.hit).toBe("jumpServe");
  expect(jump.ball?.rally).toBe(1);
  expect(jump.ball?.origin[1]).toBeCloseTo(2.75, 2);
  expect(jump.ball!.flightDuration).toBeLessThan(standing.ball!.flightDuration);
  expect(netImpact(jump.ball!)).toBeNull();

  // Direct serveFlight helper clears the net for both short and deep jump serves.
  for (const targetX of [2.5, 4.0, 5.4]) {
    const flight = serveFlight([-3.2, 0.24, 0], targetX, 0, 2000, true);
    expect(netImpact(flight)).toBeNull();
    expect(flight.hit).toBe("jumpServe");
  }

  // Near-net serve targets stay bounded instead of stalling the match.
  const nearNet = serveFlight([-3.2, 0.24, 0], 1.001, 0, 2000, true);
  expect(nearNet.flightDuration).toBeLessThanOrEqual(2.1);

  // Non-server and same-side serve targets are rejected.
  expect(courtAction(match, guest("b", "east"), {
    action: "serve", deadline: match.deadline, x: -2, z: 0, jump: false,
  }, 2000)).toBe(match);
  expect(courtAction(match, guest("a", "west"), {
    action: "serve", deadline: match.deadline, x: -1, z: 0, jump: false,
  }, 2000)).toBe(match);
  // Once rally is in flight, serve action is rejected.
  match = standing;
  expect(courtAction(match, guest("b", "east"), {
    action: "serve", deadline: match.deadline, x: -2, z: 0, jump: false,
  }, 2200)).toBe(match);

  // CourtPose supports serveToss, serve, and jumpServe (which requires a hop).
  const pose = new CourtPose();
  pose.tossServe(1000, 1000);
  pose.update(1120, true);
  expect(pose.weight).toBeGreaterThan(0);

  const groundJumpServe = new CourtPose();
  groundJumpServe.play({ hit: "jumpServe", launchedAt: 2000 }, 2000, -Infinity);
  groundJumpServe.update(2120, true);
  expect(groundJumpServe.weight).toBe(0);

  const airJumpServe = new CourtPose();
  airJumpServe.play({ hit: "jumpServe", launchedAt: 2150 }, 2150, 2000);
  airJumpServe.update(2260, true);
  expect(airJumpServe.weight).toBeGreaterThan(0);
});

test("doubles need four distinct players; only the server can start each rally and side-outs rotate", () => {
  const waiting = join(join(join(null, "west", "W1", 2), "east", "E1", 2), "west", "W2", 2);
  expect(waiting.ball).toBeNull();
  expect(join(waiting, "east", "W1", 2)).toBe(waiting);
  expect(join(waiting, "east", "E2")).toBe(waiting);
  expect(leaveCourt(waiting, "E1")?.teams.east).toEqual([]);
  expect(finishPlay(waiting, waiting.deadline)).toBeNull();
  const match = join(waiting, "east", "E2", 2);
  expect(hit(match, "W2", 4)).toBe(match);
  expect(hit(match, "spectator", 4)).toBe(match);
  expect(hit(match, "W1", NaN)).toBe(match);
  const retained = score(match);
  expect(serverId(retained)).toBe("W1");
  const sideOut = score(retained, true);
  expect(serverId(sideOut)).toBe("E1");
  const rotated = score(sideOut, true);
  expect(serverId(rotated)).toBe("W2");
  expect(serverId(score(rotated, true))).toBe("E2");
  expect(leaveCourt(rotated, "E1")).toBeNull();
});

test("points resolve once at the first net, out or sand contact; a legal return replaces the flight", () => {
  const match = join(join(null, "west", "W"), "east", "E");
  const short = hit(match, "W", 1.2);
  expect(finishPlay(short, short.deadline)?.point).toEqual({ side: "east", reason: "net", rally: 1 });
  expect(score(match, true).point?.reason).toBe("out");
  const flight = hit(match, "W", 4, 3.2, 2000);
  expect(finishPlay(flight, flight.deadline)?.point?.side).toBe("west");
  const inbound = hit(match, "W", 4, 0, 2000);
  const wide = hit(match, "W", 5, 0, 2000);
  expect(returnAnchor(wide.ball!, [1.5, 0, 0])[0]).toBeCloseTo(1.5);
  expect(hit(inbound, "E", -2, 0, 2200)).toBe(inbound);
  expect(hit(inbound, "E", -2, 0, inbound.deadline)).toBe(inbound);
  const returned = hit(inbound, "E", -2, 0, 3500);
  expect(finishPlay(returned, inbound.deadline)).toBe(returned);
  const end = finishPlay(returned, returned.deadline)!;
  expect(end.point).toEqual({ side: "east", reason: "sand", rally: 2 });
  expect(finishPlay(end, returned.deadline)).toBe(end);
  expect(end.longest).toBe(2);
});

test("shared flight scales with distance; match calls distinguish line-in, out, antenna, net mesh, under-net and rotation", () => {
  expect(flightDurationFor([-1, 1.2, 0], 3, 0, false)).toBeLessThan(flightDurationFor([-3.2, 1.2, 0], 5.8, 2.5, false));
  expect(isLineCall([4, 0.24, 3.0])).toBe(false);
  expect(isLineCall([4, 0.24, 3.15])).toBe(true);
  expect(isLineCall([4, 0.24, 3.21])).toBe(false);

  // Net mesh hit vs under-net pass vs antenna fault vs legal net-tape graze.
  const meshShot = {
    origin: [-1, 1.5, 0] as [number, number, number],
    target: [3, 0.24, 0] as [number, number, number],
    velocity: [4, 2.94, 0] as [number, number, number],
    flightDuration: 1, launchedAt: 1000, rally: 1, lastSide: "east" as Side,
  };
  expect(netImpact(meshShot)?.kind).toBe("mesh");
  expect(contact(meshShot)).toMatchObject({ side: "east", reason: "net", callKind: "net" });

  // Early steep return near the net clears at center crossing but clips the tape before center crosses.
  const earlyTapeStrike = {
    origin: [0.5, 1.0, 0] as [number, number, number],
    target: [3.5, 0.24, 0] as [number, number, number],
    velocity: [2, 7.1, 0] as [number, number, number],
    flightDuration: 1.5, launchedAt: 1000, rally: 1, lastSide: "east" as Side,
  };
  expect(netImpact(earlyTapeStrike)?.kind).toBe("mesh");
  expect(isNetTapeGraze(earlyTapeStrike)).toBe(false);
  expect(contact(earlyTapeStrike)).toMatchObject({ side: "east", reason: "net", callKind: "net" });

  const underShot = {
    origin: [-1, 0.6, 0] as [number, number, number],
    target: [3, 0.24, 0] as [number, number, number],
    velocity: [4, 1.1, 0] as [number, number, number],
    flightDuration: 1, launchedAt: 1000, rally: 1, lastSide: "east" as Side,
  };
  expect(netImpact(underShot)?.kind).toBe("under");
  expect(contact(underShot)).toMatchObject({ side: "east", reason: "net", callKind: "under-net" });

  const antennaShot = bumpFlight([-3.2, 1.2, 3.3], 4, 3.3, 1000, 1);
  expect(netImpact(antennaShot)?.kind).toBe("antenna");
  expect(contact(antennaShot)).toMatchObject({ side: "east", reason: "out", callKind: "antenna" });

  // Legal net-tape graze clears NET_TOP within the 0.12m tape zone.
  const tapeShot = {
    origin: [-1, 1.5, 0] as [number, number, number],
    target: [3, 0.24, 0] as [number, number, number],
    velocity: [4, 4.16, 0] as [number, number, number],
    flightDuration: 1, launchedAt: 1000, rally: 1, lastSide: "east" as Side,
  };
  expect(netImpact(tapeShot)).toBeNull();
  expect(isNetTapeGraze(tapeShot)).toBe(true);
  expect(contact(tapeShot)).toMatchObject({ side: "west", reason: "sand", callKind: "in" });

  // A descending shot that clears the net plane at center crossing and grazes the tape after crossing stays in play.
  const descendingGraze = {
    origin: [-1, 2.0, 0] as [number, number, number],
    target: [2, 0.24, 0] as [number, number, number],
    velocity: [2, 4.72, 0] as [number, number, number],
    flightDuration: 1.5, launchedAt: 1000, rally: 1, lastSide: "east" as Side,
  };
  expect(netImpact(descendingGraze)).toBeNull();
  expect(contact(descendingGraze)).toMatchObject({ side: "west", reason: "sand", callKind: "in" });

  // 2v2 serve rotation tracks nextServerId, sideOut flag, and alternating service lanes.
  const doubles = join(join(join(join(null, "west", "W1", 2), "west", "W2", 2), "east", "E1", 2), "east", "E2", 2);
  expect(serverId(doubles)).toBe("W1");
  expect(nextServerId(doubles, "west")).toBe("W2");
  expect(nextServerId(doubles, "east")).toBe("E1");
  expect(doubles.ball?.origin[2]).toBeLessThan(0);

  const lineHit = hit(doubles, "W1", 4, 3.15, 2000);
  const held = finishPlay(lineHit, lineHit.deadline)!;
  expect(held.call).toMatchObject({ kind: "line-in", side: "west", sideOut: false });
  expect(serverId(held)).toBe("W1");

  const outHit = hit(held, "W1", 4, 3.4, 4000);
  const rotatedEast = finishPlay(outHit, outHit.deadline)!;
  expect(rotatedEast.call).toMatchObject({ kind: "out", side: "east", sideOut: true });
  expect(serverId(rotatedEast)).toBe("E1");
  expect(nextServerId(rotatedEast, "east")).toBe("E2");
  expect(rotatedEast.ball?.origin[2]).toBeLessThan(0);

  const eastFault = hit(rotatedEast, "E1", -2, 3.4, 6000);
  const rotatedWest = finishPlay(eastFault, eastFault.deadline)!;
  expect(rotatedWest.call).toMatchObject({ kind: "out", side: "west", sideOut: true });
  expect(serverId(rotatedWest)).toBe("W2");
  expect(nextServerId(rotatedWest, "west")).toBe("W1");
  expect(rotatedWest.ball?.origin[2]).toBeGreaterThan(0);
});

test("matches cap touches per side at three: a fourth touch loses the rally while blocks do not count", () => {
  const match = join(join(join(join(null, "west", "W1", 2), "west", "W2", 2), "east", "E1", 2), "east", "E2", 2);
  // Serve cannot stay on the server's own side.
  expect(courtAction(match, guest("W1", "west"), { action: "bump", deadline: match.deadline, x: -0.5, z: 0 }, 2000)).toBe(match);
  const served = hit(match, "W1", 4, 0, 2000);
  expect(served.ball?.sideTouches).toBe(0);

  // Receiving team: 1st, 2nd, and 3rd same-side contacts increment sideTouches up to MAX_SIDE_TOUCHES (3).
  const first = courtAction(served, guest("E1", "east"), { action: "bump", deadline: served.deadline, x: 2.5, z: 0.5 }, 3500)!;
  expect(first.ball?.lastSide).toBe("east");
  expect(first.ball?.sideTouches).toBe(1);
  const second = courtAction(first, { id: "E2", position: [2.5, 0, 0.5] }, { action: "bump", deadline: first.deadline, x: 2.2, z: 0 }, 4400)!;
  expect(second.ball?.lastSide).toBe("east");
  expect(second.ball?.sideTouches).toBe(2);
  const thirdSameSide = courtAction(second, { id: "E1", position: [2.2, 0, 0] }, { action: "bump", deadline: second.deadline, x: 2.4, z: 0 }, 5400)!;
  expect(thirdSameSide.ball?.lastSide).toBe("east");
  expect(thirdSameSide.ball?.sideTouches).toBe(MAX_SIDE_TOUCHES);
  expect(thirdSameSide.point).toBeNull();

  // Out-of-reach or non-team players cannot trigger a 4th-touch fault.
  expect(courtAction(thirdSameSide, { id: "E2", position: [6.4, 0, 3] }, { action: "bump", deadline: thirdSameSide.deadline, x: -2, z: 0 }, 6400)).toBe(thirdSameSide);
  expect(courtAction(thirdSameSide, { id: "spectator", position: [2.4, 0, 0] }, { action: "bump", deadline: thirdSameSide.deadline, x: -2, z: 0 }, 6400)).toBe(thirdSameSide);

  // A 4th touch loses the rally immediately, whether aimed across the net or same-side.
  for (const targetX of [-2, 2.5]) {
    const fault = courtAction(thirdSameSide, { id: "E2", position: [2.4, 0, 0] }, { action: "bump", deadline: thirdSameSide.deadline, x: targetX, z: 0 }, 6400)!;
    expect(fault.point).toEqual({ side: "west", reason: "4 touches", rally: 4 });
    expect(fault.score).toEqual({ west: 1, east: 0 });
    expect(fault.serving).toBe("west");
    expect(fault.ball?.rally).toBe(0);
  }

  // A 4th touch on match point awards the win immediately.
  const matchPoint: BeachMatch = { ...thirdSameSide, score: { west: 6, east: 0 } };
  const wonByFault = courtAction(matchPoint, { id: "E2", position: [2.4, 0, 0] }, { action: "bump", deadline: matchPoint.deadline, x: -2, z: 0 }, 6400)!;
  expect(wonByFault.winner).toBe("west");
  expect(wonByFault.score).toEqual({ west: 7, east: 0 });
  expect(wonByFault.point?.reason).toBe("4 touches");

  // A plushie teammate covers a 3rd touch (sideTouches 2) but does not jog in to commit a 4th-touch fault.
  const bearTeams = { ...thirdSameSide.teams, east: ["bear:east:1", "E1"] };
  expect(plushieTurn({ ...second, teams: bearTeams })?.id).toBe("bear:east:1");
  expect(plushieTurn({ ...thirdSameSide, teams: bearTeams })).toBeNull();

  // 3rd contact crossing over the net is legal and resets sideTouches to 0.
  const over = courtAction(second, { id: "E1", position: [2.2, 0, 0] }, { action: "bump", deadline: second.deadline, x: -2, z: 0 }, 5400)!;
  expect(over.ball?.lastSide).toBe("west");
  expect(over.ball?.sideTouches).toBe(0);

  // West net blocker stuffs the incoming East shot back onto East's court as it crosses NET_X.
  const crossMs = Math.round(((1 - over.ball!.origin[0]) / over.ball!.velocity[0]) * 1000);
  const blocked = courtAction(over, { id: "W2", position: [0.4, 0, 0] }, { action: "block", deadline: over.deadline }, 5400 + crossMs)!;
  expect(blocked.ball?.hit).toBe("block");
  expect(blocked.ball?.lastSide).toBe("east");
  expect(blocked.ball?.sideTouches).toBe(0);

  // A soft block staying on the blocker's own side does not count toward their 3-touch cap.
  const soft = courtAction(over, { id: "W2", position: [0.4, 0, 0] }, { action: "block", deadline: over.deadline, x: -0.5, z: 0.2 }, 5400 + crossMs)!;
  expect(soft.ball?.hit).toBe("block");
  expect(soft.ball?.lastSide).toBe("west");
  expect(soft.ball?.sideTouches).toBe(0);
  const w1 = courtAction(soft, { id: "W1", position: [-0.5, 0, 0.2] }, { action: "bump", deadline: soft.deadline, x: -0.4, z: 0 }, 5400 + crossMs + 900)!;
  expect(w1.ball?.sideTouches).toBe(1);
  const w2 = courtAction(w1, { id: "W2", position: [-0.4, 0, 0] }, { action: "bump", deadline: w1.deadline, x: -0.6, z: 0 }, 5400 + crossMs + 1900)!;
  expect(w2.ball?.sideTouches).toBe(2);
  const w3 = courtAction(w2, { id: "W1", position: [-0.6, 0, 0] }, { action: "bump", deadline: w2.deadline, x: -0.5, z: 0 }, 5400 + crossMs + 2900)!;
  expect(w3.ball?.sideTouches).toBe(3);
  expect(w3.point).toBeNull();
  const w4 = courtAction(w3, { id: "W2", position: [-0.5, 0, 0] }, { action: "bump", deadline: w3.deadline, x: 4, z: 0 }, 5400 + crossMs + 3900)!;
  expect(w4.point).toEqual({ side: "east", reason: "4 touches", rally: 8 });
  expect(w4.serving).toBe("east");
});

test("scored matches support set, spike (with touch count & net/out calls), and net blocks on spikes", () => {
  const match = join(join(join(join(null, "west", "W1", 2), "west", "W2", 2), "east", "E1", 2), "east", "E2", 2);
  // Cannot set or spike on an unserved ball (rally === 0).
  expect(courtAction(match, guest("W1", "west"), { action: "set", deadline: match.deadline }, 2000)).toBe(match);
  expect(courtAction(match, guest("W1", "west"), { action: "spike", deadline: match.deadline }, 2000)).toBe(match);

  const served = hit(match, "W1", 4, 0, 2000);
  // East receives with a same-side bump to the net (1st touch), sets (2nd touch), then spikes (3rd touch).
  const bumped = courtAction(served, guest("E1", "east"), { action: "bump", deadline: served.deadline, x: 2.2, z: 0 }, 3500)!;
  expect(bumped.ball?.sideTouches).toBe(1);

  const setUp = courtAction(bumped, { id: "E2", position: [2.2, 0, 0] }, { action: "set", deadline: bumped.deadline }, 4400)!;
  expect(setUp.ball?.hit).toBe("set");
  expect(setUp.ball?.lastSide).toBe("east");
  expect(setUp.ball?.sideTouches).toBe(2);

  // E1 spikes the set in the sweet spot (~3.0m height) across the net, resetting sideTouches to 0.
  const spiked = courtAction(setUp, { id: "E1", position: [2.2, 0, 0] }, { action: "spike", deadline: setUp.deadline }, 4720)!;
  expect(spiked.ball?.hit).toBe("spike");
  expect(spiked.ball?.lastSide).toBe("west");
  expect(spiked.ball?.sideTouches).toBe(0);
  expect(spiked.ball?.velocity[1]).toBeLessThan(0);

  // West net blocker stuffs the incoming scored-match spike back onto East's court.
  const crossMs = Math.round(((1 - spiked.ball!.origin[0]) / spiked.ball!.velocity[0]) * 1000);
  const stuffed = courtAction(spiked, { id: "W2", position: [0.4, 0, 0] }, { action: "block", deadline: spiked.deadline }, 4720 + crossMs)!;
  expect(stuffed.ball?.hit).toBe("block");
  expect(stuffed.ball?.lastSide).toBe("east");
  expect(stuffed.ball?.sideTouches).toBe(0);
});

test("free play counts sets and same-side bumps toward the three-touch cap and blocks a fourth touch", () => {
  const player: [number, number, number] = [-0.5, 0, 0];
  let ball = INITIAL_BALL;
  let now = 1000;
  // Three consecutive sets increment sideTouches 1 -> 2 -> 3.
  for (let touch = 1; touch <= MAX_SIDE_TOUCHES; touch++) {
    const next = launchBall("set", ball, new Vector3(-0.5, 1.0, 0), player, false, now, now - 600);
    expect(next).not.toBeNull();
    expect(next!.hit).toBe("set");
    expect(next!.rally).toBe(touch);
    expect(next!.sideTouches).toBe(touch);
    expect(sanitizeBallState(next, now).sideTouches).toBe(touch);
    ball = next!;
    now += 600;
  }
  // A 4th touch on the same side (set, bump, send, or spike) is rejected while the ball is in flight.
  expect(launchBall("set", ball, new Vector3(-0.5, 2.5, 0), player, false, now, now - 600)).toBeNull();
  expect(launchBall("bump", ball, new Vector3(-0.5, 2.5, 0), player, false, now, now - 600, {
    target: [3, 0], dive: false, bot: false,
  })).toBeNull();
  expect(launchBall("spike", ball, new Vector3(-0.5, 2.8, 0), player, true, now, now - 600)).toBeNull();
  // In scored matches, launchBall still allows emitting the 4th bump so the server awards the 4-touch fault.
  expect(launchBall("bump", ball, new Vector3(-0.5, 2.5, 0), player, false, now, now - 600, {
    target: [3, 0], dive: false, bot: false, inMatch: true,
  })).not.toBeNull();

  // Normal 3-touch play (bump -> set -> spike) succeeds and resets sideTouches across the net.
  const pass = launchBall("bump", INITIAL_BALL, new Vector3(-1.5, 0.5, 0), [-1.5, 0, 0], false, 5000, 0, {
    target: [-0.5, 0], dive: false, bot: false,
  })!;
  expect(pass.sideTouches).toBe(1);
  const set = launchBall("set", pass, new Vector3(-0.5, 1.2, 0), player, false, 5600, 5000)!;
  expect(set.sideTouches).toBe(2);
  expect(shouldBumpSameSide({ ball: set, settled: false, now: 6200, inMatch: false })).toBe(false);
  const spike = launchBall("spike", set, new Vector3(-0.5, 2.8, 0), player, true, 6200, 5600)!;
  expect(spike.rally).toBe(3);
  expect(spike.sideTouches).toBe(0);
  // A cross-net shot cannot be touched again on the hitter's side before crossing (or after a net rebound).
  expect(launchBall("bump", spike, new Vector3(-0.2, 2.0, 0), player, false, 6800, 6200, {
    target: [3, 0], dive: false, bot: false,
  })).toBeNull();

  // Blocks do not count toward the three-touch limit.
  const blocked = blockBall(spike, new Vector3(1.1, 2.5, 0), [1.4, 0, 0], 6400, 0)!;
  expect(blocked.sideTouches).toBe(0);
  expect(blocked.rally).toBe(4);
});

test("hitting the ground resets the free-play rally count and side touches", () => {
  const player: [number, number, number] = [-0.5, 0, 0];
  let ball = INITIAL_BALL;
  let now = 1000;
  for (let touch = 1; touch <= MAX_SIDE_TOUCHES; touch++) {
    ball = launchBall("set", ball, new Vector3(-0.5, 1.0, 0), player, false, now, now - 600)!;
    now += 600;
  }
  expect(ball.rally).toBe(3);
  expect(ball.sideTouches).toBe(3);
  const landingSec = groundContactTime(ball);
  expect(landingSec).toBeCloseTo(ball.flightDuration);
  expect(hasHitGround(ball, landingSec - 0.05)).toBe(false);
  expect(hasHitGround(ball, landingSec)).toBe(true);

  // Once the ball hits the sand (even well within 5s of launch), the next hit starts a fresh rally at 1.
  const afterLanding = ball.launchedAt + Math.ceil(landingSec * 1000) + 50;
  const fresh = launchBall("set", ball, new Vector3(-0.5, 0.24, 0), player, false, afterLanding, ball.launchedAt)!;
  expect(fresh.rally).toBe(1);
  expect(fresh.sideTouches).toBe(1);
});

test("deuce requires a two-point lead, then resets for a rematch with the other team serving", () => {
  let match = join(join(null, "east", "E"), "west", "W");
  for (let i = 0; i < 12; i++) match = score(match, true);
  match = score(match);
  expect(match.score).toEqual({ west: 7, east: 6 });
  expect(match.winner).toBeNull();
  const win = score(match);
  expect(win.winner).toBe("west");
  const rematch = finishPlay(win, win.deadline)!;
  expect(rematch.score).toEqual({ west: 0, east: 0 });
  expect(serverId(rematch)).toBe("E");
  expect(finishPlay(rematch, rematch.deadline)).toBeNull();
});

function fill(match: BeachMatch, id: string) {
  return courtAction(match, guest(id, "west"), { action: "fill" }, 2000)!;
}

test("only queued guests can fill; mixed doubles keep their seats and rotate through bear servers", () => {
  const lobby = join(join(null, "west", "W", 2), "east", "E", 2);
  expect(fill(lobby, "observer")).toBe(lobby);
  const mixed = fill(lobby, "W");
  expect(mixed.teams).toEqual({ west: ["W", "bear:west:1"], east: ["E", "bear:east:1"] });
  expect(fill(mixed, "E")).toBe(mixed);
  expect(plushieShot(mixed, 2000)).toBeNull();
  const west = score(score(mixed, true), true);
  expect(serverId(west)).toBe("bear:west:1");
  expect(hit(west, "W", 4)).toBe(west);
  const serve = plushieShot(west, west.deadline - 60_000)!;
  expect(serve.next.ball?.rally).toBe(1);
  expect(serve.next.ball?.hitterId).toBe("bear:west:1");
  expect(contact(serve.next.ball!).reason).toBe("sand");
  const returned = hit(serve.next, "E", -2, 1, serve.at + 1500);
  expect(returned.ball?.hitterId).toBe("E");
  expect(plushieTurn(returned)?.id).toBe("bear:west:1");
  const early = hit(returned, "W", 4, 0, serve.at + 2700);
  expect(early.ball?.rally).toBe(3);
  expect(plushieTurn(early)).toBeNull();
  const east = finishPlay(returned, returned.deadline)!;
  expect(serverId(east)).toBe("bear:east:1");
  expect(plushieShot(east, returned.deadline)?.next.ball?.lastSide).toBe("west");
  const solo = leaveCourt(east, "E")!;
  expect(solo.teams.east).toEqual(["bear:east:0", "bear:east:1"]);
  expect(leaveCourt(solo, "W")).toBeNull();

  const coop = join(join(null, "west", "W", 2), "west", "W2", 2);
  expect(fill(coop, "W2").teams.west).toEqual(["W", "W2"]);
  expect(fill(join(coop, "east", "E", 2), "E").teams.east).toEqual(["E", "bear:east:1"]);
});

test("bear-only points count on the scoreboard but do not earn a guest rally record", () => {
  let match = fill(join(null, "east", "E", 2), "E");
  let now = 2000;
  for (let i = 0; i < 7; i++) {
    let shot = plushieShot(match, now);
    while (shot && shot.next.ball!.rally < 10) {
      match = shot.next;
      shot = plushieShot(match, shot.at);
    }
    now = match.deadline;
    match = finishPlay(match, now)!;
    expect(match.longest).toBe(0);
  }
  expect(match.winner).toBe("west");
});

for (const size of [1, 2] as const) {
  test(`solo ${size}v${size}: steady human returns can win seven playable rallies`, () => {
    let match = fill(join(null, "west", "W", size), "W");
    let now = 2000;
    for (let point = 1; point <= 7; point++) {
      match = hit(match, "W", 4, 0, now + 1000);
      for (let rally = 1; rally < 10; rally++) {
        const bear = plushieShot(match, match.ball!.launchedAt);
        if (!bear) break;
        expect(contact(bear.next.ball!).reason).toBe("sand");
        expect(bear.at).toBeLessThan(match.deadline);
        const [tx, , tz] = bear.next.ball!.target;
        match = courtAction(bear.next, { id: "W", position: [tx, 0, tz] }, {
          action: "bump", deadline: bear.next.deadline, x: 4, z: 0,
        }, bear.at + Math.round(bear.next.ball!.flightDuration * 850))!;
        expect(match.ball?.lastSide).toBe("east");
      }
      now = match.deadline;
      match = finishPlay(match, now)!;
      expect(match.score).toEqual({ west: point, east: 0 });
    }
    expect(match.winner).toBe("west");
    expect(match.longest).toBeGreaterThan(3);
    expect(plushieShot(match, now)).toBeNull();
    const rematch = finishPlay(match, match.deadline)!;
    expect(plushieShot(rematch, match.deadline)?.next.ball?.lastSide).toBe("west");
    expect(leaveCourt(rematch, "W")).toBeNull();
  });
}

test("records bound both rankings and merge personal bests without counting a name twice", () => {
  let ranked = EMPTY_RECORDS;
  for (let i = 1; i <= 60; i++) {
    ranked = beachRecords(ranked, { winners: ["Jun", "Jun", "Guest" + i], players: ["Pip", "Guest" + i], longest: i });
  }
  expect(ranked.wins).toHaveLength(48);
  expect(ranked.rallies).toHaveLength(8);
  expect(ranked.wins[0]).toEqual({ name: "Jun", value: 60 });
  expect(ranked.rallies).toContainEqual({ name: "Pip", value: 60 });
  const repeat = beachRecords(ranked, { winners: ["Guest60"], players: ["Guest60"], longest: 1 });
  expect(repeat.wins[1]).toEqual({ name: "Guest60", value: 2 });
  expect(beachRecords({ wins: [null], rallies: "bad" } as never)).toEqual(EMPTY_RECORDS);
});

test.use({ viewport: { width: 900, height: 540 } });

async function visit(page: Page, port: number, east = false, z = 0) {
  await observeWorld(page);
  await connectToParty(page, port);
  await page.addInitScript(({ key, east, z }) => {
    sessionStorage.setItem(key, JSON.stringify({
      roomSlug: "beach", position: [east ? 4 : -2, 0, z], rotationY: 0, name: east ? "Jun" : "Pip",
      color: "#387779", hatColor: "#97435a", avatarId: "honey-bear", heldItem: null, savedAt: Date.now(),
    }));
  }, { key: RELOAD_SNAPSHOT_KEY, east, z });
  await page.goto("/?room=beach", { waitUntil: "domcontentloaded" });
  await waitForParty(page, "beach", 30_000);
  await page.waitForFunction(() => !!window.cafeCamera);
  return page.getByRole("region", { name: "Beach volleyball" });
}

test("server authoritatively awards a point on a fourth same-side touch over WebSocket", async () => {
  const worker = await unstable_dev("party/room.ts", {
    port: 0, persist: false, logLevel: "error",
    experimental: { disableExperimentalWarning: true, disableDevRegistry: true },
  });
  const west = new WebSocket(`ws://127.0.0.1:${worker.port}/parties/cozy-room-server/beach`);
  const east = new WebSocket(`ws://127.0.0.1:${worker.port}/parties/cozy-room-server/beach`);
  let latest: BeachMatch | null = null;
  let westPos: [number, number, number] | null = null;
  west.addEventListener("message", event => {
    const frame = JSON.parse(event.data);
    if (frame.type === "ns_state_updated" && frame.key === "match") latest = frame.value;
    if (frame.type === "player_updated" && frame.player?.name === "Pip") westPos = frame.player.position;
  });
  const emit = (sock: WebSocket, payload: unknown) =>
    sock.send(JSON.stringify({ type: "ns_event", namespace: "beach", event: "court", payload }));
  try {
    await Promise.all([once(west, "open"), once(east, "open")]);
    west.send(JSON.stringify({ type: "join", name: "Pip", position: [-2, 0, 0] }));
    east.send(JSON.stringify({ type: "join", name: "Jun", position: [3, 0, 0] }));
    emit(west, { action: "join", size: 1, side: "west" });
    emit(east, { action: "join", size: 1, side: "east" });
    await expect.poll(() => latest?.ball?.rally).toBe(0);
    // Server starts the serving avatar behind the West service line.
    await expect.poll(() => westPos?.[0]).toBeLessThan(COURT_MIN_X);
    // West serves onto East's side from behind the service line.
    emit(west, { action: "bump", deadline: latest!.deadline, x: 3, z: 0 });
    await expect.poll(() => latest?.ball?.rally).toBe(1);
    // Wait until the serve enters East's tightened hit reach.
    await new Promise(resolve => setTimeout(resolve, 1450));
    for (const expectedTouches of [1, 2, 3]) {
      emit(east, { action: "bump", deadline: latest!.deadline, x: 3, z: 0 });
      await expect.poll(() => latest?.ball?.sideTouches).toBe(expectedTouches);
    }
    // 4th touch on East loses the rally even when aimed across the net.
    emit(east, { action: "bump", deadline: latest!.deadline, x: -2, z: 0 });
    await expect.poll(() => latest?.point).toEqual({ side: "west", reason: "4 touches", rally: 4 });
    expect(latest!.score).toEqual({ west: 1, east: 0 });
  } finally {
    west.close();
    east.close();
    await worker.stop();
  }
});

test("a late free-play bump is not relayed once a scored match starts", async () => {
  const worker = await unstable_dev("party/room.ts", {
    port: 0, persist: false, logLevel: "error",
    experimental: { disableExperimentalWarning: true, disableDevRegistry: true },
  });
  const guest = new WebSocket(`ws://127.0.0.1:${worker.port}/parties/cozy-room-server/beach`);
  const received: string[] = [];
  guest.addEventListener("message", event => {
    const frame = JSON.parse(event.data);
    if (frame.type === "ns_event") received.push(frame.event);
    if (frame.key === "match" && frame.value?.ball) received.push("serve");
  });
  const emit = (event: string, payload: unknown) =>
    guest.send(JSON.stringify({ type: "ns_event", namespace: "beach", event, payload }));
  try {
    await once(guest, "open");
    guest.send(JSON.stringify({ type: "join", name: "Pip", position: [-2, 0, 0] }));
    emit("court", { action: "join", size: 1, side: "west" });
    emit("bump", INITIAL_BALL);
    emit("court", { action: "fill" });
    emit("bump", INITIAL_BALL);
    emit("marker", null);
    await expect.poll(() => received).toEqual(["bump", "serve", "marker"]);
  } finally {
    guest.close();
    await worker.stop();
  }
});

test("the scoreboard opens match setup and both guests see seven points, a rematch and free play", async ({ page, context }) => {
  test.setTimeout(150_000);
  const worker = await unstable_dev("party/room.ts", {
    port: 0, persist: false, logLevel: "error",
    experimental: { disableExperimentalWarning: true, disableDevRegistry: true },
  });
  try {
    const west = await visit(page, worker.port);
    const other = await context.newPage();
    const east = await visit(other, worker.port, true);
    await page.keyboard.press("e");
    await expect(east).toContainText("Free play · Rally 1", { timeout: 12_000 });
    await page.setViewportSize({ width: 1440, height: 900 });
    const start = west.getByRole("button", { name: "Start match" });
    await expect(start).toBeVisible();
    await page.screenshot({ path: "smoke-screenshots/volleyball-start.png" });
    await expect(west.getByRole("button", { name: "Volleyball tips", pressed: true })).toBeVisible();
    await clickPoint(page, [-0.82, 1.4, -5]);
    await expect(start).toHaveAttribute("aria-expanded", "true");
    await page.screenshot({ path: "smoke-screenshots/volleyball-setup.png" });
    await page.keyboard.press("Escape");
    await expect(start).toHaveAttribute("aria-expanded", "false");
    await start.click();
    await west.getByRole("button", { name: /Join West/ }).click();
    await east.getByRole("button", { name: "Join 1v1" }).click();
    await east.getByRole("button", { name: /Join East/ }).click();
    await expect(west).toContainText("West serve: You");
    await expect(start).toHaveCount(0);
    const controls = west.getByRole("group", { name: "Volleyball controls" });
    await expect(controls.getByRole("button", { name: "Serve · H" })).toBeEnabled();
    await expect(controls.getByRole("button", { name: "Bump · H" })).toHaveCount(0);
    await expect(east.getByRole("button", { name: "Bump · H" })).toBeDisabled();
    await expect(east.getByRole("button", { name: "Serve · H" })).toHaveCount(0);
    for (const name of ["Jump", "Block"]) {
      await expect(controls.getByRole("button", { name })).toBeEnabled();
      await expect(east.getByRole("button", { name })).toBeEnabled();
    }
    // Set, Spike, and Send over unlock once the rally is in flight (disabled on initial serve).
    for (const name of ["Set", "Spike", "Send over · G"]) {
      await expect(controls.getByRole("button", { name })).toBeDisabled();
      await expect(east.getByRole("button", { name })).toBeDisabled();
    }
    // Only H / Serve serves: E (bump prop target), G (send over), and J (set) must not serve.
    await expect(page.getByRole("button", { name: "Serve volleyball" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Bump volleyball" })).toHaveCount(0);
    await page.keyboard.press("j");
    await page.keyboard.press("g");
    await page.keyboard.press("e");
    // Allow any accidental server round-trip to arrive before confirming the serve did not start.
    await page.waitForTimeout(300);
    await expect(west).toContainText("West 0 · 0 East · Rally 0");
    await expect(west).toContainText("West serve: You");
    const saved = page.waitForResponse(response =>
      response.url().endsWith("/api/state/beach/volleyball-records") &&
      response.request().method() === "PUT" && response.ok(), { timeout: 60_000 });
    for (let point = 1; point <= 7; point++) {
      await expect(controls.getByRole("button", { name: "Serve · H" })).toBeEnabled();
      if (point === 2) {
        await controls.getByRole("button", { name: "Serve · H" }).click();
      } else if (point === 3) {
        // Hold H to toss high, then jump with Space for a synced jump serve.
        const sawToss = await watchRender(other, "serve-toss", scene =>
          (scene.getObjectByName("volleyball")?.position.y ?? 0) > 1.2);
        await page.keyboard.down("h");
        await page.waitForTimeout(220);
        await page.keyboard.press("Space");
        await page.keyboard.up("h");
        await sawToss();
      } else {
        await page.keyboard.press("h");
      }
      for (const board of [west, east]) {
        await expect(board).toContainText(`West ${point} · 0 East`, { timeout: 10_000 });
      }
      if (point === 1) {
        await page.screenshot({ path: "smoke-screenshots/volleyball.png" });
        await page.setViewportSize({ width: 900, height: 540 });
      }
    }
    await expect(east).toContainText("West wins!");
    expect((await saved).request().postDataJSON().value.wins[0].name).toBe("Pip");
    await expect(east).toContainText("East serve: You", { timeout: 15_000 });
    await expect(west).toContainText("West 0 · 0 East");
    await east.getByRole("button", { name: "Leave" }).click();
    await expect(west).toContainText("Free play · Rally 0");
    await expect(start).toBeVisible();
    await expect(controls.getByRole("button", { name: "Bump / dive · H" })).toBeEnabled();
    await expect(controls.getByRole("button", { name: "Set" })).toBeEnabled();
  } finally {
    await worker.stop();
  }
});

test.describe("phone", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

  test("tapping the scoreboard off court explains where to stand before joining", async ({ page }) => {
    const worker = await unstable_dev("party/room.ts", {
      port: 0, persist: false, logLevel: "error",
      experimental: { disableExperimentalWarning: true, disableDevRegistry: true },
    });
    try {
      const court = await visit(page, worker.port, false, -3.8);
      const controls = court.getByRole("group", { name: "Volleyball controls" });
      const details = court.getByRole("group", { name: "Match details" });
      await expect(controls).toBeInViewport({ ratio: 1 });
      await expect(controls.locator("button:disabled")).toHaveCount(6);
      const tips = court.getByRole("button", { name: "Volleyball tips" });
      await tips.tap();
      await expect(tips).toHaveAttribute("aria-pressed", "false");
      await page.screenshot({ path: "smoke-screenshots/volleyball-offcourt.png" });
      await page.getByTestId("world-canvas").locator("canvas").tap({ position: await project(page, [-0.82, 1.4, -5]) });
      await expect(details).toContainText("Step inside the court lines");
      await expect(court.getByRole("button", { name: "Join West" })).toHaveCount(0);
      await court.getByRole("button", { name: "Close" }).tap();
      await expect(details).toHaveCount(0);
      await expect(controls).toBeVisible();
      await page.getByTestId("world-canvas").locator("canvas").tap({ position: await project(page, [-0.82, 1.4, -5]) });
      await expect(details).toContainText("Step inside the court lines");
      await page.keyboard.down("ArrowDown");
      await expect(court.getByRole("button", { name: "Join West" })).toBeVisible();
      await page.keyboard.up("ArrowDown");
      await expect(controls.getByRole("button", { name: "Jump" })).toBeEnabled();
      await court.getByRole("button", { name: "Close" }).tap();

      const cdp = await page.context().newCDPSession(page);
      const stick = (await page.getByRole("group", { name: "Drag to walk" }).boundingBox())!;
      const x = stick.x + stick.width / 2, y = stick.y + stick.height / 2;
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
      await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: y - 36 }] });
      await expect(controls.locator("button:disabled")).toHaveCount(6);
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await expect(controls).toBeInViewport({ ratio: 1 });
      await expect(tips).toHaveAttribute("aria-pressed", "false");
    } finally {
      await worker.stop();
    }
  });

  test("start a match with AI by touch", async ({ page }) => {
    const worker = await unstable_dev("party/room.ts", {
      port: 0, persist: false, logLevel: "error",
      experimental: { disableExperimentalWarning: true, disableDevRegistry: true },
    });
    try {
      const court = await visit(page, worker.port);
      const start = court.getByRole("button", { name: "Start match" });
      await expect(start).toBeInViewport({ ratio: 1 });
      await page.screenshot({ path: "smoke-screenshots/volleyball-phone.png" });
      await start.tap();
      await expect(court).toContainText("Fill with AI");
      await expect(court.getByRole("button", { name: "1v1" })).toHaveAttribute("aria-pressed", "true");
      await page.screenshot({ path: "smoke-screenshots/volleyball-phone-setup.png" });
      await court.getByRole("button", { name: "Join West" }).tap();
      await expect(court).toContainText("Waiting · 1/2");
      await court.getByRole("button", { name: "Fill with AI" }).tap();
      await expect(court.getByRole("status")).toContainText("West serve: You");
      await expect.poll(() => page.evaluate(() =>
        window.cafeScene.getObjectByName("local-player")!.position.x,
      )).toBeLessThan(COURT_MIN_X);
      await expect(start).toHaveCount(0);
      const serveBtn = court.getByRole("button", { name: "Serve · H" });
      await expect(serveBtn).toBeEnabled();
      await expect(serveBtn).toBeVisible();
      expect((await serveBtn.innerText()).trim()).toBe("Serve");
      await expect(court.getByRole("button", { name: "Send over · G" })).toBeDisabled();
      // Mobile one-thumb jump serve: tap Serve to toss, then tap Jump before strike.
      await serveBtn.tap();
      await court.getByRole("button", { name: "Jump" }).tap();
      await expect(court.getByRole("status")).toContainText("Rally 1", { timeout: 5_000 });
      await expect(court.getByRole("button", { name: "Bump · H" })).toBeVisible();
      await court.getByRole("button", { name: "Leave" }).tap();
      await expect(start).toBeVisible();
    } finally {
      await worker.stop();
    }
  });
});

test("solo doubles: a spectator sees the same plushies, rally, win and disconnect cleanup", async ({ page, context }) => {
  test.setTimeout(150_000);
  const worker = await unstable_dev("party/room.ts", {
    port: 0, persist: false, logLevel: "error",
    experimental: { disableExperimentalWarning: true, disableDevRegistry: true },
  });
  try {
    const results: unknown[] = [];
    page.on("websocket", socket => {
      if (!socket.url().includes("/parties/cozy-room-server/")) return;
      socket.on("framereceived", ({ payload }) => {
        const message = JSON.parse(String(payload));
        if (message.event === "matchWon") results.push(message.payload);
      });
    });
    const west = await visit(page, worker.port);
    await page.setViewportSize({ width: 1152, height: 600 });
    await expect(west).toBeInViewport({ ratio: 1 });
    await expect.poll(async () => (await west.boundingBox())!.x + (await west.boundingBox())!.width / 2).toBeCloseTo(576, 0);
    const box = (await west.boundingBox())!;
    expect(box.y).toBeGreaterThan((await project(page, [-2, 0, 0])).y);
    expect(box.y + box.height).toBeLessThan((await page.getByLabel("Spatial chat", { exact: true }).boundingBox())!.y);
    await page.screenshot({ path: "smoke-screenshots/volleyball-desktop.png" });
    await west.getByRole("button", { name: "Start match" }).click();
    await west.getByRole("button", { name: "2v2" }).click();
    await west.getByRole("button", { name: /Join West/ }).click();
    await expect(west).toContainText("Waiting · 1/4");
    await page.screenshot({ path: "smoke-screenshots/volleyball-fill.png" });
    await west.getByRole("button", { name: "Fill with AI" }).click();
    await expect(west).toContainText("West serve: You");
    await page.screenshot({ path: "smoke-screenshots/volleyball-doubles.png" });
    const other = await context.newPage();
    const spectator = await visit(other, worker.port, true, -2.5);
    await expect(spectator).toContainText("West serve: Pip");
    await clickPoint(other, [-0.82, 1.4, -5]);
    await expect(spectator).toContainText("Match in progress");
    await spectator.getByRole("button", { name: "Close" }).click();
    for (const view of [page, other]) {
      await view.waitForFunction(() => ["bear:west:1", "bear:east:0", "bear:east:1"]
        .every(id => window.cafeScene.getObjectByName(id)));
    }
    const moved = await watchRender(other, "jog", scene =>
      (scene.getObjectByName("bear:east:0")?.position.z ?? -2) > -1);
    await page.keyboard.press("h");
    await moved();
    await Promise.all([west, spectator].map(async board => {
      await expect(board).toContainText("East serve: Cocoa Bot", { timeout: 12_000 });
      await expect(board).toContainText("West 0 · 1 East");
    }));
    // The guest lets the remaining serves go: the partner covers one lane,
    // but cannot play both. No client emits a shot for a bear.
    await Promise.all([west, spectator].map(async board => {
      await expect(board).toContainText("East wins!", { timeout: 65_000 });
      await expect(board).toContainText("West 0 · 7 East");
    }));
    await expect(west).toContainText("West serve: You", { timeout: 15_000 });
    expect(results).toEqual([{ players: ["Pip"], winners: [], longest: 1 }]);
    await page.close();
    await expect(spectator).toContainText("Free play", { timeout: 15_000 });
    await other.waitForFunction(() => !window.cafeScene.getObjectByName("bear:west:1"));
    await spectator.getByRole("button", { name: "Start match" }).click();
    await spectator.getByRole("button", { name: /Join East/ }).click();
    await spectator.getByRole("button", { name: "Fill with AI" }).click();
    await expect(spectator).toContainText("West serve: Maple Bot");
    await spectator.getByRole("button", { name: "Leave" }).click();
    await expect(spectator).toContainText("Free play");
    await other.waitForFunction(() => !window.cafeScene.getObjectByName("bear:west:0"));
  } finally {
    await worker.stop();
  }
});

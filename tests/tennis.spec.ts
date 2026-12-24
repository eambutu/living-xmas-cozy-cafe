import { expect, test, type Page, type WebSocketRoute } from "@playwright/test";
import { once } from "node:events";
import { unstable_dev } from "wrangler";
import {
  TENNIS, leaveTennis, maplePosition, sampleTennis, tennisAction, tennisScore,
  tennisServeCourt, tennisServeZ, tennisServer, tennisTick, type Tennis,
} from "../party/tennis";
import { RELOAD_SNAPSHOT_KEY } from "../src/core/features/presence/reloadSnapshot";
import { clickPoint, connectToParty, hoverPoint, observeWorld, pauseBeforeWalking, waitForParty, watchRender } from "./world";

function guest(id: string, x: number, z = 0) {
  return { id, position: [x, 0, z] as [number, number, number] };
}
const west = guest("Pip", -4);
const east = guest("Jun", 4);
const singles = { action: "join", size: 1 };
const waiting = tennisAction(null, west, singles, 0)!;
const game = tennisAction(waiting, east, singles, 100)!;
const serve = tennisAction(game, west, { action: "drive", deadline: game.deadline }, 200)!;
function drive(game: Tennis, player: typeof west, now: number) {
  return tennisAction(game, player, { action: "drive", deadline: game.deadline }, now)!;
}

test("only the server can start a rally; a serve must bounce and the next shot can be volleyed", () => {
  expect(tennisAction(null, guest("Pat", 0), singles, 1)).toBeNull();
  expect(tennisAction(waiting, guest("Pat", -2), singles, 1)).toBe(waiting);
  expect(drive(game, east, 200)).toBe(game);
  expect(drive(game, guest(west.id, -1), 200)).toBe(game);
  expect(serve.shot?.rally).toBe(1);
  const bounce = serve.shot!.bounce;
  expect(drive(serve, east, bounce - 10)).toBe(serve);
  expect(drive(serve, west, bounce + 500)).toBe(serve);
  expect(drive(serve, guest(east.id, 4, 3), bounce + 500)).toBe(serve);
  expect(drive(serve, guest(east.id, -4), bounce + 500)).toBe(serve);
  expect(drive(serve, guest("Spectator", 4), bounce + 500)).toBe(serve);
  expect(tennisAction(serve, east, { action: "drive", deadline: game.deadline }, bounce + 500)).toBe(serve);
  const returned = drive(serve, east, bounce + 500);
  expect(returned.shot?.rally).toBe(2);
  const volley = drive(returned, guest(west.id, -2), returned.shot!.bounce - 270);
  expect(volley.shot?.rally).toBe(3);
  expect(volley.shot!.origin[1]).toBeGreaterThan(TENNIS.radius);
  expect(drive(volley, east, volley.deadline)).toBe(volley);
});

test("mistiming sends the ball long; two bounces score once, deuce needs two clear", () => {
  const rising = drive(serve, east, serve.shot!.bounce + 300);
  expect(rising.shot!.target[0]).toBeLessThan(-TENNIS.baseline);
  const late = drive(serve, east, serve.deadline - 50);
  expect(late.shot!.target[0]).toBeLessThan(-TENNIS.baseline);
  expect(tennisTick(late, late.deadline)?.point).toEqual({ side: "west", reason: "Out" });
  const returned = drive(serve, east, serve.shot!.bounce + 550);
  const early = drive(returned, guest(west.id, -1), returned.shot!.bounce - 525);
  expect(early.shot!.target[0]).toBeGreaterThan(TENNIS.baseline);
  expect(tennisTick(early, early.deadline)?.point).toEqual({ side: "east", reason: "Out" });
  const pos: [number, number, number] = [0, 0, 0];
  for (const time of [serve.shot!.bounce, serve.deadline]) {
    sampleTennis(serve, time, pos);
    expect(pos[1]).toBeCloseTo(TENNIS.radius);
  }
  expect(tennisTick(serve, serve.deadline - 1)).toBe(serve);
  // Real tennis point progression: 0, 15, 30, 40, Deuce, Ad, back to Deuce, Game win.
  expect(tennisScore(serve)).toBe("West 0-0 East · Games 0-0 · Sets 0-0");
  const p15 = tennisTick(serve, serve.deadline)!;
  expect(p15.phase).toBe("point");
  expect(p15.score).toEqual({ west: 1, east: 0 });
  expect(tennisScore(p15)).toBe("West 15-0 East · Games 0-0 · Sets 0-0");
  expect(tennisTick(p15, p15.deadline)?.score).toEqual(p15.score);
  const deuce = tennisTick({ ...serve, score: { west: 2, east: 3 } }, serve.deadline)!;
  expect(deuce.score).toEqual({ west: 3, east: 3 });
  expect(tennisScore(deuce)).toBe("Deuce · Games 0-0 · Sets 0-0");
  const adWest = tennisTick({ ...serve, score: deuce.score }, serve.deadline)!;
  expect(adWest.phase).toBe("point");
  expect(tennisScore(adWest)).toBe("Ad West · Games 0-0 · Sets 0-0");
  // Losing the point from Ad West returns to Deuce.
  const backToDeuce = tennisTick({ ...early, score: adWest.score }, early.deadline)!;
  expect(backToDeuce.score).toEqual({ west: 3, east: 3 });
  expect(tennisScore(backToDeuce)).toBe("Deuce · Games 0-0 · Sets 0-0");
  const adEast = tennisTick({ ...early, score: backToDeuce.score }, early.deadline)!;
  expect(tennisScore(adEast)).toBe("Ad East · Games 0-0 · Sets 0-0");
  // Winning from Ad West wins the game and rotates the server.
  const gameWon = tennisTick({ ...serve, score: adWest.score }, serve.deadline)!;
  expect(gameWon.phase).toBe("point");
  expect(gameWon.point?.won).toBe("game");
  expect(gameWon.games).toEqual({ west: 1, east: 0 });
  expect(gameWon.score).toEqual({ west: 0, east: 0 });
  expect(gameWon.served).toBe(1);
  expect(tennisScore(gameWon)).toBe("West 0-0 East · Games 1-0 · Sets 0-0");
  // Winning a set by 2 (6-4), entering a 6-6 tiebreak, and winning best-of-3 sets.
  const setWon = tennisTick({ ...serve, games: { west: 5, east: 4 }, score: { west: 3, east: 0 }, served: 9 }, serve.deadline)!;
  expect(setWon.point?.won).toBe("set");
  expect(setWon.sets).toEqual({ west: 1, east: 0 });
  expect(setWon.games).toEqual({ west: 0, east: 0 });
  expect(setWon.served).toBe(10);
  const toTiebreak = tennisTick({ ...serve, games: { west: 5, east: 6 }, score: { west: 3, east: 0 }, served: 11 }, serve.deadline)!;
  expect(toTiebreak.games).toEqual({ west: 6, east: 6 });
  expect(toTiebreak.tiebreak).toBe(true);
  expect(tennisScore(toTiebreak)).toBe("Tiebreak 0-0 · Games 6-6 · Sets 0-0");
  const tbDeuce = tennisTick({ ...serve, games: { west: 6, east: 6 }, score: { west: 6, east: 6 }, tiebreak: true, served: 12 }, serve.deadline)!;
  expect(tbDeuce.phase).toBe("point");
  expect(tbDeuce.score).toEqual({ west: 7, east: 6 });
  expect(tennisScore(tbDeuce)).toBe("Tiebreak 7-6 · Games 6-6 · Sets 0-0");
  const matchWon = tennisTick({
    ...serve, sets: { west: 1, east: 1 }, games: { west: 6, east: 6 },
    score: tbDeuce.score, tiebreak: true, served: 12,
  }, serve.deadline)!;
  expect(matchWon.phase).toBe("won");
  expect(matchWon.point?.won).toBe("match");
  expect(matchWon.sets).toEqual({ west: 2, east: 1 });
  expect(matchWon.games).toEqual({ west: 7, east: 6 });
  expect(tennisScore(matchWon)).toBe("West 7-6 East · Sets 2-1");
  expect(tennisTick(matchWon, matchWon.deadline)).toBeNull();
});

test("deuce and ad serving alternates baseline halves and aims diagonally into the service box", () => {
  const pos: [number, number, number] = [0, 0, 0];
  // West serving at 0-0 (even) -> Deuce court (+Z); serve lands in East's deuce box (-Z).
  expect(tennisServeCourt(game)).toBe("deuce");
  expect(tennisServeZ(game)).toBe(1);
  sampleTennis(game, 0, pos);
  expect(pos[2]).toBe(1);
  expect(drive(game, guest(west.id, -4.5, -1.2), 200)).toBe(game);
  // Even within 1.45m reach of the ball, standing on the wrong half is rejected.
  expect(drive(game, guest(west.id, -4.9, -0.2), 200)).toBe(game);
  const westDeuceDrive = drive(game, guest(west.id, -4.5, 1), 200);
  expect(westDeuceDrive.shot!.target[2]).toBeLessThan(0);
  const westDeuceWide = tennisAction(game, guest(west.id, -4.5, 1), { action: "wide", deadline: game.deadline }, 200)!;
  expect(westDeuceWide.shot!.target[2]).toBeLessThan(westDeuceDrive.shot!.target[2]);
  expect(Math.abs(westDeuceWide.shot!.target[2])).toBeLessThan(TENNIS.singles);
  // West serving at 15-0 (odd) -> Ad court (-Z); serve lands in East's ad box (+Z).
  const westAd: Tennis = { ...game, score: { west: 1, east: 0 } };
  expect(tennisServeCourt(westAd)).toBe("ad");
  expect(tennisServeZ(westAd)).toBe(-1);
  expect(drive(westAd, guest(west.id, -4.5, 1.2), 200)).toBe(westAd);
  expect(drive(westAd, guest(west.id, -4.9, 0.2), 200)).toBe(westAd);
  const westAdDrive = drive(westAd, guest(west.id, -4.5, -1), 200);
  expect(westAdDrive.shot!.target[2]).toBeGreaterThan(0);
  // East serving at 0-0 (Deuce = -Z) and Ad East (Ad = +Z).
  const eastDeuce: Tennis = { ...game, served: 1, score: { west: 0, east: 0 } };
  expect(tennisServer(eastDeuce)).toBe(east.id);
  expect(tennisServeZ(eastDeuce)).toBe(-1);
  const eastDeuceDrive = drive(eastDeuce, guest(east.id, 4.5, -1), 200);
  expect(eastDeuceDrive.shot!.target[2]).toBeGreaterThan(0);
  const eastAd: Tennis = { ...eastDeuce, score: { west: 3, east: 4 } };
  expect(tennisServeCourt(eastAd)).toBe("ad");
  expect(tennisServeZ(eastAd)).toBe(1);
  const eastAdDrive = drive(eastAd, guest(east.id, 4.5, 1), 200);
  expect(eastAdDrive.shot!.target[2]).toBeLessThan(0);
});

test("legacy worker snapshots without sets/games/served stay playable across deploys", () => {
  const legacy = {
    size: 1 as const, teams: { west: [west.id], east: [east.id] }, first: "west" as const,
    score: { west: 1, east: 0 }, phase: "serve" as const, shot: null, point: null, deadline: 1000,
  } as unknown as Tennis;
  expect(tennisServer(legacy)).toBe(east.id);
  expect(tennisServeZ(legacy)).toBe(0);
  expect(tennisScore(legacy)).toBe("West 1 : 0 East");
  const legacyFree = { ...legacy, freePlay: true, score: { west: 0, east: 0 } } as unknown as Tennis;
  expect(tennisServer(legacyFree)).toBe(west.id);
});

test("ball velocity follows the rendered flight and rebound; longer diagonals take longer", () => {
  const pos: [number, number, number] = [0, 0, 0];
  for (const time of [serve.shot!.start + 1200, serve.shot!.bounce + 400, serve.deadline - 200]) {
    sampleTennis(serve, time - 1, pos);
    const before = pos[1];
    sampleTennis(serve, time + 1, pos);
    const measured = (pos[1] - before) / 0.002;
    expect(sampleTennis(serve, time, pos)).toBeCloseTo(measured);
  }
  const now = serve.shot!.bounce + 900;
  const straight = drive(serve, east, now);
  const wide = tennisAction(serve, east, { action: "wide", deadline: serve.deadline }, now)!;
  expect(wide.shot!.bounce).toBeGreaterThan(straight.shot!.bounce);
  const out = drive(serve, east, serve.deadline - 50);
  expect(sampleTennis(out, out.deadline + 1, pos)).toBe(0);
});

test("most reachable drives and wide swings land in across the entire return window", () => {
  for (const incoming of [serve, drive(serve, east, serve.shot!.bounce + 575)]) {
    const shot = incoming.shot!;
    const player = shot.hitter === west.id ? east : west;
    for (const action of ["drive", "wide"]) {
      let inside = 0;
      let outside = 0;
      for (let now = shot.start; now < incoming.deadline; now += 10) {
        const hit = tennisAction(incoming, player, { action, deadline: incoming.deadline }, now)!;
        if (hit === incoming) continue;
        const [x, , z] = hit.shot!.target;
        if (Math.abs(x) <= TENNIS.baseline && Math.abs(z) <= TENNIS.singles) inside++;
        else outside++;
      }
      expect(outside).toBeGreaterThan(0);
      expect(inside + outside).toBeGreaterThanOrEqual(TENNIS.bounceMs / 10);
      expect(inside / (inside + outside)).toBeGreaterThan(0.6);
    }
  }
});

test("doubles fills both sides, rotates partners and releases the court when a guest leaves", () => {
  const join = { action: "join", size: 2 };
  const pair = tennisAction(tennisAction(null, west, join, 1), guest("Sam", -3), join, 2)!;
  expect(tennisAction(pair, east, singles, 3)).toBe(pair);
  expect(tennisAction(pair, guest("Lee", -2), join, 3)).toBe(pair);
  const three = tennisAction(pair, east, join, 4)!;
  expect(three.phase).toBe("waiting");
  expect(leaveTennis(three, "Pip")!.teams.west).toEqual(["Sam"]);
  const four = tennisAction(three, guest("Lee", 3), join, 5)!;
  expect(four.phase).toBe("serve");
  expect([0, 1, 2, 3, 4].map(served =>
    tennisServer({ ...four, served }))).toEqual(["Pip", "Jun", "Sam", "Lee", "Pip"]);
  // Same player serves the entire game, including deuce and ad points.
  expect([0, 1, 2, 3, 4].map(west =>
    tennisServer({ ...four, score: { west, east: 3 } }))).toEqual(["Pip", "Pip", "Pip", "Pip", "Pip"]);
  // Set tiebreak at 6-6 opens with one serve, then two each, alternating partners.
  expect([0, 1, 2, 3, 4, 5, 6, 7].map(west =>
    tennisServer({ ...four, games: { west: 6, east: 6 }, tiebreak: true, served: 12, score: { west, east: 0 } })))
    .toEqual(["Pip", "Jun", "Jun", "Sam", "Sam", "Lee", "Lee", "Pip"]);
  expect(drive(four, guest("Sam", -4), 6)).toBe(four);
  const wideServe = tennisAction(four, west, { action: "wide", deadline: four.deadline }, 6)!;
  expect(Math.abs(wideServe.shot!.target[2])).toBeLessThan(TENNIS.singles);
  const wideReturn = tennisAction(wideServe, guest("Lee", 3, -2), {
    action: "wide", deadline: wideServe.deadline,
  }, wideServe.shot!.bounce + 575)!;
  expect(wideReturn.shot!.target[2]).toBeGreaterThan(TENNIS.singles);
  expect(wideReturn.shot!.target[2]).toBeLessThan(TENNIS.doubles);
  const ball = drive(four, west, 6);
  const returned = drive(ball, guest("Lee", 3), ball.shot!.bounce + 500);
  expect(returned.shot?.hitter).toBe("Lee");
  expect(leaveTennis(four, "Spectator")).toBe(four);
  expect(leaveTennis(four, east.id)).toBeNull();
  expect(tennisTick(three, three.deadline)).toBeNull();
  expect(tennisTick(four, four.deadline)).toBeNull();
});

test("doubles rejoining cannot extend the original waiting window", () => {
  const join = { action: "join", size: 2 };
  const first = tennisAction(null, west, join, 0)!;
  const pair = tennisAction(first, east, join, 20_000)!;
  const rejoined = tennisAction(leaveTennis(pair, west.id), west, join, first.deadline - 1)!;
  expect(rejoined.teams.west).toEqual([west.id]);
  expect(tennisTick(rejoined, first.deadline)).toBeNull();
});

test("Maple returns reachable serves and serves the next game from deuce and ad courts", () => {
  const solo = tennisAction(waiting, west, { action: "practice", deadline: waiting.deadline }, 10)!;
  const shot = drive(solo, west, 100);
  const back = tennisTick(shot, shot.deadline)!;
  expect(back.shot?.hitter).toBe(TENNIS.bot);
  expect(Math.abs(back.shot!.target[0])).toBeLessThan(TENNIS.baseline);
  // After one point in game 1, West keeps serving on the Ad court.
  const point = tennisTick(back, back.deadline)!;
  const nextPoint = tennisTick(point, point.deadline)!;
  expect(tennisServer(nextPoint)).toBe(west.id);
  expect(tennisServeCourt(nextPoint)).toBe("ad");
  // When Maple wins game 1, Maple serves game 2 from the Deuce court (-Z), then Ad (+Z).
  const gameOver = tennisTick({ ...back, score: { west: 0, east: 3 } }, back.deadline)!;
  const mapleDeuce = tennisTick(gameOver, gameOver.deadline)!;
  expect(tennisServer(mapleDeuce)).toBe(TENNIS.bot);
  expect(maplePosition("east", mapleDeuce)[2]).toBe(-1);
  const mapleServe = tennisTick(mapleDeuce, mapleDeuce.deadline)!;
  expect(mapleServe.shot?.hitter).toBe(TENNIS.bot);
  expect(mapleServe.shot!.target[2]).toBeGreaterThan(0);
  const maplePoint = tennisTick(mapleServe, mapleServe.deadline)!;
  const mapleAd = tennisTick(maplePoint, maplePoint.deadline)!;
  expect(tennisServer(mapleAd)).toBe(TENNIS.bot);
  expect(maplePosition("east", mapleAd)[2]).toBe(1);
});

test("Maple tracks both wide lanes, strikes from the moving position and recovers on either side", () => {
  for (const side of ["west", "east"] as const) {
    for (const z of [-0.3, 0.3]) {
      const player = guest("Pip", side === "west" ? 4 : -4, z);
      const solo = tennisAction(null, player, { ...singles, freePlay: true }, 0)!;
      const incoming = tennisAction(solo, player, { action: "wide", deadline: solo.deadline }, 100)!;
      const home = maplePosition(side);
      const mid = maplePosition(side, incoming, 800);
      const contact = maplePosition(side, incoming, incoming.deadline - 1);
      expect(Math.abs(mid[2] - home[2])).toBeGreaterThan(0.5);
      expect(Math.abs(contact[2] - mid[2])).toBeGreaterThan(0.5);
      expect(Math.abs(contact[2] - incoming.shot!.target[2])).toBeLessThan(1);
      const back = tennisTick(incoming, incoming.deadline)!;
      expect(back.shot!.hitter).toBe(TENNIS.bot);
      expect(maplePosition(side, back, back.shot!.start)).toEqual(contact);
      const recovered = maplePosition(side, back, back.deadline);
      expect(recovered[0]).toBeCloseTo(home[0]);
      expect(recovered[2]).toBeCloseTo(home[2]);
    }
  }
});

test("a steady receiver can win against Maple while free play keeps rallying", () => {
  for (const freePlay of [false, true]) {
    const solo = freePlay ? tennisAction(null, west, { ...singles, freePlay }, 0)! :
      tennisAction(waiting, west, { action: "practice", deadline: waiting.deadline }, 10)!;
    let rally = drive(solo, west, 100);
    for (let turn = 0; turn < 4; turn++) {
      rally = tennisTick(rally, rally.deadline)!;
      expect(rally.shot!.hitter).toBe(TENNIS.bot);
      if (turn < 3) {
        const player = guest(west.id, -4, rally.shot!.target[2]);
        rally = drive(rally, player, rally.shot!.bounce + 575);
        expect(rally.shot!.hitter).toBe(west.id);
      }
    }
    expect(rally.shot!.rally).toBe(8);
    if (freePlay) expect(Math.abs(rally.shot!.target[0])).toBeLessThan(TENNIS.baseline);
    else expect(tennisTick(rally, rally.deadline)!.point).toEqual({ side: "west", reason: "Out" });
  }
});

test("free play only opens on an empty court and gives every new ball to the guest", () => {
  const practice = { ...singles, freePlay: true };
  expect(tennisAction(waiting, east, practice, 10)).toBe(waiting);
  expect(tennisAction(game, west, practice, 200)).toBe(game);
  expect(tennisAction(null, west, { ...practice, size: 2 }, 0)).toBeNull();
  expect(tennisAction(null, guest("Pat", 0), practice, 0)).toBeNull();
  expect(tennisAction(null, { ...west, away: true }, practice, 0)).toBeNull();
  for (const player of [west, east]) {
    const solo = tennisAction(null, player, practice, 0)!;
    expect(tennisServer(solo)).toBe(player.id);
    const shot = drive(solo, player, 100);
    const back = tennisTick(shot, shot.deadline)!;
    expect(back.shot?.hitter).toBe(TENNIS.bot);
    const end = tennisTick(back, back.deadline)!;
    expect(end.score).toEqual({ west: 0, east: 0 });
    const next = tennisTick(end, end.deadline)!;
    expect(next.phase).toBe("serve");
    expect(tennisServer(next)).toBe(player.id);
    expect(tennisTick(next, next.deadline)).toBeNull();
    expect(leaveTennis(next, player.id)).toBeNull();
  }
});

test("shot types produce distinct trajectories, curves, bounces, and Maple handles them", () => {
  const pos: [number, number, number] = [0, 0, 0];
  // Drop shot is rejected on serve; slice serve curves laterally into the service box.
  expect(tennisAction(game, west, { action: "drop", deadline: game.deadline }, 200)).toBe(game);
  const sliceServe = tennisAction(game, west, { action: "slice", deadline: game.deadline }, 200)!;
  expect(sliceServe.shot?.type).toBe("slice");
  expect(Math.abs(sliceServe.shot!.curve ?? 0)).toBeGreaterThan(0.5);
  expect(Math.abs(sliceServe.shot!.target[0])).toBeLessThan(3);

  // Compare topspin, slice, drop, and volley off the same returnable ball.
  const bounce = serve.shot!.bounce;
  const topspin = tennisAction(serve, east, { action: "topspin", deadline: serve.deadline }, bounce + 550)!;
  const slice = tennisAction(serve, east, { action: "slice", deadline: serve.deadline }, bounce + 550)!;
  const drop = tennisAction(serve, east, { action: "drop", deadline: serve.deadline }, bounce + 550)!;
  const volley = tennisAction(topspin, guest(west.id, -2), { action: "drive", deadline: topspin.deadline }, topspin.shot!.bounce - 270)!;

  expect(topspin.shot?.type).toBe("topspin");
  expect(slice.shot?.type).toBe("slice");
  expect(drop.shot?.type).toBe("drop");
  expect(volley.shot?.type).toBe("volley");

  // Drop lands short in frontcourt; topspin lands deep; volley is faster than groundstrokes.
  expect(Math.abs(drop.shot!.target[0])).toBeLessThan(2.2);
  expect(Math.abs(topspin.shot!.target[0])).toBeGreaterThan(3.8);
  expect(volley.shot!.bounce - volley.shot!.start).toBeLessThan(topspin.shot!.bounce - topspin.shot!.start);

  // Topspin arcs higher and kicks higher/farther than slice and drop; slice curves laterally mid-flight.
  const apexY = (g: Tennis, at: number) => { sampleTennis(g, at, pos); return pos[1]; };
  const midFlight = (g: Tennis) => (g.shot!.start + g.shot!.bounce) / 2;
  const midBounce = (g: Tennis) => g.shot!.bounce + (g.shot!.bounceMs ?? TENNIS.bounceMs) / 2;
  expect(apexY(topspin, midFlight(topspin))).toBeGreaterThan(apexY(slice, midFlight(slice)) + 0.5);
  expect(apexY(topspin, midBounce(topspin))).toBeGreaterThan(apexY(slice, midBounce(slice)) + 0.5);
  expect(apexY(slice, midBounce(slice))).toBeGreaterThan(apexY(drop, midBounce(drop)));
  expect(drop.shot!.rebound!).toBeLessThan(slice.shot!.rebound!);

  sampleTennis(slice, midFlight(slice), pos);
  const straightZ = (slice.shot!.origin[2] + slice.shot!.target[2]) / 2;
  expect(Math.abs(pos[2] - straightZ)).toBeGreaterThan(0.8);

  // Velocity derivative matches rendered height for every shot type.
  for (const g of [topspin, slice, drop, volley]) {
    for (const time of [midFlight(g), midBounce(g) - 100]) {
      sampleTennis(g, time - 1, pos);
      const before = pos[1];
      sampleTennis(g, time + 1, pos);
      const after = pos[1];
      expect(sampleTennis(g, time, pos)).toBeCloseTo((after - before) / 0.002);
    }
  }

  // Maple rushes forward for a drop shot, returns it cleanly, and varies shot types across a rally.
  const solo = tennisAction(null, west, { ...singles, freePlay: true }, 0)!;
  const served = drive(solo, west, 100);
  const mapleReturn1 = tennisTick(served, served.deadline)!;
  expect(mapleReturn1.shot?.hitter).toBe(TENNIS.bot);
  const playerDrop = tennisAction(
    mapleReturn1,
    guest(west.id, -4, mapleReturn1.shot!.target[2]),
    { action: "drop", deadline: mapleReturn1.deadline },
    mapleReturn1.shot!.bounce + 575,
  )!;
  expect(playerDrop.shot?.type).toBe("drop");
  const mapleAtDrop = maplePosition("east", playerDrop, playerDrop.deadline - 1);
  expect(mapleAtDrop[0]).toBeLessThan(3.1);
  const mapleCounter = tennisTick(playerDrop, playerDrop.deadline)!;
  expect(mapleCounter.shot?.hitter).toBe(TENNIS.bot);
  expect(["slice", "drop"]).toContain(mapleCounter.shot?.type);
  expect(Math.abs(mapleCounter.shot!.target[0])).toBeLessThan(TENNIS.baseline);
});

for (const touch of [false, true]) test.describe(touch ? "touch shots" : "mouse shots", () => {
  test.use({ hasTouch: touch, viewport: touch ? { width: 320, height: 640 } : { width: 1280, height: 720 } });

  test("Slice and Drop return a reachable ball on current and classic courts", async ({ page }) => {
    let room: WebSocketRoute;
    const swings: unknown[] = [];
    await page.routeWebSocket("**/parties/cozy-room-server/**", socket => {
      room = socket;
      socket.onMessage(raw => {
        const msg = JSON.parse(String(raw));
        if (msg.type === "join") socket.send(JSON.stringify({
          type: "welcome", selfId: west.id, players: {}, roomState: {}, recentChat: [],
        }));
        if (msg.type === "ns_event" && msg.namespace === "tennis" && msg.event === "play") swings.push(msg.payload);
      });
    });
    await page.clock.install();
    await page.goto("/?room=tennis");
    const dock = page.getByRole("region", { name: "Tennis", exact: true });
    await expect(dock.getByRole("button", { name: "Free play" })).toBeEnabled({ timeout: 15_000 });
    await expect(page.getByTestId("room-veil")).toHaveCSS("opacity", "0", { timeout: 15_000 });
    await pauseBeforeWalking(page);

    const waitForCue = (cue: string) => expect.poll(async () => {
      await page.clock.fastForward(16);
      return dock.getByTestId("tennis-cue").textContent();
    }).toContain(cue);
    for (const version of ["typed", "scoring", "classic"]) {
      const legacy = version !== "typed";
      for (const action of ["slice", "drop"]) {
        const now = await page.evaluate(() => Date.now());
        const flight = serve.shot!.bounce - serve.shot!.start;
        const incoming = drive({ ...game, first: "east", deadline: now + 1000 }, east, now + 100 - flight);
        const value = legacy ? {
          ...incoming,
          ...(version === "classic" ? { served: undefined, sets: undefined, games: undefined } : {}),
          shot: { ...incoming.shot, type: undefined },
        } : incoming;
        room!.send(JSON.stringify({ type: "ns_state_updated", namespace: "tennis", key: "match", value }));
        const button = dock.getByRole("button", { name: action === "drop" ? /Drop/ : /Slice/ });
        const swing = () => touch ? button.tap() : button.click();
        await waitForCue("Let it bounce");
        if (!legacy) {
          const topspin = dock.getByRole("button", { name: /Topspin/ });
          await expect(topspin).toBeInViewport({ ratio: 1 });
          expect(await topspin.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
        } else {
          await expect(dock).toContainText("Slice and Drop play as drives");
        }
        // A press just before the bounce must not lock out the real return.
        await swing();
        expect(swings).toHaveLength(0);
        await page.clock.fastForward(legacy ? 650 : 440);
        await waitForCue("Return now!");
        await swing();
        await expect.poll(() => swings).toEqual([{ action: legacy ? "drive" : action, deadline: incoming.deadline }]);
        const hit = tennisAction(incoming, west, swings.pop(), await page.evaluate(() => Date.now()))!;
        expect(hit.shot).toMatchObject({ hitter: west.id, rally: 2, type: legacy ? "topspin" : action });
        expect(hit.shot!.target[0]).toBeLessThan(TENNIS.baseline);
        await page.clock.fastForward(TENNIS.swingMs);
      }
    }
  });
});

async function expectRack(page: Page, pairs: number, carrying = false) {
  await page.waitForFunction(({ pairs, carrying }) => {
    const scene = window.cafeScene;
    const rack = scene?.getObjectByName("tennis-kit");
    if (!rack) return false;
    const center = rack.getWorldPosition(rack.position.clone());
    const count = (name: string) => rack.getObjectsByProperty("name", name).length;
    const loan = scene.getObjectByName("tennis-loaner");
    return center.z < -5.8 && center.y > 1 &&
      count("tennis-racket-west") + count("tennis-racket-east") === pairs &&
      count("tennis-ball") === pairs &&
      (carrying ? loan?.getObjectByName("tennis-ball")?.visible &&
        loan.getObjectByName("tennis-racket-west")?.visible &&
        loan.position.distanceTo(scene.getObjectByName("local-player")!.position) < 0.1 : !loan);
  }, { pairs, carrying });
}

async function expectSinglesGear(page: Page) {
  await expectRack(page, 2);
  await page.waitForFunction(() => {
    const match = window.cafeScene.getObjectByName("tennis-match");
    return ["tennis-ball", "tennis-racket-west", "tennis-racket-east"].every(name => match?.getObjectByName(name)?.visible);
  });
}

test("wall rack lends and takes back a set, then hands off to the match", async ({ browser, baseURL }) => {
  test.setTimeout(90_000);
  const worker = await unstable_dev("party/room.ts", {
    port: 0, persist: false, logLevel: "error",
    experimental: { disableExperimentalWarning: true, disableDevRegistry: true },
  });
  const page = await browser.newPage({ baseURL, hasTouch: true });
  try {
    await connectToParty(page, worker.port);
    await observeWorld(page);
    await page.addInitScript(key => sessionStorage.setItem(key, JSON.stringify({
      roomSlug: "tennis", position: [-6.1, 0, -3.85], rotationY: Math.PI, name: "Pip", avatarId: "snow-fox",
      color: "#387779", hatColor: "#97435a", heldItem: null, savedAt: Date.now(),
    })), RELOAD_SNAPSHOT_KEY);
    await page.goto("/?room=tennis");
    await waitForParty(page, "tennis", 30_000);
    await expect(page.getByTestId("room-veil")).toHaveCSS("opacity", "0", { timeout: 15_000 });
    const grab = page.getByRole("button", { name: "Grab racket and ball" });
    await expect(grab).toHaveAttribute("aria-keyshortcuts", "E");
    await expectRack(page, 4);
    await page.screenshot({ path: "smoke-screenshots/tennis-wall-rack.png" });
    await page.keyboard.press("e");
    await expectRack(page, 3, true);
    await page.screenshot({ path: "smoke-screenshots/tennis-borrowed.png" });
    await clickPoint(page, [-7.43, 2, -5.98]);
    await expectRack(page, 4);
    await page.setViewportSize({ width: 390, height: 844 });
    await grab.tap();
    await expectRack(page, 3, true);
    await page.getByRole("button", { name: "Return racket and ball" }).tap();
    await expectRack(page, 4);
    await grab.tap();
    await expectRack(page, 3, true);
    for (const size of [1, 2]) {
      const players = Array.from({ length: size * 2 }, () =>
        new WebSocket(`ws://127.0.0.1:${worker.port}/parties/cozy-room-server/tennis`));
      try {
        await Promise.all(players.map(socket => once(socket, "open")));
        for (const [i, socket] of players.entries()) {
          const position = i < size ? west.position : east.position;
          socket.send(JSON.stringify({ type: "join", name: "Player" + i, position }));
          socket.send(JSON.stringify({ type: "ns_event", namespace: "tennis", event: "play", payload: { action: "join", size } }));
          await expectRack(page, Math.max(0, 2 - i), true);
        }
        await expect(page.getByLabel("Court radar")).toBeVisible();
        await page.getByRole("button", { name: "Return racket and ball" }).tap();
        if (size === 1) {
          await expectSinglesGear(page);
          await grab.tap();
          await expectRack(page, 1, true);
        } else {
          await expectRack(page, 0);
          await expect(grab).toHaveCount(0);
        }
      } finally {
        for (const socket of players) socket.close();
      }
      await expectRack(page, size === 1 ? 3 : 4, size === 1);
    }
    await grab.tap();
    await expectRack(page, 3, true);
    await page.getByRole("button", { name: "Free play" }).tap();
    await expectSinglesGear(page);
    await expect(grab).toHaveCount(0);
    await page.getByRole("button", { name: "Leave tennis" }).tap();
    await expectRack(page, 4);
    await expect(grab).toBeVisible();
  } finally {
    await page.close();
    await worker.stop();
  }
});

test("touch guests can learn, start free play, rally with Maple and release the court", async ({ browser, baseURL }) => {
  test.setTimeout(90_000);
  const worker = await unstable_dev("party/room.ts", {
    port: 0, persist: false, logLevel: "error",
    experimental: { disableExperimentalWarning: true, disableDevRegistry: true },
  });
  const phone = await browser.newPage({ baseURL, hasTouch: true, viewport: { width: 390, height: 844 } });
  try {
    await connectToParty(phone, worker.port);
    await observeWorld(phone);
    await phone.goto("/?room=tennis");
    await waitForParty(phone, "tennis", 30_000);
    const dock = phone.getByRole("region", { name: "Tennis", exact: true });
    const guide = dock.getByRole("region", { name: "How to play tennis" });
    const tips = dock.getByRole("button", { name: "How to play" });
    const start = dock.getByRole("button", { name: "Free play" });
    await expect(start).toBeEnabled({ timeout: 15_000 });
    await expect(phone.getByTestId("room-veil")).toHaveCSS("opacity", "0", { timeout: 15_000 });
    await tips.tap();
    await expect(guide).toContainText("joystick");
    await expect(guide).toBeInViewport({ ratio: 1 });
    await expect(start).toBeInViewport({ ratio: 1 });
    await phone.screenshot({ path: "smoke-screenshots/tennis-guide-mobile.png" });
    await tips.tap();
    await expect(guide).toBeHidden();
    await phone.screenshot({ path: "smoke-screenshots/tennis-kit-mobile.png" });
    await start.tap();
    await expect(dock.getByRole("status")).toHaveText("Free play · Rally 0");
    await expectSinglesGear(phone);
    await expect(dock.getByRole("button", { name: "Slice" })).toBeEnabled();
    await expect(dock).not.toContainText("Slice and Drop play as drives");
    await expect(dock.getByRole("button", { name: "Drop" })).toBeDisabled();
    await tips.tap();
    await expect(guide).toBeVisible();
    await dock.getByRole("button", { name: "Slice" }).tap();
    await expect(guide).toBeHidden();
    await phone.waitForFunction(() => !!window.cafeScene.getObjectByName("tennis-trail-0")?.visible);
    await expect(dock.getByRole("status")).toHaveText("Free play · Rally 2", { timeout: 15_000 });
    await expect(dock.getByRole("button", { name: "Drop" })).toBeEnabled();
    await dock.getByRole("button", { name: "Leave tennis" }).tap();
    await expect(start).toBeEnabled();
    await expectRack(phone, 4);

    await phone.evaluate(() => localStorage.setItem("cozy-cafe:tutorial:v1", "move"));
    await phone.setViewportSize({ width: 568, height: 320 });
    await phone.reload();
    await waitForParty(phone, "tennis", 30_000);
    await expect(phone.getByRole("complementary", { name: "Tavern tutorial" })).toBeVisible();
    await tips.tap();
    await expect(guide).toBeInViewport({ ratio: 1 });
    expect((await guide.boundingBox())!.height).toBeGreaterThanOrEqual(64);
    const lastTip = guide.locator("p").last();
    await lastTip.scrollIntoViewIfNeeded();
    await expect(lastTip).toBeInViewport();
    await phone.screenshot({ path: "smoke-screenshots/tennis-landscape.png" });
    await tips.tap({ timeout: 10_000 });
    await expect(guide).toBeHidden();
    await phone.setViewportSize({ width: 480, height: 270 });
    await tips.tap({ timeout: 10_000 });
    await expect(guide).toBeInViewport({ ratio: 1 });
    await phone.screenshot({ path: "smoke-screenshots/tennis-compact.png" });
    await tips.tap({ timeout: 10_000 });
    await expect(guide).toBeHidden();
    await phone.screenshot({ path: "smoke-screenshots/tennis-compact-start.png" });
    await start.tap({ timeout: 10_000 });
    await expect(dock.getByRole("status")).toHaveText("Free play · Rally 0");
    const radar = dock.getByLabel("Court radar");
    await expect(radar).toBeInViewport({ ratio: 1 });
    await tips.tap();
    await expect(guide).toBeInViewport({ ratio: 1 });
    await expect(radar).toBeInViewport({ ratio: 1 });
    await expect(dock.getByTestId("tennis-cue")).toHaveText("Serve");
    await expect(dock.getByTestId("tennis-cue")).toBeInViewport({ ratio: 1 });
    await phone.screenshot({ path: "smoke-screenshots/tennis-compact-serve.png" });
    const wide = dock.getByRole("button", { name: "Wide" });
    await expect(wide).toHaveAttribute("data-mode", "hold");
    const chased = await watchRender(phone, "maple-wide", scene => {
      const maple = scene.getObjectByName("tennis-maple");
      const dot = document.querySelector<SVGCircleElement>('[aria-label="Court radar"] [aria-label="Maple"]');
      return !!maple && !!dot && maple.position.z < -2 &&
        Math.abs(dot.cy.baseVal.value - maple.position.z * 10) < 0.01;
    });
    await wide.tap({ timeout: 10_000 });
    await expect(guide).toBeHidden();
    await expect(dock.getByRole("status")).toHaveText("Free play · Rally 1");
    await chased();
    await expect(dock.getByRole("status")).toHaveText("Free play · Rally 2", { timeout: 15_000 });
  } finally {
    await phone.close();
    await worker.stop();
  }
});

test("map travel, keyboard serve, touch serve and shared scores over PartyServer", async ({ page, browser, baseURL }) => {
  test.setTimeout(150_000);
  const worker = await unstable_dev("party/room.ts", {
    port: 0, persist: false, logLevel: "error",
    experimental: { disableExperimentalWarning: true, disableDevRegistry: true },
  });
  const phone = await browser.newPage({ baseURL, hasTouch: true, viewport: { width: 390, height: 844 } });
  try {
    await connectToParty(page, worker.port);
    await observeWorld(page);
    await page.goto("/?room=town-square");
    await waitForParty(page, "town-square", 30_000);
    await page.getByRole("button", { name: "Menu", exact: true }).click();
    await page.getByRole("button", { name: "Map", exact: true }).click();
    await page.getByRole("button", { name: "Indoor Tennis Court" }).click();
    await waitForParty(page, "tennis", 30_000);
    const dock = page.getByRole("region", { name: "Tennis", exact: true });
    await expect(dock).toContainText("Step onto the court", { timeout: 15000 });
    await expect(page.getByTestId("room-veil")).toHaveCSS("opacity", "0", { timeout: 15000 });
    await page.waitForFunction(() => {
      const kit = window.cafeScene?.getObjectByName("tennis-kit");
      return ["tennis-ball", "tennis-racket-west", "tennis-racket-east"].every(name => kit?.getObjectByName(name)?.visible);
    });
    await expect(dock.getByRole("button", { name: "Free play" })).toBeDisabled();
    await page.screenshot({ path: "smoke-screenshots/tennis-entry-desktop.png" });
    const tips = dock.getByRole("button", { name: "How to play" });
    await tips.click();
    const guide = dock.getByRole("region", { name: "How to play tennis" });
    await expect(guide).toContainText("Drive (H)");
    await expect(guide).toContainText("Wide (J)");
    await expect(guide).toContainText("Slice (K");
    await expect(guide).toContainText("Drop");
    await expect(guide).toContainText("Volley");
    await tips.click();
    await expect(guide).toBeHidden();
    const baseline = await hoverPoint(page, west.position);
    await page.mouse.dblclick(baseline.x, baseline.y);
    await page.waitForFunction(() => window.cafeScene?.getObjectByName("local-player")!.position.x > -4.4, null, { timeout: 20000 });
    await expect(dock.getByRole("button", { name: "Free play" })).toBeEnabled();
    await page.screenshot({ path: "smoke-screenshots/tennis-kit-desktop.png" });
    await dock.getByRole("button", { name: "Free play" }).click();
    await expect(dock.getByTestId("tennis-cue")).toHaveText("Serve");
    // Frame both baselines for the rally screenshots.
    await page.keyboard.press("-");
    await page.keyboard.press("-");
    await page.waitForFunction(() => window.cafeCamera.zoom < 0.81);
    await page.screenshot({ path: "smoke-screenshots/tennis-maple-ready.png" });
    await page.keyboard.press("j");
    await expect(dock.getByRole("status")).toHaveText("Free play · Rally 1");
    await page.waitForFunction(() => Math.abs(window.cafeScene.getObjectByName("tennis-maple")!.position.z) > 1.5);
    await page.screenshot({ path: "smoke-screenshots/tennis-maple-chase.png" });
    await expect(dock.getByRole("status")).toHaveText("Free play · Rally 2", { timeout: 15_000 });
    await page.screenshot({ path: "smoke-screenshots/tennis-maple-return.png" });
    await page.keyboard.press("=");
    await page.keyboard.press("=");
    await dock.getByRole("button", { name: "Leave tennis" }).click();
    await dock.getByRole("button", { name: "Singles" }).click();
    await expect(dock).toContainText("You: West");
    await connectToParty(phone, worker.port);
    await phone.addInitScript(({ key, player }) => {
      sessionStorage.setItem(key, JSON.stringify({
        roomSlug: "tennis", position: player.position, rotationY: Math.PI, name: player.id, avatarId: "snow-fox",
        color: "#387779", hatColor: "#97435a", heldItem: null, savedAt: Date.now(),
      }));
    }, { key: RELOAD_SNAPSHOT_KEY, player: east });
    await phone.goto("/?room=tennis");
    await waitForParty(phone, "tennis", 30_000);
    const touch = phone.getByRole("region", { name: "Tennis" });
    await touch.getByRole("button", { name: "Singles" }).tap();
    await expect(dock.getByRole("button", { name: /Serve/ })).toBeEnabled({ timeout: 15000 });
    await expect(dock.getByRole("status")).toHaveText("West 0-0 East · Games 0-0 · Sets 0-0");
    await expect(dock.getByTestId("tennis-cue")).toHaveText("Serve · Deuce");
    await expect(dock.getByTestId("tennis-cue")).toBeVisible();
    await expect(touch.getByRole("button", { name: /Serve/ })).toBeDisabled();
    await expectSinglesGear(page);
    await page.screenshot({ path: "smoke-screenshots/tennis-desktop.png" });
    await page.keyboard.press("h");
    for (const panel of [dock, touch]) {
      await expect(panel.getByRole("status")).toHaveText("West 15-0 East · Games 0-0 · Sets 0-0", { timeout: 15000 });
    }
    // Same server stays on for the rest of game 1, alternating Ad (z < 0) / Deuce (z > 0) courts.
    // Step in bounded increments toward the serve ball (z = ±1) so a slow software-WebGL frame
    // cannot overshoot past the 1.45m serve reach before keyup is processed.
    const moveWestToHalf = async (targetZ: number) => {
      await expect.poll(async () => {
        const start = await page.evaluate(() => {
          const p = window.cafeScene?.getObjectByName("local-player")?.position;
          return p ? { x: p.x, z: p.z } : null;
        });
        if (!start) return false;
        if (start.x > -4.4 && Math.abs(start.z - targetZ) <= 0.65) return true;
        const key = start.z > targetZ ? "KeyW" : "KeyS";
        await page.keyboard.down(key);
        try {
          await page.waitForFunction(
            prevZ => {
              const p = window.cafeScene?.getObjectByName("local-player")?.position;
              return !!p && p.x > -4.4 && Math.abs(p.z - prevZ) > 0.05;
            },
            start.z,
            { timeout: 15000 },
          );
        } finally {
          await page.keyboard.up(key);
        }
        return await page.evaluate(
          target => {
            const p = window.cafeScene?.getObjectByName("local-player")?.position;
            return !!p && p.x > -4.4 && Math.abs(p.z - target) <= 0.65;
          },
          targetZ,
        );
      }, { timeout: 15000 }).toBe(true);
    };
    await moveWestToHalf(-1);
    for (const [cue, expected, nextZ] of [
      ["Serve · Ad", "West 30-0 East · Games 0-0 · Sets 0-0", 1],
      ["Serve · Deuce", "West 40-0 East · Games 0-0 · Sets 0-0", -1],
      ["Serve · Ad", "West 0-0 East · Games 1-0 · Sets 0-0", null],
    ] as const) {
      await expect(dock.getByRole("button", { name: /Serve/ })).toBeEnabled({ timeout: 15000 });
      await expect(dock.getByTestId("tennis-cue")).toHaveText(cue, { timeout: 15000 });
      await page.keyboard.press("h");
      for (const panel of [dock, touch]) await expect(panel.getByRole("status")).toHaveText(expected, { timeout: 15000 });
      if (nextZ !== null) await moveWestToHalf(nextZ);
    }
    const serveButton = touch.getByRole("button", { name: /Serve/ });
    await expect(serveButton).toBeEnabled({ timeout: 15000 });
    await expect(touch.getByTestId("tennis-cue")).toHaveText("Serve · Deuce");
    await expect(serveButton).toBeInViewport({ ratio: 1 });
    const bounds = (await touch.boundingBox())!;
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(390);
    await phone.screenshot({ path: "smoke-screenshots/tennis-mobile.png" });
    await serveButton.tap();
    for (const panel of [dock, touch]) {
      await expect(panel.getByRole("status")).toHaveText("West 0-15 East · Games 1-0 · Sets 0-0", { timeout: 15000 });
    }
    await touch.getByRole("button", { name: "Leave tennis" }).tap();
    await expect(dock.getByRole("button", { name: "Doubles" })).toBeVisible();
    await touch.getByRole("button", { name: "Doubles" }).tap();
    await expect(dock.getByRole("status")).toHaveText("West 0/2 · East 1/2");
    await phone.close();
    await expect(dock.getByRole("button", { name: "Singles" })).toBeVisible({ timeout: 15000 });
  } finally {
    await phone.close();
    await worker.stop();
  }
});

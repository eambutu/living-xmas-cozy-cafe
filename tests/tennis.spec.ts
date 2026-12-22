import { expect, test, type Page } from "@playwright/test";
import { once } from "node:events";
import { unstable_dev } from "wrangler";
import { TENNIS, leaveTennis, maplePosition, sampleTennis, tennisAction, tennisServer, tennisTick, type Tennis } from "../party/tennis";
import { RELOAD_SNAPSHOT_KEY } from "../src/core/features/presence/reloadSnapshot";
import { clickPoint, connectToParty, hoverPoint, observeWorld, waitForParty, watchRender } from "./world";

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
  const point = tennisTick({ ...serve, score: { west: 6, east: 6 } }, serve.deadline)!;
  expect(point.phase).toBe("point");
  expect(point.score).toEqual({ west: 7, east: 6 });
  expect(tennisTick(point, point.deadline)?.score).toEqual(point.score);
  const won = tennisTick({ ...serve, score: point.score }, serve.deadline)!;
  expect(won.phase).toBe("won");
  expect(tennisTick(won, won.deadline)).toBeNull();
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
  expect([0, 1, 2, 3, 4, 5, 6, 7].map(west =>
    tennisServer({ ...four, score: { west, east: 0 } }))).toEqual(["Pip", "Jun", "Jun", "Sam", "Sam", "Lee", "Lee", "Pip"]);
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

test("Maple returns reachable serves and takes the next service turn", () => {
  const solo = tennisAction(waiting, west, { action: "practice", deadline: waiting.deadline }, 10)!;
  const shot = drive(solo, west, 100);
  const back = tennisTick(shot, shot.deadline)!;
  expect(back.shot?.hitter).toBe(TENNIS.bot);
  expect(Math.abs(back.shot!.target[0])).toBeLessThan(TENNIS.baseline);
  const point = tennisTick(back, back.deadline)!;
  const ready = tennisTick(point, point.deadline)!;
  expect(tennisServer(ready)).toBe(TENNIS.bot);
  expect(tennisTick(ready, ready.deadline)?.shot?.hitter).toBe(TENNIS.bot);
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
    await tips.tap();
    await expect(guide).toBeVisible();
    await dock.getByRole("button", { name: /Serve/ }).tap();
    await expect(guide).toBeHidden();
    await expect(dock.getByRole("status")).toHaveText("Free play · Rally 2", { timeout: 15_000 });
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
    await expect(dock.getByTestId("tennis-cue")).toHaveText("Serve");
    await expect(dock.getByTestId("tennis-cue")).toBeVisible();
    await expect(touch.getByRole("button", { name: /Serve/ })).toBeDisabled();
    await expectSinglesGear(page);
    await page.screenshot({ path: "smoke-screenshots/tennis-desktop.png" });
    await page.keyboard.press("h");
    for (const panel of [dock, touch]) await expect(panel.getByRole("status")).toHaveText("West 1 : 0 East", { timeout: 15000 });
    const serveButton = touch.getByRole("button", { name: /Serve/ });
    await expect(serveButton).toBeEnabled({ timeout: 15000 });
    await expect(serveButton).toBeInViewport({ ratio: 1 });
    const bounds = (await touch.boundingBox())!;
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(390);
    await phone.screenshot({ path: "smoke-screenshots/tennis-mobile.png" });
    await serveButton.tap();
    for (const panel of [dock, touch]) await expect(panel.getByRole("status")).toHaveText("West 1 : 1 East", { timeout: 15000 });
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

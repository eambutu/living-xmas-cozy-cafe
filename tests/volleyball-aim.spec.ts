import { expect, test, type Page, type WebSocketRoute } from "@playwright/test";
import { RELOAD_SNAPSHOT_KEY } from "../src/core/features/presence/reloadSnapshot";
import { bumpFlight, contact } from "../party/volleyball";
import {
  aimTarget, BUMP_HIT_REACH, bumpDuration, canDive, contactHeight, DIVE_REACH, NET_X, sameSideBumpTarget, shouldBumpSameSide,
} from "../src/content/rooms/beach/aim";
import type { VolleyballState } from "../src/content/rooms/beach/Volleyball";
import { observeWorld, pauseBeforeWalking } from "./world";

test("first-person keys steer like the walk stick, including before the first step", () => {
  const player = { walking: false, rotationY: 0 };
  const forward = new Set(["w"]);
  expect(aimTarget(true, player, false, forward, Math.PI)[1]).toBeCloseTo(2.35);
  expect(sameSideBumpTarget(true, player, null, forward, Math.PI)[1]).toBeCloseTo(2);
  expect(aimTarget(true, player, false, forward, Math.PI / 2)[0]).toBeCloseTo(NET_X + 1.5);
  expect(aimTarget(true, { ...player, walking: true }, false, undefined, Math.PI)[1]).toBeCloseTo(2.35);
});

test("movement steers across the opposite half and clears the tape even on short dinks", () => {
  for (const west of [true, false]) {
    const aim = (rotationY: number) => aimTarget(west, { walking: true, rotationY });
    const [centerX, centerZ] = aimTarget(west, { walking: true, rotationY: 1, seatId: null });
    expect(aim(-Math.PI / 2)[0]).toBeLessThan(centerX);
    expect(aim(Math.PI / 2)[0]).toBeGreaterThan(centerX);
    expect(aim(Math.PI)[1]).toBeLessThan(centerZ);
    expect(aim(0)[1]).toBeGreaterThan(centerZ);
    const side = west ? 1 : -1;
    const [shortX, shortZ] = aimTarget(west, { walking: true, rotationY: -side * Math.PI / 2 }, true);
    const serve = bumpFlight([NET_X - side * 4.2, 0.95, 0], shortX, shortZ, 1000, 1);
    expect(contact(serve).reason).toBe("sand");
    for (let angle = 0; angle < 360; angle += 5) {
      const [x, z] = aim(angle * Math.PI / 180);
      expect((x - NET_X) * side).toBeGreaterThanOrEqual(1.5);
      expect((x - NET_X) * side).toBeLessThanOrEqual(4.45);
      expect(Math.abs(z)).toBeLessThanOrEqual(2.35);
      for (const depth of [5.36, 0.4, 0.1]) {
        const start = NET_X - side * depth;
        const y = contactHeight(start, 0.24, 0.24);
        const duration = bumpDuration(start, y, x, 1.55, 0.24, 8.4);
        const vy = (0.24 - y) / duration + 4.2 * duration;
        for (const offset of [-0.265, 0, 0.265]) {
          const t = Math.max(0, duration * (NET_X + offset - start) / (x - start));
          expect(y + vy * t - 4.2 * t * t).toBeGreaterThan(2.23 + 0.24);
        }
      }
    }
  }
});

test("same-side bumps stay near the net on the hitter's side and respect serve, solo, and send-over overrides", () => {
  for (const west of [true, false]) {
    const side = west ? -1 : 1;
    const [cx, cz] = sameSideBumpTarget(west, { walking: false, rotationY: 0 });
    expect((cx - NET_X) * side).toBeCloseTo(1.5);
    expect(cz).toBe(0);

    const mate = { position: [NET_X + side * 1.3, 0, 1.4] as [number, number, number] };
    const [mx, mz] = sameSideBumpTarget(west, { walking: false, rotationY: 0 }, mate);
    expect((mx - NET_X) * side).toBeGreaterThanOrEqual(1.2);
    expect((mx - NET_X) * side).toBeLessThanOrEqual(1.8);
    expect(mz).toBeCloseTo(1.4);

    const [ax, az] = sameSideBumpTarget(west, { walking: false, rotationY: 0 }, null, new Set(["w", west ? "a" : "d"]));
    expect((ax - NET_X) * side).toBeCloseTo(1.8);
    expect(az).toBeLessThan(-1.5);
  }

  const active = { rally: 1, launchedAt: 1000, sideTouches: 0 };
  expect(shouldBumpSameSide({ ball: active, settled: false, now: 2000 })).toBe(true);
  expect(shouldBumpSameSide({ ball: active, settled: false, now: 2000, sendOver: true })).toBe(false);
  expect(shouldBumpSameSide({ ball: active, settled: false, now: 2000, soloPractice: true })).toBe(false);
  expect(shouldBumpSameSide({ ball: active, settled: false, now: 2000, bot: true })).toBe(false);
  expect(shouldBumpSameSide({ ball: { ...active, rally: 0 }, settled: false, now: 2000 })).toBe(false);
  expect(shouldBumpSameSide({ ball: active, settled: true, now: 2000 })).toBe(false);
  expect(shouldBumpSameSide({ ball: { ...active, sideTouches: 1 }, settled: false, now: 2000, inMatch: true })).toBe(true);
  expect(shouldBumpSameSide({ ball: { ...active, sideTouches: 2 }, settled: false, now: 2000, inMatch: true })).toBe(false);
});

test("dives only rescue low falling shots just beyond reach, once per cooldown", () => {
  expect(canDive(BUMP_HIT_REACH, 1, true, 3000)).toBe(false);
  expect(canDive(DIVE_REACH + 0.01, 1, true, 3000)).toBe(false);
  expect(canDive(DIVE_REACH - 0.2, 1.4, true, 3000)).toBe(false);
  expect(canDive(DIVE_REACH - 0.2, 1, false, 3000)).toBe(false);
  expect(canDive(DIVE_REACH - 0.2, 1, true, 2999)).toBe(false);
  expect(canDive(DIVE_REACH - 0.2, 1, true, 3000)).toBe(true);
});

async function trackShots(page: Page) {
  await page.clock.install();
  await observeWorld(page);
  let room: WebSocketRoute;
  const shots: VolleyballState[] = [];
  await page.routeWebSocket("**/parties/cozy-room-server/**", socket => {
    room = socket;
    socket.onMessage(raw => {
      const msg = JSON.parse(String(raw));
      if (msg.type === "ns_state_set" && msg.key === "volleyball") shots.push(msg.value);
    });
  });
  return { shots, send: (message: unknown) => room.send(JSON.stringify(message)) };
}

test("bumping a low incoming ball extends reach for a high save, not a second dive", async ({ page }) => {
  const { shots, send } = await trackShots(page);
  await page.goto("/?room=beach");
  await page.waitForFunction(() => !!window.cafeScene?.getObjectByName("halo:beach-volleyball"));
  await pauseBeforeWalking(page);
  for (const [z, time, expected] of [[-0.7, 1450, 1], [-0.8, 1450, 1], [-0.9, 1450, 2]]) {
    const launchedAt = await page.evaluate(() => Date.now());
    send({
      type: "ns_state_updated", namespace: "beach", key: "volleyball",
      value: {
        origin: [4, 1, z], target: [-1, 0.24, z], velocity: [-5 / 1.55, 6.02, 0],
        flightDuration: 1.55, launchedAt, lastSide: "west", rally: 1,
      },
    });
    await expect.poll(() => page.evaluate(() =>
      window.cafeScene.getObjectByName("halo:beach-volleyball")?.parent?.position.z,
    )).toBe(z);
    await page.clock.fastForward(time);
    await page.keyboard.press("h");
    await page.clock.fastForward(100);
    await expect.poll(() => shots.length).toBe(expected);
    expect(shots[expected - 1].flightDuration).toBeGreaterThan(1.8);
    expect(shots[expected - 1].target[0]).toBeLessThan(NET_X);
  }
  // Explicit over-net hotkey (G) sends the ball across the net during a rally.
  const launchedAt = await page.evaluate(() => Date.now());
  send({
    type: "ns_state_updated", namespace: "beach", key: "volleyball",
    value: {
      origin: [4, 1, 0.8], target: [-1.5, 0.24, 0.8], velocity: [-5.5 / 1.55, 6.02, 0],
      flightDuration: 1.55, launchedAt, lastSide: "west", rally: 2,
    },
  });
  await expect.poll(() => page.evaluate(() =>
    window.cafeScene.getObjectByName("halo:beach-volleyball")?.parent?.position.z,
  )).toBe(0.8);
  await page.clock.fastForward(1400);
  await page.keyboard.press("g");
  await page.clock.fastForward(100);
  await expect.poll(() => shots.length).toBe(3);
  expect(shots[2].target[0]).toBeGreaterThan(NET_X);
});

for (const touch of [false, true]) {
  test.describe(touch ? "walk stick" : "keyboard", () => {
    test.use(touch ? { hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } } : {});

    test("steer a serve, receive a plush return and yield to a second guest", async ({ page, context }) => {
      const { shots, send } = await trackShots(page);
      await page.addInitScript(key => sessionStorage.setItem(key, JSON.stringify({
        roomSlug: "beach", position: [-3.4, 0, 2.7], rotationY: 0, name: "Maple",
        color: "#387779", hatColor: "#97435a", heldItem: null, savedAt: Date.now(),
      })), RELOAD_SNAPSHOT_KEY);
      await page.goto("/?room=beach");
      await page.waitForFunction(() => !!window.cafeScene?.getObjectByName("room:beach"));
      const sign = page.locator('[data-target="beach-practice"]');
      await expect(sign).toHaveAttribute("aria-keyshortcuts", "E");
      const bear = () => page.evaluate(() => !!window.cafeScene.getObjectByName("practice-bear"));
      for (const active of [true, false, true]) {
        if (touch) await sign.tap();
        else if (!active) await sign.click();
        else await page.keyboard.press("e");
        await expect.poll(bear).toBe(active);
        await expect(sign).not.toBeFocused();
      }
      await page.screenshot({ path: "smoke-screenshots/practice-" + (touch ? "touch" : "keyboard") + ".png" });
      await pauseBeforeWalking(page);

      // Standing 3.1m away by the practice sign is out of reach; move the resting ball within reach first.
      send({
        type: "ns_state_updated", namespace: "beach", key: "volleyball",
        value: {
          origin: [-3.0, 0.24, 1.5], target: [-3.0, 0.24, 1.5], velocity: [0, 0, 0],
          flightDuration: 0, launchedAt: 0, lastSide: "west", rally: 0,
        },
      });
      await expect.poll(() => page.evaluate(() =>
        window.cafeScene.getObjectByName("halo:beach-volleyball")?.parent?.position.z,
      )).toBe(1.5);

      const hit = page.locator('button[data-action="bump"]');
      if (touch) {
        const cdp = await context.newCDPSession(page);
        const stick = (await page.getByRole("group", { name: "Drag to walk" }).boundingBox())!;
        const pad = (await hit.boundingBox())!;
        const x = stick.x + stick.width / 2, y = stick.y + stick.height / 2;
        const move = { x, y: y - 36, id: 1 };
        await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y, id: 1 }] });
        await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [move] });
        await page.clock.fastForward(100);
        await expect(page.getByRole("button", { name: /Stop solo practice/ })).toHaveCount(0);
        await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [
          move, { x: pad.x + pad.width / 2, y: pad.y + pad.height / 2, id: 2 },
        ] });
        await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      } else {
        await page.keyboard.down("w");
        // Aim must work before a render frame has updated the guest's heading.
        await page.keyboard.press("h");
        await page.keyboard.up("w");
      }
      await expect.poll(() => shots.length).toBe(1);
      const serve = shots[0];
      expect(serve.target[0]).toBeGreaterThan(NET_X);
      expect(serve.target[2]).toBeLessThan(-2);
      for (const axis of [0, 2]) {
        expect(serve.origin[axis] + serve.velocity[axis] * serve.flightDuration).toBeCloseTo(serve.target[axis]);
      }
      await page.clock.fastForward(1400);
      await expect.poll(() => shots.length).toBe(2);
      expect(shots[1].target[0]).toBeLessThan(NET_X);
      expect(shots[1].rally).toBe(2);
      await page.clock.fastForward(1600);
      if (touch) await hit.tap();
      else await page.keyboard.press("h");
      await expect.poll(() => shots.length).toBe(3);
      const guest = {
        id: "guest", name: "Jun", position: [4, 0, 0], rotationY: 0,
        color: "#387779", hatColor: "#97435a", heldItem: null, joinedAt: 1,
      };
      send({ type: "player_joined", player: guest });
      await expect(page.getByRole("button", { name: /Participants · 2 guests/ })).toBeVisible();
      await expect.poll(bear).toBe(false);
      // Just outside the baseline, still within reach of the ball prop.
      send({ type: "player_updated", player: { ...guest, position: [6.8, 0, 0] } });
      await page.clock.fastForward(1500);
      await page.clock.fastForward(1500);
      await expect.poll(bear).toBe(false);
      expect(shots).toHaveLength(3);
      send({ type: "player_left", id: "guest" });
      await expect.poll(bear).toBe(true);
      await page.clock.fastForward(1000);
      await expect.poll(() => shots.length).toBe(4);
    });
  });
}

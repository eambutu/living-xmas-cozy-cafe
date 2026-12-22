import { expect, test, type Page, type WebSocketRoute } from "@playwright/test";
import type { InstancedMesh, Mesh, MeshBasicMaterial, PlaneGeometry } from "three";
import { bumpFlight, contact, finishPlay, type BeachMatch } from "../party/volleyball";
import { RELOAD_SNAPSHOT_KEY } from "../src/core/features/presence/reloadSnapshot";
import { observeWorld, pauseBeforeWalking } from "./world";

test.use({ viewport: { width: 960, height: 540 } });

async function court(page: Page, muted = false) {
  const errors: string[] = [];
  const writes: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  let room: WebSocketRoute;
  await page.routeWebSocket("**/parties/cozy-room-server/**", socket => {
    room = socket;
    socket.onMessage(raw => {
      const msg = JSON.parse(String(raw));
      if (msg.namespace === "beach" && ["ns_state_set", "ns_event"].includes(msg.type)) writes.push(msg);
    });
  });
  await page.clock.install();
  await observeWorld(page, "landing-ring");
  await page.addInitScript(({ key, muted }) => {
    localStorage.setItem("cozy-cafe:guest-profile:v1", JSON.stringify({ name: "Maple", soundMuted: muted }));
    sessionStorage.setItem(key, JSON.stringify({
      roomSlug: "beach", position: [0.4, 0, 2.4], rotationY: 0, name: "Maple",
      color: "#387779", hatColor: "#97435a", avatarId: "honey-bear", heldItem: null, savedAt: Date.now(),
    }));
    const notes: number[] = [];
    Object.assign(window, { notes });
    const start = OscillatorNode.prototype.start;
    OscillatorNode.prototype.start = function (at) {
      notes.push(this.frequency.value);
      start.call(this, at);
    };
  }, { key: RELOAD_SNAPSHOT_KEY, muted });
  await page.goto("/?room=beach&style=1");
  await page.waitForFunction(() => !!window.cafeScene?.getObjectByName("volleyball"));
  await expect.poll(() => !!room).toBe(true);
  await page.keyboard.press("Shift");
  await pauseBeforeWalking(page);
  const frame = async (ms: number) => {
    await page.clock.fastForward(ms);
    return page.evaluate(() => {
      const find = (name: string) => window.cafeScene.getObjectByName(name)!;
      const ball = find("volleyball");
      const marker = find("landing-ring");
      const trail = find("hit-trail") as Mesh<PlaneGeometry, MeshBasicMaterial>;
      const cheer = find("spike-cheer");
      const dust = find("impact-burst") as InstancedMesh;
      const net = (find("volleyball-net") as Mesh).geometry.attributes.position;
      return {
        ball: ball.getWorldPosition(ball.position.clone()).toArray(),
        spin: Math.abs(ball.rotation.z), scale: ball.scale.y,
        ring: marker.visible ? marker.position.toArray() : null,
        size: marker.scale.x, trail: trail.visible, texture: trail.material.map!.uuid,
        cheer: cheer.visible ? [cheer.position.x, cheer.position.z] : null,
        grains: dust.visible ? dust.count : 0, pool: dust.uuid,
        ripple: Array.from({ length: net.count }, (_, i) => net.getZ(i)).some(z => Math.abs(z) > 0.001),
        notes: (window as Window & { notes: number[] }).notes,
      };
    });
  };
  async function launch(rally: number, hit?: string, age = 0) {
    const launchedAt = await page.evaluate(() => Date.now()) - age;
    const value = {
      origin: [-2, 1.05, 0], target: [4, 0.24, 0], velocity: [4, 5.76, 0],
      launchedAt, flightDuration: 1.5, lastSide: "east", rally, hit,
    };
    const echo = () => room.send(JSON.stringify({
      type: "ns_state_updated", namespace: "beach", key: "volleyball", value, senderId: "jun",
    }));
    echo();
    if (age < 0) {
      // Commit the clock-ahead snapshot without rendering its first frame yet.
      await expect(page.getByRole("region", { name: "Beach volleyball" })).toContainText(`Rally ${rally}`);
    } else {
      await expect.poll(async () => {
        const state = await frame(16);
        return Math.abs(state.ball[0] - (-2 + age * 0.004)) < 1 ? state.ring : null;
      }, { timeout: 15_000 }).toEqual([4, 0.032, 0]);
    }
    const bump = () => room.send(JSON.stringify({
      type: "ns_event", namespace: "beach", event: "bump", payload: value, senderId: "jun",
    }));
    return { echo, bump };
  }
  const match = (value: BeachMatch) => room.send(JSON.stringify({
    type: "ns_state_updated", namespace: "beach", key: "match", value,
  }));
  return { errors, writes, launch, frame, match };
}

test("shared flight predicts first contact, flexes the net and settles without a write", async ({ page }) => {
  // Keep the full arc below the court controls in the flight capture.
  await page.setViewportSize({ width: 1440, height: 900 });
  const { errors, writes, launch, frame } = await court(page);
  const idle = await frame(32);
  expect(idle.ring).toBeNull();
  expect(idle.cheer).toBeNull();
  const { echo } = await launch(5, "spike");
  const start = await frame(48);
  expect(start.grains).toBe(16);
  expect(start.scale).not.toBe(1);
  expect(start.notes).toHaveLength(4); // hit and milestone
  echo();
  // Simulate the prop registry still rendering the previous shot's anchor.
  const anchor = await page.evaluate(() => {
    const position = window.cafeScene.getObjectByName("volleyball")!.parent!.position;
    const previous = position.toArray();
    position.set(-1.8, 0, 0.3);
    return previous;
  });
  const arc = await frame(750);
  await page.evaluate(position => {
    window.cafeScene.getObjectByName("volleyball")!.parent!.position.fromArray(position);
  }, anchor);
  expect(arc.spin).not.toBe(start.spin);
  expect(arc.size).toBeLessThan(start.size);
  expect(arc.trail && arc.ripple).toBe(true);
  expect(arc.texture).not.toBe(idle.texture);
  expect(arc.cheer).toBeNull();
  expect(arc.ball[0]).toBeGreaterThan(1);
  expect(arc.ball[2]).toBeCloseTo(0);
  expect(arc.notes).toEqual(start.notes);
  const t = (arc.ball[0] + 2) / 4;
  expect(arc.ball[1]).toBeCloseTo(1.05 + 5.76 * t - 4.2 * t ** 2);
  await frame(340);
  await page.screenshot({ path: "smoke-screenshots/rally-flight.png" });
  const sand = await frame(470);
  expect(sand).toMatchObject({ ring: null, trail: false, cheer: [4, 0], grains: 16, pool: start.pool, ripple: false });
  expect(sand.notes).toHaveLength(5);
  expect(sand.ball[0]).toBeCloseTo(arc.ring![0], 0);
  await page.screenshot({ path: "smoke-screenshots/rally-sand.png" });
  expect((await frame(550)).cheer).toEqual(sand.cheer);
  echo();
  const rest = await frame(750);
  expect(rest).toMatchObject({ ring: null, cheer: null, grains: 0, scale: 1, notes: sand.notes });
  expect(rest.ball[0]).toBeGreaterThan(arc.ring![0]);
  await launch(1); // legacy bump
  const bump = await frame(48);
  expect(bump).toMatchObject({ trail: true, texture: idle.texture, cheer: null });
  expect(bump.notes).toHaveLength(6);
  await frame(600);
  await launch(2, "set");
  const set = await frame(48);
  expect(set).toMatchObject({ texture: idle.texture, cheer: null });
  expect(set.notes).toHaveLength(8);
  expect(new Set([set.notes[0], ...set.notes.slice(4, 7)]).size).toBe(4);
  expect(writes).toEqual([]);
  expect(errors).toEqual([]);
});

test("a block cuts off the fire trail and neither shot cheers", async ({ page }) => {
  const { launch, frame, writes, errors } = await court(page);
  const idle = await frame(32);
  await launch(1, "spike");
  expect((await frame(600)).texture).not.toBe(idle.texture);
  await launch(2, "block");
  expect(await frame(940)).toMatchObject({ trail: true, texture: idle.texture, cheer: null });
  expect(await frame(700)).toMatchObject({ trail: false, cheer: null, grains: 16 });
  expect(writes).toEqual([]);
  expect(errors).toEqual([]);
});

test("a delayed event matches a clock-ahead snapshot without replaying the hit", async ({ page }) => {
  const { launch, frame } = await court(page);
  const shot = await launch(1, "set", -1000);
  const start = await frame(400);
  expect(start.notes).toHaveLength(0);
  shot.bump();
  await expect.poll(async () => (await frame(16)).notes).toHaveLength(2);
  shot.echo();
  const later = await frame(300);
  expect(later.ball[0]).toBeGreaterThan(start.ball[0]);
  expect(later.notes).toHaveLength(2);
});

test("late live hits sound once and interleaved echoes cannot freeze the marker", async ({ page }) => {
  const { errors, launch, frame } = await court(page);
  const first = await launch(5, "spike", 500);
  expect((await frame(32)).notes).toEqual([]);
  first.bump();
  await expect.poll(async () => (await frame(16)).notes).toHaveLength(4);
  await launch(10, "bump"); // A fresh snapshot cannot bypass the contact cooldown.
  expect((await frame(64)).notes).toHaveLength(4);
  await frame(300);
  const second = await launch(6, "set");
  await expect.poll(async () => (await frame(16)).notes).toHaveLength(6);
  first.echo();
  first.bump();
  await frame(64);
  second.echo();
  await frame(300);
  first.bump(); // Mismatched event without a matching state change
  await frame(64);
  const settled = await frame(2500);
  expect(settled.ring).toBeNull();
  expect(settled.notes).toHaveLength(6);
  first.bump();
  await frame(64);
  expect(await frame(80)).toMatchObject({ ball: settled.ball, ring: null, trail: false, grains: 0, notes: settled.notes });
  expect(errors).toEqual([]);
});

test("scored flights use the server's first contact, even across a serve reset", async ({ page }) => {
  const { errors, writes, frame, match } = await court(page);
  async function flight(x: number): Promise<BeachMatch> {
    const now = await page.evaluate(() => Date.now());
    const ball = bumpFlight([-3.2, 0.95, 0], x, 3.15, now - 500, 5);
    return {
      ball, teams: { west: ["w"], east: ["e"] }, serving: "west", size: 1,
      score: { west: 0, east: 0 }, rotation: { west: 0, east: 0 },
      point: null, winner: null, longest: 0,
      deadline: ball.launchedAt + Math.ceil(contact(ball).time * 1000),
    };
  }
  const legal = await flight(4);
  match(legal);
  await expect.poll(async () => (await frame(16)).ring).toEqual([4, 0.032, 3.15]);
  expect((await frame(32)).notes).toHaveLength(4);
  match(finishPlay(legal, legal.deadline)!);
  await expect.poll(async () => (await frame(16)).ring).toBeNull();
  const bounce = await frame(1100);
  expect(bounce.grains).toBe(16);
  expect(bounce.notes).toHaveLength(5);
  await frame(600);
  // Allow the 0.56s rally chime's real-time AudioContext overlap guard to clear despite fake-clock fastForward().
  await new Promise((resolve) => setTimeout(resolve, 650));
  const fault = await flight(1.2);
  expect(contact(fault.ball!).reason).toBe("net");
  match(fault);
  await expect.poll(async () => (await frame(16)).trail).toBe(true);
  expect((await frame(32)).ring).toBeNull();
  const afterNet = await frame(1100);
  expect(afterNet.grains).toBe(0);
  expect(afterNet.notes).toHaveLength(9);
  expect(writes).toEqual([]);
  expect(errors).toEqual([]);
});

test("reduced motion keeps a static marker and mute silences hit, milestone and sand", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const { errors, writes, launch, frame } = await court(page, true);
  await launch(5, "spike");
  const start = await frame(48);
  const quiet = { spin: 0, scale: 1, trail: false, cheer: null, ripple: false, grains: 0, notes: [] };
  expect(start).toMatchObject(quiet);
  const arc = await frame(750);
  expect(arc).toMatchObject({ ...quiet, size: start.size, ring: start.ring });
  expect(arc.ball[0]).toBeGreaterThan(start.ball[0]);
  await frame(340);
  await page.screenshot({ path: "smoke-screenshots/rally-reduced.png" });
  expect(await frame(470)).toMatchObject({ ...quiet, ring: null });
  expect(writes).toEqual([]);
  expect(errors).toEqual([]);
});

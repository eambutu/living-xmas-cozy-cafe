import { expect, test, type Page, type WebSocketRoute } from "@playwright/test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Vector2, Vector3 } from "three";
import { TRICK_MS, type ClientMessage, type PlayerState } from "../party/protocol";
import { EmoteMotion } from "../src/core/avatars/emotes";
import { RELOAD_SNAPSHOT_KEY } from "../src/core/features/presence/reloadSnapshot";
import { buildFloor, canStand, MAX_FRAME, MOVE_SPEED } from "../src/core/floor";
import { advanceStride, canSkateTrick, isSkating } from "../src/core/stride";
import { useLocalPlayer } from "../src/core/features/presence/useLocalPlayer";
import type { RoomDefinition, Vec3 } from "../src/sdk/types";
import { observeWorld, pauseBeforeWalking } from "./world";

const room: RoomDefinition = {
  slug: "rink", title: "Rink", description: "Ice", Component: () => null,
  spawnPosition: [0, 0, 0],
  bounds: { minX: -8, maxX: 8, minZ: -8, maxZ: 8 },
  surfaces: [{ id: "ice", kind: "ice", area: { x: 0, z: 0, radius: 7 } }],
};
const floor = buildFloor(room, []);
const right = { x: 1, z: 0 };
const released = { x: 0, z: 0 };

const jun: PlayerState = {
  id: "jun", name: "Jun", color: "#387779", hatColor: "#365f4d", avatarId: "snow-fox",
  position: [2, 0, 1], rotationY: 0, role: null, heldItem: null, joinedAt: 1, gait: "skate",
};

test("only standing skaters on the rink's ice can perform tricks", () => {
  const rink = buildFloor({ ...room, slug: "skating-rink" }, []);
  expect(canSkateTrick(jun, rink)).toBe(true);
  expect(canSkateTrick(jun, floor)).toBe(false);
  expect(canSkateTrick({ ...jun, position: [0, 0, 8] }, rink)).toBe(false);
  expect(canSkateTrick({ ...jun, gait: "walk" }, rink)).toBe(false);
  expect(canSkateTrick({ ...jun, seatId: "bench" }, rink)).toBe(false);
});

test("tricks survive travel, catch up to the room clock and blend out off ice", () => {
  const motion = new EmoteMotion();
  expect(motion.playTrick({}, 0, 0)).toBe(false);
  expect(motion.playTrick("jump", 0, TRICK_MS)).toBe(false);
  expect(motion.playTrick("spin", 0, 0)).toBe(true);
  motion.update(TRICK_MS / 2, true, undefined, true);
  expect(motion.pose.spin).toBeCloseTo(2 * Math.PI);
  expect(motion.pose.hop).toBe(0);
  expect(motion.playTrick("jump", TRICK_MS / 2, TRICK_MS / 2)).toBe(false);
  motion.update(TRICK_MS, false, undefined, true);
  expect(motion.pose.spin).toBe(0);
  expect(motion.playTrick("axel", 3000, TRICK_MS / 2)).toBe(true);
  motion.update(3000, true, undefined, true);
  expect(motion.pose.spin).toBeCloseTo(Math.PI);
  expect(motion.pose.hop).toBeGreaterThan(1);
  motion.update(3100, true);
  expect(motion.active).toBeNull();
  motion.update(3350, true);
  expect(motion.pose.hop).toBe(0);
  expect(motion.pose.spin).toBe(0);
});

test("an observer plays both accepted tricks even when its clock trails the server", () => {
  const motion = new EmoteMotion();
  expect(motion.playTrick("spin", 0, 0)).toBe(true);
  const arrival = TRICK_MS - 50;
  motion.update(arrival, false, undefined, true);
  expect(motion.playTrick("jump", arrival, -50)).toBe(true);
  motion.update(arrival + TRICK_MS / 2, false, undefined, true);
  expect(motion.pose.hop).toBeGreaterThan(0.8);
});

test.describe("Rink controls", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

  async function startAtSkateHire(page: Page) {
    await observeWorld(page);
    await page.addInitScript((key) => {
      sessionStorage.setItem(key, JSON.stringify({
        name: "Pip", avatarId: "honey-bear", roomSlug: "skating-rink", position: [-2.25, 0, 5.6],
        rotationY: 0, color: "#387779", hatColor: "#97435a", savedAt: Date.now(),
      }));
    }, RELOAD_SNAPSHOT_KEY);
  }

  test("first person includes the height of the skate blades", async ({ page }) => {
    await startAtSkateHire(page);
    await page.routeWebSocket("**/parties/cozy-room-server/**", () => {});
    await page.goto("/?style=2", { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: /Lace up skates/ }).tap();
    await expect(page.getByRole("button", { name: /Hand back your skates/ })).toBeVisible();
    await page.keyboard.press("f");
    await expect.poll(() => page.evaluate(() => window.cafeCamera.position.y)).toBeCloseTo(1.649, 3);
  });

  test("keys and taps send one trick each and a peer's jump moves only that guest", async ({ page }) => {
    await startAtSkateHire(page);
    await page.clock.install();
    let socket!: WebSocketRoute;
    const sent: unknown[] = [];
    await page.routeWebSocket("**/parties/cozy-room-server/**", (room) => {
      socket = room;
      const atGate = { ...jun, position: [0, 0, 2.5] };
      room.send(JSON.stringify({ type: "welcome", selfId: "me", players: { jun: atGate }, recentChat: [], roomState: {} }));
      room.onMessage((raw) => {
        const msg: ClientMessage = JSON.parse(String(raw));
        if (msg.type === "ns_event" && msg.namespace === "skating-rink" && msg.event === "trick") sent.push(msg.payload);
      });
    });
    await page.goto("/?style=2", { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => !!window.cafeScene?.getObjectByName("jun"));
    const controls = page.getByRole("group", { name: "Skating tricks" });
    await page.getByRole("button", { name: /Lace up skates/ }).tap();
    await expect(page.getByRole("button", { name: /Hand back your skates/ })).toBeVisible();
    await expect(controls).toHaveCount(0);
    await page.keyboard.press("x");
    await pauseBeforeWalking(page);
    // Cut across the path and through the south gate.
    await page.keyboard.down("d");
    await page.clock.fastForward(100);
    await page.clock.fastForward(400);
    await page.keyboard.up("d");
    await page.keyboard.down("w");
    await page.clock.fastForward(500);
    await page.clock.fastForward(500);
    await page.keyboard.up("w");
    await expect(controls.getByRole("button")).toHaveCount(3);
    const pose = (id: string) => page.evaluate((id) => {
      const figure = window.cafeScene.getObjectByName(id)!.getObjectByName("pose")!;
      return { lift: figure.position.y, turn: figure.rotation.y };
    }, id);
    await page.keyboard.press("z");
    await page.keyboard.press("g");
    await page.clock.fastForward(500);
    expect((await pose("local-player")).turn).toBeGreaterThan(2);
    await page.clock.fastForward(1200);
    const event = { type: "ns_event", namespace: "skating-rink", event: "trick", timestamp: await page.evaluate(() => Date.now()) };
    socket.send(JSON.stringify({ ...event, senderId: "me", payload: "spin" }));
    socket.send(JSON.stringify({ type: "player_updated", player: { ...jun, position: [0, 0, 2.3] } }));
    socket.send(JSON.stringify({ ...event, senderId: "jun", payload: "jump" }));
    await page.clock.fastForward(750);
    expect((await pose("jun")).lift).toBeGreaterThan(0.8);
    expect((await pose("local-player")).turn).toBe(0);
    await controls.getByRole("button", { name: "Axel" }).tap();
    await page.clock.fastForward(750);
    const axel = await pose("local-player");
    expect(axel.turn).toBeCloseTo(Math.PI);
    expect(axel.lift).toBeGreaterThan(1);
    // Deliver an input ahead of the pending HUD reset after a slow frame.
    await page.evaluate(() => {
      window.setTimeout(() => window.dispatchEvent(new KeyboardEvent("keydown", { key: "x" })), 500);
    });
    await page.clock.fastForward(1100);
    await expect.poll(() => sent).toEqual(["spin", "axel", "jump"]);

    // Leave through the gate and skate back before the jump cooldown ends.
    await page.keyboard.down("s");
    await page.clock.fastForward(500);
    await page.clock.fastForward(500);
    await page.clock.fastForward(200);
    await page.keyboard.up("s");
    await expect(controls).toHaveCount(0);
    await page.keyboard.down("w");
    await page.clock.fastForward(350);
    await page.keyboard.up("w");
    await expect(controls.getByRole("button", { name: "Spin" })).toBeDisabled();
    await page.keyboard.press("z");
    await page.clock.fastForward(200);
    await page.keyboard.press("g");
    await expect.poll(() => sent).toEqual(["spin", "axel", "jump", "axel"]);
    await page.clock.fastForward(TRICK_MS + 200);
    await expect(page.getByRole("button", { name: "Join hockey" })).toBeVisible();
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 640 });
      await page.getByRole("textbox", { name: "Spatial chat" }).focus();
      const expand = page.getByRole("button", { name: "Expand chat" });
      await expect(expand).toBeInViewport({ ratio: 1 });
      await expand.tap();
      for (const name of ["Spin", "Jump", "Axel"]) {
        await controls.getByRole("button", { name }).tap({ trial: true, timeout: 3000 });
      }
      const collapse = page.getByRole("button", { name: "Collapse chat" });
      await expect(collapse).toBeInViewport({ ratio: 1 });
      await collapse.tap();
    }
    await page.setViewportSize({ width: 500, height: 640 });
    await page.getByRole("button", { name: "Emotes", exact: true }).tap();
    const picker = page.getByRole("group", { name: "Choose an emote" });
    await expect(picker).toBeVisible();
    socket.send(JSON.stringify({ type: "chat", message: {
      id: "rink", senderId: "jun", senderName: "Jun", text: "Nice spin!", position: [0, 0, 2.3],
      timestamp: await page.evaluate(() => Date.now()),
    } }));
    const log = page.getByRole("log", { name: "Nearby spatial chat" });
    await expect(log).toContainText("Nice spin!");
    const box = (await picker.boundingBox())!;
    expect((await log.boundingBox())!.x).toBeGreaterThan(box.x + box.width);
    expect((await log.boundingBox())!.width).toBeGreaterThan(50);
  });
});

test("only skaters inside room-local circles and rotated boxes glide", () => {
  const layout = buildFloor({
    ...room,
    surfaces: [...room.surfaces!, {
      id: "strip", kind: "ice", area: { x: -6, z: 6, width: 4, depth: 1, rotationY: Math.PI / 2 },
    }],
  }, []);
  expect(isSkating("walk", [0, 0, 0], layout)).toBe(false);
  expect(isSkating("skate", [7, 0, 0], layout)).toBe(true);
  expect(isSkating("skate", [7.1, 0, 0], layout)).toBe(false);
  expect(isSkating("skate", [-6, 0, 7.5], layout)).toBe(true);
  expect(isSkating("skate", [-6.6, 0, 6], layout)).toBe(false);
  const walk = new Vector2();
  const offIce = new Vector2();
  const skate = new Vector2();
  advanceStride([0, 0, 0], walk, right, 0.1, "walk", layout);
  advanceStride([0, 0, 7.5], offIce, right, 0.1, "skate", layout);
  advanceStride([0, 0, 0], skate, right, 0.1, "skate", layout);
  expect(offIce).toEqual(walk);
  expect(skate.x).toBeLessThan(walk.x / 2);
});

test("an interpolated skater switches pose at the visible ice edge", () => {
  const actor = new Vector3(0, 0, -7.2);
  const target = new Vector3(0, 0, -6.9);
  actor.lerp(target, 0.2);
  expect(isSkating("skate", actor, floor)).toBe(false);
  actor.lerp(target, 0.8);
  expect(isSkating("skate", actor, floor)).toBe(true);
});

test("a skater builds speed, turns gradually and coasts to rest after release", () => {
  const velocity = new Vector2();
  let p = advanceStride([-4, 0, 0], velocity, right, 1, "skate", floor);
  expect(velocity.length()).toBeGreaterThan(0.95 * MOVE_SPEED);
  expect(velocity.length()).toBeLessThanOrEqual(MOVE_SPEED);
  p = advanceStride(p, velocity, { x: 0, z: 0.8 }, 0.1, "skate", floor);
  expect(velocity.x).toBeGreaterThan(velocity.y);
  expect(velocity.y).toBeGreaterThan(0);
  const coast = advanceStride(p, velocity, released, MAX_FRAME, "skate", floor);
  expect(coast[0] - p[0]).toBeGreaterThan(0.8);
  expect(velocity.length()).toBeLessThan(2);
  advanceStride(coast, velocity, released, 3, "skate", floor);
  expect(velocity.length()).toBe(0);
});

test("a full-speed glide stops at thin boards and bounds, including on slow frames", () => {
  const rink = buildFloor({
    ...room, bounds: { ...room.bounds, maxZ: 1 },
    colliders: [{ x: 1.2, z: 0, width: 0.02, depth: 6 }],
  }, []);
  const velocity = new Vector2(MOVE_SPEED, 0);
  let p: Vec3 = [0, 0, 0];
  for (const input of [released, right, { x: 1, z: 1 }, released]) {
    p = advanceStride(p, velocity, input, MAX_FRAME, "skate", rink);
    expect(canStand(p, rink)).toBe(true);
    expect(p[0]).toBeCloseTo(0.74);
    expect(velocity.x).toBeCloseTo(0);
  }
  expect(p[2]).toBe(1);
  expect(velocity.length()).toBe(0);
});

test("skates survive socket reconnect, but neither a new room nor reload restores them", () => {
  const sent: ClientMessage[] = [];
  let local!: ReturnType<typeof useLocalPlayer>;
  function Guest() {
    local = useLocalPlayer(room.spawnPosition, floor, msg => sent.push(msg));
    return null;
  }
  renderToStaticMarkup(createElement(Guest));
  local.setGait("skate");
  local.join();
  expect(sent[0]).toEqual({ type: "set_gait", gait: "skate" });
  expect(sent[1]).toMatchObject({ type: "join", gait: "skate" });
  local.resetRoom([1, 0, 1], null);
  expect(local.current.current.gait).toBe("walk");
  local.setGait("skate");
  local.move([2, 0, 2], 0, null, true);
  expect(sent.at(-1)).toMatchObject({ type: "move", seatId: null, walking: true, coasting: true });
  const snapshot = { ...local.current.current, roomSlug: room.slug, savedAt: Date.now() };
  local.resetRoom(room.spawnPosition, null, { floor, snapshot });
  expect(local.current.current.gait).toBe("walk");
  expect(local.current.current.coasting).toBeUndefined();
  local.join();
  expect(sent.at(-1)).toMatchObject({ type: "join", gait: "walk", position: [2, 0, 2] });
});

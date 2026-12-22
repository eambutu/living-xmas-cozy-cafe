import { expect, test } from "@playwright/test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Vector2, Vector3 } from "three";
import type { ClientMessage } from "../party/protocol";
import { buildFloor, canStand, MAX_FRAME, MOVE_SPEED } from "../src/core/floor";
import { advanceStride, isSkating } from "../src/core/stride";
import { useLocalPlayer } from "../src/core/features/presence/useLocalPlayer";
import type { RoomDefinition, Vec3 } from "../src/sdk/types";

const room: RoomDefinition = {
  slug: "rink", title: "Rink", description: "Ice", Component: () => null,
  spawnPosition: [0, 0, 0],
  bounds: { minX: -8, maxX: 8, minZ: -8, maxZ: 8 },
  surfaces: [{ id: "ice", kind: "ice", area: { x: 0, z: 0, radius: 7 } }],
};
const floor = buildFloor(room, []);
const right = { x: 1, z: 0 };
const released = { x: 0, z: 0 };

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

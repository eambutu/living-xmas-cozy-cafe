import { expect, test } from "@playwright/test";
import { initialCandles } from "../party/candles";
import { initialSettings, transfer } from "../party/servings";
import { communal, servingSpots, tables } from "../src/content/rooms/tavern/layout";
import * as bar from "../src/content/interactables/bar-counter/layout";
import { clampBearX } from "../src/content/rooms/beach/Practice";
import { NET_X } from "../src/content/rooms/beach/aim";
import { ALL_INTERACTABLES, ALL_ROOMS } from "../src/generated-content";
import { interactionTargets, orderCameraTarget, portalAccess, snowballOwnsInteractKey, type Target } from "../src/core/interactions";
import { servingTargets } from "../src/core/features/servings/servingTargets";
import { buildFloor, canStand, doorwayApproach, doorwayArrival, findSeat, floorRoute, followRoute, interactablesFor, seatRoute, stationRoute, restorePosition, walk, walkingThroughDoor } from "../src/core/floor";
import type { InteractableDefinition, PlayerState, Vec3 } from "../src/sdk/types";

const tavern = ALL_ROOMS.find((room) => room.slug === "tavern")!;
const items = ALL_INTERACTABLES.filter((item) => item.roomSlug === tavern.slug);
const floor = buildFloor(tavern, items);

test("each shared wick belongs to one placement in its room", () => {
  for (const room of ALL_ROOMS) {
    const placements = [
      ...room.candleKit?.placements ?? [],
      ...room.hearth?.candles ?? [],
      ...ALL_INTERACTABLES.filter(item => item.roomSlug === room.slug).flatMap(item => item.candles ?? []),
    ];
    const seen = new Set<string>();
    for (const { wick } of placements) {
      expect(seen.has(wick), `Duplicate candle ${room.slug}/${wick}`).toBe(false);
      seen.add(wick);
    }
  }
});

test("the Arcade lounge leaves both door mats, every seat and all four game aisles reachable", () => {
  const arcade = ALL_ROOMS.find((room) => room.slug === "arcade")!;
  const games = interactablesFor(ALL_INTERACTABLES, arcade, new Set());
  const layout = buildFloor(arcade, games);
  expect(canStand(arcade.spawnPosition, layout)).toBe(true);
  const portals = portalAccess(layout, arcade.spawnPosition, arcade.portals!, ALL_ROOMS);
  for (const [room, x] of [["tavern", -6.7], ["beach", 6.7]] as const) {
    const door = arcade.portals!.find(portal => portal.targetRoomSlug === room)!;
    const mat = doorwayArrival(arcade, room, layout)!.position;
    expect(mat[0]).toBeCloseTo(x);
    expect(mat[2]).toBeCloseTo(-1.75);
    expect(floorRoute(arcade.spawnPosition, mat, layout)).not.toBeNull();
    expect(doorwayApproach(mat, door, layout)).not.toBeNull();
  }
  for (const slug of ["arcade-breakout", "arcade-cocoa", "arcade-sleigh", "arcade-lantern"]) {
    const { position: [x, , z] } = games.find(game => game.slug === slug)!;
    const position: Vec3 = [x, 0, z + 1.2];
    expect(canStand([x, 0, z + 0.6], layout)).toBe(false);
    expect(floorRoute(arcade.spawnPosition, position, layout), slug).not.toBeNull();
    const player: PlayerState = {
      id: "pip", name: "Pip", role: null, position, rotationY: 0,
      color: "#333333", hatColor: "#333333", heldItem: null, joinedAt: 0,
    };
    const { primary } = interactionTargets(player, {}, layout, portals, games, false, {}, false, undefined, false);
    expect(primary).toMatchObject({ kind: "object", id: slug });
  }
  expect(layout.seats.filter(seat => seat.id.startsWith("beanbag-"))).toHaveLength(3);
  expect(layout.seats).toHaveLength(9);
  for (const seat of layout.seats) {
    expect(seat.lookTarget).toBeDefined();
    expect(canStand([seat.x, 0, seat.z], layout)).toBe(false);
    const route = seatRoute(arcade.spawnPosition, seat, layout);
    expect(route, seat.id).not.toBeNull();
    if (seat.id.startsWith("beanbag-")) {
      const approach = route![0] ?? arcade.spawnPosition;
      expect(canStand(approach, layout)).toBe(true);
      expect(findSeat(approach, layout)?.id).toBe(seat.id);
    }
  }
});

test("guests can walk through both former plushie spots on the Arcade dance floor", () => {
  const arcade = ALL_ROOMS.find(room => room.slug === "arcade")!;
  const layout = buildFloor(arcade, interactablesFor(ALL_INTERACTABLES, arcade, new Set()));
  for (const x of [-1.6, 2.1]) {
    expect(canStand([x, 0, -2.6], layout)).toBe(true);
    expect(walk([x, 0, 0], 0, -3, layout)[2]).toBeCloseTo(-3);
  }
});

test("Seaside seating is solid and reachable without fencing off the court or Arcade mat", () => {
  const beach = ALL_ROOMS.find(room => room.slug === "beach")!;
  const layout = buildFloor(beach, ALL_INTERACTABLES.filter(item => item.roomSlug === beach.slug));
  const spawn = beach.spawnPosition;
  expect(canStand(spawn, layout)).toBe(true);
  expect(layout.seats.filter(seat => seat.id.endsWith("-lounger"))).toHaveLength(2);
  for (const seat of layout.seats) {
    expect(canStand([seat.x, 0, seat.z], layout), seat.id).toBe(false);
    expect(seat.lookTarget).toBeDefined();
    expect(seatRoute(spawn, seat, layout), seat.id).not.toBeNull();
  }
  for (const [x, z] of [[-8.68, 3.45], [-5.55, -5.8], [-4.58, -6.1], [-1.02, -6.1]]) {
    expect(canStand([x, 0, z], layout)).toBe(false);
  }
  for (const spot of [[-8.3, 0, 4.8], [-8.9, 0, -0.15], [-0.5, 0, -4.1]] as Vec3[]) {
    expect(floorRoute(spawn, spot, layout)).not.toBeNull();
  }
  const behindPlanter: Vec3 = [-8, 0, -5.9];
  expect(canStand(behindPlanter, layout)).toBe(true);
  expect(floorRoute(behindPlanter, spawn, layout)).not.toBeNull();
  for (const z of [-2.8, 0, 2.8]) {
    expect(walk([-4.6, 0, z], 5, 0, layout)[0]).toBeCloseTo(0.4);
    expect(walk([6.6, 0, z], -5, 0, layout)[0]).toBeCloseTo(1.6);
  }
  const portal = beach.portals!.find(p => p.targetRoomSlug === "arcade")!;
  expect(doorwayArrival(beach, "arcade", layout)?.position).toEqual([-8.9, 0, -1.75]);
  expect(doorwayApproach(spawn, portal, layout)).not.toBeNull();
});

test("Seaside volleyball net blocks guests and plushies without blocking court entry or routing around", () => {
  const beach = ALL_ROOMS.find(room => room.slug === "beach")!;
  const layout = buildFloor(beach, ALL_INTERACTABLES.filter(item => item.roomSlug === beach.slug));
  for (const z of [-3.4, -2.8, 0, 2.8, 3.4]) {
    expect(canStand([NET_X, 0, z], layout)).toBe(false);
  }
  for (const z of [-3.2, -2.8, 0, 2.8, 3.2]) {
    const westStop = walk([-4.6, 0, z], 11.2, 0, layout);
    expect(westStop[0]).toBeLessThan(NET_X - 0.45);
    expect(westStop[0]).toBeGreaterThan(0);
    const eastStop = walk([6.6, 0, z], -11.2, 0, layout);
    expect(eastStop[0]).toBeGreaterThan(NET_X + 0.45);
    expect(eastStop[0]).toBeLessThan(2);
  }
  // Guests can still enter either half of the court and route around the net.
  expect(canStand([0, 0, 0.3], layout)).toBe(true);
  expect(canStand([2, 0, 0.3], layout)).toBe(true);
  const cross = floorRoute(beach.spawnPosition, [4, 0, 0], layout);
  expect(cross).not.toBeNull();
  for (const point of cross!) {
    expect(canStand(point, layout)).toBe(true);
  }
  // Plushie players stay on their own side of the net collider.
  for (const x of [-2, 0.5, NET_X, 1.5, 4]) {
    const westX = clampBearX(x, "west");
    const eastX = clampBearX(x, "east");
    expect(westX).toBeLessThan(NET_X - 0.45);
    expect(eastX).toBeGreaterThan(NET_X + 0.45);
    expect(canStand([westX, 0, 0], layout)).toBe(true);
    expect(canStand([eastX, 0, 0], layout)).toBe(true);
  }
  expect(clampBearX(-2, "west")).toBe(-2);
  expect(clampBearX(4, "east")).toBe(4);
});

for (const state of ["absent", "active", "disabled"]) {
  test(`the Arcade has one claw model and matching collider with the plugin ${state}`, () => {
    const room = ALL_ROOMS.find(room => room.slug === "arcade")!;
    const claw: InteractableDefinition = {
      slug: "arcade-claw", title: "Claw", roomSlug: room.slug, position: [6.1, 0, -5],
      Component: () => null,
      colliders: [{ x: 0, z: 0, width: 1.62, depth: 1.32, rotationY: -Math.PI / 5 }],
    };
    const disabled = new Set(state === "disabled" ? [claw.slug] : []);
    const active = interactablesFor(state === "absent" ? [] : [claw], room, disabled);
    const layout = buildFloor(room, active);
    const models = [...active.map(item => item.Component), ...layout.fallbacks.map(([, item]) => item.Component)];
    expect(models).toEqual([state === "active" ? claw.Component : room.interactableFallbacks![claw.slug].Component]);
    const footprint = layout.obstacles.filter(shape => shape.x === 6.1 && shape.z === -5);
    expect(footprint).toHaveLength(1);
    expect(footprint[0].halfWidth).toBeCloseTo(state === "active" ? 0.81 : 0.61);
    expect(footprint[0].halfDepth).toBeCloseTo(state === "active" ? 0.66 : 0.56);
    expect(footprint[0].sin).toBeCloseTo(Math.sin(-Math.PI / 5));
    expect(canStand(claw.position, layout)).toBe(false);
    expect(floorRoute(room.spawnPosition, [5.25, 0, -3.85], layout)).not.toBeNull();
  });
}

test("the barista can reach both stations without stepping off duty", () => {
  const start: Vec3 = [bar.position[0] + bar.workstation.x, 0, bar.position[2] + bar.workstation.z];
  const player: PlayerState = {
    id: "pip", name: "Pip", role: "bartender", position: start, rotationY: bar.workstation.rotationY,
    color: "#333333", hatColor: "#333333", heldItem: null, joinedAt: 0,
  };
  const { targets } = interactionTargets(player, {}, floor, [], items, false, {}, false, undefined, false);
  const stations = targets.filter((target) => target.kind === "station");
  expect(stations).toHaveLength(2);
  for (const { spot } of stations) {
    const route = stationRoute(start, spot, floor);
    expect(route?.[0]).toEqual(spot);
    for (const point of route!) {
      expect(canStand(point, floor)).toBe(true);
      expect(point[0]).toBeGreaterThan(bar.position[0] - 3);
      expect(point[2]).toBeLessThan(bar.position[2] - 0.75);
    }
    expect(stationRoute(spot, spot, floor)).toEqual([]);
  }
});

test("every paired doorway accepts an outward stride, not a pass along the wall or a step into the room", () => {
  for (const room of ALL_ROOMS) {
    const layout = buildFloor(room, interactablesFor(ALL_INTERACTABLES, room, new Set()));
    for (const door of room.portals ?? []) {
      const arrival = doorwayArrival(room, door.targetRoomSlug, layout)!;
      const { threshold } = doorwayApproach(arrival.position, door, layout)!;
      const dx = -Math.sin(arrival.rotationY);
      const dz = -Math.cos(arrival.rotationY);
      const outward = { x: dx, z: dz };
      expect(walkingThroughDoor(arrival.position, threshold, door, layout, outward), door.id).toBe(true);
      expect(walkingThroughDoor(threshold, threshold, door, layout, outward)).toBe(true);
      expect(walkingThroughDoor(threshold, threshold, door, layout, { x: 0, z: 0 })).toBe(false);
      expect(walkingThroughDoor(threshold, threshold, door, layout, { x: -dx, z: -dz })).toBe(false);
      expect(walkingThroughDoor(threshold, threshold, door, layout, { x: dz, z: -dx })).toBe(false);
      const [x, y, z] = threshold;
      expect(walkingThroughDoor(arrival.position, [x - dx, y, z - dz], door, layout, outward)).toBe(false);
      expect(walkingThroughDoor(arrival.position, [x + dz, y, z - dx], door, layout, outward)).toBe(false);
    }
  }
});

test("diagonal steering along the Town Square wall slides past the gate without entering", () => {
  const square = ALL_ROOMS.find((room) => room.slug === "town-square")!;
  const layout = buildFloor(square, interactablesFor(ALL_INTERACTABLES, square, new Set()));
  const gate = square.portals!.find((portal) => portal.targetRoomSlug === "tavern")!;
  const start: Vec3 = [-0.8, 0, square.bounds.maxZ];
  const end = walk(start, 0.2, 0.2, layout);
  expect(end[0]).toBeCloseTo(-0.6);
  expect(end[2]).toBe(start[2]);
  expect(walkingThroughDoor(start, end, gate, layout, { x: 1, z: 1 })).toBe(false);
  expect(walkingThroughDoor(end, end, gate, layout, { x: 0, z: 1 })).toBe(true);
  const drift = walk(end, 0.02, 0.2, layout);
  expect(drift[0]).toBeGreaterThan(end[0]);
  expect(drift[2]).toBe(end[2]);
  expect(walkingThroughDoor(end, drift, gate, layout, { x: 0.1, z: 1 })).toBe(true);
});

test("tapping the Arcade sill enters even if the route ends with a sideways step", () => {
  const door = tavern.portals!.find((portal) => portal.targetRoomSlug === "arcade")!;
  const start: Vec3 = [6.76, 0, -2.3];
  const { threshold } = doorwayApproach(start, door, floor)!;
  const route = floorRoute(start, threshold, floor)!;
  const last = route[1];
  const end = followRoute(start, route, 1, floor);
  expect(end).toEqual(threshold);
  expect(walkingThroughDoor(last, end, door, floor, { x: end[0] - last[0], z: end[2] - last[2] })).toBe(false);
  expect(walkingThroughDoor(last, end, door, floor, "floor-tap")).toBe(true);
  expect(walkingThroughDoor(last, [6.4, 0, -1.75], door, floor, "floor-tap")).toBe(false);
});

test("the arcade door is in reach across the counter but only opens from the clear aisle", () => {
  const door = tavern.portals!.find((portal) => portal.targetRoomSlug === "arcade")!;
  const behindBar: Vec3 = [6.5, 0, -4.9];
  expect(canStand(behindBar, floor)).toBe(true);
  expect(Math.hypot(door.position[0] - behindBar[0], door.position[2] - behindBar[2])).toBeLessThan(4.2);
  expect(doorwayApproach(behindBar, door, floor)).toBeNull();
  // A single long slide around the sofa can get within one player radius
  // of the door, while shorter animation frames leave the guest stranded.
  const besideSofa: Vec3 = [5.2, 0, 3.62];
  expect(canStand(besideSofa, floor)).toBe(true);
  expect(doorwayApproach(besideSofa, door, floor)).toBeNull();
  expect(doorwayApproach([4.36, 0, -0.05], door, floor)?.threshold).toEqual([6.8, 0, -1.75]);
  function promptAt(position: Vec3) {
    const player = {
      id: "me", name: "Maple", color: "#387779", hatColor: "#97435a", position, rotationY: 0,
      heldItem: null, role: null, joinedAt: 0,
    };
    const portals = portalAccess(floor, position, [door], ALL_ROOMS);
    return interactionTargets(player, {}, floor, portals, [], false, {}, false, undefined, false);
  }
  const blocked = promptAt(behindBar);
  expect(blocked.primary).toBeNull();
  expect(blocked.targets.find((target) => target.kind === "portal")).toMatchObject({ blocked: true, nearby: false });
  expect(promptAt([5.95, 0, -1.75]).primary).toMatchObject({ kind: "portal", blocked: false, nearby: true });
});

test("return doors infer their wall, avoid obstacles and fall back when missing or blocked", () => {
  const portal = { id: "return", targetRoomSlug: "garden", label: "Garden", position: [0, 0, 7] as Vec3 };
  const room = { ...tavern, portals: [portal], obstacles: [{ x: 0, z: 5.9, radius: 0.2 }] };
  const layout = buildFloor(room, []);
  const arrival = doorwayArrival(room, "garden", layout)!;
  expect(arrival.rotationY).toBe(Math.PI);
  expect(canStand(arrival.position, layout)).toBe(true);
  expect(arrival.position[2]).toBeGreaterThan(5);
  expect(doorwayArrival(room, "elsewhere", layout)).toBeNull();
  const blocked = buildFloor({ ...room, obstacles: [{ x: 0, z: 5.9, radius: 2 }] }, []);
  expect(doorwayArrival(room, "garden", blocked)).toBeNull();
});

test("the cat and record player occupy the floor only while their plugins are active", () => {
  const withoutPlugins = buildFloor(tavern, []);
  for (const slug of ["cafe-cat", "record-player"]) {
    const prop = ALL_INTERACTABLES.find((item) => item.slug === slug)!;
    expect(canStand(prop.position, floor)).toBe(false);
    expect(canStand(prop.position, withoutPlugins)).toBe(true);
  }
});

test("a reload can restore a safe approach but never stand inside furniture", () => {
  const { spawnPosition } = tavern;
  expect(restorePosition([5, 0, -2], floor, spawnPosition)).toEqual([5, 0, -2]);
  expect(restorePosition([12, 0, -1.75], floor, spawnPosition)).toEqual([tavern.bounds.maxX, 0, -1.75]);
  for (const prop of floor.obstacles) {
    expect(restorePosition([prop.x, 0, prop.z], floor, spawnPosition)).toEqual(spawnPosition);
  }
});

test("large steps stop at the counter, glide along the rail and round the tables", () => {
  const stopped = walk([5, 0, 0], 0, -10, floor);
  expect(stopped[2]).toBeCloseTo(-2.48);
  const sliding = walk(stopped, 1, -2, floor);
  expect(sliding[0]).toBeCloseTo(6);
  expect(sliding[2]).toBeCloseTo(stopped[2]);
  const table = tables[1];
  const edge = walk([table.x, 0, 0], 0, 8, floor);
  expect(edge[2]).toBeCloseTo(table.z - 1.47);
  const around = walk(edge, -0.8, 0.35, floor);
  expect(canStand(around, floor)).toBe(true);
  expect(around[0]).toBeLessThan(edge[0]);
  expect(around[2]).toBeGreaterThan(edge[2]);
});

test("the spawn connects to every seat, the barista aisle and all three doors", () => {
  // A clear cell by a stool isn't enough if furniture seals off its approach.
  const reachable: Vec3[] = [tavern.spawnPosition];
  expect(canStand(tavern.spawnPosition, floor)).toBe(true);
  const seen = new Set<string>();
  for (const [x, , z] of reachable) {
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const next: Vec3 = [x + dx / 10, 0, z + dz / 10];
      const cell = Math.round(next[0] * 100) + "," + Math.round(next[2] * 100);
      if (seen.has(cell)) continue;
      seen.add(cell);
      if (canStand(next, floor)) reachable.push(next);
    }
  }
  const available = new Set<string>();
  for (const position of reachable) {
    const nearest = findSeat(position, floor);
    if (nearest) available.add(nearest.id);
  }
  expect(available.size).toBe(floor.seats.length);
  expect(available).toContain("reading-center");
  for (const table of tables) {
    expect(available).toContain(table.id + "-left");
    expect(available).toContain(table.id + "-right");
  }
  const between: Vec3 = [2.65, 0, -1.8];
  const first = findSeat(between, floor)!;
  const next = findSeat(between, floor, new Set([first.id]))!;
  expect(next.id).not.toBe(first.id);
  expect(findSeat(between, floor, new Set([first.id, next.id]))).toBeNull();
  const station: Vec3 = [bar.position[0] + bar.workstation.x, 0, bar.position[2] + bar.workstation.z];
  const hatch = doorwayArrival(tavern, "basement", floor)!;
  expect(hatch.position).toEqual([7.6 - 0.9, 0, 11.45]);
  for (const target of [station, [-0.4, 0, -5.7], [6.7, 0, -1.75], hatch.position] as Vec3[]) {
    expect(canStand(target, floor)).toBe(true);
    expect(reachable.some(([x, , z]) => Math.hypot(target[0] - x, target[2] - z) < 0.1)).toBe(true);
  }
});

test("click routes reach every cushion from spawn without crossing furniture", () => {
  for (const seat of floor.seats) {
    let point = tavern.spawnPosition;
    const route = seatRoute(point, seat, floor);
    expect(route, seat.id).not.toBeNull();
    for (let frame = 0; route!.length && frame < 600; frame++) {
      point = followRoute(point, route!, 0.075, floor);
      expect(canStand(point, floor), seat.id).toBe(true);
    }
    expect(route).toHaveLength(0);
    expect(findSeat(point, { ...floor, seats: [seat] })).toBe(seat);
  }
});

test("a long frame cannot cut across a rounded furniture corner", () => {
  const corner = buildFloor({
    ...tavern, obstacles: [{ x: 0, z: 0, radius: 0.55 }],
  }, []);
  const start: Vec3 = [-0.09, 0, 0.997];
  const end: Vec3 = [0.09, 0, 0.997];
  const detour: Vec3 = [0, 0, 1.1];
  expect(canStand(start, corner)).toBe(true);
  expect(canStand(end, corner)).toBe(true);
  expect(canStand([0, 0, 0.997], corner)).toBe(false);
  const route = [end, detour];
  expect(followRoute(start, route, 0.34, corner)).toEqual(detour);
  expect(followRoute(detour, route, 0.34, corner)).toEqual(end);
});

test("a guest touching Cinnamon's cushion can walk away toward the bar", () => {
  const angle = Math.PI / 8;
  const [x, , z] = items.find((item) => item.slug === "cafe-cat")!.position;
  const contact: Vec3 = [x + 0.99 * Math.cos(angle), 0, z + 0.99 * Math.sin(angle)];
  expect(canStand(contact, floor)).toBe(true);
  const stool = floor.seats.find((seat) => seat.id === "bar-counter.stool-0")!;
  expect(seatRoute(contact, stool, floor)).not.toBeNull();
});

test("two Arcade kiosks can reuse local station IDs and open their own sections", () => {
  const arcade = ALL_ROOMS.find(room => room.slug === "arcade")!;
  const kiosks = ["north", "south"].map((slug, index) => ({
    slug, title: slug, roomSlug: arcade.slug, position: [index * 3 - 4, 0.5, -1] as Vec3,
    Component: () => null,
    stations: ["tickets", "prizes"].map((section, x) => ({
      id: section, section, label: "Get " + section, Component: () => null,
      position: [x, 1, 0] as Vec3, approach: [x, 0, 1] as Vec3, interactionRadius: 1.1,
    })),
  }));
  const player: PlayerState = {
    id: "pip", name: "Pip", role: null, position: [0, 0, 0], rotationY: 0,
    color: "#333333", hatColor: "#333333", heldItem: null, joinedAt: 0,
  };
  const { targets, primary } = interactionTargets(
    player, {}, buildFloor(arcade, kiosks), [], kiosks, false, {}, false, undefined, false,
  );
  const stations = targets.filter(target => target.kind === "station");
  expect(stations.map(target => target.id)).toEqual(["north.tickets", "north.prizes", "south.tickets", "south.prizes"]);
  expect(stations.filter(target => target.nearby)).toHaveLength(1);
  expect(primary).toMatchObject({
    kind: "station", item: { slug: "south" }, station: { section: "prizes" },
    position: [0, 1.5, -1], spot: [0, 0, 0], label: "Get prizes",
  });
});

test("only the selected kettle frames a direct order when two nearby stations serve tea", () => {
  const counter: InteractableDefinition = {
    slug: "kettles", roomSlug: tavern.slug, title: "Tea", position: [1, 0, 2],
    Component: () => null,
    consumables: [{ name: "Chai", kind: "drink", portions: 2, Component: () => null }],
    stations: ["left", "right"].map((id, x) => ({
      id, label: "Brew tea", section: "tea", Component: () => null,
      position: [x, 1, 0], approach: [x, 0, 1],
      preparation: { kind: "drink", label: "Brewing", viewAngle: x },
    })),
  };
  const player: PlayerState = {
    id: "pip", name: "Pip", role: null, position: [2, 0, 3], rotationY: 0,
    color: "#333333", hatColor: "#333333", heldItem: null, joinedAt: 0,
    order: { id: "ticket", item: "Chai", source: counter.slug, phase: "preparing", direct: true, stationId: "right" },
  };
  const bell: InteractableDefinition = {
    slug: "bell", roomSlug: tavern.slug, title: "Bell", position: [2, 0, 3.5], Component: () => null,
  };
  const { targets, nearestInteractable } = interactionTargets(
    player, {}, floor, [], [counter, bell], false, {}, false, undefined, false,
  );
  expect(nearestInteractable).toBe(bell);
  expect(orderCameraTarget(counter.slug, targets, nearestInteractable)?.station).toMatchObject({
    id: "kettles.right", viewAngle: 1,
  });
  expect(targets.filter(target => target.kind === "station")).toMatchObject([
    { id: "kettles.left", nearby: true, label: "Brew tea", viewAngle: undefined },
    { id: "kettles.right", nearby: true, label: "Brewing · Chai", viewAngle: 1 },
  ]);
});

test("leaving the machine detaches the paw without restarting the pour on the tray", () => {
  const counter = items.find(item => item.slug === "bar-counter")!;
  const handoff = { startedAt: 1234, baristaId: "jun" };
  const player: PlayerState = {
    id: "pip", name: "Pip", role: null, position: [3, 0, -2], rotationY: 0,
    color: "#333333", hatColor: "#333333", heldItem: null, joinedAt: 0,
    order: { id: "ticket", item: "Hot Cocoa", source: counter.slug, phase: "preparing", handoff },
  };
  const jun: PlayerState = { ...player, id: "jun", order: null, role: "bartender", position: [2.182, 0, -5.01] };
  const cup = (...others: PlayerState[]) => servingTargets(counter, tavern, player, others, {}, false, false)[0];
  expect(cup(jun).handoff).toEqual(handoff);
  expect(cup({ ...jun, position: [3.43, 0, -4.99] }).handoff).toEqual({ startedAt: 1234 });
  expect(cup().handoff).toEqual({ startedAt: 1234 });
  expect(cup().action).toBeUndefined();

  const earlier: PlayerState[] = Array.from({ length: 5 }, (_, i) => ({
    ...player, id: String(i), order: { ...player.order!, id: String(i), handoff: undefined, phase: "ready" },
  }));
  const crowded = (owner: PlayerState) => servingTargets(counter, tavern, jun, [...earlier, owner], {
    tray: { id: "late-dish", item: "Butter Croissant" },
  }, false, false);
  const full = crowded(player);
  const moving = full.find(target => target.id === "pickup:pip:ticket");
  expect(moving?.handoff).toEqual(handoff);
  expect(full.filter(target => target.id.startsWith("pickup:"))).toHaveLength(5);
  expect(full.find(target => target.dishId === "late-dish")).toBeDefined();
  const ready = crowded({ ...player, order: { ...player.order!, phase: "ready" } });
  expect(ready.find(target => target.id === moving?.id)).toMatchObject({
    position: moving?.position, preparing: false,
    action: { type: "take_order", owner: "pip", id: "ticket" },
  });
});

test("a guest can still pick up their pastry when staff drinks fill the counter", () => {
  const counter = items.find(item => item.slug === "bar-counter")!;
  const player: PlayerState = {
    id: "pip", name: "Pip", role: null, position: [3, 0, -2], rotationY: 0,
    color: "#333333", hatColor: "#333333", heldItem: null, joinedAt: 0,
    order: { id: "pastry", item: "Butter Croissant", source: counter.slug, phase: "ready" },
  };
  const drinks: PlayerState[] = Array.from({ length: 6 }, (_, i) => ({
    ...player, id: String(i), order: {
      id: String(i), item: "Espresso", source: counter.slug, phase: i === 5 ? "preparing" : "ready",
      handoff: { baristaId: "jun", startedAt: i * 3200 },
    },
  }));
  const targets = servingTargets(counter, tavern, player, drinks, {}, true, false);
  expect(targets[0].action).toEqual({ type: "take_order", owner: "pip", id: "pastry" });
  expect(targets[1].id).toBe("pickup:5:5");
});

test("a second counter stages personal tickets independently of the shared saucers", () => {
  const counter: InteractableDefinition = {
    slug: "tea-stand", roomSlug: tavern.slug, title: "Tea", position: [1, 0, 2],
    Component: () => null,
    consumables: [{ name: "Chai", kind: "drink", portions: 2, Component: () => null }],
    serving: { tray: [[0, 1, 1]], worktop: [], Component: () => null },
  };
  const player: PlayerState = {
    id: "pip", name: "Pip", role: null, position: [1, 0, 3], rotationY: 0,
    color: "#333333", hatColor: "#333333", heldItem: null, joinedAt: 0,
    order: { id: "ticket", item: "Chai", source: counter.slug, phase: "ready" },
  };
  const settings = { tray: { id: "cup", item: "Hot Cocoa" } };
  const own = servingTargets(counter, tavern, player, [], settings, true, false);
  expect(own).toMatchObject([{
    id: "pickup:tea-stand", position: [1, 1, 3],
    action: { type: "take_order", owner: "pip", id: "ticket" },
  }]);
  const visitor = { ...player, id: "jun", order: null };
  const other = servingTargets(counter, tavern, visitor, [player], settings, false, false);
  expect(other).toHaveLength(1);
  expect(other[0].action).toBeUndefined();
});

test("every shared setting accepts a serving from a reachable spot and rejects distant guests", () => {
  const settings = initialSettings();
  const player: PlayerState = {
    id: "pip", name: "Pip", role: null, position: tavern.spawnPosition, rotationY: 0,
    color: "#333333", hatColor: "#333333", heldItem: "Hot Cocoa", joinedAt: 0,
  };
  const shared = floor.seats.filter((seat) => seat.id.startsWith("oak-") || seat.id.startsWith("window-"));
  expect(shared).toHaveLength(13);
  for (const seat of shared) {
    const slot = seat.id;
    const [x, , z] = servingSpots[slot];
    expect(Math.hypot(x - seat.x, z - seat.z)).toBeLessThan(1.85);
    expect(settings).toHaveProperty(slot);
    const action = { type: "set_down", slot } as const;
    const cleared = { ...settings, [slot]: null };
    expect(transfer(action, cleared, player)).toBeUndefined();
    expect(transfer(action, cleared, { ...player, position: [seat.x, 0, seat.z] })?.heldItem).toBeNull();
  }
});

test("each communal candle owns E from both aisles beyond the chair backs", () => {
  const settings = initialSettings();
  for (const side of [-1, 1]) {
    for (const [wick, dx] of [["oak-left", -1.56], ["oak-center", 0], ["oak-right", 1.56]] as const) {
      const position: Vec3 = [communal.x + dx, 0, communal.z + side * 2.8];
      expect(canStand(position, floor)).toBe(true);
      const player: PlayerState = {
        id: "pip", name: "Pip", role: null, position, rotationY: 0,
        color: "#333333", hatColor: "#333333", heldItem: null, joinedAt: 0,
      };
      const portals = portalAccess(floor, position, tavern.portals ?? [], ALL_ROOMS);
      const { primary } = interactionTargets(player, {}, floor, portals, items, false, settings, false, initialCandles, true);
      expect(primary).toMatchObject({ kind: "candle", wick, action: { kind: "blow", id: wick } });
    }
  }
});

test("floorRoute navigates around furniture colliders and rejects blocked or adjacent spots", () => {
  const start: Vec3 = [communal.x, 0, communal.z + 2.8];
  const across: Vec3 = [communal.x, 0, communal.z - 2.8];
  expect(canStand(start, floor)).toBe(true);
  expect(canStand(across, floor)).toBe(true);
  const route = floorRoute(start, across, floor);
  expect(route).not.toBeNull();
  expect(route![0]).toEqual(across);
  expect(route!.every((point) => canStand(point, floor))).toBe(true);
  // Must detour around the communal table rather than cutting straight through it.
  expect(route!.some(([x]) => Math.abs(x - communal.x) > 1.2)).toBe(true);
  // Blocked spots (inside furniture or outside bounds) and tiny hops return null.
  expect(floorRoute(start, [communal.x, 0, communal.z], floor)).toBeNull();
  expect(floorRoute(start, [tavern.bounds.maxX + 2, 0, 0], floor)).toBeNull();
  expect(floorRoute(start, [start[0] + 0.05, 0, start[2]], floor)).toBeNull();
});

test("snowballOwnsInteractKey yields E to doors only when no throw target is in range", () => {
  const portal: Target = {
    kind: "portal",
    id: "portal:rink-to-square",
    label: "Enter Snowy Town Square",
    position: [0, 0, 0],
    nearby: true,
    built: true,
    blocked: false,
    portal: { id: "rink-to-square", label: "Snowy Town Square", targetRoomSlug: "town-square", position: [0, 0, 0] },
  };
  const prop: Target = {
    kind: "prop",
    id: "snowman",
    label: "Boop",
    position: [0, 0, 0],
    nearby: true,
    onInteract: () => {},
  };
  expect(snowballOwnsInteractKey(false, false, portal)).toBe(false);
  expect(snowballOwnsInteractKey(false, true, portal)).toBe(false);
  expect(snowballOwnsInteractKey(true, false, portal)).toBe(false);
  expect(snowballOwnsInteractKey(true, true, portal)).toBe(true);
  expect(snowballOwnsInteractKey(true, false, prop)).toBe(true);
  expect(snowballOwnsInteractKey(true, false, null)).toBe(true);
});

import { expect, test, type WebSocketRoute } from "@playwright/test";
import { catTrip, chooseVisit } from "../party/cafe-cat";
import { ALL_INTERACTABLES, ALL_ROOMS } from "../src/generated-content";
import { createOuting } from "../src/content/interactables/cafe-cat/outing";
import { catRoute } from "../src/core/useCafeCat";
import { buildFloor, canStand } from "../src/core/floor";
import { RELOAD_SNAPSHOT_KEY } from "../src/core/features/presence/reloadSnapshot";
import { observeWorld, pauseBeforeWalking } from "./world";

const tavern = ALL_ROOMS.find(room => room.slug === "tavern")!;
const floor = buildFloor(tavern, ALL_INTERACTABLES.filter(item => item.roomSlug === tavern.slug));

test("one seat per outing, shared across arrival order and stand-ups", () => {
  const guests = [{ seatId: "reading-right" }, {}, { seatId: "oak-front-1" }];
  expect(catTrip(44_999)).toBeNull();
  expect(catTrip(45_000)).toBe(45_000);
  expect(catTrip(89_999)).toBe(45_000);
  expect(catTrip(90_000)).toBeNull();
  expect(chooseVisit(1, undefined, guests)).toBeNull();
  expect(chooseVisit(45_100, undefined, [{}])).toBeNull();
  const visit = chooseVisit(45_100, undefined, guests)!;
  expect(visit).toEqual({ start: 45_000, seatId: "oak-front-1" });
  expect(chooseVisit(45_200, undefined, [...guests].reverse())).toEqual(visit);
  expect(chooseVisit(46_000, visit, guests.slice(0, 1))).toBeNull();
  expect(chooseVisit(55_000, undefined, guests)).toBeNull();
  expect(chooseVisit(135_500, visit, guests)?.seatId).toBe("reading-right");
});

test("Cinnamon hops onto furniture and retraces a clear path to every tavern lap", () => {
  for (const seat of floor.seats) {
    const route = catRoute(floor, 45_000, seat.id)!;
    expect(route?.seat.id, seat.id).toBe(seat.id);
    expect(route.steps.every(({ point }) => canStand(point, floor))).toBeTruthy();
    const sample = createOuting(route, true);
    const lap = sample(28);
    expect(lap.moving).toBe(false);
    expect(lap.point[1]).toBeGreaterThan(seat.height);
    expect(createOuting(route, false)(28).point).toEqual([seat.x, seat.height, seat.z]);
    const lapHeight = lap.point[1];
    const jump = 12.6 + Math.min(12, route.length / 0.9);
    expect(sample(jump).point[1]).toBeGreaterThan(lapHeight);
    const returning = [...sample(37).point];
    sample(19).point.forEach((value, i) => expect(value).toBeCloseTo(returning[i]));
  }
  const empty = createOuting(catRoute(floor, 45_000)!, false);
  const home = [...empty(0).point];
  expect(empty(2.8).point[1]).toBeGreaterThan(1.1);
  expect(empty(5).point[1]).toBe(1.1);
  expect(empty(45).point).toEqual(home);
});

test("a shared outing disables an open pet menu, visits a lap and returns to the cushion", async ({ page }) => {
  test.setTimeout(90_000);
  await page.clock.install();
  await observeWorld(page);
  let socket: WebSocketRoute;
  await page.routeWebSocket("**/parties/cozy-room-server/**", route => { socket = route; });
  await page.route("**/api/state/**", route => route.fulfill({ json: { value: null } }));
  await page.addInitScript(key => {
    sessionStorage.setItem(key, JSON.stringify({
      roomSlug: "tavern", position: [-8.85, 0, 8.4], rotationY: 0, name: "Maple",
      color: "#387779", hatColor: "#97435a", avatarId: "honey-bear", savedAt: Date.now(),
    }));
  }, RELOAD_SNAPSHOT_KEY);
  await page.goto("/?style=2");
  const pet = page.getByRole("button", { name: "Pet Cinnamon" });
  await expect(pet).toBeVisible({ timeout: 20_000 });
  const seat = floor.seats.find(s => s.id === "reading-right")!;
  const start = (Math.ceil(Date.now() / 90_000) + 1) * 90_000 + 45_000;
  const jun = {
    id: "jun", name: "Jun", color: "#a33e28", hatColor: "#344433", avatarId: "snow-fox",
    position: [seat.x, 0, seat.z], rotationY: seat.rotationY, seatId: seat.id, joinedAt: start - 30_000,
  };
  socket!.send(JSON.stringify({
    type: "welcome", selfId: "me", players: { jun }, roomState: {}, recentChat: [], serverTime: start - 28_000,
  }));
  await page.keyboard.press("e");
  const pat = page.getByRole("button", { name: /Gentle Head Pat/ });
  await expect(pat).toBeEnabled({ timeout: 20_000 });
  await pauseBeforeWalking(page);
  socket!.send(JSON.stringify({
    type: "ns_state_updated", namespace: "cafe-cat", key: "visit", senderId: "jun",
    value: { seatId: seat.id, start }, serverTime: start + 3400,
  }));
  await expect.poll(async () => {
    await page.clock.fastForward(300);
    return pat.isDisabled();
  }).toBe(true);
  await page.keyboard.press("Escape");
  await expect(pat).toBeHidden();
  await expect(pet).toHaveCount(0);
  const position = () => page.evaluate(() => {
    const cat = window.cafeScene.getObjectByName("cinnamon")!;
    return cat.getWorldPosition(cat.position.clone()).toArray();
  });
  await page.clock.fastForward(500);
  await expect.poll(position).toEqual([-9.795, expect.closeTo(1.13), 6.68]);
  await page.screenshot({ path: "smoke-screenshots/cinnamon-armrest.png" });
  await page.clock.fastForward(22_000);
  await expect.poll(async () => (await position())[1]).toBeCloseTo(seat.height + 0.35);
  await page.screenshot({ path: "smoke-screenshots/cinnamon-lap.png" });
  socket!.send(JSON.stringify({ type: "player_left", id: "jun" }));
  await expect.poll(async () => {
    await page.clock.fastForward(100);
    return (await position())[1];
  }).toBeCloseTo(seat.height + 0.03);
  await page.clock.fastForward(20_000);
  await page.clock.resume();
  await expect(pet).toBeVisible();
  await expect.poll(position).toEqual([-8.3, 0.175, 7.05]);
  await page.keyboard.press("e");
  await expect(pat).toBeEnabled({ timeout: 20_000 });
});

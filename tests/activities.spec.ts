import { expect, test, type Page, type WebSocketRoute } from "@playwright/test";
import * as THREE from "three";
import { unstable_dev } from "wrangler";
import type { PlayerState } from "../party/protocol";
import { initialSettings, leaveOrder, occupiedWorkspace, prepareActivity, transfer, traySlots } from "../party/servings";
import { seats, servingSpots } from "../src/content/rooms/tavern/layout";
import { ActivityPose } from "../src/core/avatars/activityPose";
import { CoasterSlide } from "../src/core/coasterSlide";
import {
  ARM_LENGTH,
  LAP_REACH,
  ARM_SLEEVE_BASE_RADIUS,
  createArmIkScratch,
  createCurvedSleeveGeometry,
  FLIPPER_SLEEVE_BASE_RADIUS,
  footKeepOutClearance,
  pushOutsideFootKeepOut,
  sampleArmCurve,
  solveArmIk,
  updateCurvedSleeveGeometry,
} from "../src/core/avatars/armIk";
import { createCharacter } from "../src/core/avatars/cast";
import { avatars } from "../src/core/avatars/catalog";
import { EmoteMotion } from "../src/core/avatars/emotes";
import { RELOAD_SNAPSHOT_KEY } from "../src/core/reloadSnapshot";
import { connectToParty, observeWorld } from "./world";

test("workspaces conserve portions, respect occupied coasters and reject competing set-downs", () => {
  const seat = seats.find((seat) => seat.id === "east-right")!;
  const player: PlayerState = {
    id: "jun", name: "Jun", position: [seat.x, 0, seat.z], rotationY: seat.rotationY,
    seatId: seat.id, color: "#387779", hatColor: "#b33732", role: null, heldItem: null, joinedAt: 1,
  };
  const settings = initialSettings();
  for (const seatId of [...traySlots, "east-front", "east-back", "window-gap-0", "coffee-left"]) {
    const empty = { ...settings, [seatId]: null };
    expect(prepareActivity(empty, { ...player, seatId }, "laptop")).toBeUndefined();
  }
  expect(prepareActivity(settings, { ...player, seatId: "reading-center" }, "journal")).toBeDefined();
  const dish = settings[seat.id]!;
  dish.portionsLeft = 1;
  settings["east-back"] = settings["east-left"];
  const prepared = prepareActivity(settings, player, "journal")!;
  expect(prepared.settings["east-front"]).toEqual(dish);
  expect(prepared.settings["east-back"]).toEqual(settings["east-back"]);
  expect(prepared.settings[seat.id]).toBeNull();
  const guest = { ...player, id: "pip", heldItem: "Hot Cocoa", seatId: null };
  const action = { type: "set_down", slot: seat.id } as const;
  expect(transfer(action, prepared.settings, guest, undefined, [{ ...player, activity: "journal" }])).toBeUndefined();
  const full = transfer(action, prepared.settings, guest)!.settings;
  expect(prepareActivity(full, player, "laptop")).toBeUndefined();
  expect(prepareActivity(full, player, "book")?.settings).toBe(full);
  expect(prepareActivity(full, player, "phone")?.settings).toBe(full);

  // The reserved workspace is the first empty slot in inventory order.
  const overflow: typeof settings = { [seat.id]: null, ...prepared.settings };
  for (const slot of traySlots) overflow[slot] = dish;
  for (let i = 0; i < 24; i++) overflow["waiting-" + i] = dish;
  const order = { id: "extra", item: "Espresso", source: "bar-counter", phase: "ready" } as const;
  const placed = leaveOrder(overflow, order, [{ ...player, activity: "journal" }]);
  expect(placed[seat.id]).toBeNull();
  expect(Object.values(placed)).toContainEqual({ id: order.id, item: order.item });

  for (const seat of seats) {
    if (!servingSpots[seat.id]) continue;
    const seated: PlayerState = { ...player, seatId: seat.id, position: [seat.x, 0, seat.z], activity: "laptop" };
    const occupied = { ...settings, [seat.id]: dish, "east-back": null };
    const result = prepareActivity(occupied, seated, "laptop")!;
    const pose = new ActivityPose("laptop", seat, seat.height - 0.26, servingSpots[seat.id]);
    const onTable = !pose.onLap;
    expect(occupiedWorkspace(seat.id, [seated]), seat.id).toBe(onTable);
    if (onTable) expect(servingSpots[result.slide!.to]).toBeDefined();
    else expect(result).toEqual({ settings: occupied });
  }

  const windowSeat = seats.find((seat) => seat.id === "window-0")!;
  const atWindow: PlayerState = { ...player, seatId: windowSeat.id, position: [windowSeat.x, 0, windowSeat.z] };
  settings["window-gap-0"] = dish;
  expect(prepareActivity(settings, atWindow, "laptop")).toEqual({ settings });
  expect(prepareActivity(settings, atWindow, "journal")).toBeUndefined();
});

test("seated laptops stay within paw reach on close tables and on the lap", () => {
  const seat = seats.find((s) => s.id === "east-left")!;
  const floor = seat.height - 0.26;
  const origin = servingSpots[seat.id];
  const slide = new CoasterSlide(seat.id, "east-front", "cup", origin, servingSpots["east-front"]);
  const table = new ActivityPose("laptop", seat, floor, origin);
  expect(table.onLap).toBe(false);
  expect(table.center.y + floor).toBeCloseTo(origin[1]);
  const lap = new ActivityPose("laptop", seat, floor, undefined, slide);
  expect(lap.onLap).toBe(true);
  expect(lap.center.y).toBeGreaterThan(0.54);
  for (const [x, z] of [[0, 1.3], [0.5, 0.8], [0, -0.8]]) {
    const spot = new THREE.Vector3(x, 0, z).applyAxisAngle(new THREE.Vector3(0, 1, 0), seat.rotationY);
    const far = new ActivityPose("laptop", seat, floor, [seat.x + spot.x, origin[1], seat.z + spot.z], slide);
    expect(far.center).toEqual(lap.center);
    expect(far.slide).toBeUndefined();
  }
  for (const pose of [table, lap]) {
    for (let i = 0; i <= 80; i++) {
      pose.update(i / 20);
      if (i === 6) expect(pose.open).toBe(1);
      for (const side of [-1, 1]) {
        const hand = side < 0 ? pose.left : pose.right;
        expect(hand.distanceTo(new THREE.Vector3(side * 0.3, 0.78, 0))).toBeLessThanOrEqual(LAP_REACH);
      }
    }
  }
});

test("arm IK curves softly forward and down for laptop and other poses without clipping the torso", () => {
  const seat = seats.find((s) => s.id === "east-left")!;
  const floorY = seat.height - 0.26;
  const spot = servingSpots[seat.id];

  const scratch = createArmIkScratch();
  const checkArm = (side: -1 | 1, hand: THREE.Vector3, sit: number, minBendRad: number) => {
    const shoulder = new THREE.Vector3(side * 0.3, 0.78, 0);
    const elbow = new THREE.Vector3();
    const target = hand.clone();
    pushOutsideFootKeepOut(target, side, sit, ARM_SLEEVE_BASE_RADIUS * 0.88);
    solveArmIk(shoulder, target, side, elbow, scratch, sit, ARM_SLEEVE_BASE_RADIUS * 0.88);
    const upper = new THREE.Vector3().subVectors(elbow, shoulder);
    const forearm = new THREE.Vector3().subVectors(target, elbow);
    const bend = upper.angleTo(forearm);
    expect(bend).toBeGreaterThan(minBendRad);
    expect(bend).toBeLessThan(Math.PI * 0.45);
    const torsoDist = (elbow.x / 0.365) ** 2 + ((elbow.y - 0.65) / 0.427) ** 2 + (elbow.z / 0.324) ** 2;
    expect(torsoDist).toBeGreaterThan(sit > 0 ? 1 : 0.9);
    return { shoulder, elbow, target };
  };

  const laptop = new ActivityPose("laptop", seat, floorY, spot);
  laptop.update(0);
  laptop.update(1.5);
  const keyTopY = laptop.center.y + 0.068;
  const frontKeyZ = laptop.center.z - 0.033;
  const sample = new THREE.Vector3();
  for (const side of [-1, 1] as const) {
    const hand = side < 0 ? laptop.left : laptop.right;
    const { shoulder, elbow, target } = checkArm(side, hand, 1, 0.22);
    const mid = new THREE.Vector3().lerpVectors(shoulder, target, 0.5);
    expect(elbow.y).toBeLessThan(mid.y);
    expect(elbow.z).toBeGreaterThan(0);
    expect(side * elbow.x).toBeGreaterThan(side * mid.x);
    // Curved forearm sleeve stays clear of the front row of laptop keys.
    const tKey = THREE.MathUtils.clamp((frontKeyZ - shoulder.z) / (target.z - shoulder.z), 0, 1);
    sampleArmCurve(shoulder, elbow, target, tKey, sample);
    const sleeveRadius = ARM_SLEEVE_BASE_RADIUS * THREE.MathUtils.lerp(1, 0.78, tKey);
    expect(sample.y - sleeveRadius).toBeGreaterThan(keyTopY - 0.02);
  }

  for (const activity of ["phone", "book", "journal"] as const) {
    const pose = new ActivityPose(activity, seat, floorY, spot);
    pose.update(0);
    pose.update(1.5);
    checkArm(-1, pose.left, 1, 0.2);
    checkArm(1, pose.right, 1, 0.2);
  }

  // Idle, carry, walk swing, chat typing, and raised wave emote.
  checkArm(-1, new THREE.Vector3(-0.446, 0.517, 0.083), 0, 0.15);
  checkArm(1, new THREE.Vector3(0.526, 0.707, 0.423), 0, 0.2);
  checkArm(-1, new THREE.Vector3(-0.446, 0.637, 0.373), 0, 0.15);
  checkArm(1, new THREE.Vector3(0.237, 0.756, 0.47), 0, 0.2);
  checkArm(-1, new THREE.Vector3(-0.956, 1.307, 0.403), 0, 0.15);
});

test("sleeve and flipper triangles face along the outward normals", () => {
  const shoulder = new THREE.Vector3(0.3, 0.78, 0);
  const hand = new THREE.Vector3(0.29, 0.675, 0.385);
  const elbow = new THREE.Vector3();
  solveArmIk(shoulder, hand, 1, elbow, undefined, 1);
  const geometry = createCurvedSleeveGeometry(new THREE.BufferGeometry());
  const indices = geometry.index!;
  const { position, normal } = geometry.attributes;
  const face = new THREE.Triangle();
  for (const flippers of [false, true]) {
    updateCurvedSleeveGeometry(geometry, shoulder, elbow, hand, flippers);
    for (let i = 0; i < indices.count; i += 3) {
      const a = indices.getX(i);
      face.setFromAttributeAndIndices(position, a, indices.getX(i + 1), indices.getX(i + 2));
      const outward = new THREE.Vector3().fromBufferAttribute(normal, a);
      expect(face.getNormal(new THREE.Vector3()).dot(outward)).toBeGreaterThan(0);
    }
  }
});

test("journal pen passes through the reachable paw across five lines", () => {
  const seat = seats.find((s) => s.id === "east-left")!;
  const pose = new ActivityPose("journal", seat, seat.height - 0.26, servingSpots[seat.id]);
  const shoulder = new THREE.Vector3(0.3, 0.78, 0);
  for (let i = 0; i < 120; i++) {
    pose.update(i / 10);
    const grip = pose.right.clone().sub(pose.center).sub(pose.nib);
    expect(grip.length()).toBeLessThan(0.498);
    expect(grip.normalize().dot(pose.penAxis)).toBeCloseTo(1);
    expect(pose.right.distanceTo(shoulder)).toBeLessThanOrEqual(LAP_REACH);
  }
});

test("coaster push follows the serving path before the laptop opens", () => {
  const seat = seats.find((s) => s.id === "east-left")!;
  const origin = servingSpots[seat.id];
  const destination = servingSpots["east-front"];
  const slide = new CoasterSlide(seat.id, "east-front", "cup", origin, destination);
  const pose = new ActivityPose("laptop", seat, seat.height - 0.26, origin, slide);
  for (let i = 0; i <= 6; i++) {
    const time = i / 10;
    pose.update(time);
    const dish = new THREE.Vector3().fromArray(origin).lerp(new THREE.Vector3().fromArray(destination), slide.progress(time));
    const depth = (dish.x - seat.x) * Math.sin(seat.rotationY) + (dish.z - seat.z) * Math.cos(seat.rotationY);
    expect(pose.right.z).toBeCloseTo(depth);
  }
});

test("arm IK stops at lap reach when a prop is beyond the paws", () => {
  const shoulder = new THREE.Vector3(0.3, 0.78, 0);
  const elbow = new THREE.Vector3();
  const hand = new THREE.Vector3();
  for (const depth of [0.7, 1.6]) {
    hand.set(0.3, 0.78, depth);
    solveArmIk(shoulder, hand, 1, elbow, createArmIkScratch(), 1);
    expect(hand.distanceTo(shoulder)).toBeCloseTo(0.41);
    expect(shoulder.distanceTo(elbow) + elbow.distanceTo(hand)).toBeLessThanOrEqual(ARM_LENGTH);
  }
});

test("arm IK and curved sleeve stay clear of foot keep-out volumes across all avatars and poses", () => {
  const seat = seats.find((s) => s.id === "east-left")!;
  const floorY = seat.height - 0.26;
  const spot = servingSpots[seat.id];
  const scratch = createArmIkScratch();
  const sample = new THREE.Vector3();

  const laptop = new ActivityPose("laptop", seat, floorY, spot);
  laptop.update(0);
  laptop.update(1.5);
  const lap = new ActivityPose("laptop", seat, floorY);
  lap.update(0);
  lap.update(1.5);
  const phone = new ActivityPose("phone", seat, floorY, spot);
  phone.update(0);
  phone.update(1.5);
  const book = new ActivityPose("book", seat, floorY, spot);
  book.update(0);
  book.update(1.5);

  const wave = new EmoteMotion();
  wave.play("wave", 0);
  wave.update(400, false);

  const poses: { name: string; sit: number; left: THREE.Vector3; right: THREE.Vector3 }[] = [
    { name: "lap", sit: 1, left: lap.left, right: lap.right },
    { name: "laptop", sit: 1, left: laptop.left, right: laptop.right },
    { name: "phone", sit: 1, left: phone.left, right: phone.right },
    { name: "book", sit: 1, left: book.left, right: book.right },
    { name: "idle-sit", sit: 1, left: new THREE.Vector3(-0.446, 0.517, 0.083), right: new THREE.Vector3(0.446, 0.517, 0.083) },
    { name: "carry-stand", sit: 0, left: new THREE.Vector3(-0.446, 0.517, 0.083), right: new THREE.Vector3(0.526, 0.707, 0.423) },
    { name: "carry-sit", sit: 1, left: new THREE.Vector3(-0.446, 0.517, 0.083), right: new THREE.Vector3(0.486, 0.707, 0.343) },
    {
      name: "wave",
      sit: 0,
      left: new THREE.Vector3(-0.446 - wave.pose.leftOut, 0.517 + wave.pose.leftUp, 0.083 + wave.pose.leftForward),
      right: new THREE.Vector3(0.446 + wave.pose.rightOut, 0.517 + wave.pose.rightUp, 0.083 + wave.pose.rightForward),
    },
    { name: "walk-forward", sit: 0, left: new THREE.Vector3(-0.446, 0.637, 0.373), right: new THREE.Vector3(0.446, 0.637, -0.207) },
  ];

  for (const avatar of avatars) {
    const model = createCharacter(avatar.id, "#387779", "#b33732", {});
    const margin = (model.flippers ? FLIPPER_SLEEVE_BASE_RADIUS : ARM_SLEEVE_BASE_RADIUS) * 0.88;
    for (const pose of poses) {
      for (const side of [-1, 1] as const) {
        const shoulder = new THREE.Vector3(side * 0.3, 0.78, 0);
        const hand = (side < 0 ? pose.left : pose.right).clone();
        const elbow = new THREE.Vector3();
        pushOutsideFootKeepOut(hand, side, pose.sit, margin);
        solveArmIk(shoulder, hand, side, elbow, scratch, pose.sit, margin);
        expect(hand.distanceTo(shoulder)).toBeLessThanOrEqual((pose.sit ? LAP_REACH : ARM_LENGTH) + 1e-6);

        expect(
          footKeepOutClearance(hand, side, pose.sit, margin),
          `${avatar.id} ${pose.name} side=${side} paw`,
        ).toBeGreaterThanOrEqual(0.99);
        expect(
          footKeepOutClearance(elbow, side, pose.sit, margin),
          `${avatar.id} ${pose.name} side=${side} elbow`,
        ).toBeGreaterThanOrEqual(0.99);
        for (const t of [0.25, 0.5, 0.75]) {
          sampleArmCurve(shoulder, elbow, hand, t, sample);
          expect(
            footKeepOutClearance(sample, side, pose.sit, margin),
            `${avatar.id} ${pose.name} side=${side} curve t=${t}`,
          ).toBeGreaterThanOrEqual(0.99);
        }
      }
    }
    model.body.dispose();
    model.head.dispose();
    model.eyes.dispose();
    model.smile.dispose();
    model.sleeve.dispose();
    model.paw.dispose();
    model.feet.dispose();
  }
});

async function visit(page: Page, seated: boolean) {
  await observeWorld(page);
  await page.route("**/api/state/**", (route) => route.fulfill({ json: { value: null } }));
  await page.addInitScript(({ key, seated }) => {
    sessionStorage.setItem(key, JSON.stringify({
      roomSlug: "tavern", position: seated ? [4.25, 0, 0.85] : [0.32, 0, -5.47],
      seatId: seated ? "east-left" : null, rotationY: 0, name: seated ? "Maple" : "Jun",
      color: "#387779", hatColor: "#b33732", avatarId: seated ? "honey-bear" : "snow-fox",
      heldItem: null, savedAt: Date.now(),
    }));
  }, { key: RELOAD_SNAPSHOT_KEY, seated });
  await page.goto("/?style=2", { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.cafeCamera);
}

async function waitForProp(page: Page, activity: string) {
  await page.waitForFunction((activity) => {
    const prop = window.cafeScene?.getObjectByName("activity:" + activity);
    return prop?.visible && prop.scale.x === 1 && (activity === "book" || prop.rotation.x === 0);
  }, activity);
}

async function watchSlide(page: Page, activity: string) {
  return page.evaluateHandle((activity) => {
    const samples: { offset: number; visible: boolean }[] = [];
    const scene = window.cafeScene;
    const render = scene.onAfterRender;
    scene.onAfterRender = function (...args) {
      render.apply(this, args);
      const coaster = scene.getObjectByName("setting:east-front");
      if (!coaster) return;
      const visible = !!scene.getObjectByName("activity:" + activity)?.visible;
      samples.push({ offset: coaster.position.length(), visible });
      if (visible) scene.onAfterRender = render;
    };
    return samples;
  }, activity);
}

function expectSlide(samples: { offset: number; visible: boolean }[]) {
  const start = samples[0].offset;
  expect(start).toBeGreaterThan(0.5);
  expect(samples.some(({ offset, visible }) => !visible && offset > 0 && offset < start)).toBe(true);
  expect(samples.at(-1)).toEqual({ offset: 0, visible: true });
}

test("two guests see the drink slide before the laptop opens, every activity and the stand-up", async ({ page, context }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 900, height: 506 });
  const worker = await unstable_dev("party/room.ts", {
    port: 0, persist: false, logLevel: "error",
    experimental: { disableExperimentalWarning: true, disableDevRegistry: true },
  });
  const errors: string[] = [];
  try {
    const peer = await context.newPage();
    for (const guest of [peer, page]) {
      guest.on("pageerror", (error) => errors.push(error.message));
      await connectToParty(guest, worker.port);
    }
    await peer.setViewportSize({ width: 480, height: 270 });
    await visit(peer, false);
    const lightSwitch = peer.locator('[data-target="light-switch"]');
    await expect(lightSwitch).toHaveAccessibleName("Turn off overhead lights", { timeout: 30_000 });
    await lightSwitch.press("Enter");
    await expect(lightSwitch).toHaveAccessibleName("Turn on overhead lights", { timeout: 30_000 });
    await visit(page, true);
    await expect(page.getByTestId("guest-count")).toHaveText("2 guests");
    await page.waitForFunction(() => !!window.cafeScene.getObjectByName("setting:east-left")?.getObjectByName("saucer"));
    const choices = page.getByRole("group", { name: "Seated activity" });
    await expect(page.getByRole("button", { name: "Open Laptop" })).toBeEnabled();
    const slides = await Promise.all([watchSlide(page, "laptop"), watchSlide(peer, "laptop")]);
    let previous = "";
    for (const activity of ["phone", "laptop", "book", "journal"]) {
      const choice = choices.getByRole("button", { name: new RegExp(activity, "i") });
      await choice.click();
      await expect(choice).toHaveAttribute("aria-pressed", "true");
      await expect.poll(() => page.evaluate(() =>
        JSON.parse(localStorage.getItem("cozy-cafe:guest-profile:v1")!).preferredActivity)).toBe(activity);
      for (const guest of [page, peer]) {
        await waitForProp(guest, activity);
        if (previous) expect(await guest.evaluate((id) => !!window.cafeScene.getObjectByName(id), previous)).toBe(false);
      }
      previous = "activity:" + activity;
      if (activity === "laptop") {
        await page.waitForFunction(() => {
          const lid = window.cafeScene.getObjectByName("laptop-lid");
          return lid && lid.rotation.x > 0.23 && !!lid.getObjectByName("screen");
        });
        const elbowDots = await page.evaluate(() => {
          const guest = window.cafeScene.getObjectByName("local-player")!;
          return (["left", "right"] as const).map((side) => {
            const upper = guest.getObjectByName(`${side}-upper-arm`)!;
            const forearm = guest.getObjectByName(`${side}-forearm`)!;
            const u = upper.position.clone().set(0, 1, 0).applyQuaternion(upper.quaternion);
            const f = forearm.position.clone().set(0, 1, 0).applyQuaternion(forearm.quaternion);
            return u.dot(f);
          });
        });
        for (const dot of elbowDots) expect(dot).toBeLessThan(0.995);
        for (const slide of slides) expectSlide(await slide.jsonValue());
      }
    }
    await page.getByRole("button", { name: "Stand up" }).click();
    for (const guest of [page, peer]) {
      await guest.waitForFunction(() => !window.cafeScene.getObjectByName("activity:journal"));
    }
    await expect(choices).toBeHidden();
    await expect(page.getByRole("button", { name: "Stand up" })).toBeHidden();
    await page.locator('[data-target="seat:east-right"]').click();
    await page.getByRole("button", { name: "Write in Journal" }).click();
    await waitForProp(page, "journal");
    await page.keyboard.press("r");
    await expect(page.getByRole("button", { name: "Write in Journal" })).toBeEnabled();
    expect(errors).toEqual([]);
  } finally {
    await worker.stop();
  }
});

test("Enter chats after clicking a seated action, but activates a tabbed action", async ({ page }) => {
  await page.routeWebSocket("**/parties/cozy-room-server/**", () => {});
  await visit(page, true);
  const laptop = page.getByRole("button", { name: "Open Laptop" });
  const stand = page.getByRole("button", { name: "Stand up" });
  const chat = page.getByRole("textbox", { name: "Spatial chat" });
  await laptop.click();
  await expect(laptop).not.toBeFocused();
  await page.keyboard.press("Enter");
  await expect(chat).toBeFocused();

  await laptop.focus();
  await page.keyboard.press("Shift+Tab");
  await expect(stand).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(stand).toBeHidden();
  await expect(chat).not.toBeFocused();
});

test("standing before the server replies keeps the new choice", async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 450 });
  // Hold the room response so no prop has appeared when we stand.
  await page.routeWebSocket("**/parties/cozy-room-server/**", () => {});
  await visit(page, true);
  await page.getByRole("button", { name: "Book", exact: true }).click();
  await expect(page.getByRole("button", { name: "Put Away" })).toBeHidden();
  await page.getByRole("button", { name: "Stand up" }).click();
  await page.locator('[data-target="seat:east-right"]').click();
  await expect(page.getByRole("button", { name: "Read Book" })).toBeVisible();
});

test("the latest seated choice across tabs wins even with delayed room replies", async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 450 });
  let room: WebSocketRoute;
  await page.routeWebSocket("**/parties/cozy-room-server/**", socket => { room = socket; });
  await visit(page, true);
  const key = "cozy-cafe:guest-profile:v1";
  const readProfile = () => page.evaluate(key => JSON.parse(localStorage.getItem(key)!), key);
  await page.getByRole("button", { name: "Book", exact: true }).click();
  await expect.poll(readProfile).toMatchObject({ preferredActivity: "book" });

  // Simulate another tab changing the profile before this tab's Book arrives.
  const newer = { ...await readProfile(), name: "Juniper", preferredActivity: "journal" };
  await page.evaluate(({ key, newer }) => localStorage.setItem(key, JSON.stringify(newer)), { key, newer });
  room!.send(JSON.stringify({
    type: "player_updated", player: { id: "local-guest", seatId: "east-left", activity: "book" },
  }));
  await waitForProp(page, "book");
  expect(await readProfile()).toEqual(newer);

  await page.getByRole("button", { name: "Stand up" }).click();
  await page.locator('[data-target="seat:east-right"]').click();
  await page.getByRole("button", { name: "Read Book" }).click();
  await page.getByRole("button", { name: "Stand up" }).click();
  expect(await readProfile()).toEqual({ ...newer, preferredActivity: "book" });
});

test("short landscape phones keep recent chat above the open emote picker", async ({ page }) => {
  await page.setViewportSize({ width: 470, height: 270 });
  await page.routeWebSocket("**/parties/**", (socket) => socket.close());
  await visit(page, true);
  const chat = page.getByLabel("Spatial chat", { exact: true });
  await chat.fill("Welcome!");
  await chat.press("Enter");
  await page.getByRole("button", { name: "Emotes" }).click();
  const picker = page.getByRole("group", { name: "Choose an emote" });
  const log = page.getByRole("log");
  await expect(log).toBeInViewport({ ratio: 1 });
  await expect(picker).toBeInViewport({ ratio: 1 });
  const messages = (await log.boundingBox())!;
  expect(messages.y + messages.height).toBeLessThan((await picker.boundingBox())!.y);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("group", { name: "Seated activity" })).toBeVisible();
});

async function checkHud(page: Page) {
  const switcher = page.getByRole("group", { name: "Seated activity" });
  await expect(switcher.getByRole("button")).toHaveCount(4);
  const controls = [
    ...await switcher.getByRole("button").all(),
    page.getByRole("button", { name: "Stand up" }),
    page.locator('button[aria-keyshortcuts="R"]'),
    page.locator("form").filter({ has: page.getByLabel("Spatial chat") }),
    ...await page.getByRole("group", { name: "Drag to walk" }).all(),
    ...await page.getByRole("group", { name: "Choose an emote" }).all(),
    ...await page.getByRole("region", { name: "Your character" }).all(),
  ];
  const boxes = [];
  for (const control of controls) {
    await expect(control).toBeInViewport({ ratio: 1 });
    const box = (await control.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
    for (const other of boxes) {
      expect(box.x >= other.x + other.width || other.x >= box.x + box.width ||
        box.y >= other.y + other.height || other.y >= box.y + box.height,
      `Overlapping controls ${JSON.stringify({ box, other })}`).toBe(true);
    }
    boxes.push(box);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
}

for (const viewport of [{ width: 1280, height: 720 }, { width: 390, height: 844 }, { width: 320, height: 568 }]) {
  test.describe(`seated HUD at ${viewport.width}×${viewport.height}`, () => {
    const mobile = viewport.width < 640;
    test.use({ viewport, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: mobile ? 2 : 1 });

    test("switch in place, clear the journal space and remember the choice", async ({ page }) => {
      test.setTimeout(120_000);
      await page.routeWebSocket("**/parties/**", (socket) => socket.close());
      await visit(page, true);
      const choices = page.getByRole("group", { name: "Seated activity" });
      await expect(choices).toBeVisible();
      await page.getByRole("button", { name: /change character/ }).click();
      const character = page.getByRole("region", { name: "Your character" });
      await expect(character).toBeVisible();
      await expect(character.getByRole("group", { name: "Seated activity" })).toHaveCount(0);
      await checkHud(page);
      await page.keyboard.press("Escape");

      const book = choices.getByRole("button", { name: "Book" });
      if (mobile) await book.tap();
      else await book.click();
      await waitForProp(page, "book");
      const slide = await watchSlide(page, "journal");
      const journal = choices.getByRole("button", { name: "Journal" });
      if (mobile) await journal.tap();
      else await journal.click();
      await waitForProp(page, "journal");
      expectSlide(await slide.jsonValue());
      await expect(journal).toHaveAttribute("aria-pressed", "true");
      await page.screenshot({ path: `smoke-screenshots/seated-${viewport.width}.png` });
      await page.getByRole("button", { name: "Emotes" }).click();
      await expect(page.getByRole("group", { name: "Choose an emote" })).toBeVisible();
      await checkHud(page);
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: "Put Away" }).click();
      await expect(page.getByRole("button", { name: "Write in Journal" })).toBeEnabled();
      if (!mobile) {
        await page.reload({ waitUntil: "domcontentloaded" });
        await expect(page.getByRole("button", { name: "Write in Journal" })).toBeEnabled();
        await page.keyboard.press("r");
        await waitForProp(page, "journal");
      }
    });
  });
}

test("seated laptop stays open for self and peer after a socket reconnect", async ({ page, context }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 640, height: 360 });
  const worker = await unstable_dev("party/room.ts", {
    port: 0, persist: false, logLevel: "error",
    experimental: { disableExperimentalWarning: true, disableDevRegistry: true },
  });
  const errors: string[] = [];
  try {
    const peer = await context.newPage();
    for (const guest of [peer, page]) guest.on("pageerror", (error) => errors.push(error.message));
    await peer.setViewportSize({ width: 480, height: 270 });

    await page.addInitScript(() => {
      const sockets: WebSocket[] = [];
      Object.assign(window, { __roomSockets: sockets });
      const NativeWebSocket = window.WebSocket;
      window.WebSocket = class extends NativeWebSocket {
        constructor(url: string | URL, protocols?: string | string[]) {
          super(url, protocols);
          if (new URL(url).pathname.includes("/parties/cozy-room-server/")) {
            sockets.push(this);
          }
        }
      };
    });

    await connectToParty(peer, worker.port);
    await connectToParty(page, worker.port);
    await visit(peer, false);
    await visit(page, true);
    await expect(page.getByTestId("guest-count")).toHaveText("2 guests", { timeout: 30_000 });
    await page.waitForFunction(() => !!window.cafeScene.getObjectByName("setting:east-left")?.getObjectByName("saucer"));

    const openLaptop = page.getByRole("button", { name: "Open Laptop" });
    await expect(openLaptop).toBeEnabled();
    await openLaptop.click();

    for (const guest of [page, peer]) {
      await guest.waitForFunction(() => {
        const prop = window.cafeScene.getObjectByName("activity:laptop");
        return prop?.visible && prop.scale.x === 1;
      });
    }

    const beforeReconnect = await page.evaluate(() => {
      const sockets = (window as unknown as { __roomSockets: WebSocket[] }).__roomSockets;
      const active = sockets.at(-1);
      if (!active) throw new Error("Expected an active room WebSocket");
      active.close(4000, "test-reconnect");
      return sockets.length;
    });

    await page.waitForFunction((previousCount) => {
      const sockets = (window as unknown as { __roomSockets: WebSocket[] }).__roomSockets;
      const latest = sockets.at(-1);
      return sockets.length > previousCount && latest?.readyState === WebSocket.OPEN;
    }, beforeReconnect, { timeout: 30_000 });

    await expect(page.getByTestId("guest-count")).toHaveText("2 guests", { timeout: 30_000 });
    await expect(page.getByRole("button", { name: "Put Away" })).toBeVisible({ timeout: 15_000 });

    for (const guest of [page, peer]) {
      await guest.waitForFunction(() => {
        const prop = window.cafeScene.getObjectByName("activity:laptop");
        return prop?.visible && prop.scale.x === 1;
      }, undefined, { timeout: 15_000 });
    }
    expect(errors).toEqual([]);
  } finally {
    await worker.stop();
  }
});

test("background reconnect preserves explicit activity while keeping automatic away pose separate", async ({ page, context }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 640, height: 360 });
  const worker = await unstable_dev("party/room.ts", {
    port: 0, persist: false, logLevel: "error",
    experimental: { disableExperimentalWarning: true, disableDevRegistry: true },
  });
  const errors: string[] = [];
  const setHidden = (target: Page, hidden: boolean) => target.evaluate((value) => {
    Object.defineProperties(document, {
      hidden: { configurable: true, value },
      visibilityState: { configurable: true, value: value ? "hidden" : "visible" },
    });
    document.dispatchEvent(new Event("visibilitychange"));
  }, hidden);
  const reconnectSocket = async (target: Page) => {
    const previousCount = await target.evaluate(() => {
      const sockets = (window as unknown as { __roomSockets: WebSocket[] }).__roomSockets;
      const active = sockets.at(-1);
      if (!active) throw new Error("Expected an active room WebSocket");
      active.close(4000, "test-background-reconnect");
      return sockets.length;
    });
    await target.waitForFunction((count) => {
      const sockets = (window as unknown as { __roomSockets: WebSocket[] }).__roomSockets;
      const latest = sockets.at(-1);
      return sockets.length > count && latest?.readyState === WebSocket.OPEN;
    }, previousCount, { timeout: 30_000 });
  };
  try {
    const peer = await context.newPage();
    for (const guest of [peer, page]) guest.on("pageerror", (error) => errors.push(error.message));
    await peer.setViewportSize({ width: 480, height: 270 });

    await page.addInitScript(() => {
      const sockets: WebSocket[] = [];
      Object.assign(window, { __roomSockets: sockets });
      const NativeWebSocket = window.WebSocket;
      window.WebSocket = class extends NativeWebSocket {
        constructor(url: string | URL, protocols?: string | string[]) {
          super(url, protocols);
          if (new URL(url).pathname.includes("/parties/cozy-room-server/")) {
            sockets.push(this);
          }
        }
      };
      // Accelerate the 20s visibility away timer so the test exercises real away activation.
      const nativeSetTimeout = window.setTimeout.bind(window);
      window.setTimeout = ((handler: TimerHandler, timeout?: number, ...args: unknown[]) =>
        nativeSetTimeout(handler, timeout === 20_000 ? 50 : timeout, ...args)) as typeof window.setTimeout;
    });

    await connectToParty(peer, worker.port);
    await connectToParty(page, worker.port);
    await visit(peer, false);
    await visit(page, true);
    await expect(page.getByTestId("guest-count")).toHaveText("2 guests", { timeout: 30_000 });
    await page.waitForFunction(() => !!window.cafeScene.getObjectByName("setting:east-left")?.getObjectByName("saucer"));

    // 1. With no explicit activity, backgrounding activates the away state, persists it across
    //    reconnect while hidden, and clears it on return without leaking an explicit laptop.
    await setHidden(page, true);
    await expect(peer.getByText("Away from tab")).toBeVisible({ timeout: 15_000 });
    await reconnectSocket(page);
    await expect(page.getByTestId("guest-count")).toHaveText("2 guests", { timeout: 30_000 });
    await expect(peer.getByText("Away from tab")).toBeVisible({ timeout: 15_000 });
    await setHidden(page, false);
    await expect(peer.getByText("Away from tab")).toBeHidden({ timeout: 15_000 });
    await expect(page.getByRole("button", { name: "Open Laptop" })).toBeVisible({ timeout: 15_000 });
    await page.waitForFunction(() => {
      const prop = window.cafeScene.getObjectByName("activity:laptop");
      return !prop || !prop.visible;
    });

    // 2. With an explicit activity, backgrounding + away activation + reconnect + returning
    //    keeps the explicit laptop open for self and peer while clearing away on return.
    await page.getByRole("button", { name: "Open Laptop" }).click();
    for (const guest of [page, peer]) {
      await guest.waitForFunction(() => {
        const prop = window.cafeScene.getObjectByName("activity:laptop");
        return prop?.visible && prop.scale.x === 1;
      });
    }
    await setHidden(page, true);
    await expect(peer.getByText("Away from tab")).toBeVisible({ timeout: 15_000 });
    await reconnectSocket(page);
    await expect(page.getByTestId("guest-count")).toHaveText("2 guests", { timeout: 30_000 });
    await expect(peer.getByText("Away from tab")).toBeVisible({ timeout: 15_000 });
    await setHidden(page, false);
    await expect(peer.getByText("Away from tab")).toBeHidden({ timeout: 15_000 });
    await expect(page.getByRole("button", { name: "Put Away" })).toBeVisible({ timeout: 15_000 });
    for (const guest of [page, peer]) {
      await guest.waitForFunction(() => {
        const prop = window.cafeScene.getObjectByName("activity:laptop");
        return prop?.visible && prop.scale.x === 1;
      }, undefined, { timeout: 15_000 });
    }
    expect(errors).toEqual([]);
  } finally {
    await worker.stop();
  }
});

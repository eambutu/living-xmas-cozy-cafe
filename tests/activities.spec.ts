import { expect, test, type Page } from "@playwright/test";
import * as THREE from "three";
import { unstable_dev } from "wrangler";
import type { PlayerState } from "../party/protocol";
import { initialSettings, leaveOrder, prepareActivity, transfer, traySlots } from "../party/servings";
import { seats, servingSpots } from "../src/content/rooms/tavern/layout";
import { ActivityPose } from "../src/core/avatars/activityPose";
import { ARM_UPPER_RATIO, createArmIkScratch, solveArmIk } from "../src/core/avatars/armIk";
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
    const result = prepareActivity({ ...settings, [seat.id]: dish, "east-back": null },
      { ...player, seatId: seat.id, position: [seat.x, 0, seat.z] }, "laptop");
    expect(servingSpots[result!.slide!.to]).toBeDefined();
  }
});

test("arm IK bends elbows down and outward for laptop and other poses without clipping the torso", () => {
  const seat = seats.find((s) => s.id === "east-left")!;
  const floorY = seat.height - 0.26;
  const spot = servingSpots[seat.id];

  const scratch = createArmIkScratch();
  const checkArm = (side: -1 | 1, hand: THREE.Vector3, minBendRad: number) => {
    const shoulder = new THREE.Vector3(side * 0.3, 0.78, 0);
    const elbow = new THREE.Vector3();
    solveArmIk(shoulder, hand, side, elbow, scratch);
    const upper = new THREE.Vector3().subVectors(elbow, shoulder);
    const forearm = new THREE.Vector3().subVectors(hand, elbow);
    const total = upper.length() + forearm.length();
    expect(upper.length() / total).toBeCloseTo(ARM_UPPER_RATIO, 4);
    expect(total).toBeGreaterThan(hand.distanceTo(shoulder));
    const bend = upper.angleTo(forearm);
    expect(bend).toBeGreaterThan(minBendRad);
    expect(bend).toBeLessThan(Math.PI * 0.65);
    const torsoDist = (elbow.x / 0.365) ** 2 + ((elbow.y - 0.65) / 0.427) ** 2 + (elbow.z / 0.324) ** 2;
    expect(torsoDist).toBeGreaterThan(1);
    return { shoulder, elbow };
  };

  const laptop = new ActivityPose("laptop", seat, floorY, spot);
  laptop.update(0);
  laptop.update(1.5);
  const keyTopY = laptop.center.y + 0.068;
  const frontKeyZ = laptop.center.z - 0.033;
  for (const side of [-1, 1] as const) {
    const hand = side < 0 ? laptop.left : laptop.right;
    const { shoulder, elbow } = checkArm(side, hand, 0.55);
    const mid = new THREE.Vector3().lerpVectors(shoulder, hand, 0.5);
    expect(elbow.y).toBeLessThan(mid.y - 0.08);
    expect(side * elbow.x).toBeGreaterThan(side * mid.x + 0.06);
    // Forearm sleeve stays clear of the front row of laptop keys.
    const tKey = THREE.MathUtils.clamp((frontKeyZ - elbow.z) / (hand.z - elbow.z), 0, 1);
    const foreY = THREE.MathUtils.lerp(elbow.y, hand.y, tKey);
    const foreLen = hand.distanceTo(elbow);
    const normAlong = (tKey - 0.5) * foreLen / (foreLen / 2 + 0.08);
    const sleeveRadius = 0.148 * 0.94 * Math.sqrt(Math.max(0, 1 - normAlong * normAlong));
    expect(foreY - sleeveRadius).toBeGreaterThan(keyTopY);
  }

  for (const activity of ["phone", "book", "journal"] as const) {
    const pose = new ActivityPose(activity, seat, floorY, spot);
    pose.update(0);
    pose.update(1.5);
    checkArm(-1, pose.left, 0.5);
    checkArm(1, pose.right, 0.5);
  }

  // Idle, carry, walk swing, chat typing, and raised wave emote.
  checkArm(-1, new THREE.Vector3(-0.446, 0.517, 0.083), 0.15);
  checkArm(1, new THREE.Vector3(0.526, 0.707, 0.423), 0.5);
  checkArm(-1, new THREE.Vector3(-0.446, 0.637, 0.373), 0.4);
  checkArm(1, new THREE.Vector3(0.237, 0.756, 0.606), 0.5);
  checkArm(-1, new THREE.Vector3(-0.956, 1.307, 0.403), 0.25);
});

async function visit(page: Page, port: number, seated: boolean) {
  await connectToParty(page, port);
  await observeWorld(page);
  await page.route("**/api/state/**", (route) => route.fulfill({ json: { value: null } }));
  await page.addInitScript(({ key, seated }) => {
    sessionStorage.setItem(key, JSON.stringify({
      roomSlug: "tavern", position: seated ? [0, 0, 0.65] : [0.32, 0, -5.47],
      seatId: seated ? "east-left" : null, rotationY: 0, name: seated ? "Maple" : "Jun",
      color: "#387779", hatColor: "#b33732", avatarId: seated ? "honey-bear" : "snow-fox",
      heldItem: null, savedAt: Date.now(),
    }));
  }, { key: RELOAD_SNAPSHOT_KEY, seated });
  await page.goto("/?style=2", { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.cafeCamera);
}

async function watchSlide(page: Page) {
  return page.evaluateHandle(() => {
    const samples: { offset: number; laptop: boolean }[] = [];
    const scene = window.cafeScene;
    const render = scene.onAfterRender;
    scene.onAfterRender = function (...args) {
      render.apply(this, args);
      const coaster = scene.getObjectByName("setting:east-front");
      if (!coaster) return;
      const laptop = !!scene.getObjectByName("activity:laptop")?.visible;
      samples.push({ offset: coaster.position.length(), laptop });
      if (laptop) scene.onAfterRender = render;
    };
    return samples;
  });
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
    for (const guest of [peer, page]) guest.on("pageerror", (error) => errors.push(error.message));
    await peer.setViewportSize({ width: 480, height: 270 });
    await visit(peer, worker.port, false);
    const lightSwitch = peer.locator('[data-target="light-switch"]');
    await expect(lightSwitch).toHaveAccessibleName("Turn off overhead lights", { timeout: 30_000 });
    await lightSwitch.press("Enter");
    await expect(lightSwitch).toHaveAccessibleName("Turn on overhead lights", { timeout: 30_000 });
    await visit(page, worker.port, true);
    await expect(page.getByTestId("guest-count")).toHaveText("2 guests");
    await page.waitForFunction(() => !!window.cafeScene.getObjectByName("setting:east-left")?.getObjectByName("saucer"));
    const slides = await Promise.all([watchSlide(page), watchSlide(peer)]);
    for (const [activity, action] of [
      ["laptop", "Open Laptop"], ["phone", "Scroll Phone"], ["book", "Read Book"], ["journal", "Write in Journal"],
    ]) {
      await page.getByRole("button", { name: /change character/ }).press("Enter");
      const choice = page.getByRole("group", { name: "Seated activity" }).getByRole("button", { name: new RegExp(activity, "i") });
      await choice.press("Enter");
      await expect(choice).toHaveAttribute("aria-pressed", "true");
      await page.keyboard.press("Escape");
      await expect.poll(() => page.evaluate(() =>
        JSON.parse(localStorage.getItem("cozy-cafe:guest-profile:v1")!).preferredActivity)).toBe(activity);
      const start = page.getByRole("button", { name: action });
      await expect(start).toBeEnabled();
      if (activity === "phone") await page.keyboard.press("r");
      else await start.click();
      const id = "activity:" + activity;
      for (const guest of [page, peer]) {
        await guest.waitForFunction((id) => {
          const prop = window.cafeScene.getObjectByName(id);
          return prop?.visible && prop.scale.x === 1;
        }, id);
      }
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
        for (const dot of elbowDots) expect(dot).toBeLessThan(0.85);
        for (const slide of slides) {
          const samples = await slide.jsonValue();
          const start = samples[0].offset;
          expect(start).toBeGreaterThan(0.5);
          expect(samples.some(({ offset, laptop }) => !laptop && offset > 0 && offset < start)).toBe(true);
          expect(samples.at(-1)).toEqual({ offset: 0, laptop: true });
        }
      }
      await page.getByRole("button", { name: activity === "journal" ? "Stand up" : "Put Away" }).click();
      for (const guest of [page, peer]) {
        await guest.waitForFunction((id) => !window.cafeScene.getObjectByName(id), id);
      }
    }
    await expect(page.getByRole("button", { name: "Write in Journal" })).toBeHidden();
    await expect(page.getByRole("button", { name: "Stand up" })).toBeHidden();
    expect(errors).toEqual([]);
  } finally {
    await worker.stop();
  }
});

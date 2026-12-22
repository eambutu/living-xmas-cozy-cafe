import { expect, type Page } from "@playwright/test";
import * as THREE from "three";
import { seats, servingSpots } from "../src/content/rooms/tavern/layout";
import { RELOAD_SNAPSHOT_KEY } from "../src/core/features/presence/reloadSnapshot";
import { observeWorld } from "./world";

export async function visit(page: Page, seated: boolean, seatId = "east-left", heldItem: string | null = null) {
  await observeWorld(page);
  await page.route("**/api/state/**", (route) => route.fulfill({ json: { value: null } }));
  await page.addInitScript(({ key, seated, seatId, heldItem }) => {
    sessionStorage.setItem(key, JSON.stringify({
      roomSlug: "tavern", position: seated ? [4.25, 0, 0.85] : [0.32, 0, -5.47],
      seatId: seated ? seatId : null, rotationY: 0, name: seated ? "Maple" : "Jun",
      color: "#387779", hatColor: "#b33732", avatarId: seated ? "honey-bear" : "snow-fox",
      heldItem, savedAt: Date.now(),
    }));
  }, { key: RELOAD_SNAPSHOT_KEY, seated, seatId, heldItem });
  await page.goto("/?style=2", { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.cafeCamera);
}

export async function waitForProp(page: Page, activity: string) {
  await page.waitForFunction((activity) => {
    const prop = window.cafeScene?.getObjectByName("activity:" + activity);
    return prop?.visible && prop.scale.x === 1 && (activity === "book" || prop.rotation.x === 0);
  }, activity);
}

export async function expectSeatedPose(page: Page, activity: string, seatId = "east-left") {
  const seat = seats.find(({ id }) => id === seatId)!;
  const spot = servingSpots[seat.id];
  const tabletop = activity === "laptop" || activity === "journal";
  const scoot = tabletop ? Math.min(0.28, seat.tableEdge! - 0.38) : 0;
  await page.waitForFunction(({ activity, scoot }) => {
    const prop = window.cafeScene.getObjectByName("activity:" + activity);
    const pose = prop?.parent?.parent;
    return pose?.name === "pose" && Math.abs(pose.position.z - scoot) < 0.001;
  }, { activity, scoot });
  const state = await page.evaluate((activity) => {
    const prop = window.cafeScene.getObjectByName("activity:" + activity)!;
    const pose = prop.parent!.parent!;
    const center = prop.getWorldPosition(prop.position.clone());
    return {
      actor: pose.parent!.name,
      center: center.toArray(),
      paws: ["left-paw", "right-paw"].map(name => {
        const paw = pose.getObjectByName(name)!;
        return prop.worldToLocal(paw.getWorldPosition(paw.position.clone())).toArray();
      }),
    };
  }, activity);
  if (tabletop) {
    expect(new THREE.Vector3(...state.center).distanceTo(new THREE.Vector3(...spot))).toBeLessThan(0.005);
    for (const [x, y, z] of state.paws) {
      expect(Math.abs(x)).toBeLessThan(0.41);
      expect(y).toBeGreaterThan(0.1);
      expect(y).toBeLessThan(0.34);
      expect(z).toBeGreaterThan(-0.28);
      expect(z).toBeLessThan(0);
    }
  }
  return state.actor;
}

export async function watchSlide(page: Page, activity: string) {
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

export function expectSlide(samples: { offset: number; visible: boolean }[]) {
  const start = samples[0].offset;
  expect(start).toBeGreaterThan(0.5);
  expect(samples.some(({ offset, visible }) => !visible && offset > 0 && offset < start)).toBe(true);
  expect(samples.at(-1)).toEqual({ offset: 0, visible: true });
}

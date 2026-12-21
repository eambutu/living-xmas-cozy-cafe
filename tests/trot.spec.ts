import { expect, test } from "@playwright/test";
import { pauseBeforeWalking } from "./world";
import type { Scene } from "three";
import { RELOAD_SNAPSHOT_KEY } from "../src/core/features/presence/reloadSnapshot";

declare global {
  interface Window {
    strides: {
      z: number;
      lift: number;
      reach: number;
      freePaw: number;
      carryingPaw: number;
      puff: boolean;
      freshPuffSide: number;
    }[];
  }
}

test("trotting alternates boots, keeps the cocoa paw steady and settles after release", async ({ page }) => {
  await page.clock.install();
  await page.routeWebSocket(/\/parties\/cozy-room-server\//, () => {});
  await page.addInitScript((key) => {
    sessionStorage.setItem(key, JSON.stringify({
      roomSlug: "tavern", position: [0, 0, 0.65], rotationY: 0, name: "Pip",
      avatarId: "mochi-bunny", color: "#3e6955", hatColor: "#97435a",
      heldItem: "Hot Cocoa", portionsLeft: 3, role: null, savedAt: Date.now(),
    }));
    const observer = new EventTarget();
    Object.assign(window, { __THREE_DEVTOOLS__: observer, strides: [] });
    observer.addEventListener("observe", (event) => {
      const scene = (event as CustomEvent<Scene>).detail;
      if (!scene.isScene) return;
      let lastPuffZ = -Infinity;
      scene.onAfterRender = () => {
        const guest = scene.getObjectByName("local-player");
        if (!guest) return;
        const left = guest.getObjectByName("left-boot")!.position;
        const right = guest.getObjectByName("right-boot")!.position;
        // Walking straight along +Z, each new puff is ahead of all earlier ones.
        const puffs = guest.parent!.getObjectByName("heel-puffs")!.children;
        const fresh = puffs.find((puff) => puff.visible && puff.position.z > lastPuffZ);
        if (fresh) lastPuffZ = fresh.position.z;
        window.strides.push({
          z: guest.position.z,
          lift: left.y - right.y,
          reach: left.z - right.z,
          freePaw: guest.getObjectByName("left-paw")!.position.z,
          carryingPaw: guest.getObjectByName("right-paw")!.position.z,
          puff: puffs.some((puff) => puff.visible),
          freshPuffSide: fresh ? Math.sign(fresh.position.x - guest.position.x) : 0,
        });
      };
    });
  }, RELOAD_SNAPSHOT_KEY);

  await page.goto("/");
  await page.waitForFunction(() => (window.strides.at(-1)?.carryingPaw ?? 0) > 0.42);
  // At low render rates one frame can span multiple boot landings.
  // Sample actual rendered poses every 50 ms for the first second.
  await pauseBeforeWalking(page);
  await page.keyboard.down("s");
  for (let i = 0; i < 20; i++) await page.clock.fastForward(50);
  await page.waitForFunction(() => window.strides.at(-1)!.z > 4.8);
  await page.keyboard.up("s");
  await page.clock.resume();
  const walking = await page.evaluate(() => window.strides.filter((frame) => frame.z > 1));
  for (const side of [-1, 1]) {
    expect(walking.some(({ lift }) => side * lift > 0.08)).toBe(true);
    expect(walking.some(({ reach }) => side * reach > 0.15)).toBe(true);
    expect(walking.some(({ freePaw }) => side * (freePaw - 0.083) > 0.1)).toBe(true);
    // The landing boot is forward. Left has negative X and positive left-minus-right reach.
    const landings = walking.filter(({ freshPuffSide }) => freshPuffSide === side);
    expect(landings.length).toBeGreaterThan(0);
    expect(landings.every(({ reach }) => side * reach < 0)).toBe(true);
  }
  expect(walking.every(({ carryingPaw }) => Math.abs(carryingPaw - 0.423) < 0.005)).toBe(true);
  await page.waitForFunction(() => {
    const last = window.strides.at(-1)!;
    return !last.puff && Math.abs(last.lift) + Math.abs(last.reach) < 0.001 &&
      last.z === window.strides.at(-3)?.z;
  });
});

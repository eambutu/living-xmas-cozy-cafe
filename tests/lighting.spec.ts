import { expect, test, type Page } from "@playwright/test";
import { unstable_dev } from "wrangler";
import type { AmbientLight, Mesh, MeshBasicMaterial } from "three";
import { RELOAD_SNAPSHOT_KEY } from "../src/core/reloadSnapshot";
import { connectToParty, haloOpacity, observeWorld, project } from "./world";

test.use({ viewport: { width: 960, height: 540 } });

async function visit(page: Page, port: number, errors: string[], guest = false) {
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  await observeWorld(page);
  await connectToParty(page, port);
  await page.route("**/api/state/**", (route) => route.fulfill({ json: { value: null } }));
  await page.addInitScript(({ key, guest }) => {
    sessionStorage.setItem(key, JSON.stringify({
      roomSlug: "tavern", position: guest ? [0, 0, 0.65] : [0.32, 0, -5.47],
      rotationY: 0, name: guest ? "Jun" : "Maple", color: "#387779",
      hatColor: "#97435a", avatarId: "honey-bear", heldItem: null, savedAt: Date.now(),
    }));
  }, { key: RELOAD_SNAPSHOT_KEY, guest });
  await page.goto(guest ? "/?style=1" : "/?style=2", { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.cafeCamera);
  return page.locator('[data-target="light-switch"]');
}

async function lighting(page: Page) {
  return page.evaluate(() => {
    const scene = window.cafeScene;
    const haze = scene.getObjectByName("pendant-haze") as Mesh;
    const bulb = scene.getObjectByName("pendant-bulb") as Mesh;
    const fill = scene.getObjectByName("tavern-fill") as AmbientLight;
    return {
      up: scene.getObjectByName("switch-lever")!.rotation.x < 0,
      fill: fill.intensity,
      halo: (haze.material as MeshBasicMaterial).opacity,
      bulb: (bulb.material as MeshBasicMaterial).color.r,
      lights: scene.getObjectsByProperty("type", "PointLight").length,
    };
  });
}

test("the brass switch dims the tavern for late arrivals and relights it across styles", async ({ page, context }) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  const worker = await unstable_dev("party/room.ts", {
    port: 0, persist: false, logLevel: "error",
    experimental: { disableExperimentalWarning: true, disableDevRegistry: true },
  });
  try {
    const toggle = await visit(page, worker.port, errors);
    await expect(toggle).toHaveAttribute("aria-keyshortcuts", "E");
    await expect(toggle).toHaveAccessibleName("Turn off overhead lights");
    await expect.poll(() => haloOpacity(page, "light-switch")).toBe(1);
    const on = await lighting(page);
    expect(on).toMatchObject({ up: true, lights: 2, bulb: 1 });
    await page.keyboard.press("e");
    await expect(toggle).toHaveAccessibleName("Turn on overhead lights");
    await expect.poll(() => lighting(page), { timeout: 15_000 }).toMatchObject({ up: false, halo: 0, lights: 2 });
    const off = await lighting(page);
    expect(off.bulb).toBeLessThan(on.bulb);
    expect(off.fill).toBeGreaterThan(0);
    expect(off.fill).toBeLessThan(on.fill);
    await page.screenshot({ path: "smoke-screenshots/switch-off.png" });

    const peer = await context.newPage();
    const remote = await visit(peer, worker.port, errors, true);
    await expect.poll(() => lighting(peer), { timeout: 15_000 }).toMatchObject({ up: false, halo: 0 });
    expect((await lighting(peer)).fill).toBeGreaterThan(off.fill);
    const position = await project(peer, [0.9, 1.84, -6.43]);
    const canvas = peer.getByTestId("world-canvas").locator("canvas");
    await canvas.hover({ position: await project(peer, [0.55, 1.84, -6.55]) });
    await expect(peer.locator('[data-target="portal:to-town-square"]')).toBeVisible();
    await canvas.hover({ position });
    await expect(remote).toHaveAccessibleName("Turn on overhead lights");
    await canvas.click({ position });
    await expect(toggle).toHaveAccessibleName("Turn off overhead lights");
    await expect.poll(() => lighting(page), { timeout: 15_000 }).toEqual(on);
    await expect.poll(() => lighting(peer), { timeout: 15_000 }).toMatchObject({ up: true, bulb: 1 });
    expect(errors).toEqual([]);
  } finally {
    await worker.stop();
  }
});

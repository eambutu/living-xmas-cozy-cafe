import { expect, test, type Page } from "@playwright/test";
import { unstable_dev } from "wrangler";
import type { AmbientLight, Mesh, MeshBasicMaterial, PointLight, ShaderMaterial } from "three";
import { RELOAD_SNAPSHOT_KEY } from "../src/core/features/presence/reloadSnapshot";
import { ALL_INTERACTABLES, ALL_ROOMS } from "../src/generated-content";
import { clickPoint, connectToParty, haloOpacity, hoverPoint, observeWorld, waitForParty } from "./world";

test.use({ viewport: { width: 960, height: 540 } });

async function enterArcade(page: Page, position: number[]) {
  await observeWorld(page);
  await page.addInitScript(({ key, position }) => {
    sessionStorage.setItem(key, JSON.stringify({
      roomSlug: "arcade", position, rotationY: 0, name: "Maple", color: "#387779",
      hatColor: "#97435a", avatarId: "honey-bear", heldItem: null, savedAt: Date.now(),
    }));
  }, { key: RELOAD_SNAPSHOT_KEY, position });
  await page.goto("/?room=arcade", { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.cafeCamera);
}

async function expectClaw(page: Page, active: boolean) {
  const models = await page.evaluate(() => {
    const names: string[] = [];
    window.cafeScene.traverseVisible(object => {
      if (object.name === "fallback:arcade-claw" || object.name === "interactable:arcade-claw") {
        names.push(object.name);
      }
    });
    return names;
  });
  expect(models).toEqual([active ? "interactable:arcade-claw" : "fallback:arcade-claw"]);
}

test("the Arcade beanbags support sit and stand while the claw plugin is disabled", async ({ page }) => {
  test.setTimeout(90_000);
  await page.routeWebSocket("**/parties/cozy-room-server/**", () => {});
  await page.route("**/api/kill-switch", route => route.fulfill({ json: { disabled: ["arcade-claw"] } }));
  const room = ALL_ROOMS.find(room => room.slug === "arcade")!;
  await enterArcade(page, room.spawnPosition);
  await expectClaw(page, false);
  const stand = page.getByRole("button", { name: /Stand up/ });
  for (const { x, z, height } of room.seats!.filter(seat => seat.id.startsWith("beanbag-"))) {
    await clickPoint(page, [x, height, z]);
    await expect(stand).toBeVisible({ timeout: 15_000 });
    await page.waitForFunction(([x, z]) => {
      const pos = window.cafeScene.getObjectByName("local-player")!.position;
      return Math.hypot(pos.x - x, pos.z - z) < 0.05;
    }, [x, z]);
    await stand.click();
    await expect(stand).toBeHidden();
    await page.waitForFunction(() => Math.abs(window.cafeCamera.rotation.x + 0.395) < 0.001);
  }
});

test("SDK cabinets share primary E, hover Q, mesh clicks and the guest's mute preference", async ({ page }) => {
  test.setTimeout(90_000);
  await page.routeWebSocket("**/parties/cozy-room-server/**", () => {});
  await page.addInitScript(() => {
    const notes: number[] = [];
    Object.assign(window, { notes });
    const start = OscillatorNode.prototype.start;
    OscillatorNode.prototype.start = function (at) {
      notes.push(this.frequency.value);
      start.call(this, at);
    };
  });
  const notes = () => page.evaluate(() => (window as Window & { notes: number[] }).notes);
  // Isolate coin-beep frequencies so slow frames that score an in-round chime do not pollute start checks.
  const coinNotes = async () => (await notes()).filter((hz) => hz === 784 || hz === 1175);
  // Advance the audio clock past the overlap limiter between separate inputs.
  const advance = (time: number) => page.evaluate((value) => {
    Object.defineProperty(AudioContext.prototype, "currentTime", { configurable: true, value });
  }, time);
  await enterArcade(page, [-0.2, 0, -4.55]);
  await expectClaw(page, ALL_INTERACTABLES.some(item => item.slug === "arcade-claw"));
  const primary = page.getByRole("button", { name: "Play Starlight Sleigh" });
  const secondary = page.getByRole("button", { name: "Play Cocoa Catch" });
  const cameraX = await page.evaluate(() => window.cafeCamera.position.x);
  // Playable cabinets sound the coin when the round starts.
  async function startRound(name: string) {
    const dialog = page.getByRole("dialog", { name });
    await expect(dialog.getByRole("button", { name: /^(Join|Start)$/ }).first()).toBeVisible();
    const join = dialog.getByRole("button", { name: "Join", exact: true }).first();
    if (await join.isVisible()) await join.click();
    const start = dialog.getByRole("button", { name: "Start", exact: true });
    await expect(start).toBeVisible({ timeout: 15_000 });
    await start.click();
    const startSolo = dialog.getByRole("button", { name: "Start Solo", exact: true });
    if (await startSolo.isVisible()) await startSolo.click();
    await expect(dialog.getByRole("button", { name: "Pause" })).toBeVisible();
    await dialog.getByRole("button", { name: "Close" }).click();
    await expect(dialog).toBeHidden();
    // The game panel pans the camera away from the next mesh target.
    await page.waitForFunction(x => Math.abs(window.cafeCamera.position.x - x) < 0.1, cameraX);
  }
  await expect(primary).toHaveAttribute("aria-keyshortcuts", "E");
  await expect.poll(() => haloOpacity(page, "arcade-cocoa")).toBe(0.42);
  expect(await notes()).toEqual([]);
  await advance(1);
  await page.keyboard.press("e");
  await startRound("Starlight Sleigh");
  await expect.poll(coinNotes).toEqual([784, 1175]);
  const cocoaCabinet: [number, number, number] = [-1.6, 1.48, -5.38];
  await hoverPoint(page, cocoaCabinet);
  await expect(secondary).toHaveAttribute("aria-keyshortcuts", "Q");
  await expect.poll(() => haloOpacity(page, "arcade-cocoa")).toBe(1);
  await advance(2);
  await page.keyboard.press("q");
  await startRound("Cocoa Catch");
  await expect.poll(coinNotes).toEqual([784, 1175, 784, 1175]);
  await advance(3);
  await clickPoint(page, cocoaCabinet);
  await startRound("Cocoa Catch");
  await expect.poll(coinNotes).toEqual([784, 1175, 784, 1175, 784, 1175]);
  const beforeMute = (await notes()).length;
  const profile = page.getByRole("button", { name: /change character/ });
  await profile.click();
  await page.getByRole("switch", { name: "Notification chimes" }).click();
  await profile.click();
  await advance(4);
  await hoverPoint(page, [1, 1.48, -5.38]);
  await primary.click();
  await startRound("Starlight Sleigh");
  expect(await notes()).toHaveLength(beforeMute);
  await page.screenshot({ path: "smoke-screenshots/arcade-cabinets.png" });
});

test("Seaside surf follows world time while the wall switch controls both light pools and festoons", async ({ page }) => {
  test.setTimeout(120_000);
  await observeWorld(page);
  await page.routeWebSocket("**/parties/cozy-room-server/**", socket => {
    socket.onMessage(raw => {
      const message = JSON.parse(String(raw));
      if (message.type === "ns_state_set") {
        socket.send(JSON.stringify({ ...message, type: "ns_state_updated" }));
      }
    });
  });
  await page.addInitScript(key => {
    sessionStorage.setItem(key, JSON.stringify({
      roomSlug: "beach", position: [-8.9, 0, -0.15], rotationY: 0, name: "Maple",
      color: "#387779", hatColor: "#97435a", savedAt: Date.now(),
    }));
  }, RELOAD_SNAPSHOT_KEY);
  const levels = () => page.evaluate(() => {
    const scene = window.cafeScene;
    const lamps = scene.getObjectsByProperty("type", "PointLight") as PointLight[];
    const surf = scene.getObjectByName("beach-surf") as Mesh;
    const haze = scene.getObjectByName("pendant-haze") as Mesh;
    return {
      lamps: lamps.map(light => light.intensity),
      daylight: (surf.material as ShaderMaterial).uniforms.daylight.value,
      waveTime: (surf.material as ShaderMaterial).uniforms.time.value,
      glow: (haze.material as MeshBasicMaterial).opacity,
      sway: scene.getObjectByName("palm-leaves")!.rotation.z,
    };
  });
  await page.goto("/?room=beach&time=12&style=1");
  await page.waitForFunction(() => !!window.cafeScene?.getObjectByName("beach-surf"));
  await expect.poll(async () => (await levels()).daylight, { timeout: 15_000 }).toBe(1);
  const noon = await levels();
  expect(noon.lamps).toHaveLength(2);
  await page.evaluate(() => {
    window.history.replaceState(window.history.state, "", "/?room=beach&time=23&style=1");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  await expect.poll(async () => (await levels()).daylight, { timeout: 15_000 }).toBe(0);
  const night = await levels();
  expect(night.waveTime).toBeGreaterThan(noon.waveTime);
  expect(night.sway).not.toBe(noon.sway);
  expect(night.glow).toBeGreaterThan(noon.glow);
  expect(night.lamps[0]).toBeGreaterThan(noon.lamps[0]);
  await page.getByRole("button", { name: "Turn off overhead lights" }).press("Space");
  await expect.poll(levels, { timeout: 15_000 }).toMatchObject({ lamps: [0, 0], glow: 0, daylight: 0 });
});

test("the Arcade wall switch dims the default fill and custom lamps for late guests", async ({ page, context }) => {
  test.setTimeout(120_000);
  const worker = await unstable_dev("party/room.ts", {
    port: 0, persist: false, logLevel: "error",
    experimental: { disableExperimentalWarning: true, disableDevRegistry: true },
  });
  const levels = (tab: Page) => tab.evaluate(() => {
    const scene = window.cafeScene;
    const fill = scene.getObjectByProperty("type", "AmbientLight") as AmbientLight;
    const lamps = scene.getObjectsByProperty("type", "PointLight") as PointLight[];
    return [fill.intensity, ...lamps.map((lamp) => lamp.intensity)];
  });
  const garland = () => page.evaluate(() => {
    const haze = window.cafeScene.getObjectByName("pendant-haze") as Mesh;
    return (haze.material as MeshBasicMaterial).opacity;
  });
  try {
    await connectToParty(page, worker.port);
    await enterArcade(page, [-6.58, 0, -0.2]);
    const toggle = page.locator('[data-target="light-switch"]');
    await expect(toggle).toHaveAttribute("aria-keyshortcuts", "E");
    await expect.poll(() => levels(page)).toEqual([0.55, 8.8, 9.2]);
    expect(await garland()).toBeGreaterThan(0);
    await page.keyboard.press("e");
    await expect(toggle).toHaveAccessibleName("Turn on overhead lights");
    await expect.poll(() => levels(page), { timeout: 15_000 }).toEqual([0.3, 0, 0]);
    expect(await garland()).toBe(0);
    await page.screenshot({ path: "smoke-screenshots/arcade-dim.png" });
    const peer = await context.newPage();
    await connectToParty(peer, worker.port);
    await enterArcade(peer, [-6.58, 0, -0.2]);
    await expect.poll(() => levels(peer), { timeout: 15_000 }).toEqual([0.3, 0, 0]);
    await peer.locator('[data-target="light-switch"]').press("Space");
    await expect.poll(() => levels(page), { timeout: 15_000 }).toEqual([0.55, 8.8, 9.2]);
  } finally {
    await worker.stop();
  }
});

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
  // Even the terracotta Hearth should be bright at 10 with the switch still off.
  await page.goto(guest ? "/?style=2&time=10" : "/?style=1&time=23", { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.cafeCamera);
  await waitForParty(page);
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
    expect((await lighting(peer)).fill).toBeGreaterThan(on.fill);
    await hoverPoint(peer, [0.55, 1.84, -6.55]);
    await expect(peer.locator('[data-target="portal:to-town-square"]')).toBeVisible();
    await hoverPoint(peer, [0.9, 1.84, -6.43]);
    await expect(remote).toHaveAccessibleName("Turn on overhead lights");
    await clickPoint(peer, [0.9, 1.84, -6.43]);
    await expect(toggle).toHaveAccessibleName("Turn off overhead lights");
    await expect.poll(() => lighting(page), { timeout: 15_000 }).toEqual(on);
    await expect.poll(() => lighting(peer), { timeout: 15_000 }).toMatchObject({ up: true, bulb: 1 });
    expect(errors).toEqual([]);
  } finally {
    await worker.stop();
  }
});

import { expect, test, type Page } from "@playwright/test";
import type { InstancedMesh } from "three";
import { RELOAD_SNAPSHOT_KEY } from "../src/core/features/presence/reloadSnapshot";
import { observeWorld, pauseBeforeWalking } from "./world";

async function visit(page: Page, heldItem: string, seated = false) {
  await page.routeWebSocket("**/parties/**", socket => socket.close());
  await page.clock.install();
  await observeWorld(page);
  await page.addInitScript(({ key, heldItem, seated }) => {
    sessionStorage.setItem(key, JSON.stringify({
      roomSlug: "tavern", position: seated ? [4.25, 0, 0.85] : [0, 0, 0.65],
      seatId: seated ? "east-left" : null, rotationY: 0, name: "Maple",
      color: "#387779", hatColor: "#b33732", heldItem, portionsLeft: 2, savedAt: Date.now(),
    }));
  }, { key: RELOAD_SNAPSHOT_KEY, heldItem, seated });
  await page.goto("/?style=2");
  await page.waitForFunction(() => !!window.cafeCamera);
}

async function sipFrame(page: Page, ms: number) {
  await page.clock.fastForward(ms);
  return page.evaluate(() => {
    const camera = window.cafeCamera;
    const scene = window.cafeScene;
    const cup = scene.getObjectByName("first-person-sip");
    if (!cup?.visible || cup.parent !== scene) return null;
    // Project the actual cocoa meshes, not the group origin or the rising steam.
    const matrix = cup.matrix.clone();
    const point = cup.position.clone();
    let left = Infinity, right = -Infinity, top = -Infinity, extent = 0;
    cup.traverseVisible(part => {
      const mesh = part as InstancedMesh;
      if (!mesh.isInstancedMesh) return;
      const vertices = mesh.geometry.getAttribute("position");
      for (let i = 0; i < mesh.count; i++) {
        mesh.getMatrixAt(i, matrix);
        matrix.premultiply(mesh.matrixWorld);
        for (let j = 0; j < vertices.count; j++) {
          point.fromBufferAttribute(vertices, j).applyMatrix4(matrix).project(camera);
          left = Math.min(left, point.x);
          right = Math.max(right, point.x);
          top = Math.max(top, point.y);
          extent = Math.max(extent, Math.abs(point.x), Math.abs(point.y), Math.abs(point.z));
        }
      }
    });
    return {
      width: right - left, top, extent,
      tilt: cup.quaternion.angleTo(camera.quaternion),
    };
  });
}

for (const mobile of [false, true]) {
  test.describe(`first-person sip on ${mobile ? "touch" : "desktop"}`, () => {
    test.use({ viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 720 }, isMobile: mobile, hasTouch: mobile });

    test("raises, tips and lowers the drink, including on the final sip", async ({ page }) => {
      await visit(page, "Hot Cocoa", mobile);
      const button = (name: string) => page.getByRole("button", { name, exact: true });
      if (mobile) {
        await button("Menu").tap();
        await page.getByRole("switch", { name: "First-person view", exact: true }).tap();
        await button("Turn head right").tap();
      } else {
        await page.keyboard.press("f");
      }
      await page.waitForFunction(() => !window.cafeScene.getObjectByName("local-player")!.visible);
      await pauseBeforeWalking(page);
      expect(await sipFrame(page, 32)).toBeNull();
      if (mobile) await button("Sip Hot Cocoa, 2 sips left").tap();
      else await page.keyboard.press("c");
      const last = button("Sip Hot Cocoa, 1 sip left");
      await expect(last).toBeDisabled();
      const rising = await sipFrame(page, 280);
      const peak = await sipFrame(page, 230);
      expect(peak!.width).toBeGreaterThan(0.2);
      expect(peak!.extent).toBeLessThan(1);
      expect(peak!.top).toBeGreaterThan(-0.5);
      expect(peak!.top).toBeGreaterThan(rising!.top);
      expect(peak!.tilt).toBeGreaterThan(rising!.tilt);
      await page.screenshot({ path: `smoke-screenshots/first-person-sip-${mobile ? "mobile" : "desktop"}.png` });
      expect((await sipFrame(page, 480))!.top).toBeLessThan(peak!.top);
      expect(await sipFrame(page, 310)).toBeNull();
      await expect(last).toBeEnabled();
      if (mobile) await last.tap();
      else await last.click();
      await expect(button("Sip Hot Cocoa, 0 sips left")).toBeDisabled();
      expect((await sipFrame(page, 500))!.width).toBeGreaterThan(0.2);
      if (!mobile) {
        await page.keyboard.press("f");
        await expect.poll(() => page.evaluate(() => {
          const player = window.cafeScene.getObjectByName("local-player")!;
          return player.visible && !!player.getObjectByName("saucer") && !window.cafeScene.getObjectByName("first-person-sip");
        })).toBe(true);
      }
      await page.clock.fastForward(800);
      await expect(page.getByRole("button", { name: /^Sip Hot Cocoa/ })).toHaveCount(0);
      await expect.poll(() => page.evaluate(() => !!window.cafeScene.getObjectByName("first-person-sip"))).toBe(false);
    });
  });
}

test("a closed counter still lifts the plain cup without mounting the disabled recipe", async ({ page }) => {
  let closed = false;
  await page.route("**/api/kill-switch", route => route.fulfill({ json: { disabled: closed ? ["bar-counter"] : [] } }));
  await visit(page, "Hot Cocoa");
  await page.waitForFunction(() => !!window.cafeScene.getObjectByName("espresso-machine"));
  closed = true;
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await page.waitForFunction(() => !window.cafeScene.getObjectByName("espresso-machine"));
  await page.keyboard.press("f");
  await page.waitForFunction(() => !window.cafeScene.getObjectByName("local-player")!.visible);
  await pauseBeforeWalking(page);
  await page.keyboard.press("c");
  await expect(page.getByRole("button", { name: "Sip Hot Cocoa, 1 sip left" })).toBeDisabled();
  await page.clock.fastForward(500);
  expect(await page.evaluate(() => {
    const cup = window.cafeScene.getObjectByName("first-person-sip");
    const plain = cup?.getObjectByName("plain-cup");
    if (!cup?.visible || !plain?.visible || cup.getObjectByName("saucer")) return false;
    const center = plain.getWorldPosition(plain.position.clone()).project(window.cafeCamera);
    return Math.max(Math.abs(center.x), Math.abs(center.y), Math.abs(center.z)) < 1;
  })).toBe(true);
});

test("eating in first person does not lift a drink", async ({ page }) => {
  await visit(page, "Butter Croissant");
  await page.keyboard.press("f");
  await page.waitForFunction(() => !window.cafeScene.getObjectByName("local-player")!.visible);
  await pauseBeforeWalking(page);
  await page.keyboard.press("c");
  await expect(page.getByRole("button", { name: /^Eat Butter Croissant, 1/ })).toBeDisabled();
  expect(await sipFrame(page, 500)).toBeNull();
});

import { expect, type Page } from "@playwright/test";
import type { Camera, Mesh, MeshBasicMaterial, Scene } from "three";
import type { Vec3 } from "../src/sdk/types";

type RenderWatcher = (scene: Scene, camera: Camera) => boolean;

declare global {
  interface Window {
    cafeCamera: Camera;
    cafeScene: Scene;
    cafeWatchers?: Map<string, { check: RenderWatcher; matched: boolean }>;
    cafePartyWelcomed?: boolean;
  }
}

// Point only the room connection at this test's isolated PartyServer.
export function connectToParty(page: Page, port: number) {
  return page.addInitScript((port) => {
    window.WebSocket = class extends WebSocket {
      constructor(url: string | URL, protocols?: string | string[]) {
        const target = new URL(url);
        const isParty = target.pathname.startsWith("/parties/");
        if (isParty) {
          target.protocol = "ws:";
          target.host = "127.0.0.1:" + port;
          window.cafePartyWelcomed = false;
        }
        super(target, protocols);
        if (isParty) {
          this.addEventListener("message", (event) => {
            try {
              if (JSON.parse(String(event.data))?.type === "welcome") {
                window.cafePartyWelcomed = true;
              }
            } catch { /* ignore non-JSON frames */ }
          });
        }
      }
    };
  }, port);
}

// Read the actual renderer so clicks follow the room across camera changes.
export function observeWorld(page: Page) {
  return page.addInitScript(() => {
    const observer = new EventTarget();
    const watchers = new Map<string, { check: RenderWatcher; matched: boolean }>();
    Object.assign(window, { __THREE_DEVTOOLS__: observer, cafeWatchers: watchers });
    observer.addEventListener("observe", (event) => {
      const scene = (event as CustomEvent<Scene>).detail;
      if (!scene.isScene) return;
      scene.onAfterRender = (_renderer, _scene, camera) => {
        if (scene.getObjectByName("local-player")) {
          window.cafeCamera = camera;
          window.cafeScene = scene;
          watchers.forEach((entry) => {
            if (!entry.matched && entry.check(scene, camera)) entry.matched = true;
          });
        }
      };
    });
  });
}

export async function project(page: Page, point: Vec3) {
  await page.waitForFunction(() => !!window.cafeCamera);
  return page.evaluate((p) => {
    const camera = window.cafeCamera;
    const { x, y } = camera.position.clone().set(...p).project(camera);
    return { x: (1 + x) * innerWidth / 2, y: (1 - y) * innerHeight / 2 };
  }, point);
}

// Hover a 3D world point and re-project until camera pointer-lean settles.
export async function hoverPoint(page: Page, point: Vec3) {
  const canvas = page.getByTestId("world-canvas").locator("canvas");
  const box = await canvas.boundingBox();
  if (!box) throw new Error("world canvas has no bounding box");
  let pos = await project(page, point);
  for (let i = 0; i < 6; i++) {
    await page.mouse.move(box.x + pos.x, box.y + pos.y);
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => resolve(undefined))));
    const next = await project(page, point);
    if (Math.hypot(next.x - pos.x, next.y - pos.y) < 1.5) return next;
    pos = next;
  }
  await page.mouse.move(box.x + pos.x, box.y + pos.y);
  return pos;
}

// Settle pointer-lean onto a 3D world point before clicking the canvas mesh directly.
export async function clickPoint(page: Page, point: Vec3) {
  const canvas = page.getByTestId("world-canvas").locator("canvas");
  const pos = await hoverPoint(page, point);
  // Click the canvas locator directly so Playwright fails if a prompt button intercepts the mesh click.
  await canvas.click({ position: pos });
  return pos;
}

// Latch a predicate synchronously inside Three's onAfterRender so brief
// animations are never missed between Playwright polling ticks.
export async function watchRender(
  page: Page,
  id: string,
  predicate: (scene: Scene, camera: Camera) => boolean,
) {
  await page.waitForFunction(() => !!window.cafeWatchers);
  await page.evaluate(({ id, source }) => {
    const check = new Function("scene", "camera", `return (${source})(scene, camera);`) as RenderWatcher;
    const entry = { check, matched: false };
    if (window.cafeScene && window.cafeCamera && check(window.cafeScene, window.cafeCamera)) {
      entry.matched = true;
    }
    window.cafeWatchers!.set(id, entry);
  }, { id, source: predicate.toString() });

  return async (timeout = 15_000) => {
    try {
      await page.waitForFunction(
        (key) => window.cafeWatchers?.get(key)?.matched === true,
        id,
        { timeout },
      );
    } finally {
      await page.evaluate((key) => window.cafeWatchers?.delete(key), id).catch(() => {});
    }
  };
}

// Wait for PartyKit connection and the initial welcome snapshot to be applied.
export async function waitForParty(page: Page, timeout = 15_000) {
  await expect(page.getByTitle("Connected to PartyKit")).toBeVisible({ timeout });
  await page.waitForFunction(() => window.cafePartyWelcomed === true, undefined, { timeout });
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => resolve(undefined))));
}

export function haloOpacity(page: Page, id: string) {
  return page.evaluate((id) => {
    const mesh = window.cafeScene?.getObjectByName("halo:" + id) as Mesh | undefined;
    return mesh?.visible ? (mesh.material as MeshBasicMaterial).opacity : 0;
  }, id);
}

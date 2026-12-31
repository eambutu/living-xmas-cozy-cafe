import { expect, type Page, type WebSocketRoute } from "@playwright/test";
import type { ClientMessage } from "../party/protocol";
import type { Camera, Mesh, MeshBasicMaterial, Scene } from "three";
import type { Vec3 } from "../src/sdk/types";

type RenderWatcher = (scene: Scene, camera: Camera) => boolean;

declare global {
  interface Window {
    cafeCamera: Camera;
    cafeScene: Scene;
    cafeWatchers?: Map<string, { check: RenderWatcher; matched: boolean }>;
    cafePartyWelcomed?: string;
  }
}

// Connected guests wait for the room to accept a new counter ticket.
export function acceptOrders(socket: WebSocketRoute, joins?: ClientMessage[]) {
  socket.onMessage((raw) => {
    const message = JSON.parse(String(raw)) as ClientMessage;
    if (message.type === "join") {
      joins?.push(message);
      socket.send(JSON.stringify({ type: "welcome", selfId: "me", players: {}, roomState: {}, recentChat: [] }));
    } else if (message.type === "update_profile" && message.order?.phase === "preparing") {
      socket.send(JSON.stringify({ type: "player_updated", player: { id: "me", order: message.order } }));
    }
  });
}

export async function openRooms(page: Page) {
  await page.getByRole("button", { name: "Menu", exact: true }).click();
  await page.getByRole("navigation", { name: "Switch room" }).locator("summary").click();
}

// Point only the room connection at this test's isolated PartyServer.
export function connectToParty(page: Page, port: number) {
  return page.addInitScript((port) => {
    let roomGeneration = 0;
    window.WebSocket = class extends WebSocket {
      constructor(url: string | URL, protocols?: string | string[]) {
        const target = new URL(url);
        const isParty = target.pathname.startsWith("/parties/");
        const isRoom = target.pathname.startsWith("/parties/cozy-room-server/");
        if (isParty) {
          target.protocol = "ws:";
          target.host = "127.0.0.1:" + port;
        }
        super(target, protocols);
        // The directory connects after the room welcome; it must not reset readiness.
        if (isRoom) {
          const generation = ++roomGeneration;
          window.cafePartyWelcomed = undefined;
          this.addEventListener("message", (event) => {
            try {
              if (generation === roomGeneration && JSON.parse(String(event.data))?.type === "welcome") {
                window.cafePartyWelcomed = target.pathname.split("/")[3];
              }
            } catch { /* ignore non-JSON frames */ }
          });
        }
      }
    };
  }, port);
}

// Freeze wall time before pausing timers: a slow render between commands
// can otherwise put the pause target in the past. Restore Date after pausing
// so it advances with the simulated frames.
export async function pauseBeforeWalking(page: Page) {
  const now = Date.now();
  await page.clock.setFixedTime(now);
  await page.clock.pauseAt(now + 1000);
  await page.clock.setSystemTime(now + 1000);
}

// Install and pause Playwright's fake clock after the scene is already ready.
// Installing before navigation replaces compositor-paced rAF with an unthrottled
// 16ms timer that floods SwiftShader with queued WebGL frames and stalls screenshots.
export async function installPausedClock(page: Page) {
  const [perf, now] = await page.evaluate(() => [performance.now(), Date.now()]);
  const origin = now - Math.ceil(perf);
  await page.clock.install({ time: origin });
  await page.clock.setFixedTime(origin);
  await page.clock.pauseAt(now + 1000);
  await page.clock.setSystemTime(now + 1000);
  const needsSync = await page.evaluate(() => {
    const scene = window.cafeScene;
    if (!scene) return false;
    const prev = scene.onAfterRender;
    (window as Window & { __cafeClockSynced?: boolean }).__cafeClockSynced = false;
    scene.onAfterRender = function (...args) {
      (window as Window & { __cafeClockSynced?: boolean }).__cafeClockSynced = true;
      scene.onAfterRender = prev;
      return prev.apply(this, args);
    };
    return true;
  });
  if (needsSync) {
    await page.clock.fastForward(16);
    await page.waitForFunction(
      () => (window as Window & { __cafeClockSynced?: boolean }).__cafeClockSynced === true,
    );
  }
}

// Read the actual renderer so clicks follow the room across camera changes.
export function observeWorld(page: Page, readyObject = "local-player") {
  return page.addInitScript((readyObject) => {
    const observer = new EventTarget();
    const watchers = new Map<string, { check: RenderWatcher; matched: boolean }>();
    Object.assign(window, { __THREE_DEVTOOLS__: observer, cafeWatchers: watchers });
    observer.addEventListener("observe", (event) => {
      const scene = (event as CustomEvent<Scene>).detail;
      if (!scene.isScene) return;
      scene.onAfterRender = (_renderer, _scene, camera) => {
        if (scene.getObjectByName(readyObject)) {
          window.cafeCamera = camera;
          window.cafeScene = scene;
          watchers.forEach((entry) => {
            if (!entry.matched && entry.check(scene, camera)) entry.matched = true;
          });
        }
      };
    });
  }, readyObject);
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
export async function waitForParty(page: Page, room = "tavern", timeout = 15_000) {
  await expect(page.getByTitle("Connected to PartyKit")).toBeVisible({ timeout });
  await page.waitForFunction((slug) => window.cafePartyWelcomed === slug, room, { timeout });
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => resolve(undefined))));
}

export function haloOpacity(page: Page, id: string) {
  return page.evaluate((id) => {
    const mesh = window.cafeScene?.getObjectByName("halo:" + id) as Mesh | undefined;
    return mesh?.visible ? (mesh.material as MeshBasicMaterial).opacity : 0;
  }, id);
}

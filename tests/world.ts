import type { Page } from "@playwright/test";
import type { Camera, Mesh, MeshBasicMaterial, Scene } from "three";
import type { Vec3 } from "../src/sdk/types";

declare global {
  interface Window {
    cafeCamera: Camera;
    cafeScene: Scene;
  }
}

// Point only the room connection at this test's isolated PartyServer.
export function connectToParty(page: Page, port: number) {
  return page.addInitScript((port) => {
    window.WebSocket = class extends WebSocket {
      constructor(url: string | URL, protocols?: string | string[]) {
        const target = new URL(url);
        if (target.pathname.startsWith("/parties/")) {
          target.protocol = "ws:";
          target.host = "127.0.0.1:" + port;
        }
        super(target, protocols);
      }
    };
  }, port);
}

// Read the actual renderer so clicks follow the room across camera changes.
export function observeWorld(page: Page, readyObject = "local-player") {
  return page.addInitScript((readyObject) => {
    const observer = new EventTarget();
    Object.assign(window, { __THREE_DEVTOOLS__: observer });
    observer.addEventListener("observe", (event) => {
      const scene = (event as CustomEvent<Scene>).detail;
      if (!scene.isScene) return;
      scene.onAfterRender = (_renderer, _scene, camera) => {
        if (scene.getObjectByName(readyObject)) {
          window.cafeCamera = camera;
          window.cafeScene = scene;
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

export function haloOpacity(page: Page, id: string) {
  return page.evaluate((id) => {
    const mesh = window.cafeScene?.getObjectByName("halo:" + id) as Mesh | undefined;
    return mesh?.visible ? (mesh.material as MeshBasicMaterial).opacity : 0;
  }, id);
}

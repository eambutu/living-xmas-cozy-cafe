import { expect, test, type Page } from "@playwright/test";
import { emoteIds, type ClientMessage, type ServerMessage } from "../party/protocol";
import { propActionKeys } from "../src/core/interactions";
import { RELOAD_SNAPSHOT_KEY } from "../src/core/features/presence/reloadSnapshot";
import { observeWorld, pauseBeforeWalking, watchRender } from "./world";

test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

const smooch = { type: "ns_event", namespace: "town-square", event: "smooch", payload: null } as const;

test("secondary prop shortcuts leave movement, world actions and emotes alone", () => {
  const reserved = new Set([..."WASDEQRBF", ...emoteIds.map((_, i) => String(i + 1))]);
  expect(propActionKeys.filter((key) => reserved.has(key))).toEqual([]);
});

async function enterSquare(page: Page) {
  const sent: ClientMessage[] = [];
  let send: (msg: ServerMessage) => void;
  await observeWorld(page);
  await page.routeWebSocket("**/parties/cozy-room-server/**", (socket) => {
    send = (msg) => socket.send(JSON.stringify(msg));
    socket.onMessage((raw) => {
      const msg: ClientMessage = JSON.parse(String(raw));
      if (msg.type === "join") {
        send({ type: "welcome", selfId: "me", players: {}, recentChat: [], roomState: {}, serverTime: Date.now() });
      }
      if (msg.type === "ns_event") {
        sent.push(msg);
        send({ ...msg, senderId: "me", timestamp: Date.now() });
      }
    });
  });
  await page.goto("/?room=town-square");
  await expect(page.getByTitle("Connected to PartyKit")).toBeVisible({ timeout: 15_000 });
  await page.waitForFunction(() => !!window.cafeScene?.getObjectByName("snowman-smooch"));
  return {
    sent,
    receive: () => send({ ...smooch, senderId: "jun", timestamp: Date.now() }),
    menu: page.getByTestId("world-canvas").getByRole("group", { name: "Snowman" }),
  };
}

async function besideSnowman(page: Page) {
  await page.addInitScript((key) => {
    sessionStorage.setItem(key, JSON.stringify({
      roomSlug: "town-square", position: [5.1, 0, -2.1], rotationY: 0, name: "Maple",
      color: "#387779", hatColor: "#97435a", avatarId: "honey-bear", savedAt: Date.now(),
    }));
  }, RELOAD_SNAPSHOT_KEY);
  return enterSquare(page);
}

test.describe("desktop prop menu", () => {
  test.use({ hasTouch: false, viewport: { width: 1280, height: 720 } });

  test("panning down keeps the Smooch lettering in frame above the menu", async ({ page }) => {
    const { menu } = await besideSnowman(page);
    await expect(menu).toBeInViewport();
    await page.mouse.move(350, 510);
    await page.mouse.down();
    await page.mouse.move(350, 100);
    await page.mouse.up();
    await page.waitForFunction(() =>
      window.cafeCamera.position.clone().set(6.2, 4.5, -2.7).project(window.cafeCamera).y > 1, null, { timeout: 5000 });
    await expect(menu).toBeInViewport();
    const visible = await watchRender(page, "panned", (scene, camera) => {
      const burst = scene.getObjectByName("snowman-smooch");
      if (!burst?.visible || burst.children[0].scale.x < 1.5) return false;
      const center = burst.children[0].getWorldPosition(camera.position.clone()).project(camera);
      const top = document.querySelector('[data-target="town-square-snowman"]')!.getBoundingClientRect().top;
      return center.y < 1 && (1 - center.y) * innerHeight / 2 < top;
    });
    await page.keyboard.press("k");
    await visible();
  });

  test("walking clears Smooch focus and disables K but keeps E in range", async ({ page }) => {
    await page.clock.install();
    const { menu, sent } = await besideSnowman(page);
    const smooch = menu.getByRole("button", { name: "Smooch" });
    await smooch.focus();
    await expect(smooch).toBeFocused();
    await pauseBeforeWalking(page);
    await page.keyboard.down("d");
    await page.clock.fastForward(100);
    const fading = page.locator('[data-target="town-square-snowman"]');
    await expect(fading).toHaveAttribute("aria-hidden", "true");
    await expect(fading.locator('[aria-keyshortcuts="K"]')).not.toBeFocused();
    await page.keyboard.press("k");
    await page.keyboard.press("e");
    await page.clock.fastForward(100);
    const wobble = await page.evaluate(() => window.cafeScene.getObjectByName("snowman-body")!.rotation.z);
    expect(Math.abs(wobble)).toBeGreaterThan(0.03);
    await page.keyboard.up("d");
    await page.clock.resume();
    expect(sent).toEqual([]);
  });

  test("E boops without a smooch and walking away removes the menu and its shortcuts", async ({ page }) => {
    const { menu, sent } = await besideSnowman(page);
    await expect(menu.getByRole("button")).toHaveCount(2);
    await expect(menu.locator("kbd")).toHaveText(["E", "K"]);
    await expect(menu).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: "smoke-screenshots/snowman-desktop.png" });
    const booped = await watchRender(page, "boop", (scene) =>
      Math.abs(scene.getObjectByName("snowman-body")!.rotation.z) > 0.03);
    await page.keyboard.press("e");
    await booped();
    await page.keyboard.down("a");
    await expect(page.locator('[data-target="town-square-snowman"]')).toHaveCount(0);
    await page.keyboard.up("a");
    await page.keyboard.press("k");
    expect(sent).toEqual([]);
  });
});

test("K and tap smooch the nearby snowman without taking over chat or Boop", async ({ page }) => {
  const { menu, sent } = await besideSnowman(page);
  const button = menu.getByRole("button", { name: "Smooch" });
  const boop = menu.getByRole("button", { name: "Boop" });
  await expect(button).toHaveAttribute("aria-keyshortcuts", "K");
  await expect(boop).toHaveAttribute("aria-keyshortcuts", "E");
  await expect(menu).toBeInViewport({ ratio: 1 });
  await expect(menu.locator("kbd").first()).toBeHidden();
  await page.screenshot({ path: "smoke-screenshots/snowman-touch.png" });
  const booped = await watchRender(page, "tap-boop", (scene) =>
    Math.abs(scene.getObjectByName("snowman-body")!.rotation.z) > 0.03);
  await boop.tap();
  await booped();
  const chat = page.getByRole("textbox", { name: "Spatial chat" });
  await chat.press("k");
  await expect(chat).toHaveValue("k");
  await chat.clear();
  await chat.blur();
  await page.keyboard.press("Control+k");
  expect(sent).toEqual([]);

  for (const trigger of ["keyboard", "tap"]) {
    const popped = await watchRender(page, trigger, (scene, camera) => {
      const burst = scene.getObjectByName("snowman-smooch");
      if (!burst?.visible || burst.children[0].scale.x <= 1 || burst.children[1].position.y <= 1.33) return false;
      const word = burst.children[0].getWorldPosition(camera.position.clone()).project(camera);
      const menu = document.querySelector('[data-target="town-square-snowman"]');
      return !!menu && (1 - word.y) * innerHeight / 2 < menu.getBoundingClientRect().top;
    });
    if (trigger === "keyboard") {
      await page.keyboard.press("k");
    } else {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await button.tap();
    }
    await popped();
    if (trigger === "tap") await page.screenshot({ path: "smoke-screenshots/snowman-burst.png" });
    await page.waitForFunction(() => !window.cafeScene.getObjectByName("snowman-smooch")?.visible);
  }
  expect(sent).toEqual([smooch, smooch]);
});

test("distant guests see a peer's smooch but cannot initiate one", async ({ page }) => {
  const { menu, sent, receive } = await enterSquare(page);
  await expect(menu).toHaveCount(0);
  // Finish the first software-rendered frame before starting the short-lived effect.
  await page.getByTestId("world-canvas").locator("canvas").evaluate((canvas: HTMLCanvasElement) => {
    const gl = canvas.getContext("webgl2")!;
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
  });
  const popped = await watchRender(page, "peer", (scene) => !!scene.getObjectByName("snowman-smooch")?.visible);
  await page.keyboard.press("k");
  receive();
  await popped();
  expect(sent).toEqual([]);
});

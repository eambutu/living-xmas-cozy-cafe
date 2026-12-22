import { expect, test, type Page, type WebSocketRoute } from "@playwright/test";
import { RELOAD_SNAPSHOT_KEY } from "../src/core/features/presence/reloadSnapshot";
import type { Vec3 } from "../src/sdk/types";
import { haloOpacity, observeWorld, pauseBeforeWalking, project } from "./world";

test.beforeEach(async ({ page }) => {
  await observeWorld(page);
  await page.routeWebSocket("**/parties/cozy-room-server/**", (socket) => {
    let position: Vec3 = [2, 0, -2];
    socket.onMessage((raw) => {
      const message = JSON.parse(String(raw));
      if ((message.type === "join" || message.type === "move") && Array.isArray(message.position)) {
        position = message.position;
      }
      if (message.type !== "chat") return;
      socket.send(JSON.stringify({
        type: "chat",
        message: {
          id: "greeting", senderName: "Maple", senderId: "maple", text: message.text,
          position, timestamp: Date.now(),
        },
      }));
    });
  });
  await page.route("**/api/state/**", (route) => route.fulfill({ json: { value: null } }));
});

async function visit(page: Page, position: Vec3, cocoa = false, roomSlug = "tavern") {
  await page.addInitScript(({ key, position, cocoa, roomSlug }) => {
    sessionStorage.setItem(key, JSON.stringify({
      roomSlug, position, rotationY: 0, name: "Maple",
      color: "#387779", hatColor: "#97435a", avatarId: "honey-bear",
      heldItem: cocoa ? "Hot Cocoa" : null, savedAt: Date.now(),
    }));
  }, { key: RELOAD_SNAPSHOT_KEY, position, cocoa, roomSlug });
  await page.goto("/?style=2", { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.cafeCamera);
  return page.getByTestId("world-canvas");
}

async function waitAxisSettled(page: Page, axis: "x" | "z") {
  return page.evaluate(async (axis) => {
    const read = () => window.cafeScene.getObjectByName("local-player")!.position[axis];
    let prev = read();
    for (let i = 0; i < 20; i++) {
      await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
      const next = read();
      if (Math.abs(next - prev) < 0.005) return next;
      prev = next;
    }
    throw new Error(`Player still moving along ${axis} after 20 frames at ${prev}`);
  }, axis);
}

// Step one rendered frame at a time so slow software WebGL frames cannot drop a short key tap.
async function stepAxisIntoRange(
  page: Page,
  axis: "x" | "z",
  min: number,
  max: number,
  keys: { negative: string; positive: string },
) {
  for (let i = 0; i < 20; i++) {
    const pos = await waitAxisSettled(page, axis);
    if (pos > min && pos < max) return pos;
    const key = pos >= max ? keys.negative : keys.positive;
    await page.keyboard.down(key);
    await page.evaluate(async ({ axis, start }) => {
      const read = () => window.cafeScene.getObjectByName("local-player")!.position[axis];
      for (let frame = 0; frame < 6; frame++) {
        await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
        if (Math.abs(read() - start) > 0.01) break;
      }
    }, { axis, start: pos });
    await page.keyboard.up(key);
  }
  return waitAxisSettled(page, axis);
}

// Freeze the native transitions past halfway, before a slow WebGL frame can finish them.
function pauseNextIdleFade() {
  const observer = new MutationObserver((changes) => {
    for (const { target } of changes) {
      if (!(target instanceof HTMLButtonElement) || !target.hasAttribute("data-idle")) continue;
      observer.disconnect();
      for (const animation of target.getAnimations()) {
        animation.pause();
        animation.currentTime = 150;
      }
    }
  });
  observer.observe(document, { subtree: true, attributeFilter: ["data-idle"] });
}

for (const input of ["mouse", "touch"]) {
  test.describe(`Idea Drop with ${input}`, () => {
    test.use({ hasTouch: input === "touch" });

    test("the prompt still opens the form late in the idle fade", async ({ page }) => {
      await page.addInitScript(pauseNextIdleFade);
      const world = await visit(page, [-3.34, 0, -0.74], false, "basement");
      const prompt = world.getByRole("button", { name: "Prompt a Change" });
      await expect(prompt).toHaveAttribute("data-idle", { timeout: 25_000 });
      const opacity = await prompt.evaluate(el => Number(getComputedStyle(el).opacity));
      expect(opacity).toBeGreaterThan(0);
      expect(opacity).toBeLessThan(1);
      await expect(prompt).toHaveCSS("pointer-events", "auto");
      if (input === "touch") await prompt.tap();
      else await prompt.click();
      await expect(page.getByRole("dialog", { name: "Prompt a Change" })).toBeVisible();
    });
  });
}

test("idle prompts fade after seven seconds but keep the halo and E, and return on hover or movement", async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 450 });
  await page.clock.install();
  const world = await visit(page, [-7.12, 0, 7.3]);
  await expect.poll(() => haloOpacity(page, "cafe-cat"), { timeout: 15_000 }).toBe(1);
  // Drive WebGL frames explicitly while native opacity transitions run in real time.
  await pauseBeforeWalking(page);
  await page.clock.fastForward(500);
  const canvas = world.locator("canvas");
  const pet = world.getByRole("button", { name: "Pet Cinnamon" });
  const opacity = (value: "0" | "1") => expect(pet).toHaveCSS("opacity", value, { timeout: 15_000 });
  // Shader compilation can outlast the first countdown. Measure from hover leave below.
  await page.clock.fastForward(7000);
  await opacity("0");
  await expect(pet).toHaveCSS("pointer-events", "none");
  expect(await pet.evaluate(el => {
    const { x, y, width, height } = el.getBoundingClientRect();
    return document.elementFromPoint(x + width / 2, y + height / 2) instanceof HTMLCanvasElement;
  })).toBe(true);
  await page.screenshot({ path: "smoke-screenshots/idle-halo.png" });

  await canvas.hover({ position: await project(page, [-8.3, 0.38, 7.05]) });
  await expect(canvas).toHaveCSS("cursor", "pointer");
  await opacity("1");
  await page.clock.fastForward(8000);
  await opacity("1");
  await page.mouse.move(0, 0);
  await page.clock.fastForward(220); // Bridge between the mesh and its button.
  await expect(canvas).not.toHaveCSS("cursor", "pointer");
  await page.clock.fastForward(6999);
  await opacity("1");
  await expect(pet).toHaveCSS("pointer-events", "auto");
  await page.clock.fastForward(1);
  await opacity("0");

  await page.keyboard.down("a");
  await page.clock.fastForward(100);
  await expect(world.locator('[data-target="cafe-cat"]')).toHaveAttribute("aria-hidden", "true");
  await page.keyboard.up("a");
  // Let the avatar coast to a stop and the camera finish easing, then wait for the calm settle pause.
  for (let frame = 0; frame < 4; frame++) await page.clock.fastForward(100);
  let lastCam = await page.evaluate(() => window.cafeCamera.position.toArray() as Vec3);
  for (let frame = 0; frame < 30; frame++) {
    await page.clock.fastForward(100);
    const nextCam = await page.evaluate(() => window.cafeCamera.position.toArray() as Vec3);
    if (nextCam[0] === lastCam[0] && nextCam[1] === lastCam[1] && nextCam[2] === lastCam[2]) break;
    lastCam = nextCam;
  }
  await page.clock.fastForward(180);
  await opacity("1");
  await page.clock.fastForward(7000);
  await opacity("0");
  expect(await haloOpacity(page, "cafe-cat")).toBe(1);
  await page.clock.resume();
  await page.keyboard.press("e");
  await expect(page.getByRole("heading", { name: "Cinnamon the Cafe Cat" })).toBeVisible();
});

test("standing up keeps the seat prompt clickable through and after the camera ease", async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 450 });
  await page.addInitScript(({ key }) => {
    sessionStorage.setItem(key, JSON.stringify({
      roomSlug: "tavern", position: [4.25, 0, 0.85], seatId: "east-left", rotationY: 0,
      name: "Maple", color: "#387779", hatColor: "#97435a", avatarId: "honey-bear",
      heldItem: null, savedAt: Date.now(),
    }));
  }, { key: RELOAD_SNAPSHOT_KEY });
  await page.goto("/?style=2", { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.cafeCamera);

  const stand = page.getByRole("button", { name: "Stand up" });
  const eastRight = page.locator('[data-target="seat:east-right"]');
  await expect(stand).toBeVisible();
  const cameraDistance = (from: Vec3) => page.evaluate(([x, y, z]) => {
    const { x: cx, y: cy, z: cz } = window.cafeCamera.position;
    return Math.hypot(cx - x, cy - y, cz - z);
  }, from);
  let standingPos: Vec3 | null = null;
  for (let round = 0; round < 2; round++) {
    if (standingPos) await expect.poll(() => cameraDistance(standingPos!)).toBeGreaterThan(0.5);
    const seatedPos = await page.evaluate(() => window.cafeCamera.position.toArray() as Vec3);
    await stand.click();
    await expect(eastRight).toHaveCSS("pointer-events", "auto");
    await expect.poll(() => cameraDistance(seatedPos)).toBeGreaterThan(0.5);
    await expect(eastRight).not.toHaveAttribute("data-idle");
    await expect(eastRight).toHaveCSS("pointer-events", "auto");
    await eastRight.click();
    standingPos = await page.evaluate(() => window.cafeCamera.position.toArray() as Vec3);
    await expect(stand).toBeVisible();
  }
});

test("a faded E prompt frees its space for the hovered candle without losing its action", async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 450 });
  await page.clock.install();
  const world = await visit(page, [-7.32, 0, 11.92]);
  const canvas = world.locator("canvas");
  const book = world.getByRole("button", { name: "Sign guestbook" });
  const candle = world.getByRole("button", { name: "Blow out candle" });
  await expect.poll(() => haloOpacity(page, "guestbook"), { timeout: 15_000 }).toBe(1);
  await pauseBeforeWalking(page);
  // Hover the book first to start a fresh countdown, then its adjacent wick.
  await canvas.hover({ position: await project(page, [-5.65, 0.55, 10.55]) });
  await expect(book).toHaveCSS("opacity", "1");
  await canvas.hover({ position: await project(page, [-5.2, 1.14, 10.49]) });
  await expect(candle).toHaveAttribute("aria-keyshortcuts", "Q");
  await expect(book).toHaveAttribute("aria-keyshortcuts", "E");
  await page.clock.fastForward(16); // Let SceneLabels place the newly hovered prompt.
  const promptsOverlap = async () => {
    const primary = await book.boundingBox();
    const hovered = await candle.boundingBox();
    if (!primary || !hovered) return null;
    return primary.x < hovered.x + hovered.width && hovered.x < primary.x + primary.width &&
      primary.y < hovered.y + hovered.height && hovered.y < primary.y + primary.height;
  };
  await expect.poll(promptsOverlap).toBe(false);
  await page.evaluate(pauseNextIdleFade);
  await page.clock.fastForward(7000);
  await expect(book).toHaveAttribute("data-idle");
  await page.clock.fastForward(16);
  await expect(book).toHaveCSS("pointer-events", "auto");
  expect(await promptsOverlap()).toBe(false);
  const finishFade = async () => {
    await book.evaluate(el => new Promise<void>(resolve => {
      if (getComputedStyle(el).pointerEvents === "none") {
        resolve();
        return;
      }
      const done = (event: TransitionEvent) => {
        if (event.propertyName !== "pointer-events") return;
        el.removeEventListener("transitionend", done);
        resolve();
      };
      el.addEventListener("transitionend", done);
      el.getAnimations().forEach(animation => animation.finish());
    }));
    await page.clock.fastForward(16);
  };
  await finishFade();
  await expect(book).toHaveCSS("opacity", "0");
  await expect(candle).toHaveCSS("opacity", "1");
  await expect.poll(promptsOverlap).toBe(true);
  // A quick focus/blur must start a full fade, not reverse a partial reveal.
  expect(await book.evaluate(el => {
    el.focus();
    return getComputedStyle(el).opacity;
  })).toBe("1");
  await page.clock.fastForward(16);
  await expect.poll(promptsOverlap).toBe(false);
  await book.blur();
  await finishFade();
  await expect(book).toHaveCSS("opacity", "0");
  await expect.poll(promptsOverlap).toBe(true);
  expect(await haloOpacity(page, "guestbook")).toBe(1);
  await page.clock.resume();
  await page.keyboard.press("e");
  await expect(page.getByRole("dialog", { name: "Tavern Guestbook" })).toBeVisible();
});

test("the nearest prop owns E and a secondary prop promotes on hover and opens on click", async ({ page }) => {
  const world = await visit(page, [-6.62, 0, 9.15]);
  const record = world.getByRole("button", { name: "Play a record" });
  const book = world.getByRole("button", { name: "Sign guestbook" });
  await expect(record).toHaveAttribute("aria-keyshortcuts", "E");
  await expect(book).toHaveCount(0);
  await expect.poll(() => haloOpacity(page, "record-player")).toBe(1);
  const softer = await haloOpacity(page, "guestbook");
  expect(softer).toBeGreaterThan(0);
  expect(softer).toBeLessThan(1);
  await page.screenshot({ path: "smoke-screenshots/nearby.png" });

  const canvas = world.locator("canvas");
  const position = await project(page, [-5.65, 0.55, 10.55]);
  await canvas.hover({ position });
  await expect(canvas).toHaveCSS("cursor", "pointer");
  await expect(book).toBeInViewport({ ratio: 1 });
  await expect.poll(() => haloOpacity(page, "guestbook")).toBe(1);
  await expect(record).toHaveAttribute("aria-keyshortcuts", "E");
  await expect(record.locator("kbd")).toHaveText("E");
  await expect(book).toHaveAttribute("aria-keyshortcuts", "Q");
  await expect(book.locator("kbd")).toHaveText("Q");
  await expect(book).toHaveCSS("opacity", "1");
  await page.screenshot({ path: "smoke-screenshots/promoted.png" });
  await canvas.click({ position });
  await expect(page.getByRole("dialog", { name: "Tavern Guestbook" })).toBeVisible();
  await expect(world.getByRole("button")).toHaveCount(0);
  await page.getByRole("dialog", { name: "Tavern Guestbook" }).getByRole("button", { name: "Close", exact: true }).click();
  await expect.poll(() => haloOpacity(page, "record-player")).toBe(1);
  await expect(book).toHaveCount(0);
  await page.keyboard.press("q");
  await expect(page.getByRole("dialog", { name: "Tavern Guestbook" })).toBeHidden();
});

test("Q opens only the hovered guestbook and expires after leaving it", async ({ page }) => {
  const world = await visit(page, [-6.62, 0, 9.15], true);
  const canvas = world.locator("canvas");
  const record = world.getByRole("button", { name: "Play a record" });
  const book = world.getByRole("button", { name: "Sign guestbook" });
  const sip = page.getByRole("button", { name: /^Sip Hot Cocoa/ });
  const position = await project(page, [-5.65, 0.55, 10.55]);
  await canvas.hover({ position });
  await expect(book).toHaveAttribute("aria-keyshortcuts", "Q");
  await canvas.hover({ position: await project(page, [-6.62, 1, 9.15]) });
  await expect(book).toHaveCount(0);
  await page.keyboard.press("q");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await canvas.hover({ position });
  await expect(record).toHaveAttribute("aria-keyshortcuts", "E");
  await expect(book).toHaveAttribute("aria-keyshortcuts", "Q");
  await expect(book.locator("kbd")).toBeVisible();
  await expect(sip).toHaveAttribute("aria-keyshortcuts", "C");
  await page.keyboard.press("q");
  await expect(page.getByRole("dialog", { name: "Tavern Guestbook" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(sip).toHaveAccessibleName(/3 sips left/);
});

test("walking moves the guestbook away from and back under a stationary pointer", async ({ page }) => {
  const world = await visit(page, [-7.05, 0, 9.15]);
  const book = world.locator('[data-target="guestbook"]');
  await world.locator("canvas").hover({ position: await project(page, [-5.65, 0.55, 10.55]) });
  await expect(book).toHaveAttribute("aria-keyshortcuts", "Q");
  await page.mouse.wheel(0, 80);
  await page.keyboard.down("w");
  await page.waitForFunction(() => window.cafeScene.getObjectByName("local-player")!.position.z < 7.8);
  await page.keyboard.up("w");
  await expect(book).toHaveCount(0);
  await expect.poll(() => haloOpacity(page, "guestbook")).toBe(0);
  await expect(world.locator("canvas")).not.toHaveCSS("cursor", "pointer");
  await page.keyboard.down("s");
  await page.waitForFunction(() => window.cafeScene.getObjectByName("local-player")!.position.z > 8.3);
  await page.keyboard.up("s");
  // Wait for coasting to finish; step back into the Q hover band if slow frames stopped short or overshot.
  await stepAxisIntoRange(page, "z", 8.8, 9.25, { negative: "w", positive: "s" });
  await stepAxisIntoRange(page, "x", -7.25, -6.98, { negative: "a", positive: "d" });
  for (let i = 0; i < 6; i++) {
    if (await book.count() > 0 && await book.getAttribute("aria-keyshortcuts") === "Q") break;
    const z = await waitAxisSettled(page, "z");
    if (z >= 9.2) break;
    await page.keyboard.down("s");
    await page.evaluate(async (start) => {
      const read = () => window.cafeScene.getObjectByName("local-player")!.position.z;
      for (let frame = 0; frame < 6; frame++) {
        await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
        if (Math.abs(read() - start) > 0.01) break;
      }
    }, z);
    await page.keyboard.up("s");
  }
  await expect(book).toHaveAttribute("aria-keyshortcuts", "Q");
});

async function visitWithCandles(page: Page, position: Vec3) {
  let connection: WebSocketRoute;
  let joined = false;
  await page.routeWebSocket("**/parties/cozy-room-server/**", socket => {
    connection = socket;
    socket.send(JSON.stringify({ type: "welcome", selfId: "me", players: {}, recentChat: [], roomState: {} }));
    socket.onMessage((raw) => {
      if (JSON.parse(String(raw)).type === "join") joined = true;
    });
  });
  const world = await visit(page, position);
  await expect.poll(() => joined, { timeout: 15_000 }).toBe(true);
  const setWick = (out: string[]) => connection.send(JSON.stringify({
    type: "ns_state_updated", namespace: "tavern", key: "candles", value: { holder: "jun", out },
  }));
  return { world, setWick };
}

test("relighting a nearby candle reveals its new action after the hint fades", async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 450 });
  await page.clock.install();
  const { world, setWick } = await visitWithCandles(page, [1.75, 0, 1.22]);
  await pauseBeforeWalking(page);
  const wick = world.locator('[data-target="candle:east"]');
  setWick(["east"]);
  await expect(wick).toHaveAccessibleName("Needs candle lighter");
  await expect(wick).toHaveCSS("opacity", "1", { timeout: 15_000 });
  await page.clock.fastForward(7000);
  await expect(wick).toHaveCSS("opacity", "0", { timeout: 15_000 });
  setWick([]);
  await expect(wick).toHaveAccessibleName("Blow out candle");
  await expect(wick).toHaveCSS("opacity", "1", { timeout: 15_000 });
  await expect(wick).toHaveAttribute("aria-keyshortcuts", "E");
});

test.describe("touch hints", () => {
  test.use({ hasTouch: true, viewport: { width: 800, height: 450 } });

  test("a tapped candle hint cannot claim Q when another guest relights it", async ({ page }) => {
    const { world, setWick } = await visitWithCandles(page, [0, 0, 0.65]);
    const wick = world.locator('[data-target="candle:east"]');
    const burning = () => page.evaluate(() =>
      window.cafeScene.getObjectByName("halo:candle:east")?.parent?.getObjectByName("candle-flame")?.visible
    );
    // A camera sample only means submission. Read one pixel to finish the initial WebGL work.
    await world.locator("canvas").evaluate((canvas: HTMLCanvasElement) => {
      const gl = canvas.getContext("webgl2");
      if (!gl) throw new Error("Missing world WebGL context");
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    });
    expect(await burning()).toBe(true);
    setWick(["east"]);
    await expect.poll(burning).toBe(false);
    const position = await project(page, [2.69, 1.42, 2.535]);
    await world.locator("canvas").tap({ position });
    await expect(wick).toHaveAccessibleName("Needs candle lighter");
    setWick([]);
    await expect.poll(burning).toBe(true);
    expect(await wick.count()).toBe(0);
  });
});

test("the empty table spot keeps its halo through a sip and a walk out of reach", async ({ page }) => {
  const world = await visit(page, [3, 0, 4.7], true);
  const spot = world.locator('[data-target="setting:east-front"]');
  await expect(spot).toHaveAttribute("aria-keyshortcuts", "E");
  await expect.poll(() => haloOpacity(page, "setting:east-front")).toBe(1);
  const haloId = () => page.evaluate(() => window.cafeScene.getObjectByName("halo:setting:east-front")?.uuid);
  const initial = await haloId();
  await expect(page.getByRole("button", { name: /^Sip Hot Cocoa/ })).toBeEnabled({ timeout: 15_000 });
  await page.keyboard.press("c");
  await expect(page.getByRole("button", { name: /Sip Hot Cocoa, 2 sips left/ })).toBeEnabled({ timeout: 15_000 });
  await expect(spot).toHaveAttribute("aria-keyshortcuts", "E");
  expect(await haloId()).toBe(initial);
  await page.keyboard.down("s");
  await expect(spot).toHaveCount(0);
  await page.keyboard.up("s");
  await expect.poll(() => haloOpacity(page, "setting:east-front")).toBe(0);
  expect(await haloId()).toBe(initial);
});

test("Enter toggles chat focus even from focused buttons and world prompts, while Space activates them and overlays keep Enter", async ({ page }) => {
  const world = await visit(page, [-6.9, 0, 6.97]);
  const pet = world.getByRole("button", { name: "Pet Cinnamon" });
  await expect(pet).toHaveAttribute("aria-keyshortcuts", "E");
  await expect.poll(() => haloOpacity(page, "cafe-cat")).toBe(1);
  await expect(page.getByRole("button", { name: /Pet Cinnamon/ })).toHaveCount(1);
  await page.screenshot({ path: "smoke-screenshots/cinnamon.png" });
  const chat = page.getByRole("textbox", { name: "Spatial chat" });
  await expect(chat).toHaveAttribute("placeholder", "Press Enter to chat…");
  await expect(chat).toHaveAttribute("aria-keyshortcuts", "Enter /");
  // Slash focuses chat with the command prefix; clearing and Escape return to walking.
  await page.keyboard.press("/");
  await expect(chat).toBeFocused();
  await expect(chat).toHaveValue("/");
  await chat.fill("");
  await page.keyboard.press("Escape");
  await expect(chat).not.toBeFocused();
  // IME composition does not trigger the shortcut.
  await page.dispatchEvent("body", "keydown", { key: "Enter", isComposing: true });
  await expect(chat).not.toBeFocused();
  // Enter while walking focuses chat; held Enter repeat does not immediately blur; second Enter blurs back to movement.
  await page.keyboard.press("Enter");
  await expect(chat).toBeFocused();
  await expect(chat).toHaveValue("");
  await chat.dispatchEvent("keydown", { key: "Enter", repeat: true });
  await expect(chat).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(chat).not.toBeFocused();
  // Enter sends a non-empty message and blurs back to movement.
  await page.keyboard.press("Enter");
  await expect(chat).toBeFocused();
  await page.keyboard.type("coffee");
  await page.keyboard.press("Enter");
  await expect(chat).toHaveValue("");
  await expect(chat).not.toBeFocused();
  await expect(page.getByRole("log", { name: "Nearby spatial chat" })).toContainText("coffee");
  // Movement works immediately after Enter blurs chat.
  const zBefore = await page.evaluate(() => window.cafeScene.getObjectByName("local-player")!.position.z);
  await page.keyboard.down("s");
  await page.waitForFunction((z) => window.cafeScene.getObjectByName("local-player")!.position.z > z + 0.15, zBefore);
  await page.keyboard.up("s");
  await stepAxisIntoRange(page, "z", 6.8, 7.35, { negative: "w", positive: "s" });
  // Escape still blurs chat without sending.
  await page.keyboard.press("Enter");
  await expect(chat).toBeFocused();
  await page.keyboard.type("draft");
  await page.keyboard.press("Escape");
  await expect(chat).not.toBeFocused();
  await expect(chat).toHaveValue("draft");
  // Enter on a focused in-world prompt button focuses chat instead of activating the object.
  await pet.focus();
  await page.keyboard.press("Enter");
  await expect(chat).toBeFocused();
  await expect(page.getByRole("heading", { name: "Cinnamon the Cafe Cat" })).toBeHidden();
  await page.keyboard.press("Escape");
  // Enter on a focused HUD button focuses chat; Space activates the button instead.
  const menu = page.getByRole("button", { name: "Menu", exact: true });
  await menu.focus();
  await page.keyboard.press("Enter");
  await expect(chat).toBeFocused();
  await expect(menu).toHaveAttribute("aria-expanded", "false");
  await page.keyboard.press("Escape");
  await menu.focus();
  await page.keyboard.press("Space");
  await expect(menu).toHaveAttribute("aria-expanded", "true");
  await expect(chat).not.toBeFocused();
  await page.keyboard.press("Escape");
  // Open interactable overlay keeps Enter from focusing chat.
  await world.locator("canvas").hover({ position: await project(page, [-8.3, 0.38, 7.05]) });
  await pet.click();
  await expect(page.getByRole("heading", { name: "Cinnamon the Cafe Cat" })).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(chat).not.toBeFocused();
});

test("click a distant stool, sip cocoa and stand with Space while E belongs to the counter", async ({ page }) => {
  const world = await visit(page, [0, 0, 0.65], true);
  // The east chair's wooden top rail is above its cushion.
  const backrest = await project(page, [4.33, 1.416, 1.65]);
  await world.locator("canvas").hover({ position: backrest });
  await expect(world.getByRole("button", { name: "Sit" })).toHaveAttribute("data-target", "seat:east-right");
  await expect(world.getByRole("button", { name: "Sit" })).toHaveAttribute("aria-keyshortcuts", "Q");
  // Select the brass footrest below the seat, in front of the bar.
  const stool = await project(page, [1.97, 0.27, -2.045]);
  await world.locator("canvas").click({ position: stool });
  const stand = page.getByRole("button", { name: /Stand up/ });
  const sip = page.getByRole("button", { name: /^Sip Hot Cocoa/ });
  await expect(stand).toBeVisible({ timeout: 20_000 });
  await expect(sip).toBeVisible();
  await page.waitForFunction(() => window.cafeCamera.rotation.y < -1.12);
  await expect(stand).toHaveAttribute("aria-keyshortcuts", "Space");
  await expect(stand.locator("kbd")).toHaveText("Space");
  await expect(world.getByRole("button", { name: "Set down Hot Cocoa" })).toHaveAttribute("aria-keyshortcuts", "E");
  await page.screenshot({ path: "smoke-screenshots/seated-cocoa.png" });
  await sip.press("Space");
  await expect(sip).toHaveAccessibleName(/2 sips left/);
  await expect(stand).toBeVisible();

  const menu = page.getByRole("button", { name: "Menu", exact: true });
  const chat = page.getByRole("textbox", { name: "Spatial chat" });
  await menu.click();
  await menu.blur();
  await page.keyboard.press("/");
  await expect(menu).toHaveAttribute("aria-expanded", "true");
  await expect(chat).not.toBeFocused();
  await page.keyboard.press("Space");
  await expect(stand).toBeVisible();
  await page.keyboard.press("Escape");
  await chat.press("Space");
  await expect(chat).toHaveValue(" ");
  await expect(stand).toBeVisible();
  await chat.fill("Hello!");
  await chat.press("Enter");
  await page.getByRole("log", { name: "Nearby spatial chat" }).press("Space");
  await expect(stand).toBeVisible();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Space");
  await expect(stand).toBeHidden();
  await expect(sip).toHaveAccessibleName(/2 sips left/);
});

test("E only enters the arcade when its nearby doorway prompt is visible", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 844 });
  const world = await visit(page, [4.36, 0, -0.05]);
  const door = world.locator('button[data-target="portal:to-arcade"]');
  await expect(door).toHaveAttribute("aria-keyshortcuts", "E");
  await expect(door).toBeHidden();
  // Stay offscreen past the fade deadline with the real camera animation clock.
  await page.waitForTimeout(7500);
  await page.keyboard.press("e");
  await expect(page.getByRole("heading", { name: "The Hearth & Mug Tavern" })).toBeVisible();
  await page.setViewportSize({ width: 800, height: 450 });
  await expect(door).toBeInViewport();
  await expect(door).toHaveCSS("visibility", "visible");
  await expect(door).toHaveCSS("opacity", "1", { timeout: 15_000 });
  await page.keyboard.press("e");
  await expect(page.getByRole("heading", { name: "Backroom Arcade" })).toBeVisible({ timeout: 15_000 });
});

for (const width of [1280, 390, 320]) {
  test.describe(width + "px", () => {
    const touch = width < 640;
    test.use({ hasTouch: touch, viewport: { width, height: touch ? 844 : 720 } });
    async function activate(page: Page, point: Vec3) {
      const position = await project(page, point);
      const canvas = page.getByTestId("world-canvas").locator("canvas");
      if (touch) await canvas.tap({ position });
      else await canvas.click({ position });
    }

    test("directly select a secondary bar stool, then use the counter", async ({ page }) => {
      await page.clock.install();
      const world = await visit(page, [2.6, 0, -1.4]);
      const sit = world.getByRole("button", { name: "Sit" });
      await expect(sit).toHaveAttribute("data-target", "seat:bar-counter.stool-0");
      await expect(sit).toBeInViewport({ ratio: 1 });
      await activate(page, [3.332, 0.8, -2.35]);
      await expect(page.getByRole("button", { name: /Stand up/ })).toBeVisible();
      // Settle the seated camera within the prompt's seven seconds even on slow WebGL.
      await pauseBeforeWalking(page);
      for (let frame = 0; frame < 12; frame++) await page.clock.fastForward(100);
      expect(await page.evaluate(() => window.cafeScene.getObjectByName("local-player")!.position.x)).toBeGreaterThan(3.31);
      expect(await page.evaluate(() => window.cafeCamera.rotation.y)).toBeLessThan(-1.12);
      const order = world.getByRole("button", { name: "Order" });
      await expect(order).toBeInViewport({ ratio: 1 });
      await expect(order).toHaveCSS("opacity", "1");
      if (touch) await order.tap();
      else await order.click();
      await page.clock.resume();
      await expect(page.getByRole("dialog", { name: "Winter menu" })).toBeVisible();
    });

    test("directly select Cinnamon and enter a room through the door", async ({ page }) => {
      const world = await visit(page, [-7.12, 0, 7.3]);
      await expect(world.getByRole("button", { name: "Pet Cinnamon" })).toBeInViewport({ ratio: 1 });
      if (touch) await page.screenshot({ path: `smoke-screenshots/cinnamon-${width}.png` });
      await activate(page, [-8.3, 0.38, 7.05]);
      await expect(page.getByRole("heading", { name: "Cinnamon the Cafe Cat" })).toBeVisible();
      await visit(page, [6.68, 0, -1.6]);
      await expect(world.getByRole("button", { name: "Enter Backroom Arcade" })).toBeInViewport({ ratio: 1 });
      await activate(page, [7.44, 1.18, -1.75]);
      await expect(page.getByRole("heading", { name: "Backroom Arcade" })).toBeVisible({ timeout: 15_000 });
    });
  });
}

test("returning to a tab refreshes disabled modules and closes an active overlay", async ({ page }) => {
  await page.addInitScript(key => {
    sessionStorage.setItem(key, JSON.stringify({
      roomSlug: "tavern", position: [-7.12, 0, 7.3], rotationY: 0, name: "Maple",
      color: "#387779", hatColor: "#97435a", avatarId: "honey-bear", savedAt: Date.now(),
    }));
  }, RELOAD_SNAPSHOT_KEY);
  let disabled: string[] = [];
  await page.route("**/api/kill-switch", route => route.fulfill({ json: { disabled } }));
  async function refresh(slugs: string[]) {
    disabled = slugs;
    const response = page.waitForResponse("**/api/kill-switch");
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    expect(await (await response).json()).toEqual({ disabled });
  }
  await page.goto("/?open=cafe-cat", { waitUntil: "domcontentloaded" });
  await expect(page.locator('[data-overlay="cafe-cat"]')).toBeVisible();
  const catMounted = () => page.evaluate(() => !!window.cafeScene?.getObjectByName("interactable:cafe-cat"));
  await expect.poll(catMounted, { timeout: 15_000 }).toBe(true);
  await refresh(["cafe-cat"]);
  await expect(page.locator('[data-overlay="cafe-cat"]')).toHaveCount(0, { timeout: 15_000 });
  await expect.poll(catMounted, { timeout: 15_000 }).toBe(false);
  // Walk into the empty cushion space (-9.15 < x < -7.45) and let inertia settle
  // inside the footprint before re-enabling the cat.
  await page.keyboard.down("a");
  await page.waitForFunction(() => window.cafeScene.getObjectByName("local-player")!.position.x < -7.8, undefined, { timeout: 15_000 });
  await page.keyboard.up("a");
  const settledX = await stepAxisIntoRange(page, "x", -8.9, -7.8, { negative: "a", positive: "d" });
  expect(settledX).toBeLessThan(-7.8);
  expect(settledX).toBeGreaterThan(-9.05);
  await refresh([]);
  await expect.poll(catMounted, { timeout: 15_000 }).toBe(true);
  await page.waitForFunction(() => window.cafeScene.getObjectByName("local-player")!.position.x > -0.1, undefined, { timeout: 15_000 });
});

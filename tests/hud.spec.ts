import { expect, test, type Page } from "@playwright/test";
import { unstable_dev } from "wrangler";
import { scheduledStyle } from "../src/sdk/style";
import { sampleFeed } from "../src/sdk/worldFeed";
import { RELOAD_SNAPSHOT_KEY } from "../src/core/features/presence/reloadSnapshot";
import { connectToParty, observeWorld, openRooms } from "./world";

test.beforeEach(async ({ context }) => {
  await context.route("**/api/github/feed", route => route.fulfill({ json: sampleFeed }));
});

test("Chicago opening and closing hours follow standard and daylight time", () => {
  for (const [day, openingHour] of [["2026-01-15", 13], ["2026-07-15", 12]] as const) {
    const opening = Date.parse(`${day}T${openingHour}:00:00Z`);
    const closing = opening + 10 * 60 * 60 * 1000;
    expect(scheduledStyle(new Date(opening - 1))).toBe(2);
    expect(scheduledStyle(new Date(opening))).toBe(1);
    expect(scheduledStyle(new Date(closing - 1))).toBe(1);
    expect(scheduledStyle(new Date(closing))).toBe(2);
  }
});

test("automatic style changes at 5pm CT while URL overrides stay fixed", async ({ page }) => {
  await page.clock.install({ time: new Date("2026-07-15T21:59:00Z") });
  const world = page.getByRole("main");
  await page.goto("/");
  await expect(world).toHaveAttribute("data-cafe-style", "morning");
  await page.clock.fastForward(60_000);
  await expect(world).toHaveAttribute("data-cafe-style", "holiday");
  await page.clock.resume();
  for (const [index, style] of ["evening", "morning", "holiday"].entries()) {
    await page.goto("/?style=" + index);
    await expect(world).toHaveAttribute("data-cafe-style", style);
  }
});

test("Enter opens chat after clicking the room button, directly or after Escape", async ({ page }) => {
  await page.goto("/");
  const menu = page.getByRole("button", { name: "Menu", exact: true });
  const chat = page.getByRole("textbox", { name: "Spatial chat" });
  await chat.fill("unsent draft");

  for (const escape of [false, true]) {
    await menu.click();
    await expect(menu).toHaveAttribute("aria-expanded", "true");
    if (escape) {
      await page.keyboard.press("Escape");
      await expect(menu).toHaveAttribute("aria-expanded", "false");
    }
    await page.keyboard.press("Enter");
    await expect(chat).toBeFocused();
    await expect(chat).toHaveValue("unsent draft");
    await expect(menu).toHaveAttribute("aria-expanded", "false");
  }
});

test("Enter always focuses chat from Menu controls, while Space activates focused Menu controls", async ({ page }) => {
  await page.goto("/");
  const menu = page.getByRole("button", { name: "Menu", exact: true });
  const panel = page.getByRole("region", { name: "Cafe menu" });
  const chat = page.getByRole("textbox", { name: "Spatial chat" });
  await chat.fill("unsent draft");

  for (const dismiss of [menu, panel.getByRole("button", { name: "Close", exact: true })]) {
    await menu.click();
    await expect(panel).toBeVisible();
    await dismiss.click();
    await expect(panel).toBeHidden();
    await page.keyboard.press("Enter");
    await expect(chat).toBeFocused();
    await expect(chat).toHaveValue("unsent draft");
    await expect(menu).toHaveAttribute("aria-expanded", "false");
  }

  await menu.focus();
  await page.keyboard.press("Tab");
  await expect(menu).not.toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(menu).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(chat).toBeFocused();
  await expect(chat).toHaveValue("unsent draft");
  await expect(panel).toBeHidden();

  await menu.focus();
  await page.keyboard.press("Space");
  await expect(panel).toBeVisible();
  await expect(chat).not.toBeFocused();
  await page.keyboard.press("/");
  await expect(panel).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(chat).toBeFocused();
  await expect(panel).toBeHidden();

  await menu.focus();
  await page.keyboard.press("Space");
  await expect(panel).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toBeFocused();
  await menu.dispatchEvent("keydown", { key: "/", code: "Digit7", shiftKey: true, bubbles: true });
  await expect(chat).toBeFocused();
  await expect(chat).toHaveValue("unsent draft");
});

test("Cafe menu leads with slash commands and never replaces an unsent draft", async ({ page }) => {
  await page.routeWebSocket("**/parties/cozy-room-server/**", socket => {
    const jun = {
      id: "jun", name: "Jun", color: "#123456", hatColor: "#654321",
      position: [1, 0, -1], rotationY: 0, role: null, heldItem: null, joinedAt: 1,
    };
    socket.send(JSON.stringify({ type: "welcome", selfId: "me", players: { jun }, recentChat: [], roomState: {} }));
  });
  await page.goto("/?style=1");
  const menu = page.getByRole("button", { name: "Menu", exact: true });
  const panel = page.getByRole("region", { name: "Cafe menu" });
  const commands = panel.getByRole("region", { name: "Slash commands" });
  const chat = page.getByRole("textbox", { name: "Spatial chat" });
  // Keyboard activation doesn't trigger the guest card's outside-pointer dismissal.
  await page.getByRole("button", { name: "Jun", exact: true }).press("Space");
  await expect(page.getByTestId("guest-card")).toBeVisible();
  await menu.press("Space");
  await expect(panel.getByRole("heading").nth(1)).toHaveText("Slash commands");
  await expect(commands.locator("code")).toHaveText(["/", "/change <idea>", "/factory", "/weather", "/help <question>"]);
  await expect(commands.getByText("Help shape the café")).toBeVisible();
  await expect(panel.getByText("WASD / arrows")).toBeHidden();
  await expect(panel.getByRole("navigation").getByRole("button")).toHaveText(["Map"]);
  await commands.getByRole("button", { name: "Show slash commands" }).press("Space");
  await expect(panel).toBeHidden();
  await expect(page.getByTestId("guest-card")).toBeHidden();
  await expect(chat).toBeFocused();
  await expect(chat).toHaveValue("/");
  await expect(page.getByRole("listbox", { name: "Chat commands" })).toBeVisible();

  await chat.fill("Save me a seat");
  await menu.click();
  await commands.getByRole("button", { name: "Return to chat draft" }).click();
  await expect(panel).toBeHidden();
  await expect(chat).toBeFocused();
  await expect(chat).toHaveValue("Save me a seat");
});

test("Cafe menu keeps an open Idea Drop draft out of the shortcut flow", async ({ page }) => {
  await page.routeWebSocket("**/parties/cozy-room-server/**", () => {});
  await page.goto("/?room=basement&open=idea-intake");
  const idea = page.getByLabel("Your idea");
  await idea.fill("Add a reading nook");
  const menu = page.getByRole("button", { name: "Menu", exact: true });
  await menu.click();
  const commands = page.getByRole("region", { name: "Slash commands" });
  await expect(commands).toContainText("wait for confirmation");
  await expect(commands.getByRole("button")).toHaveCount(0);
  await menu.click();
  await expect(idea).toHaveValue("Add a reading nook");
});

test("Cafe menu and slash picker only offer available commands", async ({ page }) => {
  test.setTimeout(90_000);
  await page.routeWebSocket("**/parties/cozy-room-server/**", () => {});
  const disabled = ["idea-intake"];
  await page.route("**/api/kill-switch", route => route.fulfill({ json: { disabled } }));
  await page.goto("/?open=bar-counter");
  await expect(page.getByRole("dialog", { name: "Winter menu" })).toBeVisible();
  const menu = page.getByRole("button", { name: "Menu", exact: true });
  const panel = page.getByRole("region", { name: "Cafe menu" });
  await menu.click();
  await expect(panel.locator("code")).toHaveText(["/", "/factory", "/weather", "/help <question>"]);
  await panel.getByRole("button", { name: "Show slash commands" }).click();
  const options = page.getByRole("listbox", { name: "Chat commands" }).getByRole("option");
  await expect(options).toContainText(["/factory", "/weather", "/help"]);
  await options.filter({ hasText: "/weather" }).click();
  await expect(page.getByRole("dialog", { name: "Winter menu" })).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: /weather|location/i })).toBeVisible();

  disabled.push("world-feed");
  await page.reload();
  await menu.click();
  await expect(panel).toBeVisible();
  await expect(panel.locator("code")).toHaveText(["/", "/weather", "/help <question>"]);
});

test("Enter opens chat even from Participants, while Space toggles Participants", async ({ page }) => {
  await page.goto("/");
  const guests = page.getByRole("button", { name: /^Participants/ });
  const panel = page.getByRole("region", { name: "Participants" });
  const chat = page.getByRole("textbox", { name: "Spatial chat" });
  await guests.click();
  await expect(panel).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(chat).toBeFocused();
  await expect(panel).toBeHidden();

  await guests.focus();
  await page.keyboard.press("Space");
  await expect(panel).toBeVisible();
  await page.keyboard.press("Space");
  await expect(panel).toBeHidden();
  await expect(guests).toBeFocused();
  await page.keyboard.press("Space");
  await expect(panel).toBeVisible();
  await panel.getByRole("button", { name: "Close", exact: true }).click();
  await expect(guests).not.toBeFocused();
  await page.keyboard.press("Enter");
  await expect(chat).toBeFocused();
  await expect(panel).toBeHidden();

  await page.getByRole("button", { name: /change character/ }).press("Space");
  const displayName = page.getByLabel("Display name");
  await displayName.fill("Maple");
  await page.getByRole("button", { name: "Save", exact: true }).press("Enter");
  await expect(page.getByRole("button", { name: "Rename Maple or change character" })).toBeVisible();
});

test("menu, profile and chime preferences survive a fresh visit", async ({ page }) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const readProfile = () => page.evaluate(() => JSON.parse(localStorage.getItem("cozy-cafe:guest-profile:v1")!));
  const menu = page.getByRole("button", { name: "Menu", exact: true });
  const panel = page.getByRole("region", { name: "Cafe menu" });
  const chimes = page.getByRole("switch", { name: "Notification chimes" });
  await page.goto("/?style=1");
  await expect(menu).toBeVisible();
  await expect(panel).toBeHidden();
  await expect.poll(readProfile, { timeout: 15_000 }).toMatchObject({
    visitorId: expect.stringMatching(/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/),
    color: expect.stringMatching(/^#[a-f0-9]{6}$/i),
    hatColor: expect.stringMatching(/^#[a-f0-9]{6}$/i),
    soundMuted: false,
  });
  const initial = await readProfile();
  await page.getByRole("button", { name: /change character/ }).click();
  await page.getByLabel("Display name").fill("Maple");
  await page.getByRole("button", { name: "Snow Fox" }).click();
  await expect(chimes).toBeChecked();
  await chimes.click();
  await expect(chimes).not.toBeChecked();
  await page.getByRole("button", { name: "Save" }).click();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("textbox", { name: "Spatial chat" })).toBeFocused();
  await menu.click();
  await expect(menu).toHaveAttribute("aria-expanded", "true");
  const rooms = panel.getByRole("navigation", { name: "Switch room" });
  await rooms.locator("summary").click();
  await expect(rooms.getByRole("button", { name: "The Hearth & Mug Tavern" })).toHaveAttribute("aria-current", "location");
  await expect(rooms.getByRole("button", { name: "Backroom Arcade" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  await expect(menu).toBeFocused();

  const saved = { ...initial, name: "Maple", avatarId: "snow-fox", soundMuted: true };
  await expect.poll(readProfile).toEqual(saved);
  await page.reload();
  await expect(page.getByRole("button", { name: /Rename Maple/ })).toBeVisible();
  await expect(page.locator('[data-avatar-id="snow-fox"]')).toHaveText("Maple", { timeout: 20_000 });
  await page.getByRole("button", { name: /change character/ }).click();
  await expect(chimes).not.toBeChecked();
  expect(await readProfile()).toEqual(saved);
  await chimes.click();
  await expect.poll(readProfile).toEqual({ ...saved, soundMuted: false });
  await menu.click();
  await page.screenshot({ path: "smoke-screenshots/menu-desktop.png" });
  // The open Controls list must leave chat clickable on short screens.
  await panel.locator("summary").filter({ hasText: "Help & controls" }).click();
  await page.setViewportSize({ width: 1280, height: 640 });
  await page.getByLabel("Spatial chat").click();
  await expect(panel).toBeHidden();
  expect(errors).toEqual([]);
});

test("changing rooms and editing one preference preserve another tab's changes", async ({ page }) => {
  test.setTimeout(150_000);
  const worker = await unstable_dev("party/room.ts", {
    port: 0, persist: false, logLevel: "error",
    experimental: { disableExperimentalWarning: true, disableDevRegistry: true },
  });
  try {
    await checkSharedProfile(page, worker.port);
  } finally {
    await worker.stop();
  }
});

// Headless Chromium keeps every Playwright tab "visible", so two open tabs
// run competing SwiftShader WebGL loops on the same renderer/GPU process.
// Pause background-tab rAF while the second tab is active, matching a real browser.
async function controlFrames(page: Page) {
  await page.addInitScript(() => {
    const nativeRaf = window.requestAnimationFrame.bind(window);
    const nativeCancel = window.cancelAnimationFrame.bind(window);
    let paused = false;
    let nextId = 1;
    const queued = new Map<number, FrameRequestCallback>();
    const active = new Map<number, { nativeId: number; cb: FrameRequestCallback }>();
    const schedule = (id: number, cb: FrameRequestCallback) => {
      const nativeId = nativeRaf((ts) => {
        active.delete(id);
        cb(ts);
      });
      active.set(id, { nativeId, cb });
    };
    window.requestAnimationFrame = (cb) => {
      const id = nextId++;
      if (paused) queued.set(id, cb);
      else schedule(id, cb);
      return id;
    };
    window.cancelAnimationFrame = (id) => {
      queued.delete(id);
      const entry = active.get(id);
      if (entry) {
        active.delete(id);
        nativeCancel(entry.nativeId);
      }
    };
    Object.assign(window, {
      cafePauseFrames(value: boolean) {
        if (paused === value) return;
        paused = value;
        if (paused) {
          for (const [id, entry] of active) {
            nativeCancel(entry.nativeId);
            queued.set(id, entry.cb);
          }
          active.clear();
        } else {
          const pending = [...queued.entries()];
          queued.clear();
          for (const [id, cb] of pending) schedule(id, cb);
        }
      },
    });
  });
  return (paused: boolean) =>
    page.evaluate((value) => {
      (window as Window & { cafePauseFrames?: (v: boolean) => void }).cafePauseFrames?.(value);
    }, paused);
}

async function checkSharedProfile(page: Page, port: number) {
  const setFramesPaused = await controlFrames(page);
  await connectToParty(page, port);
  await observeWorld(page);
  // Limit software WebGL work while both tabs render.
  const viewport = { width: 768, height: 540 };
  await page.setViewportSize(viewport);
  const key = "cozy-cafe:guest-profile:v1";
  const readProfile = () => page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), key);
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect.poll(readProfile).toMatchObject({ soundMuted: false });
  const original = await readProfile();
  // Let the tavern paint before starting the second WebGL context.
  await expect(page.getByRole("heading", { name: "The Hearth & Mug Tavern" })).toBeVisible({ timeout: 30_000 });
  await page.waitForFunction(() => !!window.cafeCamera);
  await setFramesPaused(true);
  let saved: Record<string, unknown>;
  const other = await page.context().newPage();
  try {
    await connectToParty(other, port);
    await other.setViewportSize(viewport);
    // Profile edits are shared across rooms. Use the smaller Arcade scene
    // in the second tab so the two renderers don't stall the profile form.
    await other.goto("/?room=arcade", { waitUntil: "domcontentloaded" });
    await expect(other.getByRole("heading", { name: "Backroom Arcade" })).toBeVisible({ timeout: 30_000 });
    const otherPicker = other.getByRole("button", { name: /change character/ });
    await expect(otherPicker).toBeVisible({ timeout: 15_000 });
    await otherPicker.click();
    const nameInput = other.getByLabel("Display name");
    await expect(nameInput).toBeVisible({ timeout: 15_000 });
    await nameInput.fill("Juniper");
    await other.getByRole("button", { name: "Save" }).click();
    await expect.poll(readProfile).toMatchObject({ name: "Juniper" });
    saved = await readProfile();
  } finally {
    await other.close();
    await setFramesPaused(false);
  }

  await openRooms(page);
  await page.getByRole("button", { name: "Backroom Arcade" }).click();
  await expect(page.getByRole("heading", { name: "Backroom Arcade" })).toBeVisible({ timeout: 15_000 });
  expect(await readProfile()).toEqual(saved);
  await page.getByRole("button", { name: /change character/ }).click();
  await page.getByRole("switch", { name: "Notification chimes" }).click();
  await expect.poll(readProfile).toEqual({ ...saved, soundMuted: true });

  await page.evaluate((original) => {
    sessionStorage.setItem("cozy-cafe:reload-snapshot:v1", JSON.stringify({
      ...original, roomSlug: "tavern", position: [0, 0, 0], rotationY: 0, savedAt: Date.now(),
    }));
  }, original);
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByRole("button", { name: "Rename " + original.name })).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: /change character/ }).click();
  await expect(page.getByRole("switch", { name: "Notification chimes" })).not.toBeChecked();
  expect(await readProfile()).toEqual({ ...saved, soundMuted: true });
}

test("phone HUD and menu fit both narrow widths and walking away hides nearby labels", async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/?style=1");
  await expect(page.locator("[data-avatar-id]")).toBeVisible({ timeout: 20_000 });
  const menu = page.getByRole("button", { name: "Menu", exact: true });
  const panel = page.getByRole("region", { name: "Cafe menu" });
  const profile = page.getByRole("button", { name: /change character/ });
  const chat = page.getByRole("textbox", { name: "Spatial chat" });
  const world = page.getByTestId("world-canvas");
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(menu).toBeInViewport({ ratio: 1 });
    await expect(profile).toBeInViewport({ ratio: 1 });
    await expect(chat).toBeInViewport({ ratio: 1 });
    await expect(world.getByRole("button")).toHaveCount(0);
    await page.screenshot({ path: `smoke-screenshots/phone-${width}.png` });
    await menu.click();
    await expect(panel).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: `smoke-screenshots/menu-${width}.png` });
    await expect(panel.getByRole("button", { name: "Show slash commands" })).toBeInViewport({ ratio: 1 });
    await menu.click();
    await expect(panel).toBeHidden();
  }
  await page.setViewportSize({ width: 390, height: 844 });
  // Restore a precise approach so WebGL frame rate cannot carry the guest
  // past Cinnamon or put the label behind their head before the assertion.
  await page.evaluate(() => {
    sessionStorage.setItem("cozy-cafe:reload-snapshot:v1", JSON.stringify({
      roomSlug: "tavern", position: [-7.02, 0, 7.97], rotationY: 0, name: "Maple",
      color: "#387779", hatColor: "#365f4d", avatarId: "honey-bear", savedAt: Date.now(),
    }));
  });
  await page.reload();
  const cat = world.getByRole("button", { name: "Pet Cinnamon" });
  await expect(cat).toBeVisible({ timeout: 15_000 });
  await expect(cat).toHaveAttribute("aria-keyshortcuts", "E");
  await expect(cat).toBeInViewport({ ratio: 1 });
  await expect(cat).toHaveCSS("opacity", "1", { timeout: 15_000 });
  await page.screenshot({ path: "smoke-screenshots/proximity.png" });
  await page.keyboard.down("d");
  await expect(cat).toBeHidden();
  await expect(world.locator('[data-target="cafe-cat"]')).toHaveCount(0);
  await page.keyboard.up("d");
  await expect(cat).toBeHidden();
});

async function checkMenuPill(page: Page) {
  const menu = page.getByRole("button", { name: "Menu", exact: true });
  const participants = page.getByRole("button", { name: /^Participants/ });
  function surface(el: Element) {
    const { height, backgroundImage, border, boxShadow, color } = getComputedStyle(el);
    return { height, backgroundImage, border, boxShadow, color };
  }
  await expect(menu).toHaveCSS("height", "44px");
  expect(await menu.evaluate(surface)).toEqual(await participants.evaluate(surface));
}

for (const viewport of [{ width: 390, height: 844 }, { width: 320, height: 568 }]) {
  test.describe(`mobile HUD at ${viewport.width}×${viewport.height}`, () => {
    test.use({ hasTouch: true, isMobile: true, viewport });

    test("the menu matches Participants and the stick has room to walk left and down", async ({ page, context }) => {
      await observeWorld(page);
      await page.addInitScript((key) => {
        sessionStorage.setItem(key, JSON.stringify({
          roomSlug: "tavern", position: [0, 0, 0.65], rotationY: 0, name: "Maple",
          color: "#387779", hatColor: "#365f4d", avatarId: "polar-bear", savedAt: Date.now(),
        }));
      }, RELOAD_SNAPSHOT_KEY);
      await page.routeWebSocket("**/parties/cozy-room-server/**", socket => {
        socket.send(JSON.stringify({
          type: "welcome", selfId: "guest", players: {}, recentChat: [],
          roomState: { "record-player": { playback: { currentTrackId: "curated-cafe-jazz", isPlaying: true } } },
        }));
      });
      await page.goto("/?style=2");
      await expect(page.getByRole("group", { name: /Now playing/ })).toBeVisible();
      await page.waitForFunction(() => !!window.cafeCamera);
      await expect(page.locator("[data-avatar-id]")).toBeVisible();
      await checkMenuPill(page);
      await expect(page.getByRole("button", { name: "Menu", exact: true })).toHaveCSS("width", "44px");
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
      const stick = page.getByRole("group", { name: "Drag to walk" });
      const pad = (await stick.boundingBox())!;
      const chat = (await page.locator("form").filter({ has: page.getByLabel("Spatial chat") }).boundingBox())!;
      expect(pad.x).toBeGreaterThanOrEqual(24);
      expect(chat.y - pad.y - pad.height).toBeGreaterThanOrEqual(16);
      await page.screenshot({ path: `smoke-screenshots/mobile-hud-${viewport.width}.png` });

      const session = await context.newCDPSession(page);
      const x = pad.x + pad.width / 2;
      const y = pad.y + pad.height / 2;
      const position = () => page.evaluate(() => window.cafeScene.getObjectByName("local-player")!.position.toArray());
      const [startX, , startZ] = await position();
      await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
      await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x - 40, y }] });
      await expect.poll(async () => (await position())[0]).toBeLessThan(startX - 0.1);
      await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: y + 40 }] });
      await expect.poll(async () => (await position())[2]).toBeGreaterThan(startZ + 0.1);
      await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await expect(stick.locator("span")).toHaveCSS("transform", "none");
    });
  });
}

test.describe("mobile HUD at 844×390", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 844, height: 390 } });

  test("landscape stick clears chat and viewport edges, touch controls show in menu, and overlays hide chat", async ({ page, context }) => {
    test.setTimeout(90_000);
    await observeWorld(page);
    await page.addInitScript((key) => {
      sessionStorage.setItem(key, JSON.stringify({
        roomSlug: "tavern", position: [0, 0, 0.65], rotationY: 0, name: "Maple",
        color: "#387779", hatColor: "#365f4d", avatarId: "polar-bear", savedAt: Date.now(),
      }));
    }, RELOAD_SNAPSHOT_KEY);
    await page.routeWebSocket("**/parties/cozy-room-server/**", socket => {
      socket.send(JSON.stringify({
        type: "welcome", selfId: "guest", players: {}, recentChat: [], roomState: {},
      }));
    });
    await page.goto("/?style=1");
    await page.waitForFunction(() => !!window.cafeCamera);
    await expect(page.locator("[data-avatar-id]")).toBeVisible();
    await checkMenuPill(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);

    const stick = page.getByRole("group", { name: "Drag to walk" });
    const chatForm = page.locator("form").filter({ has: page.getByLabel("Spatial chat") });
    await expect(stick).toBeInViewport({ ratio: 1 });
    await expect(chatForm).toBeInViewport({ ratio: 1 });
    const pad = (await stick.boundingBox())!;
    const chat = (await chatForm.boundingBox())!;
    expect(pad.x).toBeGreaterThanOrEqual(24);
    expect(390 - (pad.y + pad.height)).toBeGreaterThanOrEqual(16);
    expect(chat.x).toBeGreaterThanOrEqual(pad.x + pad.width + 8);
    await page.screenshot({ path: "smoke-screenshots/mobile-hud-844x390.png" });

    const session = await context.newCDPSession(page);
    const x = pad.x + pad.width / 2;
    const y = pad.y + pad.height / 2;
    const position = () => page.evaluate(() => window.cafeScene.getObjectByName("local-player")!.position.toArray());
    const [startX, , startZ] = await position();
    await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x - 40, y }] });
    await expect.poll(async () => (await position())[0]).toBeLessThan(startX - 0.1);
    await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: y + 40 }] });
    await expect.poll(async () => (await position())[2]).toBeGreaterThan(startZ + 0.1);
    await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await expect(stick.locator("span")).toHaveCSS("transform", "none");

    const menu = page.getByRole("button", { name: "Menu", exact: true });
    const panel = page.getByRole("region", { name: "Cafe menu" });
    await menu.click();
    await expect(panel).toBeVisible();
    await panel.locator("summary").filter({ hasText: "Help & controls" }).tap();
    await expect(panel.getByText("WASD / arrows")).toBeHidden();
    await expect(panel.getByText("Drag to walk")).toBeVisible();
    await expect(panel.getByText("Look around with one finger")).toBeVisible();
    await expect(panel.getByText("Zoom in and out", { exact: true })).toBeVisible();
    await expect(panel.getByText("Tap prompts")).toBeVisible();
    await panel.getByText("Tap prompts").scrollIntoViewIfNeeded();
    await page.screenshot({ path: "smoke-screenshots/mobile-touch-controls.png" });
    await panel.getByRole("button", { name: "Show slash commands" }).tap();
    await expect(panel).toBeHidden();
    await expect(page.getByLabel("Spatial chat", { exact: true })).toBeFocused();
    await expect(page.getByRole("listbox", { name: "Chat commands" })).toBeVisible();

    await page.goto("/?open=bar-counter&style=1");
    const barDialog = page.getByRole("dialog", { name: "Winter menu" });
    await expect(barDialog).toBeVisible();
    await expect(chatForm).toBeHidden();
    await menu.tap();
    await expect(panel.getByRole("region", { name: "Slash commands" })).toContainText("Close the other menu");
    await expect(panel.getByRole("button", { name: "Show slash commands" })).toHaveCount(0);
    await expect(panel.getByRole("switch", { name: "First-person view" })).toBeDisabled();
    await menu.tap();
    await expect(stick).toBeHidden();
    const workCounter = barDialog.getByRole("button", { name: "Work the counter" });
    await workCounter.scrollIntoViewIfNeeded();
    await expect(workCounter).toBeInViewport({ ratio: 1 });

    await page.setViewportSize({ width: 390, height: 664 });
    await expect(chatForm).toBeHidden();
    await workCounter.scrollIntoViewIfNeeded();
    await expect(workCounter).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: "smoke-screenshots/mobile-bar-counter.png" });

    await barDialog.getByRole("button", { name: "Close" }).click();
    await expect(barDialog).toBeHidden();
    await expect(chatForm).toBeVisible();
  });
});

test("the house fonts load and the HUD sheets fit desktop and phones", async ({ page }) => {
  test.setTimeout(90_000);
  await page.routeWebSocket("**/parties/cozy-room-server/**", () => {});
  await page.goto("/?style=2");
  const menu = page.getByRole("button", { name: "Menu", exact: true });
  const cafe = page.getByRole("region", { name: "Cafe menu" });
  const picker = page.getByRole("button", { name: /change character/ });
  const character = page.getByRole("region", { name: "Your character" });
  await menu.click();
  await expect(cafe.getByRole("heading", { name: "Cafe menu" })).toHaveCSS("font-family", /Fraunces/);
  await expect(cafe.getByRole("switch")).toHaveCount(2);
  await expect(cafe.getByRole("switch", { name: "First-person view" })).toBeVisible();
  await expect(cafe.getByRole("switch", { name: "Browser Notifications" })).toHaveCSS("font-family", /DM Sans/);
  await expect(cafe).not.toContainText(/World time|Cafe sound|Music volume|Cafe style/i);
  await expect(cafe.getByRole("navigation", { name: "Switch room" })).toContainText("Rooms");
  await cafe.locator("summary").filter({ hasText: "Help & controls" }).click();
  await expect(cafe.locator("code").first()).toHaveCSS("font-family", /IBM Plex Mono/);
  const families = await page.evaluate(async () => {
    await document.fonts.ready;
    return Array.from(document.fonts).filter(face => face.status === "loaded").map(face => face.family);
  });
  expect(families).toEqual(expect.arrayContaining(["Fraunces", "DM Sans", "IBM Plex Mono"]));
  await menu.click();

  const title = menu.getByText("The Hearth & Mug Tavern", { exact: true });
  for (const viewport of [{ width: 1280, height: 720 }, { width: 390, height: 844 }, { width: 320, height: 568 }]) {
    await page.setViewportSize(viewport);
    await checkMenuPill(page);
    await expect(title).toBeInViewport({ ratio: 1 });
    expect(await menu.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
    for (const [trigger, sheet] of [[title, cafe], [picker, character]]) {
      await trigger.click();
      await expect(sheet).toBeInViewport({ ratio: 1 });
      expect(await sheet.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
      await trigger.click();
      await expect(sheet).toBeHidden();
    }
  }
});

test("music volume fits the record player and carries over an existing music-box level", async ({ page }) => {
  test.setTimeout(90_000);
  await page.routeWebSocket("**/parties/cozy-room-server/**", () => {});
  await page.addInitScript(() => {
    localStorage.setItem("cozy-cafe:vinyl:v1", JSON.stringify({ source: "music-box", volume: 0.58 }));
  });
  await page.goto("/?interactable=record-player&style=2");
  const player = page.getByRole("dialog", { name: "Vinyl Record Player" });
  await player.getByRole("button", { name: "Play & Listen" }).click();
  await expect(page.locator("[data-avatar-id]")).toBeVisible({ timeout: 20_000 });
  for (const [width, height] of [[1280, 844], [390, 844], [320, 568]]) {
    await page.setViewportSize({ width, height });
    const slider = player.getByRole("slider", { name: "Music volume" });
    await expect(slider).toHaveValue("58");
    await expect(slider).toHaveAttribute("aria-valuetext", "58%");
    await slider.scrollIntoViewIfNeeded();
    await expect(slider).toBeInViewport({ ratio: 1 });
    await slider.click({ trial: true });
    expect(await player.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
  }
});

test("the vinyl queue fits its sheet and supports crate edits on narrow screens", async ({ page }) => {
  test.setTimeout(90_000);
  await page.routeWebSocket("**/parties/cozy-room-server/**", () => {});
  await page.goto("/?interactable=record-player");
  const player = page.getByRole("dialog", { name: "Vinyl Record Player" });
  await player.getByRole("button", { name: "Remove Winter Study Lo-Fi" }).click();
  const addFromLibrary = player.getByRole("button", { name: "+ Add from library" });
  await addFromLibrary.click();
  const addTrack = player.getByRole("list", { name: "House crate library" }).getByRole("button", { name: "Add" });
  await expect(addTrack).toBeEnabled();

  for (const width of [1280, 640, 390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(addTrack).toBeInViewport({ ratio: 1 });
    expect(await player.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
  }

  await addTrack.click();
  await expect(player.getByRole("button", { name: "Remove Winter Study Lo-Fi" })).toBeAttached();
  expect(await player.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
  await player.getByRole("button", { name: /Cozy Music Box/ }).click();
  const volume = player.getByRole("slider", { name: "Music volume" });
  await expect(volume).toBeVisible();
  const picker = page.getByRole("button", { name: /change character/ });
  await picker.click();
  await expect(picker).toHaveAttribute("aria-expanded", "true");
  await volume.focus();
  await expect(picker).toHaveAttribute("aria-expanded", "false");
  await page.keyboard.press("Escape");
  await expect(player).toBeHidden();
});

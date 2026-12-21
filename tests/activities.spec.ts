import { expect, test, type Page, type WebSocketRoute } from "@playwright/test";
import { unstable_dev } from "wrangler";
import type { PlayerState } from "../party/protocol";
import { initialSettings, leaveOrder, prepareActivity, transfer, traySlots } from "../party/servings";
import { seats, servingSpots } from "../src/content/rooms/tavern/layout";
import { RELOAD_SNAPSHOT_KEY } from "../src/core/reloadSnapshot";
import { connectToParty, observeWorld } from "./world";

test("workspaces conserve portions, respect occupied coasters and reject competing set-downs", () => {
  const seat = seats.find((seat) => seat.id === "east-right")!;
  const player: PlayerState = {
    id: "jun", name: "Jun", position: [seat.x, 0, seat.z], rotationY: seat.rotationY,
    seatId: seat.id, color: "#387779", hatColor: "#b33732", role: null, heldItem: null, joinedAt: 1,
  };
  const settings = initialSettings();
  for (const seatId of [...traySlots, "east-front", "east-back", "window-gap-0", "coffee-left"]) {
    const empty = { ...settings, [seatId]: null };
    expect(prepareActivity(empty, { ...player, seatId }, "laptop")).toBeUndefined();
  }
  expect(prepareActivity(settings, { ...player, seatId: "reading-center" }, "journal")).toBeDefined();
  const dish = settings[seat.id]!;
  dish.portionsLeft = 1;
  settings["east-back"] = settings["east-left"];
  const prepared = prepareActivity(settings, player, "journal")!;
  expect(prepared.settings["east-front"]).toEqual(dish);
  expect(prepared.settings["east-back"]).toEqual(settings["east-back"]);
  expect(prepared.settings[seat.id]).toBeNull();
  const guest = { ...player, id: "pip", heldItem: "Hot Cocoa", seatId: null };
  const action = { type: "set_down", slot: seat.id } as const;
  expect(transfer(action, prepared.settings, guest, undefined, [{ ...player, activity: "journal" }])).toBeUndefined();
  const full = transfer(action, prepared.settings, guest)!.settings;
  expect(prepareActivity(full, player, "laptop")).toBeUndefined();
  expect(prepareActivity(full, player, "book")?.settings).toBe(full);
  expect(prepareActivity(full, player, "phone")?.settings).toBe(full);

  // The reserved workspace is the first empty slot in inventory order.
  const overflow: typeof settings = { [seat.id]: null, ...prepared.settings };
  for (const slot of traySlots) overflow[slot] = dish;
  for (let i = 0; i < 24; i++) overflow["waiting-" + i] = dish;
  const order = { id: "extra", item: "Espresso", source: "bar-counter", phase: "ready" } as const;
  const placed = leaveOrder(overflow, order, [{ ...player, activity: "journal" }]);
  expect(placed[seat.id]).toBeNull();
  expect(Object.values(placed)).toContainEqual({ id: order.id, item: order.item });

  for (const seat of seats) {
    if (!servingSpots[seat.id]) continue;
    const result = prepareActivity({ ...settings, [seat.id]: dish, "east-back": null },
      { ...player, seatId: seat.id, position: [seat.x, 0, seat.z] }, "laptop");
    expect(servingSpots[result!.slide!.to]).toBeDefined();
  }
});

async function visit(page: Page, seated: boolean) {
  await observeWorld(page);
  await page.route("**/api/state/**", (route) => route.fulfill({ json: { value: null } }));
  await page.addInitScript(({ key, seated }) => {
    sessionStorage.setItem(key, JSON.stringify({
      roomSlug: "tavern", position: seated ? [4.25, 0, 0.85] : [0.32, 0, -5.47],
      seatId: seated ? "east-left" : null, rotationY: 0, name: seated ? "Maple" : "Jun",
      color: "#387779", hatColor: "#b33732", avatarId: seated ? "honey-bear" : "snow-fox",
      heldItem: null, savedAt: Date.now(),
    }));
  }, { key: RELOAD_SNAPSHOT_KEY, seated });
  await page.goto("/?style=2", { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.cafeCamera);
}

async function waitForProp(page: Page, activity: string) {
  await page.waitForFunction((activity) => {
    const prop = window.cafeScene?.getObjectByName("activity:" + activity);
    return prop?.visible && prop.scale.x === 1 && (activity === "book" || prop.rotation.x === 0);
  }, activity);
}

async function watchSlide(page: Page, activity: string) {
  return page.evaluateHandle((activity) => {
    const samples: { offset: number; visible: boolean }[] = [];
    const scene = window.cafeScene;
    const render = scene.onAfterRender;
    scene.onAfterRender = function (...args) {
      render.apply(this, args);
      const coaster = scene.getObjectByName("setting:east-front");
      if (!coaster) return;
      const visible = !!scene.getObjectByName("activity:" + activity)?.visible;
      samples.push({ offset: coaster.position.length(), visible });
      if (visible) scene.onAfterRender = render;
    };
    return samples;
  }, activity);
}

function expectSlide(samples: { offset: number; visible: boolean }[]) {
  const start = samples[0].offset;
  expect(start).toBeGreaterThan(0.5);
  expect(samples.some(({ offset, visible }) => !visible && offset > 0 && offset < start)).toBe(true);
  expect(samples.at(-1)).toEqual({ offset: 0, visible: true });
}

test("two guests see the drink slide before the laptop opens, every activity and the stand-up", async ({ page, context }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 900, height: 506 });
  const worker = await unstable_dev("party/room.ts", {
    port: 0, persist: false, logLevel: "error",
    experimental: { disableExperimentalWarning: true, disableDevRegistry: true },
  });
  const errors: string[] = [];
  try {
    const peer = await context.newPage();
    for (const guest of [peer, page]) {
      guest.on("pageerror", (error) => errors.push(error.message));
      await connectToParty(guest, worker.port);
    }
    await peer.setViewportSize({ width: 480, height: 270 });
    await visit(peer, false);
    const lightSwitch = peer.locator('[data-target="light-switch"]');
    await expect(lightSwitch).toHaveAccessibleName("Turn off overhead lights", { timeout: 30_000 });
    await lightSwitch.press("Enter");
    await expect(lightSwitch).toHaveAccessibleName("Turn on overhead lights", { timeout: 30_000 });
    await visit(page, true);
    await expect(page.getByTestId("guest-count")).toHaveText("2 guests");
    await page.waitForFunction(() => !!window.cafeScene.getObjectByName("setting:east-left")?.getObjectByName("saucer"));
    const choices = page.getByRole("group", { name: "Seated activity" });
    await expect(page.getByRole("button", { name: "Open Laptop" })).toBeEnabled();
    const slides = await Promise.all([watchSlide(page, "laptop"), watchSlide(peer, "laptop")]);
    let previous = "";
    for (const activity of ["phone", "laptop", "book", "journal"]) {
      const choice = choices.getByRole("button", { name: new RegExp(activity, "i") });
      await choice.click();
      await expect(choice).toHaveAttribute("aria-pressed", "true");
      await expect.poll(() => page.evaluate(() =>
        JSON.parse(localStorage.getItem("cozy-cafe:guest-profile:v1")!).preferredActivity)).toBe(activity);
      for (const guest of [page, peer]) {
        await waitForProp(guest, activity);
        if (previous) expect(await guest.evaluate((id) => !!window.cafeScene.getObjectByName(id), previous)).toBe(false);
      }
      previous = "activity:" + activity;
      if (activity === "laptop") {
        await page.waitForFunction(() => {
          const lid = window.cafeScene.getObjectByName("laptop-lid");
          return lid && lid.rotation.x > 0.23 && !!lid.getObjectByName("screen");
        });
        for (const slide of slides) expectSlide(await slide.jsonValue());
      }
    }
    await page.getByRole("button", { name: "Stand up" }).click();
    for (const guest of [page, peer]) {
      await guest.waitForFunction(() => !window.cafeScene.getObjectByName("activity:journal"));
    }
    await expect(choices).toBeHidden();
    await expect(page.getByRole("button", { name: "Stand up" })).toBeHidden();
    await page.locator('[data-target="seat:east-right"]').click();
    await page.getByRole("button", { name: "Write in Journal" }).click();
    await waitForProp(page, "journal");
    await page.keyboard.press("r");
    await expect(page.getByRole("button", { name: "Write in Journal" })).toBeEnabled();
    expect(errors).toEqual([]);
  } finally {
    await worker.stop();
  }
});

test("standing before the server replies keeps the new choice", async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 450 });
  // Hold the room response so no prop has appeared when we stand.
  await page.routeWebSocket("**/parties/cozy-room-server/**", () => {});
  await visit(page, true);
  await page.getByRole("button", { name: "Book", exact: true }).click();
  await expect(page.getByRole("button", { name: "Put Away" })).toBeHidden();
  await page.getByRole("button", { name: "Stand up" }).click();
  await page.locator('[data-target="seat:east-right"]').click();
  await expect(page.getByRole("button", { name: "Read Book" })).toBeVisible();
});

test("the latest seated choice across tabs wins even with delayed room replies", async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 450 });
  let room: WebSocketRoute;
  await page.routeWebSocket("**/parties/cozy-room-server/**", socket => { room = socket; });
  await visit(page, true);
  const key = "cozy-cafe:guest-profile:v1";
  const readProfile = () => page.evaluate(key => JSON.parse(localStorage.getItem(key)!), key);
  await page.getByRole("button", { name: "Book", exact: true }).click();
  await expect.poll(readProfile).toMatchObject({ preferredActivity: "book" });

  // Simulate another tab changing the profile before this tab's Book arrives.
  const newer = { ...await readProfile(), name: "Juniper", preferredActivity: "journal" };
  await page.evaluate(({ key, newer }) => localStorage.setItem(key, JSON.stringify(newer)), { key, newer });
  room!.send(JSON.stringify({
    type: "player_updated", player: { id: "local-guest", seatId: "east-left", activity: "book" },
  }));
  await waitForProp(page, "book");
  expect(await readProfile()).toEqual(newer);

  await page.getByRole("button", { name: "Stand up" }).click();
  await page.locator('[data-target="seat:east-right"]').click();
  await page.getByRole("button", { name: "Read Book" }).click();
  await page.getByRole("button", { name: "Stand up" }).click();
  expect(await readProfile()).toEqual({ ...newer, preferredActivity: "book" });
});

test("short landscape phones keep recent chat above the open emote picker", async ({ page }) => {
  await page.setViewportSize({ width: 470, height: 270 });
  await page.routeWebSocket("**/parties/**", (socket) => socket.close());
  await visit(page, true);
  const chat = page.getByLabel("Spatial chat", { exact: true });
  await chat.fill("Welcome!");
  await chat.press("Enter");
  await page.getByRole("button", { name: "Emotes" }).click();
  const picker = page.getByRole("group", { name: "Choose an emote" });
  const log = page.getByRole("log");
  await expect(log).toBeInViewport({ ratio: 1 });
  await expect(picker).toBeInViewport({ ratio: 1 });
  const messages = (await log.boundingBox())!;
  expect(messages.y + messages.height).toBeLessThan((await picker.boundingBox())!.y);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("group", { name: "Seated activity" })).toBeVisible();
});

async function checkHud(page: Page) {
  const switcher = page.getByRole("group", { name: "Seated activity" });
  await expect(switcher.getByRole("button")).toHaveCount(4);
  const controls = [
    ...await switcher.getByRole("button").all(),
    page.getByRole("button", { name: "Stand up" }),
    page.locator('button[aria-keyshortcuts="R"]'),
    page.locator("form").filter({ has: page.getByLabel("Spatial chat") }),
    ...await page.getByRole("group", { name: "Drag to walk" }).all(),
    ...await page.getByRole("group", { name: "Choose an emote" }).all(),
    ...await page.getByRole("region", { name: "Your character" }).all(),
  ];
  const boxes = [];
  for (const control of controls) {
    await expect(control).toBeInViewport({ ratio: 1 });
    const box = (await control.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
    for (const other of boxes) {
      expect(box.x >= other.x + other.width || other.x >= box.x + box.width ||
        box.y >= other.y + other.height || other.y >= box.y + box.height,
      `Overlapping controls ${JSON.stringify({ box, other })}`).toBe(true);
    }
    boxes.push(box);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
}

for (const viewport of [{ width: 1280, height: 720 }, { width: 390, height: 844 }, { width: 320, height: 568 }]) {
  test.describe(`seated HUD at ${viewport.width}×${viewport.height}`, () => {
    const mobile = viewport.width < 640;
    test.use({ viewport, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: mobile ? 2 : 1 });

    test("switch in place, clear the journal space and remember the choice", async ({ page }) => {
      test.setTimeout(120_000);
      await page.routeWebSocket("**/parties/**", (socket) => socket.close());
      await visit(page, true);
      const choices = page.getByRole("group", { name: "Seated activity" });
      await expect(choices).toBeVisible();
      await page.getByRole("button", { name: /change character/ }).click();
      const character = page.getByRole("region", { name: "Your character" });
      await expect(character).toBeVisible();
      await expect(character.getByRole("group", { name: "Seated activity" })).toHaveCount(0);
      await checkHud(page);
      await page.keyboard.press("Escape");

      const book = choices.getByRole("button", { name: "Book" });
      if (mobile) await book.tap();
      else await book.click();
      await waitForProp(page, "book");
      const slide = await watchSlide(page, "journal");
      const journal = choices.getByRole("button", { name: "Journal" });
      if (mobile) await journal.tap();
      else await journal.click();
      await waitForProp(page, "journal");
      expectSlide(await slide.jsonValue());
      await expect(journal).toHaveAttribute("aria-pressed", "true");
      await page.screenshot({ path: `smoke-screenshots/seated-${viewport.width}.png` });
      await page.getByRole("button", { name: "Emotes" }).click();
      await expect(page.getByRole("group", { name: "Choose an emote" })).toBeVisible();
      await checkHud(page);
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: "Put Away" }).click();
      await expect(page.getByRole("button", { name: "Write in Journal" })).toBeEnabled();
      if (!mobile) {
        await page.reload({ waitUntil: "domcontentloaded" });
        await expect(page.getByRole("button", { name: "Write in Journal" })).toBeEnabled();
        await page.keyboard.press("r");
        await waitForProp(page, "journal");
      }
    });
  });
}

test("seated laptop stays open for self and peer after a socket reconnect", async ({ page, context }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 640, height: 360 });
  const worker = await unstable_dev("party/room.ts", {
    port: 0, persist: false, logLevel: "error",
    experimental: { disableExperimentalWarning: true, disableDevRegistry: true },
  });
  const errors: string[] = [];
  try {
    const peer = await context.newPage();
    for (const guest of [peer, page]) guest.on("pageerror", (error) => errors.push(error.message));
    await peer.setViewportSize({ width: 480, height: 270 });

    await page.addInitScript(() => {
      const sockets: WebSocket[] = [];
      Object.assign(window, { __roomSockets: sockets });
      const NativeWebSocket = window.WebSocket;
      window.WebSocket = class extends NativeWebSocket {
        constructor(url: string | URL, protocols?: string | string[]) {
          super(url, protocols);
          if (new URL(url).pathname.includes("/parties/cozy-room-server/")) {
            sockets.push(this);
          }
        }
      };
    });

    await connectToParty(peer, worker.port);
    await connectToParty(page, worker.port);
    await visit(peer, false);
    await visit(page, true);
    await expect(page.getByTestId("guest-count")).toHaveText("2 guests", { timeout: 30_000 });
    await page.waitForFunction(() => !!window.cafeScene.getObjectByName("setting:east-left")?.getObjectByName("saucer"));

    const openLaptop = page.getByRole("button", { name: "Open Laptop" });
    await expect(openLaptop).toBeEnabled();
    await openLaptop.click();

    for (const guest of [page, peer]) {
      await guest.waitForFunction(() => {
        const prop = window.cafeScene.getObjectByName("activity:laptop");
        return prop?.visible && prop.scale.x === 1;
      });
    }

    const beforeReconnect = await page.evaluate(() => {
      const sockets = (window as unknown as { __roomSockets: WebSocket[] }).__roomSockets;
      const active = sockets.at(-1);
      if (!active) throw new Error("Expected an active room WebSocket");
      active.close(4000, "test-reconnect");
      return sockets.length;
    });

    await page.waitForFunction((previousCount) => {
      const sockets = (window as unknown as { __roomSockets: WebSocket[] }).__roomSockets;
      const latest = sockets.at(-1);
      return sockets.length > previousCount && latest?.readyState === WebSocket.OPEN;
    }, beforeReconnect, { timeout: 30_000 });

    await expect(page.getByTestId("guest-count")).toHaveText("2 guests", { timeout: 30_000 });
    await expect(page.getByRole("button", { name: "Put Away" })).toBeVisible({ timeout: 15_000 });

    for (const guest of [page, peer]) {
      await guest.waitForFunction(() => {
        const prop = window.cafeScene.getObjectByName("activity:laptop");
        return prop?.visible && prop.scale.x === 1;
      }, undefined, { timeout: 15_000 });
    }
    expect(errors).toEqual([]);
  } finally {
    await worker.stop();
  }
});

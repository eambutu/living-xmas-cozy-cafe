import { expect, test, type Page, type WebSocketRoute } from "@playwright/test";
import type { ClientMessage, PlayerState } from "../party/protocol";
import { avatars, isAvatarId } from "../src/core/avatars/catalog";
import { RELOAD_SNAPSHOT_KEY } from "../src/core/features/presence/reloadSnapshot";
import { observeWorld, pauseBeforeWalking } from "./world";

// Compact 16:9 desktop viewport cuts SwiftShader CPU pixel work while staying at >=1024px desktop layout.
test.use({ viewport: { width: 1024, height: 576 } });

test.describe("Avatar controls on touch screens", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

  test("wisps grow on the room clock, survive reconnection, hide locally and wash off", async ({ page }) => {
    test.setTimeout(150_000);
    await observeWorld(page);
    await page.clock.install();
    const ages: number[] = [];
    let washes = 0;
    let room!: WebSocketRoute;
    const minute = 60_000;
    const epoch = Date.now();
    await page.routeWebSocket("**/parties/cozy-room-server/**", (socket) => {
      room = socket;
      const now = epoch + (ages.length ? 6 * minute : 0);
      const friend: PlayerState = {
        id: "pip", name: "Pip", position: [2.55, 0, 0], rotationY: 0, avatarId: "snow-fox",
        color: "#3e6955", hatColor: "#97435a", heldItem: null, role: null,
        joinedAt: now - 20 * minute, wispsAt: now - 15 * minute,
      };
      socket.send(JSON.stringify({
        type: "welcome", selfId: "me", players: { pip: friend }, recentChat: [], roomState: {}, serverTime: now,
      }));
      socket.onMessage((raw) => {
        const message = JSON.parse(String(raw)) as ClientMessage;
        const self = { ...friend, id: "me", name: "Maple", joinedAt: now };
        if (message.type === "join") {
          ages.push(message.wispAgeMs!);
          const wispsAt = now + 5 * minute - message.wispAgeMs!;
          socket.send(JSON.stringify({ type: "player_joined", player: { ...self, wispsAt } }));
        }
        if (message.type === "freshen_up") {
          washes++;
        }
      });
    });
    const visible = () => page.evaluate(() => ["local-player", "pip"].map((id) => {
      const group = window.cafeScene?.getObjectByName(id)?.getObjectByName("stinky-wisps");
      if (!group) return null;
      return group.visible ? group.children.filter((child) => child.visible).length : 0;
    }));
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await expect.poll(visible, { timeout: 25_000 }).toEqual([0, 3]);
    await page.clock.fastForward(6 * minute);
    await expect.poll(visible).toEqual([1, 3]);
    await room.close();
    await expect.poll(() => ages[1], { timeout: 15_000 }).toBeGreaterThanOrEqual(6 * minute);
    await expect.poll(visible, { timeout: 15_000 }).toEqual([1, 3]);
    await page.getByRole("button", { name: /change character/ }).tap();
    const toggle = page.getByRole("switch", { name: /Stinky wisps/ });
    await toggle.tap();
    await expect.poll(visible).toEqual([null, null]);
    await expect.poll(() => page.evaluate(() =>
      JSON.parse(localStorage.getItem("cozy-cafe:guest-profile:v1")!).hideWisps)).toBe(true);
    await toggle.tap();
    await expect.poll(visible).toEqual([1, 3]);
    const character = page.getByRole("region", { name: "Your character" });
    await expect(character.getByRole("button", { name: "Freshen up" })).toHaveCount(0);
    await character.getByRole("button", { name: "Close" }).tap();
    const emotes = page.getByRole("button", { name: "Emotes", exact: true });
    const tray = page.getByRole("group", { name: "Choose an emote" });
    const soap = tray.getByRole("button", { name: "Freshen up" });
    await emotes.tap();
    await expect(soap).toBeInViewport({ ratio: 1 });
    expect((await soap.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await soap.tap();
    await expect(tray).toBeHidden();
    await emotes.tap();
    await soap.tap();
    await expect.poll(() => washes).toBe(1);
    await expect.poll(visible).toEqual([1, 3]);
    // Drop the connection before the guest receives their reset echo.
    await room.close();
    await expect.poll(() => ages[2], { timeout: 15_000 }).toBeLessThan(minute);
    await expect.poll(visible, { timeout: 15_000 }).toEqual([0, 3]);
    expect(washes).toBe(1);
  });
});

async function startInAisle(page: Page, x: number, guests?: Record<string, PlayerState>) {
  await page.addInitScript(({ key, x }) => {
    sessionStorage.setItem(key, JSON.stringify({
      name: "Maple", avatarId: "honey-bear", roomSlug: "tavern", position: [x, 0, -4.99],
      rotationY: 0, color: "#387779", hatColor: "#97435a", savedAt: Date.now(),
    }));
  }, { key: RELOAD_SNAPSHOT_KEY, x });
  const moves: Extract<ClientMessage, { type: "move" }>[] = [];
  let room: WebSocketRoute;
  await page.routeWebSocket("**/parties/cozy-room-server/**", (socket) => {
    room = socket;
    if (guests) socket.send(JSON.stringify({ type: "welcome", selfId: "me", players: guests, recentChat: [], roomState: {} }));
    socket.onMessage((raw) => {
      const message = JSON.parse(String(raw)) as ClientMessage;
      if (message.type === "move") moves.push(message);
    });
  });
  return { moves, update: (player: PlayerState) => room.send(JSON.stringify({ type: "player_updated", player })) };
}

test("taking and leaving the counter mark both aisle jumps without extra moves", async ({ page }) => {
  await page.clock.install();
  await observeWorld(page);
  const { moves } = await startInAisle(page, 5.72);
  await page.goto("/?open=bar-counter&style=2", { waitUntil: "domcontentloaded" });
  const work = page.getByRole("button", { name: "Work the counter" });
  await expect(work).toBeVisible();
  await page.waitForFunction(() => !!window.cafeScene?.getObjectByName("local-player"));
  await pauseBeforeWalking(page);
  await work.click();
  await page.clock.fastForward(200);
  const pose = await page.evaluate(() => {
    const actor = window.cafeScene.getObjectByName("local-player")!;
    return {
      x: actor.position.x,
      lift: actor.getObjectByName("left-boot")!.position.y - actor.getObjectByName("right-boot")!.position.y,
      puff: actor.parent!.getObjectByName("heel-puffs")!.children.some(puff => puff.visible),
    };
  });
  expect(pose.x).toBeCloseTo(3.43);
  expect(pose.lift).toBeCloseTo(0);
  expect(pose.puff).toBe(false);
  await page.clock.resume();
  await page.getByRole("button", { name: "0 orders", exact: true }).click();
  await page.getByRole("button", { name: "Step down" }).click();
  await expect.poll(() => moves.length).toBe(2);
  expect(moves[0].position[0]).toBeCloseTo(3.43);
  expect(moves[1].position).toEqual([5.72, 0, -4.99]);
  for (const move of moves) expect(move.walking).toBe(false);
});

test("both boots show blades while a remote guest wears skates, even off ice", async ({ page }) => {
  await page.clock.install();
  await observeWorld(page);
  const guest: PlayerState = {
    id: "skater", name: "Pip", color: "#387779", hatColor: "#97435a", heldItem: null, role: null,
    rotationY: 0, joinedAt: 1, position: [4, 0, -4.99], gait: "skate",
  };
  const { update } = await startInAisle(page, 5.72, { skater: guest });
  await page.goto("/?style=2", { waitUntil: "domcontentloaded" });
  const blades = () => page.evaluate(() =>
    window.cafeScene?.getObjectByName("skater")?.getObjectsByProperty("name", "skate-blade").length);
  await page.waitForFunction(() => !!window.cafeScene?.getObjectByName("skater"));
  await pauseBeforeWalking(page);
  expect(await blades()).toBe(2);
  update({ ...guest, gait: "walk" });
  await expect.poll(async () => {
    await page.clock.fastForward(50);
    return blades();
  }, { timeout: 15_000 }).toBe(0);
});

test("only continuous remote walks animate along a clear path", async ({ page }) => {
  await page.clock.install();
  await observeWorld(page);
  const guests: Record<string, PlayerState> = {};
  const destination: PlayerState["position"] = [3.43, 0, -4.99];
  // The same 2.29 m aisle segment can be walked or jumped by taking the counter.
  for (const id of ["walker", "jump", "combined", "blocked", "legacy", "short"]) {
    guests[id] = {
      id, name: id, color: "#387779", hatColor: "#97435a", heldItem: null, role: null,
      rotationY: 0, joinedAt: 1, walkEpoch: id === "legacy" ? undefined : 0,
      position: id === "blocked" ? [3.94, 0, -1.5] : [id === "short" ? 4.43 : 5.72, 0, -4.99],
    };
  }
  // A longer clear stride must animate even though the shorter diagonal
  // from the free space in front of the counter cannot cross the bar.
  guests.long = { ...guests.walker, id: "long", position: [6.6, 0, -4.99] };
  const { moves, update } = await startInAisle(page, 6.3, guests);
  await page.goto("/?style=2", { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.cafeScene?.getObjectByName("walker"));
  await pauseBeforeWalking(page);
  await page.keyboard.down("a");
  for (const ms of [75, 75, 500]) await page.clock.fastForward(ms);
  await page.keyboard.up("a");
  await expect.poll(() => moves.length).toBe(3);
  expect(moves[1].position[0]).toBeCloseTo(5.72);
  expect(moves[2].position[0]).toBeCloseTo(destination[0]);
  expect(moves[2].walking).toBe(true);
  // Emotes flush the pending pose without interrupting remote walk interpolation.
  await page.keyboard.press("3");
  await expect.poll(() => moves[3]).toMatchObject({ position: moves[2].position, walking: true });
  const sample = () => page.evaluate((ids) => ids.map((id) => {
    const actor = window.cafeScene.getObjectByName(id)!;
    const left = actor.getObjectByName("left-boot")!.position;
    const right = actor.getObjectByName("right-boot")!.position;
    return { id, x: actor.position.x, z: actor.position.z, lift: Math.abs(left.y - right.y) };
  }), Object.keys(guests));
  const start = await sample();
  for (const { id, x, z } of start) {
    expect([x, 0, z]).toEqual(guests[id].position);
    const jump = id === "jump" || id === "short";
    update({
      ...guests[id], position: id === "long" ? [2.95, 0, -4.99] : moves[2].position,
      walking: id === "legacy" ? undefined : !jump,
      walkEpoch: jump || id === "combined" ? 1 : guests[id].walkEpoch,
    });
  }
  // Preserve the first moving frame even if the socket updates arrive separately.
  const first = new Map<string, (typeof start)[number]>();
  await expect.poll(async () => {
    await page.clock.fastForward(40);
    for (const pose of await sample()) {
      if (!first.has(pose.id) && pose.x !== guests[pose.id].position[0]) first.set(pose.id, pose);
    }
    return first.size;
  }).toBe(start.length);
  expect(first.get("walker")!.x).toBeGreaterThan(destination[0]);
  expect(first.get("walker")!.x).toBeLessThan(5.72);
  expect(first.get("walker")!.lift).toBeGreaterThan(0);
  expect(first.get("long")!.x).toBeGreaterThan(2.95);
  expect(first.get("long")!.x).toBeLessThan(6.6);
  await page.clock.fastForward(500);
  await expect.poll(() => moves.at(-1)).toMatchObject({ seatId: null, walking: true });
  for (const [id, pose] of first) {
    if (id === "walker" || id === "long") continue;
    expect(pose.x, id).toBeCloseTo(destination[0]);
    expect(pose.z, id).toBeCloseTo(destination[2]);
    expect(pose.lift, id).toBe(0);
  }
});

test("switch characters live, see another guest switch, and keep the selection on reload", async ({ page }) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });

  const joins: (string | undefined)[] = [];
  const changes: string[] = [];
  const friend: PlayerState = {
    id: "friend",
    name: "Pip",
    position: [2, 0, 0.65],
    rotationY: 0,
    color: "#3e6955",
    hatColor: "#97435a",
    heldItem: "Hot Cocoa",
    role: null,
    joinedAt: 1,
  };
  await page.routeWebSocket("**/parties/cozy-room-server/**", (socket) => {
    socket.send(JSON.stringify({
      type: "welcome", selfId: "me", players: { friend }, recentChat: [], roomState: {},
    }));
    socket.onMessage((raw) => {
      const message = JSON.parse(String(raw)) as ClientMessage;
      if (message.type === "join") joins.push(message.avatarId);
      if (message.type === "update_profile" && message.avatarId) {
        changes.push(message.avatarId);
        socket.send(JSON.stringify({
          type: "player_updated", player: { ...friend, avatarId: message.avatarId },
        }));
      }
    });
  });

  await page.goto("/", { waitUntil: "domcontentloaded" });
  const guest = page.locator("[data-avatar-id]").filter({ hasText: "Guest-" });
  const pip = page.locator("[data-avatar-id]").filter({ hasText: "Pip" });
  await expect(pip).toHaveAttribute("data-avatar-id", "honey-bear", { timeout: 15_000 });
  await expect.poll(() => isAvatarId(joins[0])).toBe(true);
  await expect(guest).toHaveAttribute("data-avatar-id", joins[0]!);
  await page.getByRole("button", { name: /change character/ }).press("Space");
  await expect(page.getByLabel("Display name")).toBeFocused();
  const picker = page.getByRole("group", { name: "Choose your character" });
  await expect(picker.getByRole("button")).toHaveCount(avatars.length);

  for (const { id, name } of avatars) {
    const button = picker.getByRole("button", { name, exact: true });
    await button.click();
    await expect(button).toHaveAttribute("aria-pressed", "true");
    await expect(guest).toHaveAttribute("data-avatar-id", id);
    await expect(pip).toHaveAttribute("data-avatar-id", id);
  }
  expect(changes).toEqual(avatars.map(({ id }) => id));
  await expect(pip).toContainText("Hot Cocoa");
  await page.keyboard.press("Escape");
  await expect(picker).toBeHidden();
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(guest).toHaveAttribute("data-avatar-id", "polar-bear", { timeout: 15_000 });
  await expect.poll(() => joins[1]).toBe("polar-bear");
  expect(errors).toEqual([]);
});

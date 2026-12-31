import { expect, test, type Page } from "@playwright/test";
import {
  SNOWBALL_MELT_MS,
  snowballMeltsAt,
  type ClientMessage,
  type PlayerState,
  type ServerMessage,
} from "../party/protocol";
import { RELOAD_SNAPSHOT_KEY } from "../src/core/features/presence/reloadSnapshot";
import { hoverPoint, observeWorld, project } from "./world";

test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

// Pin Date.now() without installing Playwright's fake clock, whose unthrottled
// 16ms requestAnimationFrame catch-up loop floods SwiftShader during room switches.
async function setWallTime(page: Page, time: number) {
  await page.evaluate((t) => {
    Date.now = () => t;
  }, time);
}

async function snowyRoom(
  page: Page,
  room: string,
  { rejectFirstPickup = false, guests = true } = {},
) {
  const sent: ClientMessage[] = [];
  const jun: PlayerState = {
    id: "jun", name: "Jun", color: "#387779", hatColor: "#365f4d",
    position: [0.6, 0, 1.6], rotationY: 0, role: null, heldItem: null, joinedAt: 1,
  };
  await observeWorld(page);
  let send!: (msg: ServerMessage) => void;
  await page.routeWebSocket("**/parties/cozy-room-server/**", (socket) => {
    send = (msg) => socket.send(JSON.stringify(msg));
    const me = { ...jun, id: "me", name: "Me" };
    socket.onMessage((raw) => {
      const msg: ClientMessage = JSON.parse(String(raw));
      sent.push(msg);
      if (msg.type === "join") {
        const lee: PlayerState = { ...jun, id: "lee", name: "Lee", position: [2, 0, 2] };
        send({ type: "welcome", selfId: "me", players: guests ? { jun, lee } : {}, recentChat: [], roomState: {} });
      }
      if (msg.type === "pickup_snowball") {
        if (rejectFirstPickup) rejectFirstPickup = false;
        else send({ type: "player_updated", player: { ...me, snowball: "held" } });
      }
      if (msg.type === "aim_snowball") send({ type: "player_updated", player: { ...me, snowball: "aiming" } });
      if (msg.type === "drop_snowball" || msg.type === "throw_snowball") send({ type: "player_updated", player: me });
    });
  });
  await page.goto("/?room=" + room);
  await page.waitForFunction((expectGuests) => (!expectGuests || !!window.cafeScene?.getObjectByName("jun")) &&
    window.cafeScene?.getObjectsByProperty("name", "snowball-pile").length === 2, guests);
  return { sent, send };
}

test("tap to pick up, aim, throw, see the shared flight and splat, and stay active with no opt-out toggle", async ({ page }) => {
  test.slow();
  const { sent, send } = await snowyRoom(page, "town-square");
  const participants = page.getByRole("button", { name: /^Participants/ });
  const pile = page.getByRole("button", { name: "Pick up snowball" });
  const toss = page.getByRole("button", { name: "Throw at Jun" });
  const play = page.getByRole("switch", { name: /^Snowball play/ });
  await pile.tap();
  const pawHeight = () => page.evaluate(() =>
    window.cafeScene.getObjectByName("local-player")?.getObjectByName("right-paw")
      ?.getObjectByName("held-snowball")?.parent?.position.y ?? 0,
  );
  await expect.poll(pawHeight).toBeGreaterThan(0.65);
  expect(await pawHeight()).toBeLessThan(0.85);
  await expect(toss).toHaveCount(0);
  await page.getByRole("button", { name: "Aim snowball" }).tap();
  await expect.poll(pawHeight).toBeGreaterThan(0.95);
  await page.waitForFunction(() => !!window.cafeScene.getObjectByName("jun")?.getObjectByName("snowball-target"));
  await expect(toss).toBeEnabled();
  await page.getByRole("button", { name: "Next snowball target" }).tap();
  await expect(page.getByRole("button", { name: "Throw at Lee" })).toBeEnabled();
  await page.getByRole("button", { name: "Next snowball target" }).tap();
  await toss.tap();
  await expect.poll(() => sent.filter((msg) => msg.type === "throw_snowball")).toEqual([
    { type: "throw_snowball", targetId: "jun" },
  ]);
  // A software-rendered frame can outlast the entire flight. Step through both phases.
  const at = Date.now();
  await setWallTime(page, at + 300);
  send({ type: "snowball", senderId: "me", targetId: "jun", from: [-0.9, 0, 1.6], at });
  await page.waitForFunction(() => window.cafeScene.getObjectByName("snowball")?.visible);
  await setWallTime(page, at + 800);
  await page.waitForFunction(() => {
    const splat = window.cafeScene.getObjectByName("snowball-splat");
    return !!splat?.visible && splat.position.x === window.cafeScene.getObjectByName("jun")?.position.x;
  });
  await setWallTime(page, at + 3_100);
  await expect(toss).toHaveCount(0);
  await expect(pile).toHaveAttribute("aria-keyshortcuts", "E");
  await page.keyboard.press("e");
  await page.getByRole("button", { name: "Aim snowball" }).tap();
  await participants.tap();
  await expect(page.getByRole("button", { name: "Throw snowball" }).first()).toBeEnabled({ timeout: 10_000 });
  await expect(play).toHaveCount(0);
  // A legacy opt-out stored in localStorage is ignored after reload; snowball play stays active.
  await page.evaluate(() => {
    const key = "cozy-cafe:guest-profile:v1";
    const stored = JSON.parse(localStorage.getItem(key) ?? "{}");
    localStorage.setItem(key, JSON.stringify({ ...stored, snowballsOff: true }));
  });
  sent.length = 0;
  await page.reload();
  await expect.poll(() => sent.some((msg) => msg.type === "join")).toBe(true);
  expect(sent.some((msg) => "snowballsOff" in msg)).toBe(false);
  await expect(pile).toBeVisible();
  await participants.tap();
  await expect(play).toHaveCount(0);
});

test("hovering a nearby snowman offers Q for Boop while E aims", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.addInitScript((key) => {
    sessionStorage.setItem(key, JSON.stringify({
      roomSlug: "town-square", position: [5.25, 0, -1.55], rotationY: 0,
      name: "Maple", color: "#387779", hatColor: "#97435a", savedAt: Date.now(),
    }));
  }, RELOAD_SNAPSHOT_KEY);
  await snowyRoom(page, "town-square");
  await expect(page.getByRole("button", { name: "Pick up snowball" })).toBeVisible();
  await page.keyboard.press("e");
  const boop = page.getByRole("button", { name: "Boop" });
  await expect(boop).toBeVisible();
  await hoverPoint(page, [6.2, 1.37, -2.7]);
  await expect(boop).toHaveAttribute("aria-keyshortcuts", "Q");
  await expect(page.getByRole("button", { name: "Smooch" })).toHaveAttribute("aria-keyshortcuts", "K");
  await expect(page.getByRole("button", { name: "Aim snowball" })).toHaveAttribute("aria-keyshortcuts", "E");
});

test("the pickup chime waits for a confirmed snowball", async ({ page }) => {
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
  const { sent } = await snowyRoom(page, "town-square", { rejectFirstPickup: true });
  await page.getByRole("button", { name: "Pick up snowball" }).tap();
  await expect.poll(() => sent).toContainEqual({ type: "pickup_snowball" });
  expect(await notes()).not.toContain(920);
  await page.keyboard.press("e");
  await expect.poll(notes).toContain(920);
});

test("tapping a distant pile stands up from the square bench and walks into pickup range", async ({ page }) => {
  test.slow();
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.addInitScript((key) => {
    sessionStorage.setItem(key, JSON.stringify({
      roomSlug: "town-square", seatId: "square-south-bench-1", position: [4.2, 0, 4.41],
      rotationY: Math.PI, name: "Maple", color: "#387779", hatColor: "#97435a", savedAt: Date.now(),
    }));
  }, RELOAD_SNAPSHOT_KEY);
  await snowyRoom(page, "town-square");
  const stand = page.getByRole("button", { name: "Stand up" });
  await expect(stand).toBeVisible();
  const { x, y } = await project(page, [5.7, 0.51, -0.65]);
  await page.touchscreen.tap(x, y);
  await expect(stand).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Pick up snowball" })).toHaveAttribute(
    "data-target", "snowball-pile-1", { timeout: 40_000 },
  );
});

test("E picks up, aims and throws at the rink, with an option to drop instead", async ({ page }) => {
  const { sent } = await snowyRoom(page, "skating-rink");
  const pile = page.getByRole("button", { name: "Pick up snowball" });
  await expect(pile).toHaveAttribute("aria-keyshortcuts", "E");
  await page.keyboard.press("e");
  await page.getByRole("button", { name: "Drop snowball" }).tap();
  await expect(pile).toBeVisible();
  await page.keyboard.press("e");
  await expect(page.getByRole("button", { name: "Aim snowball" })).toBeVisible();
  const door = page.getByRole("button", { name: "Enter Snowy Town Square" });
  await expect(door).toBeVisible();
  await expect(door).not.toHaveAttribute("aria-keyshortcuts", "E");
  await page.keyboard.press("e");
  await expect(page.getByRole("button", { name: "Throw at Jun" })).toBeVisible();
  await expect(door).toBeVisible();
  await page.keyboard.press("e");
  await expect.poll(() => sent.filter((msg) => msg.type.endsWith("_snowball"))).toEqual([
    { type: "pickup_snowball" }, { type: "drop_snowball" },
    { type: "pickup_snowball" }, { type: "aim_snowball" }, { type: "throw_snowball", targetId: "jun" },
  ]);
});

test("E still enters a nearby door while holding a snowball with no throw targets", async ({ page }) => {
  test.slow();
  const { sent } = await snowyRoom(page, "skating-rink", { guests: false });
  await expect(page.getByRole("button", { name: "Pick up snowball" })).toHaveAttribute("aria-keyshortcuts", "E");
  await page.keyboard.press("e");
  const aim = page.getByRole("button", { name: "Aim snowball" });
  const door = page.getByRole("button", { name: "Enter Snowy Town Square" });
  await expect(aim).toBeVisible();
  await expect(aim).not.toHaveAttribute("aria-keyshortcuts", "E");
  await expect(door).toHaveAttribute("aria-keyshortcuts", "E");
  await page.keyboard.press("e");
  await page.waitForFunction(() => !!window.cafeScene?.getObjectByName("players:town-square"), null, { timeout: 25_000 });
  expect(sent.filter((msg) => msg.type === "aim_snowball")).toEqual([]);
});

test("E still enters a nearby door while aiming a snowball with no guests in range", async ({ page }) => {
  test.slow();
  await snowyRoom(page, "skating-rink", { guests: false });
  await expect(page.getByRole("button", { name: "Pick up snowball" })).toHaveAttribute("aria-keyshortcuts", "E");
  await page.keyboard.press("e");
  await page.getByRole("button", { name: "Aim snowball" }).tap();
  const empty = page.getByRole("button", { name: "No guests in range" });
  const door = page.getByRole("button", { name: "Enter Snowy Town Square" });
  await expect(empty).toBeDisabled();
  await expect(empty).not.toHaveAttribute("aria-keyshortcuts", "E");
  await expect(door).toHaveAttribute("aria-keyshortcuts", "E");
  await page.keyboard.press("e");
  await page.waitForFunction(() => !!window.cafeScene?.getObjectByName("players:town-square"), null, { timeout: 25_000 });
});

test("carrying a snowball into another room keeps it throwable and melts visibly in sync for peers", async ({ page }) => {
  test.slow();
  await observeWorld(page);
  let now = Date.now();
  const throws: Extract<ClientMessage, { type: "throw_snowball" }>[] = [];
  const sockets = new Map<string, (msg: ServerMessage) => void>();
  let tavernJoin: Extract<ClientMessage, { type: "join" }> | undefined;
  let tavernJoinedAt = 0;

  await page.routeWebSocket("**/parties/cozy-room-server/**", (socket) => {
    const room = new URL(socket.url()).pathname.split("/").pop() ?? "town-square";
    const send = (msg: ServerMessage) => socket.send(JSON.stringify(msg));
    sockets.set(room, send);
    let me: PlayerState = {
      id: "me", name: "Me", color: "#c2410c", hatColor: "#b91c1c",
      position: [0, 0, 2], rotationY: 0, role: null, heldItem: null, joinedAt: now,
    };
    socket.onMessage((raw) => {
      const msg: ClientMessage = JSON.parse(String(raw));
      if (msg.type === "join") {
        if (room === "tavern") {
          tavernJoin = msg;
          tavernJoinedAt = now;
        }
        const jun: PlayerState = {
          id: "jun", name: "Jun", color: "#387779", hatColor: "#365f4d",
          position: [0.8, 0, 2.2], rotationY: 0, role: null, heldItem: null, joinedAt: now,
          ...(room === "tavern"
            ? { snowball: "held" as const, snowballMeltsAt: snowballMeltsAt(30_000, room, now) }
            : {}),
        };
        const meltsAt = msg.snowball ? snowballMeltsAt(msg.snowballRemainingMs, room, now) : undefined;
        me = {
          ...me,
          name: msg.name,
          position: msg.position ?? me.position,
          joinedAt: now,
          ...(meltsAt !== undefined ? { snowball: "held" as const, snowballMeltsAt: meltsAt } : {}),
        };
        send({
          type: "welcome",
          selfId: "me",
          players: { jun, me },
          recentChat: [],
          roomState: {},
        });
      }
      if (msg.type === "pickup_snowball") {
        me = { ...me, snowball: "held", snowballMeltsAt: snowballMeltsAt(SNOWBALL_MELT_MS, room, now) };
        send({ type: "player_updated", player: me });
      }
      if (msg.type === "aim_snowball") {
        me = { ...me, snowball: "aiming" };
        send({ type: "player_updated", player: me });
      }
      if (msg.type === "throw_snowball") {
        throws.push(msg);
        me = { ...me, snowball: undefined, snowballMeltsAt: undefined };
        send({ type: "player_updated", player: me });
      }
    });
  });

  await page.goto("/?room=town-square");
  await page.waitForFunction(() => window.cafeScene?.getObjectsByProperty("name", "snowball-pile").length === 2);
  now = Date.now();
  await setWallTime(page, now);

  // Pick up in Town Square and switch to Cozy Tavern via the room menu (touch-friendly path).
  await page.getByRole("button", { name: "Pick up snowball" }).tap();
  await expect(page.getByRole("button", { name: "Aim snowball" })).toBeVisible();
  now += 3_000;
  await setWallTime(page, now);
  await page.getByRole("button", { name: /^Menu/ }).tap();
  await page.getByRole("navigation", { name: "Switch room" }).getByText("Rooms").tap();
  await page.getByRole("navigation", { name: "Switch room" }).getByRole("button", { name: /Tavern/i }).tap();
  await page.waitForFunction(() => !!window.cafeScene?.getObjectByName("players:tavern"), null, { timeout: 25_000 });

  // Verify the Tavern join carried the snowball and its remaining melt time.
  await expect.poll(() => tavernJoin, { timeout: 15_000 }).toMatchObject({
    type: "join",
    snowball: "held",
    snowballRemainingMs: expect.any(Number),
  });
  expect(tavernJoin!.snowballRemainingMs).toBeGreaterThan(0);

  // In Tavern, the snowball controls and melt bar remain available.
  const aim = page.getByRole("button", { name: "Aim snowball" });
  await expect(aim).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("[data-snowball-melt-bar]")).toBeVisible();

  const snowballMetrics = (actor: string) => page.evaluate((name) => {
    const ball = window.cafeScene.getObjectByName(name)?.getObjectByName("held-snowball");
    const drips = window.cafeScene.getObjectByName(name)?.getObjectByName("snowball-drips");
    return {
      visible: !!ball?.visible,
      scaleY: ball?.scale.y ?? 0,
      dripsVisible: !!drips?.visible,
    };
  }, actor);

  // Both self and peer ("jun") visibly shrink and drip as time advances in the warm Tavern.
  await expect.poll(async () => (await snowballMetrics("local-player")).visible, { timeout: 15_000 }).toBe(true);
  await expect.poll(async () => (await snowballMetrics("jun")).visible, { timeout: 15_000 }).toBe(true);
  const initialSelf = await snowballMetrics("local-player");
  const initialPeer = await snowballMetrics("jun");

  // Advance 14s in the warm Tavern (1.5x melt rate): both snowballs shrink & show melt drips.
  await setWallTime(page, tavernJoinedAt + 14_000);
  await expect
    .poll(async () => (await snowballMetrics("local-player")).scaleY, { timeout: 15_000 })
    .toBeLessThan(initialSelf.scaleY * 0.72);
  await expect
    .poll(async () => (await snowballMetrics("jun")).scaleY, { timeout: 15_000 })
    .toBeLessThan(initialPeer.scaleY * 0.65);
  expect((await snowballMetrics("local-player")).dripsVisible).toBe(true);
  expect((await snowballMetrics("jun")).dripsVisible).toBe(true);

  // Still throwable in the Tavern before it finishes melting!
  await aim.tap();
  const toss = page.getByRole("button", { name: "Throw at Jun" });
  await expect(toss).toBeEnabled();
  await toss.tap();
  await expect.poll(() => throws).toEqual([{ type: "throw_snowball", targetId: "jun" }]);

  // Shared flight & splat work in the Tavern too.
  const thrownAt = tavernJoinedAt + 14_000;
  await setWallTime(page, thrownAt + 200);
  sockets.get("tavern")?.({
    type: "snowball", senderId: "me", targetId: "jun", from: [0, 0, 2], at: thrownAt,
  });
  await page.waitForFunction(() => window.cafeScene.getObjectByName("snowball")?.visible, null, { timeout: 10_000 });
  const splatAt = thrownAt + 1_000;
  await setWallTime(page, splatAt + 800);
  sockets.get("tavern")?.({
    type: "snowball", senderId: "jun", targetId: "me", from: [0.8, 0, 2.2], at: splatAt,
  });
  await page.waitForFunction(
    () => window.cafeScene.getObjectsByProperty("name", "snowball-splat").some((o) => o.visible),
    null,
    { timeout: 10_000 },
  );

  // Once time passes Jun's snowballMeltsAt (tavernJoinedAt + 20_000), Jun's snowball melts away cleanly.
  await setWallTime(page, tavernJoinedAt + 21_000);
  await expect.poll(async () => (await snowballMetrics("jun")).visible, { timeout: 15_000 }).toBe(false);
  expect((await snowballMetrics("jun")).dripsVisible).toBe(false);

  // Participants in the Tavern has no Snowball play opt-out switch.
  await page.getByRole("button", { name: /^Participants/ }).tap();
  await expect(page.getByRole("switch", { name: /^Snowball play/ })).toHaveCount(0);
});

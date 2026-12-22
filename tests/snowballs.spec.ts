import { expect, test, type Page } from "@playwright/test";
import type { ClientMessage, PlayerState, ServerMessage } from "../party/protocol";
import { RELOAD_SNAPSHOT_KEY } from "../src/core/features/presence/reloadSnapshot";
import { hoverPoint, observeWorld, project } from "./world";

test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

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

test("tap to pick up, aim, throw, see the shared flight and splat, and keep the opt-out on reload", async ({ page }) => {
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
  await page.clock.setFixedTime(at + 300);
  send({ type: "snowball", senderId: "me", targetId: "jun", from: [-0.9, 0, 1.6], at });
  await page.waitForFunction(() => window.cafeScene.getObjectByName("snowball")?.visible);
  await page.clock.setFixedTime(at + 800);
  await page.waitForFunction(() => {
    const splat = window.cafeScene.getObjectByName("snowball-splat");
    return !!splat?.visible && splat.position.x === window.cafeScene.getObjectByName("jun")?.position.x;
  });
  await expect(toss).toHaveCount(0);
  await expect(pile).toHaveAttribute("aria-keyshortcuts", "E");
  await page.keyboard.press("e");
  await page.getByRole("button", { name: "Aim snowball" }).tap();
  await participants.tap();
  await expect(page.getByRole("button", { name: "Throw snowball" }).first()).toBeEnabled({ timeout: 10_000 });
  await play.tap();
  await expect(toss).toHaveCount(0);
  await expect.poll(() => sent).toContainEqual({ type: "update_profile", snowballsOff: true });
  await page.reload();
  await expect.poll(() => sent.some((msg) => msg.type === "join" && msg.snowballsOff)).toBe(true);
  await participants.tap();
  await expect(play).not.toBeChecked();
  await expect(toss).toHaveCount(0);
  await expect(pile).toHaveCount(0);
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

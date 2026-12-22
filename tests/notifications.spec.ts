import { expect, test, type Page, type WebSocketRoute } from "@playwright/test";
import type { PlayerState, ServerMessage, WorldEvent } from "../party/protocol";
import { ALL_ROOMS } from "../src/generated-content";

test.use({ viewport: { width: 640, height: 520 } });

async function mockNotifications(page: Page, decision: NotificationPermission) {
  await page.addInitScript((decision) => {
    const alerts: MockNotification[] = [];
    class MockNotification {
      static permission = sessionStorage.getItem("permission") ?? "default";
      static async requestPermission() {
        sessionStorage.setItem("requests", String(Number(sessionStorage.getItem("requests")) + 1));
        sessionStorage.setItem("permission", decision);
        return this.permission = decision;
      }
      onclick?: () => void;
      closed = false;
      constructor(public title: string, public options: NotificationOptions) {
        if (sessionStorage.getItem("rejectAlerts")) throw new TypeError("Use a service worker");
        alerts.push(this);
      }
      close() {
        this.closed = true;
      }
    }
    Object.assign(window, { Notification: MockNotification, alerts });
    window.focus = () => sessionStorage.setItem("focused", "yes");
  }, decision);
}

const menu = (page: Page) => page.getByRole("button", { name: "Menu", exact: true });
const toggle = (page: Page) => page.getByRole("switch", { name: "Browser Notifications" });
const preference = (page: Page) => page.evaluate(() => localStorage.getItem("cozy-cafe:notifications"));
const requests = (page: Page) => page.evaluate(() => Number(sessionStorage.getItem("requests")));

test("only the switch asks permission and the choice survives a reload", async ({ page }) => {
  await mockNotifications(page, "granted");
  await page.goto("/?room=arcade");
  await menu(page).click();
  await expect(toggle(page)).not.toBeChecked();
  expect(await requests(page)).toBe(0);
  await toggle(page).click();
  await expect(toggle(page)).toBeChecked();
  expect(await preference(page)).toBe("true");
  expect(await requests(page)).toBe(1);
  await page.reload();
  await menu(page).click();
  await expect(toggle(page)).toBeChecked();
  await toggle(page).click();
  expect(await preference(page)).toBe("false");
  await page.reload();
  await menu(page).click();
  await expect(toggle(page)).not.toBeChecked();
  expect(await requests(page)).toBe(1);
});

test("a denied or unavailable API leaves a disabled switch with a reason", async ({ page }) => {
  await mockNotifications(page, "denied");
  await page.goto("/?room=arcade");
  await menu(page).click();
  await toggle(page).click();
  await expect(toggle(page)).toBeDisabled();
  await expect(toggle(page)).toContainText("Blocked in browser settings");
  expect(await preference(page)).toBe("false");
  await page.evaluate(() => {
    Object.defineProperty(window, "Notification", { value: undefined });
    window.dispatchEvent(new Event("focus"));
  });
  await expect(toggle(page)).toBeDisabled();
  await expect(toggle(page)).toContainText("Not supported");
});

test("a visible but unfocused window counts live chat until both visible and focused", async ({ page }) => {
  await page.clock.install();
  let room: WebSocketRoute;
  await page.routeWebSocket("**/parties/cozy-room-server/**", socket => { room = socket; });
  const send = (message: ServerMessage) => room.send(JSON.stringify(message));
  await page.goto("/");
  await expect.poll(() => !!room).toBe(true);
  const title = await page.title();
  await page.evaluate(() => {
    document.hasFocus = () => false;
    window.dispatchEvent(new Event("blur"));
  });
  const chat = {
    id: "near", senderId: "jun", senderName: "Jun", text: "Cocoa?",
    position: [2, 0, 0] as [number, number, number], timestamp: 1,
  };
  send({ type: "welcome", selfId: "me", players: {}, recentChat: [], roomState: {} });
  send({ type: "chat", message: { ...chat, id: "action", kind: "action" } });
  send({ type: "chat", message: chat });
  await expect(page).toHaveTitle(`(1) Chat from Jun — ${title}`);
  await expect(page.getByRole("status")).not.toBeVisible();
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 10_000));
  send({ type: "chat", message: chat });
  const mention = { ...chat, id: "first", mentionedIds: ["me"] };
  send({ type: "chat", message: mention });
  send({ type: "chat", message: { ...mention, id: "second", senderName: "Pip" } });
  const badge = `(3) @mention from Pip — ${title}`;
  await expect(page).toHaveTitle(badge);
  const toast = page.getByRole("status").filter({ hasText: "mentioned you" });
  await expect(toast).toBeVisible();
  // Time spent visible on a second monitor counts toward toast expiry.
  await page.clock.fastForward(3000);
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(page).toHaveTitle(badge);
  await page.evaluate(() => {
    document.hasFocus = () => true;
    window.dispatchEvent(new Event("focus"));
  });
  await expect(page).toHaveTitle(title);

  // Another trip away for ordinary chat must not restart the mention toast.
  await expect(toast).toBeVisible();
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, value: true });
  });
  send({ type: "chat", message: { ...chat, id: "again" } });
  await expect(page).toHaveTitle(`(1) Chat from Jun — ${title}`);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page).toHaveTitle(`(1) Chat from Jun — ${title}`);
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { value: false });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect(page).toHaveTitle(title);
  await page.clock.fastForward(1600);
  await expect(toast).not.toBeVisible();
  await page.clock.resume();

  // Closing every room unmounts the world without navigating or regaining focus.
  await page.evaluate(() => { document.hasFocus = () => false; });
  send({ type: "chat", message: { ...chat, id: "last" } });
  await expect(page).toHaveTitle(`(1) Chat from Jun — ${title}`);
  await page.route("**/api/kill-switch", route =>
    route.fulfill({ json: { disabled: ALL_ROOMS.map(room => room.slug) } }));
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(page.getByTestId("world-gate")).toBeVisible({ timeout: 15_000 });
  await expect(page).toHaveTitle(title);
});

test("only hidden, opted-in guests get grouped live room alerts and private pings", async ({ page }) => {
  test.setTimeout(90_000);
  await page.clock.install();
  await mockNotifications(page, "granted");
  let room: WebSocketRoute;
  let world: WebSocketRoute;
  await page.routeWebSocket("**/parties/cozy-room-server/**", socket => { room = socket; });
  await page.routeWebSocket("**/parties/world-server/**", socket => { world = socket; });
  const send = (message: ServerMessage) => room.send(JSON.stringify(message));
  const direct = (event: WorldEvent) => world.send(JSON.stringify(event));
  const titles = () => page.evaluate(() =>
    (window as Window & { alerts: Notification[] }).alerts.map(alert => alert.title));
  const guest: PlayerState = {
    id: "jun", name: "Jun", color: "#123456", hatColor: "#654321",
    position: [2, 0, 0], rotationY: 0, role: null, heldItem: null, joinedAt: 1,
  };
  const chat = { senderId: "jun", senderName: "Jun", text: "Cocoa?", position: guest.position, timestamp: 1 };
  const tap = { type: "shoulder_tap", senderName: "Jun", senderId: "peer", recipientId: "mine" } as const;
  const dm = { id: "private", senderId: "peer", recipientId: "mine", text: "Secret" };
  const mention = { ...chat, senderId: "far", position: [20, 0, 20] as [number, number, number], mentionedIds: ["me"] };
  await page.goto("/");
  const title = await page.title();
  await menu(page).click();
  await toggle(page).click();
  await expect.poll(() => !!room).toBe(true);
  send({ type: "welcome", selfId: "me", players: {}, recentChat: [], roomState: {} });
  send({ type: "player_joined", player: guest });
  send({ type: "chat", message: { ...chat, id: "visible" } });
  send({ type: "chat", message: { ...mention, id: "visible-mention" } });
  await expect(page.getByTestId("guest-count")).toHaveText("2 guests", { timeout: 15_000 });
  send({ type: "presence", roomSlug: "tavern", playerId: "me", token: "test" });
  await expect.poll(() => !!world, { timeout: 15_000 }).toBe(true);
  direct({ type: "directory", selfId: "mine", guests: [{ ...guest, id: "peer", roomSlug: "tavern", playerId: "jun" }] });
  direct({ type: "dm", message: dm });
  direct(tap);
  await expect(page.getByRole("button", { name: /Unread DM/ })).toBeVisible({ timeout: 15_000 });
  expect(await titles()).toEqual([]);
  await expect(page).toHaveTitle(title);

  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { value: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  send({ type: "welcome", selfId: "me", players: { jun: guest }, recentChat: [{ ...chat, id: "old" }], roomState: {} });
  send({ type: "player_joined", player: guest });
  send({ type: "chat", message: { ...chat, id: "old" } });
  send({ type: "chat", message: { ...chat, id: "echo", senderId: "me" } });
  send({ type: "chat", message: { ...chat, id: "far", senderId: "far", position: [20, 0, 20] } });
  send({ type: "player_joined", player: { ...guest, id: "pip", name: "Pip" } });
  send({ type: "chat", message: { ...chat, id: "burst" } });
  send({ type: "chat", message: { ...mention, id: "mention" } });
  const arrival = "Pip arrived in The Hearth & Mug Tavern";
  await expect.poll(titles).toEqual([arrival, "Jun mentioned you"]);
  await expect(page).toHaveTitle(`(2) @mention from Jun — ${title}`);
  direct({ ...tap, recipientId: "other" });
  direct(tap);
  await expect(page).toHaveTitle(`(3) Tap from Jun — ${title}`);
  direct({ type: "dm", message: { ...dm, id: "out", senderId: "mine", recipientId: "peer" } });
  direct({ type: "dm", message: { ...dm, id: "in" } });
  await expect(page).toHaveTitle(`(4) DM from Jun — ${title}`);
  direct({ type: "dm", message: { ...dm, id: "in" } });
  const expected = [arrival, "Jun mentioned you", "Jun tapped you on the shoulder", "DM from Jun"];
  await expect.poll(titles).toEqual(expected);
  await page.clock.fastForward(4100);
  send({ type: "chat", message: { ...chat, id: "nearby" } });
  expected.push("Jun: Cocoa?");
  await expect.poll(titles).toEqual(expected);
  await expect(page).toHaveTitle(`(5) Chat from Jun — ${title}`);
  const clicked = await page.evaluate(() => {
    const alerts = (window as Window & { alerts: (Notification & { closed: boolean; options: NotificationOptions })[] }).alerts;
    const last = alerts.at(-1)!;
    last.onclick!(new Event("click"));
    return { focused: sessionStorage.getItem("focused"), closed: last.closed, sameTag: last.options.tag === alerts[0].options.tag };
  });
  expect(clicked).toEqual({ focused: "yes", closed: true, sameTag: true });
  await toggle(page).click();
  await expect(toggle(page)).not.toBeChecked();
  await page.clock.fastForward(6000);
  send({ type: "chat", message: { ...chat, id: "off" } });
  send({ type: "player_joined", player: { ...guest, id: "moss" } });
  send({ type: "chat", message: { ...mention, id: "off-mention" } });
  await expect(page).toHaveTitle(/@mention from Jun/);
  direct({ type: "dm", message: { ...dm, id: "off" } });
  direct(tap);
  await expect(page).toHaveTitle(/Tap from Jun/);
  expect(await titles()).toEqual(expected);

  // Some mobile browsers grant permission but reject page notifications.
  await page.evaluate(() => sessionStorage.setItem("rejectAlerts", "true"));
  await toggle(page).click();
  await expect(toggle(page)).toBeChecked();
  direct(tap);
  await expect(toggle(page)).toContainText("Not supported", { timeout: 15_000 });
  await expect(toggle(page)).not.toBeChecked();
  expect(await preference(page)).toBe("false");
});

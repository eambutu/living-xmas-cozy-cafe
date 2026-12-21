import { expect, test, type WebSocketRoute } from "@playwright/test";
import type { PlayerState, ServerMessage, SpatialChatMessage } from "../party/protocol";

test("only new arrivals and audible remote chat ring the unlocked chimes", async ({ page }) => {
  test.setTimeout(90_000);
  let connection: WebSocketRoute;
  let directory: WebSocketRoute;
  await page.routeWebSocket("**/parties/world-server/**", (socket) => {
    directory = socket;
  });
  await page.routeWebSocket("**/parties/cozy-room-server/**", (socket) => {
    connection = socket;
  });
  const send = (message: ServerMessage) => connection.send(JSON.stringify(message));
  await page.addInitScript(() => {
    const notes: number[] = [];
    const spans: { freq: number; start: number; stop: number }[] = [];
    Object.assign(window, { notes, spans });
    // Web Audio has its own clock independent of Playwright's page.clock.
    Object.defineProperty(AudioContext.prototype, "currentTime", { configurable: true, value: 0 });
    const start = OscillatorNode.prototype.start;
    const stop = OscillatorNode.prototype.stop;
    const tracked = new WeakMap<OscillatorNode, { freq: number; start: number; stop: number }>();
    OscillatorNode.prototype.start = function (at = 0) {
      notes.push(this.frequency.value);
      const entry = { freq: this.frequency.value, start: at, stop: at };
      tracked.set(this, entry);
      spans.push(entry);
      start.call(this, at);
    };
    OscillatorNode.prototype.stop = function (at) {
      const entry = tracked.get(this);
      if (entry && typeof at === "number") entry.stop = at;
      stop.call(this, at);
    };
  });
  const notes = () => page.evaluate(() => (window as Window & { notes: number[] }).notes);
  const spans = () => page.evaluate(() => (window as Window & { spans: { freq: number; start: number; stop: number }[] }).spans);
  const setAudioTime = (value: number) => page.evaluate((value) => {
    Object.defineProperty(AudioContext.prototype, "currentTime", { value });
  }, value);
  const guest: PlayerState = {
    id: "jun", name: "Jun", color: "#123456", hatColor: "#654321",
    position: [2, 0, 0], rotationY: 0, role: null, heldItem: null, joinedAt: 1,
  };
  const chat: SpatialChatMessage = {
    id: "old", senderId: guest.id, senderName: guest.name, position: guest.position,
    text: "Hi", timestamp: 1,
  };
  await page.goto("/");
  await expect.poll(() => !!connection).toBe(true);
  const profile = page.getByRole("button", { name: /change character/ });
  await profile.click();
  send({ type: "welcome", selfId: "me", players: { jun: guest }, recentChat: [chat], roomState: {} });
  send({ type: "player_joined", player: { ...guest, id: "me" } });
  send({ type: "player_updated", player: guest });
  send({ type: "chat", message: { ...chat, id: "echo", senderId: "me" } });
  send({ type: "chat", message: { ...chat, id: "far", senderId: "distant", position: [12, 0, 12] } });
  send({ type: "chat", message: chat });
  await expect(page.getByTestId("guest-count")).toHaveText("2 guests");
  expect(await notes()).toEqual([]);

  send({ type: "player_joined", player: { ...guest, id: "pip" } });
  await expect.poll(notes).toHaveLength(4);
  const bell = await notes();
  const arrivalSpans = await spans();
  const arrivalDuration = Math.max(...arrivalSpans.map((s) => s.stop)) - Math.min(...arrivalSpans.map((s) => s.start));
  expect(arrivalDuration).toBeGreaterThanOrEqual(1.5);
  expect(arrivalDuration).toBeLessThanOrEqual(2);
  send({ type: "chat", message: { ...chat, id: "near" } });
  await expect.poll(notes).toHaveLength(6);
  const both = await notes();
  expect(both.slice(4)).not.toEqual(bell.slice(0, 2));
  for (let i = 0; i < 5; i++) send({ type: "chat", message: { ...chat, id: "burst-" + i } });
  send({ type: "player_joined", player: { ...guest, id: "spruce" } });
  await expect(page.getByTestId("guest-count")).toHaveText("4 guests");
  expect(await notes()).toEqual(both);
  await setAudioTime(1);
  send({ type: "chat", message: { ...chat, id: "later" } });
  send({ type: "player_joined", player: { ...guest, id: "willow" } });
  await expect(page.getByTestId("guest-count")).toHaveText("5 guests");
  // Arrival chime is still ringing at 1 s, so only the chat chime plays.
  await expect.poll(notes).toHaveLength(8);
  await setAudioTime(2);
  send({ type: "player_joined", player: { ...guest, id: "cedar" } });
  await expect.poll(notes).toHaveLength(12);
  const mention: SpatialChatMessage = {
    ...chat, id: "mention", senderId: "distant", position: [12, 0, 12], text: "Hi @Maple",
    mentions: [{ start: 3, end: 9 }], mentionedIds: ["me"],
  };
  send({ type: "chat", message: mention });
  await expect.poll(notes).toHaveLength(14);
  await expect(page.getByRole("status")).toContainText("mentioned you");
  await expect(page.getByRole("log").locator("mark")).toHaveText("@Maple");
  await expect(page).toHaveTitle("Cozy Tavern");
  const burst = await notes();

  await setAudioTime(3);
  send({ type: "chat", message: { ...mention, id: "repeat", senderName: "Pip" } });
  await expect(page.getByRole("log").locator("mark")).toHaveCount(2);
  await expect(page.getByRole("status")).toContainText("Jun mentioned you");
  expect(await notes()).toEqual(burst);

  await page.getByRole("switch", { name: "Notification chimes" }).click();
  send({ type: "chat", message: { ...chat, id: "muted" } });
  send({ type: "chat", message: { ...mention, id: "muted-mention" } });
  send({ type: "player_joined", player: { ...guest, id: "moss" } });
  await expect(page.getByTestId("guest-count")).toHaveText("7 guests");
  expect(await notes()).toEqual(burst);

  await page.getByRole("switch", { name: "Notification chimes" }).click();
  const tavern = connection;
  await page.getByRole("button", { name: "Menu", exact: true }).click();
  await page.getByRole("button", { name: "Backroom Arcade" }).click();
  await expect.poll(() => connection !== tavern, { timeout: 15_000 }).toBe(true);
  await setAudioTime(4);
  const afterDoor = await notes();
  send({ type: "welcome", selfId: "me", players: { jun: guest }, recentChat: [chat], roomState: {} });
  send({ type: "player_joined", player: guest });
  send({ type: "chat", message: chat });
  send({ type: "presence", roomSlug: "arcade", playerId: "me", token: "test" });
  await expect.poll(() => !!directory).toBe(true);
  expect(await notes()).toEqual(afterDoor);

  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { value: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  send({ type: "player_joined", player: { ...guest, id: "birch" } });
  send({ type: "chat", message: { ...chat, id: "hidden" } });
  await expect.poll(notes).toEqual([...afterDoor, ...both]);
  await setAudioTime(6);
  send({ type: "player_joined", player: { ...guest, id: "aspen" } });
  send({ type: "chat", message: { ...chat, id: "hidden-burst", text: "Still chatting", timestamp: Date.now() } });
  await expect(page.getByRole("log")).toContainText("Still chatting");
  expect(await notes()).toEqual([...afterDoor, ...both]);
  // The room's quiet gap must not mask an incoming private reply.
  directory.send(JSON.stringify({ type: "directory", selfId: "mine", guests: [] }));
  directory.send(JSON.stringify({
    type: "dm", message: { id: "private", senderId: "jun", recipientId: "mine", text: "Hi" },
  }));
  await expect.poll(notes).toEqual([...afterDoor, ...both, ...both.slice(4)]);
});

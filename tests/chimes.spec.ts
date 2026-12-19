import { expect, test, type WebSocketRoute } from "@playwright/test";
import type { PlayerState, ServerMessage, SpatialChatMessage } from "../party/protocol";

test("only new arrivals and audible remote chat ring the unlocked chimes", async ({ page }) => {
  test.setTimeout(90_000);
  let connection: WebSocketRoute;
  await page.routeWebSocket("**/parties/cozy-room-server/**", (socket) => {
    connection = socket;
  });
  const send = (message: ServerMessage) => connection.send(JSON.stringify(message));
  await page.addInitScript(() => {
    const notes: number[] = [];
    Object.assign(window, { notes });
    const outputs = new Set<WaveShaperNode>();
    AudioNode.prototype.connect = new Proxy(AudioNode.prototype.connect, {
      apply(connect, source, args) {
        if (source instanceof GainNode && args[0] instanceof WaveShaperNode) {
          outputs.add(args[0]);
          Object.assign(window, {
            mixers: outputs.size,
            peak: Math.max(...Array.from(args[0].curve ?? [], Math.abs)),
          });
        }
        return Reflect.apply(connect, source, args);
      },
    });
    const start = OscillatorNode.prototype.start;
    OscillatorNode.prototype.start = function (at) {
      notes.push(this.frequency.value);
      start.call(this, at);
    };
  });
  const notes = () => page.evaluate(() => (window as Window & { notes: number[] }).notes);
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
  const menu = page.getByRole("button", { name: "Menu", exact: true });
  await menu.click();
  send({ type: "welcome", selfId: "me", players: { jun: guest }, recentChat: [chat], roomState: {} });
  send({ type: "player_joined", player: { ...guest, id: "me" } });
  send({ type: "player_updated", player: guest });
  send({ type: "chat", message: { ...chat, id: "echo", senderId: "me" } });
  send({ type: "chat", message: { ...chat, id: "far", senderId: "distant", position: [12, 0, 12] } });
  send({ type: "chat", message: chat });
  await expect(page.getByTestId("guest-count")).toHaveText("2 guests");
  expect(await notes()).toEqual([]);

  send({ type: "player_joined", player: { ...guest, id: "pip" } });
  await expect.poll(notes).toHaveLength(3);
  const bell = await notes();
  send({ type: "chat", message: { ...chat, id: "near" } });
  await expect.poll(notes).toHaveLength(5);
  const both = await notes();
  expect(both.slice(3)).not.toEqual(bell.slice(0, 2));
  // A burst still plays all the notes, through one bounded output.
  for (let i = 0; i < 5; i++) send({ type: "chat", message: { ...chat, id: "burst-" + i } });
  await expect.poll(notes).toHaveLength(15);
  const burst = await notes();
  const output = await page.evaluate(() => {
    const { mixers, peak } = window as Window & { mixers: number; peak: number };
    return { mixers, peak };
  });
  expect(output.mixers).toBe(1);
  expect(output.peak).toBeCloseTo(0.05);

  await page.getByRole("switch", { name: "Notification chimes" }).click();
  send({ type: "chat", message: { ...chat, id: "muted" } });
  send({ type: "player_joined", player: { ...guest, id: "moss" } });
  await expect(page.getByTestId("guest-count")).toHaveText("4 guests");
  expect(await notes()).toEqual(burst);
});

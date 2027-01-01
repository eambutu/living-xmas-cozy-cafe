import { expect, test } from "@playwright/test";
import { once } from "node:events";
import { setTimeout as sleep } from "node:timers/promises";
import { unstable_dev, type Unstable_DevWorker } from "wrangler";
import type { ClientMessage, ServerMessage } from "../party/protocol";
import { discoPopTime, discoRadius, growDiscoBall, readDiscoBall } from "../party/disco-ball";

let worker: Unstable_DevWorker;

test.beforeAll(async () => {
  worker = await unstable_dev("party/room.ts", {
    port: 0, persist: false, logLevel: "error",
    experimental: { disableExperimentalWarning: true, disableDevRegistry: true },
  });
});

test.afterAll(() => worker?.stop());

async function open(room: string) {
  const socket = new WebSocket(`ws://127.0.0.1:${worker.port}/parties/cozy-room-server/${room}`);
  const messages: ServerMessage[] = [];
  const welcome = new Promise<{ message: ServerMessage; bytes: number }>((resolve) => {
    socket.addEventListener("message", (event) => {
      const message = JSON.parse(event.data) as ServerMessage;
      messages.push(message);
      if (message.type === "welcome") resolve({ message, bytes: new TextEncoder().encode(event.data).length });
    });
  });
  await once(socket, "open");
  const send = (msg: ClientMessage) => socket.send(JSON.stringify(msg));
  return { socket, messages, welcome: await welcome, send };
}

test("the worker only routes registered rooms", async () => {
  for (const room of ["not-a-real-room", "junk-0001"]) {
    const response = await worker.fetch(`/parties/cozy-room-server/${room}`);
    expect(response.status).toBe(404);
    expect(await response.text()).toBe("Unknown room");
  }
  expect(await (await worker.fetch("/parties/cozy-room-server/tavern")).text()).not.toBe("Unknown room");
});

test("basement disco ball compounds every tap, pops at the cap and expires from the last tap", () => {
  let now = 100_000;
  let ball = readDiscoBall(null);
  for (let i = 1; i <= 16; i++) {
    now += 250;
    ball = growDiscoBall(ball, now);
    expect(discoRadius(ball, now)).toBeCloseTo(0.43 * 1.05 ** i, 6);
  }
  expect(discoPopTime(ball, now)).toBe(now);
  expect(discoRadius(ball, now + 200)).toBe(0.43);
  ball = growDiscoBall(ball, now + 300);
  expect(ball.clicks).toBe(1);
  now += 30_000;
  ball = growDiscoBall(ball, now);
  expect(ball.clicks).toBe(2);
  expect(discoRadius(ball, now + 29_999)).toBeCloseTo(0.43 * 1.05 ** 2);
  expect(discoPopTime(ball, now + 30_000)).toBe(now + 30_000);
  expect(discoRadius(ball, now + 30_000)).toBe(0.43);
  expect(growDiscoBall(ball, now + 30_001).clicks).toBe(1);
});

test("basement disco ball serializes simultaneous taps and shares the snapshot with late arrivals", async () => {
  const a = await open("basement");
  const b = await open("basement");
  const tap = { type: "ns_state_set", namespace: "basement", key: "discoBall", value: "grow" } as const;
  const updates = (messages: ServerMessage[]) => messages.flatMap(m =>
    m.type === "ns_state_updated" && m.key === tap.key ? [m.value] : []);
  try {
    for (const [guest, name] of [[a, "Pip"], [b, "Jun"]] as const) {
      guest.send({ type: "join", name, color: "#387779", hatColor: "#97435a" });
    }
    await expect.poll(() => a.messages.filter(m => m.type === "player_joined").length).toBe(2);
    a.send({ ...tap, value: { clicks: 15, clickedAt: Date.now(), poppedAt: 0 } });
    a.send(tap);
    b.send(tap);
    for (const guest of [a, b]) {
      await expect.poll(() => updates(guest.messages)).toMatchObject([{ clicks: 1 }, { clicks: 2 }]);
    }
    expect(updates(a.messages)).toEqual(updates(b.messages));
    const late = await open("basement");
    late.socket.close();
    expect(late.welcome.message).toMatchObject({ roomState: { basement: { discoBall: updates(a.messages)[1] } } });
  } finally {
    a.socket.close();
    b.socket.close();
  }
});

test("cooler pours use the latest step even before the player relay", async () => {
  const guest = await open("beach");
  try {
    const pour = { type: "ns_event", namespace: "water-cooler", event: "pour" } as const;
    guest.send({
      type: "join", name: "Pip", color: "#387779", hatColor: "#97435a",
      position: [7.07, 0, -4], rotationY: 0,
    });
    guest.send({ type: "update_profile", heldItem: "Lemonade" });
    guest.send({ ...pour, payload: "Lemonade" });
    guest.send({ type: "move", position: [7.07, 0, -4.15], rotationY: 0 });
    guest.send({ type: "update_profile", heldItem: "Ice water" });
    guest.send({ ...pour, payload: "Lemonade" });
    guest.send({ ...pour, payload: "Ice water" });
    guest.send({ ...pour, payload: "Ice water" });
    guest.send({ type: "ns_event", namespace: "beach", event: "done", payload: null });
    await expect.poll(() => guest.messages.some(m => m.type === "ns_event" && m.event === "done")).toBe(true);
    expect(guest.messages.flatMap(m => m.type === "ns_event" && m.event === "pour" ? [m.payload] : []))
      .toEqual(["Ice water"]);
  } finally {
    guest.socket.close();
  }
});

test("two guests can use the same tap back to back", async () => {
  const pip = await open("beach");
  const jun = await open("beach");
  try {
    for (const [guest, name] of [[pip, "Pip"], [jun, "Jun"]] as const) {
      guest.send({
        type: "join", name, color: "#387779", hatColor: "#97435a",
        position: [7.07, 0, -4.3], rotationY: 0,
      });
      guest.send({ type: "update_profile", heldItem: "Lemonade" });
    }
    await expect.poll(() => pip.messages.filter(m => m.type === "player_joined").length).toBe(2);
    const pour = { type: "ns_event", namespace: "water-cooler", event: "pour", payload: "Lemonade" } as const;
    pip.send(pour);
    jun.send(pour);
    for (const guest of [pip, jun]) {
      await expect.poll(() => new Set(guest.messages.flatMap(m =>
        m.type === "ns_event" && m.event === "pour" ? [m.senderId] : [])).size).toBe(2);
    }
  } finally {
    pip.socket.close();
    jun.socket.close();
  }
});

test("room weather is anonymous, condition-only, room-scoped and rate limited across guests", async () => {
  const pip = await open("town-square");
  const jun = await open("town-square");
  const write = { type: "ns_state_set", namespace: "town-square", key: "roomWeather", value: "rain" } as const;
  try {
    pip.send(write);
    for (const [guest, name] of [[pip, "Pip"], [jun, "Jun"]] as const) {
      guest.send({ type: "join", name, color: "#387779", hatColor: "#97435a", position: [0, 0, 3], rotationY: 0 });
    }
    await expect.poll(() => pip.messages.filter(m => m.type === "player_joined").length).toBe(2);
    pip.send({ ...write, namespace: "guestbook", value: "custom" });
    pip.send({ ...write, value: { condition: "snow", latitude: 42 } });
    pip.send({ ...write, value: "unsupported" });
    pip.send({ ...write, value: "snow" });
    const updates = () => jun.messages.filter(m => m.type === "ns_state_updated" && m.namespace === "town-square" && m.key === "roomWeather");
    await expect.poll(updates).toHaveLength(1);
    jun.send(write);
    jun.send({ type: "ns_event", namespace: "town-square", event: "done", payload: null });
    await expect.poll(() => jun.messages.some(m => m.type === "ns_event" && m.event === "done")).toBe(true);
    const value = { condition: "snow", changedAt: expect.any(Number) };
    expect(updates()).toEqual([{ ...write, type: "ns_state_updated", senderId: "server", value }]);
    const late = await open("town-square");
    late.socket.close();
    const welcome = late.welcome.message;
    expect(welcome.type === "welcome" && welcome.roomState["town-square"]?.roomWeather).toEqual(value);
    expect(welcome.type === "welcome" && welcome.roomState.guestbook?.roomWeather).toBe("custom");
  } finally {
    pip.socket.close();
    jun.socket.close();
  }
});

test("lobby presence for an unknown room is ignored", async () => {
  const lobby = new WebSocket(`ws://127.0.0.1:${worker.port}/parties/world-server/lobby`);
  const events: string[] = [];
  lobby.addEventListener("message", (event) => events.push(event.data));
  await once(lobby, "open");
  lobby.send(JSON.stringify({
    type: "presence", roomSlug: "not-a-real-room", playerId: "p", token: crypto.randomUUID(),
  }));
  await sleep(500);
  expect(events).toEqual([]);
  lobby.close();
});

test("live state accepts only joined guests and registered namespaces within per-module quotas", async () => {
  test.setTimeout(30_000);
  const mallory = await open("arcade");
  const errors = () => mallory.messages.filter((m) => m.type === "error").map((m) => m.type === "error" && m.code);
  const updates = () => mallory.messages.filter((m) => m.type === "ns_state_updated");

  // Not joined yet: ignored outright, even for a registered module.
  mallory.send({ type: "ns_state_set", namespace: "bar-counter", key: "junk", value: "x" });
  mallory.send({ type: "join", name: "Mallory", color: "#387779", hatColor: "#97435a", position: [0, 0, 3], rotationY: 0 } as ClientMessage);
  await expect.poll(() => mallory.messages.some((m) => m.type === "player_joined")).toBe(true);
  expect(updates()).toEqual([]);

  // 65 distinct unregistered namespaces, paced under the per-connection rate limit.
  for (let i = 0; i < 65; i++) {
    mallory.send({ type: "ns_state_set", namespace: `junk-${i}`, key: "k", value: "x".repeat(100) });
    if (i % 15 === 14) await sleep(1100);
  }
  await expect.poll(() => errors().filter((code) => code === "UNKNOWN_NAMESPACE").length).toBe(65);
  expect(updates()).toEqual([]);
  await sleep(1100);

  // A registered module can still save, and its byte budget is its own.
  const big = "x".repeat(8000);
  for (let i = 0; i < 9; i++) mallory.send({ type: "ns_state_set", namespace: "record-player", key: `k${i}`, value: big });
  await expect.poll(() => errors().filter((code) => code === "NAMESPACE_FULL").length).toBe(1);
  // Filling the room's own namespace can't disable its light switch.
  for (let i = 0; i < 9; i++) mallory.send({ type: "ns_state_set", namespace: "arcade", key: `k${i}`, value: big });
  await expect.poll(() => errors().filter((code) => code === "NAMESPACE_FULL").length).toBe(2);
  await sleep(1100);
  mallory.send({ type: "ns_state_set", namespace: "arcade", key: "overheadLightsOn", value: false });
  await expect.poll(() => updates().some((m) => m.type === "ns_state_updated" && m.key === "overheadLightsOn")).toBe(true);
  mallory.send({ type: "ns_state_set", namespace: "bar-counter", key: "bartender", value: { id: "maple" } });
  await expect.poll(() => updates().some((m) => m.type === "ns_state_updated" && m.namespace === "bar-counter")).toBe(true);

  const alice = await open("arcade");
  const welcome = alice.welcome.message;
  expect(welcome.type === "welcome" && Object.keys(welcome.roomState).sort()).toEqual(["arcade", "bar-counter", "record-player"]);
  expect(alice.welcome.bytes).toBeLessThan(3 * 70 * 1024);
  mallory.socket.close();
  alice.socket.close();
});

test("the light switch, weather and disco ball work independently of the room's guest key quota", async () => {
  test.setTimeout(30_000);
  const guest = await open("basement");
  const full = () => guest.messages.filter((m) => m.type === "error" && m.code === "NAMESPACE_FULL").length;
  guest.send({ type: "join", name: "Guest", color: "#387779", hatColor: "#97435a", position: [0, 0, 3], rotationY: 0 } as ClientMessage);
  await expect.poll(() => guest.messages.some((m) => m.type === "player_joined")).toBe(true);
  guest.send({ type: "ns_state_set", namespace: "basement", key: "overheadLightsOn", value: false });
  for (let i = 0; i < 33; i++) {
    guest.send({ type: "ns_state_set", namespace: "basement", key: `k${i}`, value: i });
    if (i % 14 === 13) await sleep(1100);
  }
  await expect.poll(full).toBe(1);
  guest.send({ type: "ns_state_set", namespace: "basement", key: "roomWeather", value: "cloudy" });
  guest.send({ type: "ns_state_set", namespace: "basement", key: "discoBall", value: "grow" });
  await expect.poll(() => guest.messages.some(m => m.type === "ns_state_updated" && m.key === "discoBall")).toBe(true);
  const updated = guest.messages.filter((m) => m.type === "ns_state_updated").map((m) => m.type === "ns_state_updated" && m.key);
  expect(updated).toContain("overheadLightsOn");
  expect(updated).toContain("roomWeather");
  expect(updated).toContain("k31");
  expect(updated).not.toContain("k32");
  guest.socket.close();
});

test("only the guest adding firewood gets credit for the accepted log", async () => {
  const guest = await open("tavern");
  const observer = await open("tavern");
  try {
    guest.send({ type: "join", name: "Jun", color: "#387779", hatColor: "#97435a", position: [0, 0, 3], rotationY: 0 } as ClientMessage);
    guest.send({ type: "stoke" });
    guest.send({ type: "stoke" });
    const logs = (client: typeof guest) => client.messages.filter(m => m.type === "hearth_stoked");
    await expect.poll(() => logs(guest)).toEqual([{ type: "hearth_stoked", hearth: expect.any(Object), byYou: true }]);
    const welcome = guest.welcome.message;
    if (welcome.type !== "welcome") throw new Error("Missing welcome");
    await expect.poll(() => logs(observer)).toEqual([{
      type: "hearth_stoked", hearth: logs(guest)[0].hearth, senderId: welcome.selfId,
    }]);
  } finally {
    guest.socket.close();
    observer.socket.close();
  }
});

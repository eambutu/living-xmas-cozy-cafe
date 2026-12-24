import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test } from "@playwright/test";
import { unstable_dev } from "wrangler";
import { changeBarista } from "../party/barista";
import { MAX_STRIDE, newStride, stride } from "../party/movement";
import type { PlayerState, ServerMessage } from "../party/protocol";
import {
  COUNTER_CLOSED_CODE,
  COUNTER_CLOSED_KEY,
  initialSettings,
  requestOrder,
  sharedCounter,
  startStaffOrder,
  traySlots,
} from "../party/servings";
import { reconcileAuthoritativePlayer } from "../src/core/reconcilePlayer";

const behindCounter = [3.43, 0, -4.99] as const;

function guest(id: string, position: PlayerState["position"] = [...behindCounter]): PlayerState {
  return {
    id, heldItem: null, role: null, position, rotationY: 0,
    name: id, color: "#333333", hatColor: "#333333", joinedAt: 0,
  };
}

test("the barista claim behaves like the lighter: free claims, holder-only release", () => {
  const players = new Map(["pip", "jun"].map((id) => [id, guest(id)]));
  const pip = changeBarista(null, "pip", true, players);
  expect(pip).toBe("pip");
  expect(changeBarista(pip, "jun", true, players)).toBe("pip");
  expect(changeBarista(pip, "jun", false, players)).toBe("pip");
  expect(changeBarista(pip, "pip", false, players)).toBeNull();
  // Unknown or prototype IDs and guests out front cannot hold the counter.
  expect(changeBarista(null, "constructor", true, players)).toBeNull();
  players.set("june", guest("june", [5.4, 0, -1.9]));
  expect(changeBarista(null, "june", true, players)).toBeNull();
  // A holder who stepped away or left frees it for the next guest.
  players.get("pip")!.away = true;
  expect(changeBarista(pip, "jun", true, players)).toBe("jun");
  expect(changeBarista("gone", "jun", true, players)).toBe("jun");
});

test("orders only advance through the room", () => {
  const ticket = { id: "t1", source: "bar-counter", item: "Espresso", phase: "ready" } as const;
  const pip = guest("pip");
  expect(requestOrder(pip, ticket)).toEqual({ ...ticket, phase: "preparing" });
  expect(requestOrder(pip, ticket, "jun")).toEqual({ ...ticket, phase: "queued" });
  expect(requestOrder(pip, { ...ticket, item: "Old souvenir" })).toBeUndefined();
  const machine = { ...ticket, stationId: "espresso-machine", direct: true };
  expect(requestOrder(pip, machine, pip.id)).toBeUndefined();
  const brewer = guest("pip", [2.182, 0, -5.01]);
  expect(requestOrder(brewer, ticket, pip.id)).toBeUndefined();
  const pour = requestOrder(brewer, machine, pip.id);
  expect(pour).toMatchObject({ direct: false, phase: "preparing", handoff: { baristaId: pip.id } });
  expect(requestOrder(brewer, machine, pip.id, { players: [{ ...guest("jun"), order: pour }] })).toBeUndefined();
  expect(requestOrder({ ...pip, heldItem: "Espresso" }, ticket)).toBeUndefined();
  const queued = { ...pip, order: { ...ticket, phase: "queued" as const } };
  expect(requestOrder(queued, { ...ticket, phase: "preparing" }, "jun")).toBeUndefined();
  expect(requestOrder(queued, { ...ticket, phase: "preparing" })).toEqual({ ...ticket, phase: "preparing" });
  expect(requestOrder(queued, null)).toBeNull();
  const preparing = { ...pip, order: { ...ticket, phase: "preparing" as const } };
  expect(requestOrder(preparing, ticket)).toBeUndefined();
  expect(requestOrder(preparing, null)).toBeUndefined();

  // Closed counter rejects new regular and direct orders, while still allowing
  // accepted queued tickets to start when unstaffed or cancel.
  expect(requestOrder(pip, ticket, undefined, { counterClosed: true })).toBeUndefined();
  expect(requestOrder(pip, ticket, "jun", { counterClosed: true })).toBeUndefined();
  expect(requestOrder(pip, { ...ticket, direct: true }, undefined, { counterClosed: true })).toBeUndefined();
  expect(requestOrder(queued, { ...ticket, phase: "preparing" }, undefined, { counterClosed: true })).toEqual({
    ...ticket, phase: "preparing",
  });
  expect(requestOrder(queued, null, "jun", { counterClosed: true })).toBeNull();
  expect(requestOrder(pip, ticket, undefined, { counterClosed: false })).toEqual({ ...ticket, phase: "preparing" });
});

test("staff brews wait for a counter spot, counting both placed dishes and tickets", () => {
  const brewer = guest("pip", [2.182, 0, -5.01]);
  const ticket = { id: "new", source: sharedCounter, item: "Espresso", phase: "queued", stationId: "espresso-machine" } as const;
  const settings = initialSettings();
  settings.tray = { id: "dish", item: "Butter Croissant" };
  const players: PlayerState[] = Array.from({ length: 5 }, (_, i) => ({
    ...guest(String(i)), order: { ...ticket, id: String(i), phase: i === 0 ? "preparing" : "ready" },
  }));
  players.push({ ...guest("jun"), order: ticket });
  const personal = () => requestOrder(brewer, ticket, brewer.id, { settings, players });
  const forGuest = () => startStaffOrder(ticket, brewer, ticket.stationId, players, settings);
  expect(personal()).toBeUndefined();
  expect(forGuest()).toBeUndefined();
  settings.tray = null;
  expect(personal()?.handoff?.baristaId).toBe(brewer.id);
  expect(forGuest()?.handoff?.baristaId).toBe(brewer.id);
});

test("client reconciliation adopts authoritative order and held item without rewinding bites or handoffs", () => {
  const preparing = { id: "t1", source: "bar-counter", item: "Espresso", phase: "preparing" as const };
  const ready = { ...preparing, phase: "ready" as const };
  const pip = guest("pip");

  // Refused cancel: client cleared order locally, server still has it preparing.
  expect(reconcileAuthoritativePlayer(
    { ...pip, order: null },
    { ...pip, order: preparing },
  )).toEqual({ order: preparing });

  // Ready-order mismatch: client shows ready, server says preparing or null + different held item.
  expect(reconcileAuthoritativePlayer(
    { ...pip, order: ready, heldItem: null },
    { ...pip, order: preparing, heldItem: null },
  )).toEqual({ order: preparing });
  expect(reconcileAuthoritativePlayer(
    { ...pip, order: ready, heldItem: null, activity: "book" },
    { ...pip, order: null, heldItem: "Matcha Latte", portionsLeft: 2 },
  )).toEqual({ order: null, heldItem: "Matcha Latte", portionsLeft: 2, activity: null });

  // Reconnect snapshot adopts authoritative state, but preserves a committed handoff pickup.
  expect(reconcileAuthoritativePlayer(
    { ...pip, order: ready, heldItem: "Espresso" },
    { ...pip, order: null, heldItem: null },
    { snapshot: true },
  )).toEqual({ order: null, heldItem: null, portionsLeft: undefined });
  expect(reconcileAuthoritativePlayer(
    { ...pip, order: ready, heldItem: "Hot Cocoa", portionsLeft: 2 },
    { ...pip, order: null, heldItem: null },
    { snapshot: true, preserveHeldItem: true },
  )).toEqual({ order: null });

  // Incremental echoes never rewind a local bite upward or restore a 0-portion finished cup.
  expect(reconcileAuthoritativePlayer(
    { ...pip, heldItem: "Hot Cocoa", portionsLeft: 2 },
    { ...pip, heldItem: "Hot Cocoa", portionsLeft: 3 },
  )).toBeNull();
  expect(reconcileAuthoritativePlayer(
    { ...pip, heldItem: "Hot Cocoa", portionsLeft: 3 },
    { ...pip, heldItem: "Hot Cocoa", portionsLeft: 2 },
  )).toEqual({ portionsLeft: 2 });
  expect(reconcileAuthoritativePlayer(
    { ...pip, heldItem: null },
    { ...pip, heldItem: "Hot Cocoa", portionsLeft: 0 },
  )).toBeNull();
});

test("movement cannot outpace walking", () => {
  const state = newStride(0);
  expect(stride([0, 0, 0], [3, 0, 4], state, 0)).toEqual({ position: [3, 0, 4], waitMs: 0 });
  const jump = stride([3, 0, 4], [3, 0, 104], state, 50);
  expect(jump.position[2]).toBeLessThan(4 + MAX_STRIDE);
  expect(jump.waitMs).toBeGreaterThan(10_000);
  // Steady walking at 4.6 m/s in 50 ms steps is never held back.
  const walk = newStride(0);
  let z = 0;
  for (let t = 50; t <= 5000; t += 50) {
    const next = stride([0, 0, z], [0, 0, z + 0.23], walk, t);
    expect(next.waitMs).toBe(0);
    z += 0.23;
  }
});

type Frame = ServerMessage;

async function connect(port: number, join: Record<string, unknown>, id?: string) {
  const query = id ? `?_pk=${encodeURIComponent(id)}` : "";
  const socket = new WebSocket(`ws://127.0.0.1:${port}/parties/cozy-room-server/tavern${query}`);
  const frames: Frame[] = [];
  socket.addEventListener("message", (event) => frames.push(JSON.parse(event.data)));
  await once(socket, "open");
  const send = (msg: Record<string, unknown>) => socket.send(JSON.stringify(msg));
  send({ type: "join", name: "Guest", color: "#333333", hatColor: "#333333", ...join });
  await expect.poll(() => frames.some((frame) => frame.type === "welcome")).toBe(true);
  const welcome = frames.find((frame) => frame.type === "welcome") as Extract<Frame, { type: "welcome" }>;
  return { socket, frames, send, id: welcome.selfId, welcome };
}

function latest(frames: Frame[], id: string) {
  return frames.findLast((frame): frame is Extract<Frame, { type: "player_updated" }> =>
    frame.type === "player_updated" && frame.player.id === id)?.player;
}

test("the room ignores spoofed dishes, tickets, roles and jumps", async () => {
  test.setTimeout(60_000);
  const worker = await unstable_dev("party/room.ts", {
    port: 0, persist: false, logLevel: "error",
    experimental: { disableExperimentalWarning: true, disableDevRegistry: true },
  });
  const sockets: WebSocket[] = [];
  try {
    const observer = await connect(worker.port, { position: [0, 0, 3] });
    sockets.push(observer.socket);
    const denied = (frames: Frame[]) => frames.filter((frame) => frame.type === "serving_denied").length;

    // A real pickup can be put down, a recipe typed into the profile cannot.
    const pip = await connect(worker.port, { position: [1.42, 0, 1.84] });
    sockets.push(pip.socket);
    pip.send({ type: "take_dish", slot: "east-left", id: "cocoa", transferId: "take-1" });
    pip.send({ type: "set_down", slot: "east-front", transferId: "put-1" });
    await expect.poll(() => observer.frames.filter((frame) => frame.type === "serving_changed").length).toBe(2);
    pip.send({ type: "update_profile", heldItem: "Espresso", role: "bartender" });
    pip.send({ type: "set_down", slot: "east-left", transferId: "put-2" });
    await expect.poll(() => denied(pip.frames)).toBe(1);
    expect(latest(observer.frames, pip.id)).toMatchObject({ heldItem: null, role: null });

    // Carrying a recipe in from elsewhere does not mint one in this room.
    const carried = await connect(worker.port, { position: [1.42, 0, 1.84], heldItem: "Espresso", role: "bartender" });
    sockets.push(carried.socket);
    await expect.poll(() => observer.frames.find((frame) => frame.type === "player_joined" && frame.player.id === carried.id))
      .toMatchObject({ player: { heldItem: "Espresso", role: null } });
    carried.send({ type: "set_down", slot: "east-left", transferId: "put-3" });
    await expect.poll(() => denied(carried.frames)).toBe(1);
    await expect.poll(() => latest(carried.frames, carried.id)?.heldItem).toBe("Espresso");

    // A burst still gets one denial per transfer, but only one overflow correction.
    for (let i = 0; i < 30; i++) {
      carried.send({ type: "set_down", slot: "east-left", transferId: `burst-${i}` });
    }
    await expect.poll(() => denied(carried.frames)).toBe(31);
    const corrections = carried.frames.filter(frame => frame.type === "player_updated" && frame.player.id === carried.id);
    expect(corrections.length).toBeGreaterThanOrEqual(21);
    expect(corrections.length).toBeLessThanOrEqual(22);

    // A ticket sent as ready is only being prepared, so leaving drops it.
    const june = await connect(worker.port, { position: [0, 0, 3] });
    june.send({ type: "update_profile", order: { id: "t1", source: "bar-counter", item: "Espresso", phase: "ready" } });
    await expect.poll(() => latest(observer.frames, june.id)?.order?.phase).toBe("preparing");
    june.socket.close();
    await expect.poll(() => observer.frames.some((frame) => frame.type === "player_left" && frame.id === june.id)).toBe(true);
    expect(observer.frames.filter((frame) => frame.type === "serving_changed")).toHaveLength(2);
    const late = await connect(worker.port, { position: [0, 0, 3] });
    sockets.push(late.socket);
    for (const slot of traySlots) expect(late.welcome.settings?.[slot]).toEqual(initialSettings()[slot]);

    // A teleport is capped at a few steps.
    pip.send({ type: "move", position: [150, 0, 150], rotationY: 0 });
    await expect.poll(() => latest(observer.frames, pip.id)?.position[0]).toBeDefined();
    const [x, , z] = latest(observer.frames, pip.id)!.position;
    expect(Math.hypot(x - 1.42, z - 1.84)).toBeLessThanOrEqual(MAX_STRIDE + 0.01);
  } finally {
    for (const socket of sockets) socket.close();
    await worker.stop();
  }
});

test("gait and coast reach peers and late joiners, and removing skates clears coast", async () => {
  const worker = await unstable_dev("party/room.ts", {
    port: 0, persist: false, logLevel: "error",
    experimental: { disableExperimentalWarning: true, disableDevRegistry: true },
  });
  const sockets: WebSocket[] = [];
  try {
    const observer = await connect(worker.port, {});
    sockets.push(observer.socket);
    const actor = await connect(worker.port, { gait: "fly" });
    sockets.push(actor.socket);
    const current = () => latest(observer.frames, actor.id);
    const move = { type: "move", position: [0, 0, 3], rotationY: 0, walking: true, coasting: true };
    actor.send(move);
    await expect.poll(current).toMatchObject({ gait: "walk" });
    expect(current()?.coasting).toBeUndefined();
    actor.send({ type: "set_gait", gait: "skate" });
    await expect.poll(current).toMatchObject({ gait: "skate" });
    actor.send({ type: "set_gait", gait: "fly" });
    actor.send(move);
    await expect.poll(current).toMatchObject({ gait: "skate", coasting: true });
    const late = await connect(worker.port, {});
    sockets.push(late.socket);
    expect(late.welcome.players[actor.id]).toMatchObject({ gait: "skate", coasting: true });
    actor.send({ type: "set_gait", gait: "walk" });
    await expect.poll(current).toMatchObject({ gait: "walk" });
    expect(current()?.coasting).toBeUndefined();
  } finally {
    for (const socket of sockets) socket.close();
    await worker.stop();
  }
});

test("a coalesced jump and walk retain the server's continuity boundary", async () => {
  const worker = await unstable_dev("party/room.ts", {
    port: 0, persist: false, logLevel: "error",
    experimental: { disableExperimentalWarning: true, disableDevRegistry: true },
  });
  const sockets: WebSocket[] = [];
  try {
    const observer = await connect(worker.port, {});
    sockets.push(observer.socket);
    const actor = await connect(worker.port, { position: [5.8, 0, -4.99], walkEpoch: 99 });
    sockets.push(actor.socket);
    const updates = () => observer.frames.filter((f) => f.type === "player_updated" && f.player.id === actor.id);
    const current = () => latest(observer.frames, actor.id);
    const step = (x: number, walking?: boolean, seatId?: string | null) => actor.send({
      type: "move", position: [x, 0, -4.99], rotationY: 0, walking, seatId, walkEpoch: 99,
    });
    // The first move opens the relay interval. Only the last of the next
    // two moves is sent, but the intervening station change must survive.
    step(5.72, true);
    step(3.43, false, null);
    step(3.53, true);
    await expect.poll(current).toMatchObject({ position: [3.53, 0, -4.99], walking: true, walkEpoch: 1 });
    expect(updates()).toMatchObject([
      { player: { walking: true, walkEpoch: 0 } },
      { player: { walking: true, walkEpoch: 1 } },
    ]);
    step(3.6, true, null);
    actor.send({ type: "update_profile", name: "Pip", walkEpoch: 99 });
    await expect.poll(current).toMatchObject({ position: [3.6, 0, -4.99], name: "Pip", walkEpoch: 1 });
    step(3.6, true, "stool");
    await expect.poll(current).toMatchObject({ seatId: "stool", walking: false, walkEpoch: 2 });
    step(3.7, true, null);
    await expect.poll(current).toMatchObject({ seatId: null, walking: false, walkEpoch: 3 });
    step(3.8);
    await expect.poll(current).toMatchObject({ position: [3.8, 0, -4.99] });
    expect(current()?.walking).toBeUndefined();

    // A marker cannot bypass the stride budget. Delayed delivery must
    // preserve the same epoch, including in a new observer's welcome.
    const before = updates().length;
    step(-5, true);
    await expect.poll(current).toMatchObject({ position: [-5, 0, -4.99], walking: true, walkEpoch: 4 });
    expect(updates().slice(before)[0]).toMatchObject({ player: { walking: true, walkEpoch: 4 } });
    expect(updates().length - before).toBeGreaterThan(1);
    const late = await connect(worker.port, {});
    sockets.push(late.socket);
    expect(late.welcome.players[actor.id]).toMatchObject({ walking: true, walkEpoch: 4 });
  } finally {
    for (const socket of sockets) socket.close();
    await worker.stop();
  }
});

test("the room owns the barista claim", async () => {
  test.setTimeout(60_000);
  const worker = await unstable_dev("party/room.ts", {
    port: 0, persist: false, logLevel: "error",
    experimental: { disableExperimentalWarning: true, disableDevRegistry: true },
  });
  const sockets: WebSocket[] = [];
  const claim = (value: unknown) => ({ type: "ns_state_set", namespace: "bar-counter", key: "bartender", value });
  const order = (id: string) => ({ type: "update_profile", order: { id, source: "bar-counter", item: "Espresso", phase: "queued" } });
  try {
    const front = await connect(worker.port, { position: [5.4, 0, -1.9] });
    sockets.push(front.socket);
    // A forged claim naming a prototype key neither sticks nor queues orders.
    front.send(claim({ playerId: "constructor", playerName: "Ghost" }));
    front.send(order("t1"));
    await expect.poll(() => latest(front.frames, front.id)?.order?.phase).toBe("preparing");
    const late = await connect(worker.port, { position: [0, 0, 3] });
    sockets.push(late.socket);
    expect(late.welcome.roomState["bar-counter"]?.bartender).toBeNull();

    const pip = await connect(worker.port, { position: [2.182, 0, -5.01] });
    const jun = await connect(worker.port, { position: [2.182, 0, -5.01] });
    sockets.push(pip.socket);
    sockets.push(jun.socket);
    pip.send(claim({ playerId: pip.id, playerName: "Pip" }));
    await expect.poll(() => latest(late.frames, pip.id)?.role).toBe("bartender");
    jun.send(claim({ playerId: jun.id, playerName: "Jun" }));
    jun.send(claim(null));
    await expect.poll(() => jun.frames.filter((frame) => frame.type === "ns_state_updated").length).toBeGreaterThanOrEqual(3);
    expect(latest(late.frames, jun.id)?.role ?? null).toBeNull();

    // Queued tickets wait for the barista, and only the barista starts them.
    late.send(order("t2"));
    await expect.poll(() => latest(front.frames, late.id)?.order?.phase).toBe("queued");
    late.send({ type: "update_profile", order: { id: "t2", source: "bar-counter", item: "Espresso", phase: "preparing" } });
    const serve = { type: "ns_event", namespace: "bar-counter", event: "order_served",
      payload: { guestId: late.id, orderId: "t2", stationId: "espresso-machine" } };
    jun.send(serve);
    pip.send({ ...serve, payload: { guestId: late.id, orderId: "t2" } });
    // Wait for the room to process Jun's attempt before Pip can mask a bad authorization.
    jun.send({ type: "ns_event", namespace: "bar-counter", event: "probe", payload: null });
    await expect.poll(() => front.frames.some(frame => frame.type === "ns_event" && frame.event === "probe")).toBe(true);
    expect(latest(front.frames, late.id)?.order?.phase).toBe("queued");
    pip.send(serve);
    await expect.poll(() => latest(front.frames, late.id)?.order?.phase).toBe("preparing");
    const updates = front.frames.filter((frame) => frame.type === "player_updated" && frame.player.id === late.id);
    const phases = updates.map((frame) => frame.type === "player_updated" && frame.player.order?.phase);
    expect(phases.filter((phase, i) => phase !== phases[i - 1])).toEqual(["queued", "preparing"]);
    expect(latest(front.frames, late.id)?.order).toMatchObject({
      direct: false, stationId: "espresso-machine", handoff: { baristaId: pip.id },
    });

    // Leaving frees the counter for the next guest.
    pip.socket.close();
    await expect.poll(() => late.frames.findLast((frame) => frame.type === "ns_state_updated")).toMatchObject({ value: null });
    jun.send(claim({ playerId: jun.id, playerName: "Jun" }));
    await expect.poll(() => latest(late.frames, jun.id)?.role).toBe("bartender");
    await expect.poll(() => latest(front.frames, late.id)?.order?.phase, { timeout: 10_000 }).toBe("ready");
  } finally {
    for (const socket of sockets) socket.close();
    await worker.stop();
  }
});

test("same-seat reconnect preserves activity atomically while keeping room authority", async () => {
  test.setTimeout(60_000);
  const worker = await unstable_dev("party/room.ts", {
    port: 0, persist: false, logLevel: "error",
    experimental: { disableExperimentalWarning: true, disableDevRegistry: true },
  });
  const sockets: WebSocket[] = [];
  const eastLeft: [number, number, number] = [1.42, 0, 1.84];
  const eastRight: [number, number, number] = [4.02, 0, 3.62];
  try {
    const observer = await connect(worker.port, { position: [0, 0, 3] });
    sockets.push(observer.socket);

    const pip = await connect(worker.port, { position: eastLeft });
    sockets.push(pip.socket);
    pip.send({ type: "move", position: eastLeft, rotationY: 0, seatId: "east-left" });
    pip.send({ type: "set_activity", seatId: "east-left", activity: "laptop" });
    await expect.poll(() => latest(observer.frames, pip.id)).toMatchObject({ seatId: "east-left", activity: "laptop" });

    // A same-seat move preserves the activity, while changing seats or standing clears it.
    pip.send({ type: "move", position: eastLeft, rotationY: 0.2, seatId: "east-left" });
    await expect.poll(() => latest(observer.frames, pip.id)?.rotationY).toBeCloseTo(0.2);
    expect(latest(observer.frames, pip.id)).toMatchObject({ seatId: "east-left", activity: "laptop" });

    pip.send({ type: "move", position: eastRight, rotationY: 0, seatId: "east-right" });
    await expect.poll(() => latest(observer.frames, pip.id)).toMatchObject({ seatId: "east-right", activity: null });
    pip.send({ type: "set_activity", seatId: "east-right", activity: "journal" });
    await expect.poll(() => latest(observer.frames, pip.id)).toMatchObject({ seatId: "east-right", activity: "journal" });
    pip.send({ type: "move", position: [0, 0, 3], rotationY: 0, seatId: null });
    await expect.poll(() => latest(observer.frames, pip.id)).toMatchObject({ seatId: null, activity: null });

    // Disconnect and reconnect on the same seat with an atomic move(activity) followed
    // by an update_profile echo: neither self nor observer sees an intermediate null activity.
    const pipId = pip.id;
    pip.socket.close();
    await expect.poll(() => observer.frames.some((frame) => frame.type === "player_left" && frame.id === pipId)).toBe(true);
    const observerBefore = observer.frames.length;

    const reconnected = await connect(worker.port, { position: eastLeft, away: true }, pipId);
    sockets.push(reconnected.socket);
    reconnected.send({ type: "move", position: eastLeft, rotationY: 0, seatId: "east-left", activity: "laptop" });
    reconnected.send({ type: "update_profile", order: { id: "t-reconnect", source: "bar-counter", item: "Espresso", phase: "queued" } });

    await expect.poll(() => latest(reconnected.frames, pipId)).toMatchObject({
      seatId: "east-left", activity: "laptop", order: { id: "t-reconnect", phase: "preparing" },
    });
    await expect.poll(() => latest(observer.frames, pipId)).toMatchObject({
      seatId: "east-left", activity: "laptop", order: { id: "t-reconnect", phase: "preparing" },
    });
    const selfSeatUpdates = reconnected.frames.filter((frame) =>
      frame.type === "player_updated" && frame.player.id === pipId && frame.player.seatId === "east-left");
    const observerSeatUpdates = observer.frames.slice(observerBefore).filter((frame) =>
      frame.type === "player_updated" && frame.player.id === pipId && frame.player.seatId === "east-left");
    expect(selfSeatUpdates.length).toBeGreaterThan(0);
    expect(observerSeatUpdates.length).toBeGreaterThan(0);
    for (const frame of [...selfSeatUpdates, ...observerSeatUpdates]) {
      expect(frame.type === "player_updated" && frame.player.activity).toBe("laptop");
    }

    // Moving beyond table reach clears workspace activity even if seatId stays the same,
    // releasing the coaster reservation for other guests.
    reconnected.send({ type: "move", position: [0, 0, 0], rotationY: 0, seatId: "east-left" });
    await expect.poll(() => latest(reconnected.frames, pipId)).toMatchObject({
      seatId: "east-left", activity: null,
    });
    await expect.poll(() => latest(observer.frames, pipId)).toMatchObject({
      seatId: "east-left", activity: null,
    });

    // Room authority on reconnect: occupied seat is rejected.
    reconnected.socket.close();
    await expect.poll(() => observer.frames.filter((frame) => frame.type === "player_left" && frame.id === pipId).length).toBe(2);
    const taker = await connect(worker.port, { position: eastLeft });
    sockets.push(taker.socket);
    taker.send({ type: "move", position: eastLeft, rotationY: 0, seatId: "east-left" });
    await expect.poll(() => latest(observer.frames, taker.id)?.seatId).toBe("east-left");

    const blockedBefore = observer.frames.length;
    const blocked = await connect(worker.port, { position: eastLeft }, pipId);
    sockets.push(blocked.socket);
    blocked.send({ type: "move", position: eastLeft, rotationY: 0, seatId: "east-left", activity: "laptop" });
    await expect.poll(() => blocked.frames.some((frame) => frame.type === "error" && frame.code === "SEAT_TAKEN")).toBe(true);
    expect(latest(observer.frames.slice(blockedBefore), pipId)).toBeUndefined();
    taker.socket.close();
    await expect.poll(() => observer.frames.some((frame) => frame.type === "player_left" && frame.id === taker.id)).toBe(true);

    // Room authority on reconnect: a held item prevents restoring an activity.
    blocked.socket.close();
    await expect.poll(() => observer.frames.filter((frame) => frame.type === "player_left" && frame.id === pipId).length).toBe(3);
    const holding = await connect(worker.port, { position: eastLeft, heldItem: "Espresso" }, pipId);
    sockets.push(holding.socket);
    holding.send({ type: "move", position: eastLeft, rotationY: 0, seatId: "east-left", activity: "laptop" });
    await expect.poll(() => latest(holding.frames, pipId)).toMatchObject({
      seatId: "east-left", heldItem: "Espresso", activity: null,
    });
    holding.socket.close();
    await expect.poll(() => observer.frames.filter((frame) => frame.type === "player_left" && frame.id === pipId).length).toBe(4);

    // Room authority on reconnect: a full workspace rejects workspace activities (journal/laptop)
    // while still allowing lap activities like book.
    // The tea sofa uses lap journals. The first window stool has just one side coaster.
    const windowSeat: [number, number, number] = [-10, 0, -4.71];
    const helper = await connect(worker.port, { position: windowSeat });
    sockets.push(helper.socket);
    helper.send({ type: "take_dish", slot: "window-1", id: "cider", transferId: "fill-1" });
    await expect.poll(() => latest(helper.frames, helper.id)?.heldItem).toBe("Mulled Cider");
    helper.send({ type: "set_down", slot: "window-gap-0", transferId: "fill-2" });
    await expect.poll(() => latest(helper.frames, helper.id)?.heldItem).toBeNull();

    const fullTable = await connect(worker.port, { position: windowSeat, gait: "skate" }, pipId);
    sockets.push(fullTable.socket);
    fullTable.send({ type: "move", position: windowSeat, rotationY: 0, seatId: "window-0", activity: "journal" });
    await expect.poll(() => latest(fullTable.frames, pipId)).toMatchObject({ seatId: "window-0", activity: null, gait: "skate" });
    fullTable.send({ type: "move", position: windowSeat, rotationY: 0, seatId: "window-0", activity: "book" });
    await expect.poll(() => latest(fullTable.frames, pipId)).toMatchObject({ seatId: "window-0", activity: "book", gait: "skate" });
  } finally {
    for (const socket of sockets) socket.close();
    await worker.stop();
  }
});

test("a closed counter rejects new orders across the room until it reopens, while honoring accepted tickets", async () => {
  test.setTimeout(60_000);
  let disabled: string[] = [];
  const killSwitch = createServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ disabled }));
  });
  await new Promise<void>((resolve) => killSwitch.listen(0, "127.0.0.1", resolve));
  const killSwitchUrl = `http://127.0.0.1:${(killSwitch.address() as AddressInfo).port}/api/kill-switch`;

  const worker = await unstable_dev("party/room.ts", {
    port: 0,
    persist: false,
    logLevel: "error",
    vars: { KILL_SWITCH_URL: killSwitchUrl },
    experimental: { disableExperimentalWarning: true, disableDevRegistry: true },
  });
  const sockets: WebSocket[] = [];
  try {
    const barista = await connect(worker.port, { name: "Jun", position: [...behindCounter] });
    sockets.push(barista.socket);
    barista.send({
      type: "ns_state_set",
      namespace: sharedCounter,
      key: "bartender",
      value: { playerId: barista.id, playerName: "Jun" },
    });
    await expect.poll(() => latest(barista.frames, barista.id)?.role).toBe("bartender");

    const acceptedGuest = await connect(worker.port, { name: "Maple", position: [3.94, 0, -2.1] });
    sockets.push(acceptedGuest.socket);
    acceptedGuest.send({
      type: "update_profile",
      order: { id: "before-close", source: sharedCounter, item: "Hot Cocoa", phase: "queued" },
    });
    await expect.poll(() => latest(barista.frames, acceptedGuest.id)?.order).toMatchObject({
      id: "before-close",
      item: "Hot Cocoa",
      phase: "queued",
    });

    // Close the counter on the kill-switch; stale guests cannot place new orders.
    disabled = [sharedCounter];
    const lateGuest = await connect(worker.port, { name: "Pip", position: [3.94, 0, -2.1] });
    sockets.push(lateGuest.socket);

    lateGuest.send({
      type: "update_profile",
      order: { id: "during-close", source: sharedCounter, item: "Espresso", phase: "queued" },
    });
    await expect.poll(() =>
      lateGuest.frames.some((frame) => frame.type === "error" && frame.code === COUNTER_CLOSED_CODE),
    ).toBe(true);
    await expect.poll(() => latest(lateGuest.frames, lateGuest.id)?.order).toBeUndefined();
    await expect.poll(() =>
      barista.frames.some(
        (frame) =>
          frame.type === "ns_state_updated" &&
          frame.namespace === sharedCounter &&
          frame.key === COUNTER_CLOSED_KEY &&
          frame.value === true,
      ),
    ).toBe(true);

    // Direct station orders are also rejected while closed, and clients cannot spoof reopening.
    const errorsBeforeDirect = lateGuest.frames.filter(
      (frame) => frame.type === "error" && frame.code === COUNTER_CLOSED_CODE,
    ).length;
    lateGuest.send({
      type: "update_profile",
      order: { id: "direct-close", source: sharedCounter, item: "Butter Croissant", direct: true, phase: "preparing" },
    });
    await expect.poll(() =>
      lateGuest.frames.filter((frame) => frame.type === "error" && frame.code === COUNTER_CLOSED_CODE).length,
    ).toBe(errorsBeforeDirect + 1);
    expect(latest(lateGuest.frames, lateGuest.id)?.order).toBeUndefined();

    lateGuest.send({
      type: "ns_state_set",
      namespace: sharedCounter,
      key: COUNTER_CLOSED_KEY,
      value: false,
    });
    await expect.poll(() =>
      lateGuest.frames.filter(
        (frame) =>
          frame.type === "ns_state_updated" &&
          frame.namespace === sharedCounter &&
          frame.key === COUNTER_CLOSED_KEY &&
          frame.value === true,
      ).length,
    ).toBeGreaterThanOrEqual(2);

    // The ticket accepted before closure can still be served by the barista and collected.
    barista.send({
      type: "ns_event",
      namespace: sharedCounter,
      event: "order_served",
      payload: { guestId: acceptedGuest.id, orderId: "before-close", item: "Hot Cocoa" },
    });
    await expect.poll(() => latest(acceptedGuest.frames, acceptedGuest.id)?.order?.phase).toBe("preparing");
    await expect.poll(() => latest(acceptedGuest.frames, acceptedGuest.id)?.order?.phase, {
      timeout: 10_000,
    }).toBe("ready");

    acceptedGuest.send({
      type: "take_order",
      owner: acceptedGuest.id,
      id: "before-close",
      transferId: "collect-before-close",
    });
    await expect.poll(() => latest(acceptedGuest.frames, acceptedGuest.id)).toMatchObject({
      heldItem: "Hot Cocoa",
      order: null,
    });

    // Once the counter reopens, new orders are accepted again.
    disabled = [];
    lateGuest.send({
      type: "update_profile",
      order: { id: "after-reopen", source: sharedCounter, item: "Espresso", phase: "queued" },
    });
    await expect.poll(() => latest(lateGuest.frames, lateGuest.id)?.order).toMatchObject({
      id: "after-reopen",
      item: "Espresso",
      phase: "queued",
    });
    await expect.poll(() =>
      barista.frames.some(
        (frame) =>
          frame.type === "ns_state_updated" &&
          frame.namespace === sharedCounter &&
          frame.key === COUNTER_CLOSED_KEY &&
          frame.value === false,
      ),
    ).toBe(true);
  } finally {
    for (const socket of sockets) socket.close();
    await worker.stop();
    await new Promise<void>((resolve) => killSwitch.close(() => resolve()));
  }
});

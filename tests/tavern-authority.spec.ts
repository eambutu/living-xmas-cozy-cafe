import { once } from "node:events";
import { expect, test } from "@playwright/test";
import { unstable_dev } from "wrangler";
import { changeBarista } from "../party/barista";
import { MAX_STRIDE, newStride, stride } from "../party/movement";
import type { PlayerState, ServerMessage } from "../party/protocol";
import { initialSettings, requestOrder, traySlots } from "../party/servings";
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
  expect(requestOrder({ ...pip, heldItem: "Espresso" }, ticket)).toBeUndefined();
  const queued = { ...pip, order: { ...ticket, phase: "queued" as const } };
  expect(requestOrder(queued, { ...ticket, phase: "preparing" }, "jun")).toBeUndefined();
  expect(requestOrder(queued, { ...ticket, phase: "preparing" })).toEqual({ ...ticket, phase: "preparing" });
  expect(requestOrder(queued, null)).toBeNull();
  const preparing = { ...pip, order: { ...ticket, phase: "preparing" as const } };
  expect(requestOrder(preparing, ticket)).toBeUndefined();
  expect(requestOrder(preparing, null)).toBeUndefined();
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

async function connect(port: number, join: Record<string, unknown>) {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/parties/cozy-room-server/tavern`);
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

    const pip = await connect(worker.port, { position: [...behindCounter] });
    const jun = await connect(worker.port, { position: [...behindCounter] });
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
    jun.send({ type: "ns_event", namespace: "bar-counter", event: "order_served", payload: { guestId: late.id, orderId: "t2" } });
    // Wait for the room to process Jun's attempt before Pip can mask a bad authorization.
    jun.send({ type: "ns_event", namespace: "bar-counter", event: "probe", payload: null });
    await expect.poll(() => front.frames.some(frame => frame.type === "ns_event" && frame.event === "probe")).toBe(true);
    expect(latest(front.frames, late.id)?.order?.phase).toBe("queued");
    pip.send({ type: "ns_event", namespace: "bar-counter", event: "order_served", payload: { guestId: late.id, orderId: "t2" } });
    await expect.poll(() => latest(front.frames, late.id)?.order?.phase).toBe("preparing");
    const updates = front.frames.filter((frame) => frame.type === "player_updated" && frame.player.id === late.id);
    const phases = updates.map((frame) => frame.type === "player_updated" && frame.player.order?.phase);
    expect(phases.filter((phase, i) => phase !== phases[i - 1])).toEqual(["queued", "preparing"]);

    // Leaving frees the counter for the next guest.
    pip.socket.close();
    await expect.poll(() => late.frames.findLast((frame) => frame.type === "ns_state_updated")).toMatchObject({ value: null });
    jun.send(claim({ playerId: jun.id, playerName: "Jun" }));
    await expect.poll(() => latest(late.frames, jun.id)?.role).toBe("bartender");
  } finally {
    for (const socket of sockets) socket.close();
    await worker.stop();
  }
});

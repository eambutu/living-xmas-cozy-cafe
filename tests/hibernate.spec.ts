import { expect, test } from "@playwright/test";
import { once } from "node:events";
import { unstable_dev } from "wrangler";
import { ROOM_SWITCH_CODE, type ServerMessage, type WorldEvent } from "../party/protocol";

type Frame = ServerMessage | WorldEvent | { type: "pong" };

test("cold room and directory restore only verified visits and complete pending service", async () => {
  const worker = await unstable_dev("tests/fixtures/hibernate.ts", {
    port: 0, persist: false, logLevel: "error",
    experimental: { disableExperimentalWarning: true, disableDevRegistry: true },
  });
  const reset = async () => (await worker.fetch("/reset")).json();
  const sockets: WebSocket[] = [];
  async function open(path: string) {
    const socket = new WebSocket(`ws://127.0.0.1:${worker.port}/parties/${path}`);
    sockets.push(socket);
    const frames: Frame[] = [];
    socket.addEventListener("message", e => frames.push(JSON.parse(e.data)));
    await once(socket, "open");
    async function read<T extends Frame["type"]>(type: T) {
      await expect.poll(() => frames.some(m => m.type === type)).toBe(true);
      return frames.splice(frames.findIndex(m => m.type === type), 1)[0] as Extract<Frame, { type: T }>;
    }
    return { socket, frames, read, send: (value: unknown) => socket.send(JSON.stringify(value)) };
  }
  const room = "cozy-room-server/tavern";
  const world = "world-server/lobby";
  async function join(name: string, saved?: { visitorId: string; visitorToken: string }) {
    const local = await open(room + "?_pk=" + name);
    local.send({
      type: "join",
      name,
      ...(saved ? { visitorId: saved.visitorId, visitorToken: saved.visitorToken } : {}),
      position: name === "Pip" ? [1.42, 0, 1.84] : [3, 0, -5],
    });
    const identity = await local.read("visitor_identity");
    const ticket = await local.read("presence");
    const lobby = await open(world);
    lobby.send(ticket);
    const directory = await lobby.read("directory");
    return { local, lobby, identity, ticket, id: directory.selfId };
  }

  try {
    const a = await join("Pip");
    const b = await join("Jun");
    const other = await join("Kit");
    a.lobby.send({ type: "follow", targetId: b.id });
    expect(await b.lobby.read("follower")).toMatchObject({ followerId: a.id, active: true });
    a.local.send({ type: "move", position: [1.42, 0, 1.84], seatId: "east-left" });
    a.local.send({ type: "take_dish", slot: "east-left", id: "cocoa", transferId: "take" });
    await a.local.read("serving_changed");
    const idle = await reset();
    expect(idle.room.alarm).toBeNull();
    expect(idle.world.alarm).toBeNull();
    for (const socket of [a.local, a.lobby]) {
      socket.send({ type: "ping" });
      await socket.read("pong");
    }
    expect(await reset()).toEqual(idle);

    a.lobby.send({ type: "dm", recipientId: b.id, text: "private" });
    expect(await b.lobby.read("dm")).toMatchObject({ message: { senderId: a.id, text: "private" } });
    expect(other.lobby.frames.some(m => m.type === "dm")).toBe(false);
    b.local.send({ type: "move", seatId: "east-left" });
    expect(await b.local.read("error")).toMatchObject({ code: "SEAT_TAKEN" });
    b.local.send({ type: "update_profile", order: { id: "brew", item: "Espresso", source: "bar-counter", phase: "queued" } });
    await expect.poll(() => b.local.frames.some(m => m.type === "player_updated" && m.player.order?.phase === "preparing")).toBe(true);
    a.local.send({ type: "candle", action: { kind: "take" } });
    await a.local.read("ns_state_updated");
    other.local.send({ type: "ns_state_set", namespace: "bar-counter", key: "bartender", value: true });
    await expect.poll(() => other.local.frames.some(m => m.type === "player_updated" && m.player.role === "bartender")).toBe(true);
    expect((await reset()).room.alarm).not.toBeNull();
    await expect.poll(() => b.local.frames.some(m => m.type === "player_updated" && m.player.order?.phase === "ready"), { timeout: 10_000 }).toBe(true);
    expect((await reset()).room.alarm).toBeGreaterThan(Date.now() + 90_000);
    const late = await open(room);
    const snapshot = await late.read("welcome");
    expect(snapshot.players.Pip).toMatchObject({ heldItem: "Hot Cocoa", seatId: "east-left" });
    expect(snapshot.settings?.["east-left"]).toBeNull();
    expect(snapshot.roomState.tavern.candles).toMatchObject({ holder: "Pip" });
    expect(snapshot.roomState["bar-counter"].bartender).toMatchObject({ playerId: "Kit" });
    expect(JSON.stringify(snapshot)).not.toContain(a.ticket.token);
    expect(JSON.stringify(snapshot)).not.toContain(a.identity.visitorToken);

    await reset();
    a.local.socket.close();
    expect(await b.lobby.read("follower")).toMatchObject({ followerId: a.id, active: false });
    expect(await b.lobby.read("left")).toMatchObject({ id: a.id });
    expect((await reset()).room.alarm).toBeNull();
    const rejoined = await join("Pip", a.identity);
    expect(rejoined.identity).toEqual(a.identity);
    expect(rejoined.ticket.token).not.toBe(a.ticket.token);
    expect(rejoined.id).not.toBe(a.id);
    const stale = await open(world);
    stale.send(a.ticket);
    stale.send({ type: "dm", recipientId: b.id, text: "invalid" });
    rejoined.lobby.send({ type: "dm", recipientId: b.id, text: "back" });
    expect(await b.lobby.read("dm")).toMatchObject({ message: { senderId: rejoined.id, text: "back" } });
    expect(await rejoined.lobby.read("dm")).toMatchObject({ message: { recipientId: b.id, text: "back" } });
    expect(stale.frames).toEqual([]);

    // An intentional doorway switch, unlike a reconnect, keeps the same DM thread.
    rejoined.local.socket.close(ROOM_SWITCH_CODE);
    await expect.poll(async () => (await reset()).world.alarm).not.toBeNull();
    const arcade = await open("cozy-room-server/arcade");
    arcade.send({ type: "join", name: "Pip" });
    rejoined.lobby.send(await arcade.read("presence"));
    await expect.poll(() => b.lobby.frames.some(m => m.type === "present" &&
      m.guest.id === rejoined.id && m.guest.roomSlug === "arcade")).toBe(true);
    expect((await reset()).world.alarm).toBeNull();
    b.lobby.send({ type: "dm", recipientId: rejoined.id, text: "across rooms" });
    expect(await rejoined.lobby.read("dm")).toMatchObject({ message: { senderId: b.id, text: "across rooms" } });

    arcade.socket.close(ROOM_SWITCH_CODE);
    await expect.poll(async () => (await reset()).world.alarm).not.toBeNull();
    rejoined.lobby.send({ type: "dm", recipientId: b.id, text: "leaving" });
    await b.lobby.read("dm");
    rejoined.lobby.socket.close();
    await expect.poll(async () => (await reset()).world.alarm).toBeNull();
  } finally {
    for (const socket of sockets) socket.close();
    await worker.stop();
  }
});

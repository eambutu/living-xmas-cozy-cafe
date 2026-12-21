import { expect, test } from "@playwright/test";
import { once } from "node:events";
import { unstable_dev } from "wrangler";
import { PLAYER_RELAY_INTERVAL_MS, type ClientMessage, type PlayerState, type ServerMessage } from "../party/protocol";

const join = (name: string): ClientMessage => ({ type: "join", name, color: "#387779", hatColor: "#97435a" });

async function room(slug: string) {
  const worker = await unstable_dev("party/room.ts", {
    port: 0, persist: false, logLevel: "error",
    experimental: { disableExperimentalWarning: true, disableDevRegistry: true },
  });
  const url = `ws://127.0.0.1:${worker.port}/parties/cozy-room-server/${slug}`;
  const sender = new WebSocket(url);
  const peer = new WebSocket(url);
  const received: ServerMessage[] = [];
  peer.addEventListener("message", (event) => received.push(JSON.parse(event.data)));
  await Promise.all([once(sender, "open"), once(peer, "open")]);
  const send = (msg: ClientMessage) => sender.send(JSON.stringify(msg));
  send(join("Mallory"));
  peer.send(JSON.stringify(join("Alice")));
  await expect.poll(() => received.some((m) => m.type === "player_joined" && m.player.name === "Mallory")).toBe(true);
  const updates = () => received.filter((m): m is Extract<ServerMessage, { type: "player_updated" }> =>
    m.type === "player_updated" && m.player.name !== "Alice");
  const close = async () => {
    sender.close();
    peer.close();
    await worker.stop();
  };
  return { send, received, updates, close };
}

test("server coalesces a flood of moves into about 20 relays per second", async () => {
  const { send, updates, close } = await room("arcade");
  try {
    const start = Date.now();
    for (let i = 1; i <= 500; i++) {
      send({ type: "move", position: [i / 100, 0, 1], rotationY: 0 });
      await new Promise((resolve) => setTimeout(resolve, Math.max(0, start + i * 2 - Date.now())));
    }
    // The final pose still arrives once the relay interval elapses.
    await expect.poll(() => updates().at(-1)?.player.position).toEqual([5, 0, 1]);
    const elapsed = Date.now() - start;
    expect(updates().length).toBeLessThanOrEqual(Math.ceil(elapsed / 50) + 2);
    expect(updates().length).toBeLessThanOrEqual(30);
  } finally {
    await close();
  }
});

test("server throttles repeated joins and profile edits without losing the latest profile", async () => {
  const { send, received, updates, close } = await room("tavern");
  try {
    const start = Date.now();
    for (let i = 0; i < 200; i++) {
      send(join("Mallory"));
      send({ type: "update_profile", name: `Mallory ${i}` });
    }
    const named = (player: PlayerState) => player.name === "Mallory 199";
    await expect.poll(() => updates().some((m) => named(m.player))).toBe(true);
    expect(received.filter((m) => m.type === "player_joined" && m.player.name === "Mallory")).toHaveLength(1);
    // Hibernating sockets dispatch each frame as a separate worker event.
    // Bound the actual relay rate, not the time needed to dispatch 400 frames.
    const elapsed = Date.now() - start;
    expect(updates().length).toBeLessThanOrEqual(Math.ceil(elapsed / PLAYER_RELAY_INTERVAL_MS) + 1);
  } finally {
    await close();
  }
});

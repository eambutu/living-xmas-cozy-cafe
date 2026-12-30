import { once } from "node:events";
import { expect, test, type WebSocketRoute } from "@playwright/test";
import { unstable_dev } from "wrangler";
import type { BufferGeometry, Scene } from "three";
import type { ClientMessage, PlayerState, ServerMessage, SpatialChatMessage } from "../party/protocol";
import { EMOTE_COOLDOWN_MS, EMOTE_EVENT, EMOTE_NAMESPACE, emoteIds } from "../party/protocol";
import { EmoteMotion, emotes } from "../src/core/avatars/emotes";
import { createCharacter, disposeCharacter } from "../src/core/avatars/cast";
import { avatars } from "../src/core/avatars/catalog";
import { RELOAD_SNAPSHOT_KEY } from "../src/core/features/presence/reloadSnapshot";
import { connectToParty, observeWorld } from "./world";

test("cheer hops twice, dance alternates feet and spin exits by the short arc", () => {
  const motion = new EmoteMotion();
  const { pose } = motion;
  motion.play("cheer", 0);
  for (const quarter of [1, 2, 3]) {
    motion.update(emotes.cheer.duration * quarter / 4, false);
    expect(pose.hop).toBeCloseTo(quarter === 2 ? 0 : 0.46);
    expect(pose.leftUp).toBeGreaterThan(0.5);
    expect(pose.leftUp).toEqual(pose.rightUp);
  }
  motion.play("dance", 2000);
  motion.update(2000 + emotes.dance.duration / 4, false);
  expect(pose.tap).toBeCloseTo(-1);
  expect(pose.leftUp).toBeGreaterThan(pose.rightUp);
  motion.update(2000 + emotes.dance.duration * 5 / 12, false);
  expect(pose.tap).toBeCloseTo(1);
  expect(pose.leftUp).toBeLessThan(pose.rightUp);
  motion.play("spin", 5000);
  motion.update(5000 + emotes.spin.duration * 0.75, false);
  expect(pose.spin).toBeGreaterThan(Math.PI);
  motion.update(6200, true);
  expect(pose.spin).toBeLessThan(0);
  motion.update(6450, false);
  expect(pose).toEqual(new EmoteMotion().pose);
  motion.play("laugh", 7000);
  motion.update(7000 + emotes.laugh.duration * 0.5, false);
  expect(pose.nod).toBeLessThan(-0.25);
  expect(pose.rock).toBeLessThan(-0.05);
  expect(pose.shrug).toBeGreaterThan(0.05);
  expect(motion.expression()).toBe("squint");
  expect(pose.mouth).toBeCloseTo(1);
  expect(pose.blush).toBeGreaterThan(0);
  motion.update(7000 + emotes.laugh.duration * 0.6, false);
  expect(pose.shrug).toBeLessThan(0.01);
  expect(pose.mouth).toBeLessThan(0.5);
});

const expressions = {
  wave: "wink", cheer: "sparkle", dance: "smile", spin: "sparkle", yawn: "sleepy",
  heart: "heart", party: "sparkle", laugh: "squint", clap: "smile",
};

test("each gesture holds its expression between beats without changing portraits", () => {
  const motion = new EmoteMotion();
  expect(motion.expression(false, 1)).toBe("smile");
  for (const id of emoteIds) {
    motion.play(id, 0);
    for (const fraction of [0.25, 0.5, 0.75]) {
      motion.update(emotes[id].duration * fraction, false);
      expect(motion.expression(), id).toBe(expressions[id]);
      expect(motion.expression(true, 1)).toBe("idle");
      expect(motion.pose.mouth > 0).toBe(["sleepy", "squint", "sparkle"].includes(expressions[id]));
      expect(motion.pose.blush > 0).toBe(id === "heart" || id === "laugh");
    }
    motion.update(emotes[id].duration, false);
    expect(motion.expression()).toBe("idle");
    expect(motion.pose.mouth).toBe(0);
    expect(motion.pose.blush).toBe(0);
  }
});

test("a yawn overrides tasting smiles and opens and closes with the stretch", () => {
  const motion = new EmoteMotion();
  motion.play("yawn", 0);
  const openings = [0, 0.2, 0.5, 0.85, 0.99].map((fraction) => {
    motion.update(emotes.yawn.duration * fraction, false);
    expect(motion.expression(false, 1)).not.toBe("smile");
    return motion.pose.mouth;
  });
  expect(openings[0]).toBe(0);
  expect(openings[1]).toBeGreaterThan(0);
  expect(openings[1]).toBeLessThan(openings[2]);
  expect(openings[2]).toBe(1);
  expect(openings[3]).toBeLessThan(openings[2]);
  expect(openings[4]).toBeLessThan(openings[3]);
});

test("the entire cast builds distinct eye meshes and releases every rig geometry", () => {
  for (const avatar of avatars) {
    const model = createCharacter(avatar.id, "#387779", "#b33732");
    const parts = Object.values(model).filter((part): part is BufferGeometry =>
      typeof part === "object" && "isBufferGeometry" in part);
    const eyes = Object.values(model.eyes);
    expect(new Set(eyes).size).toBe(new Set(Object.values(expressions)).size + 1);
    const disposed: BufferGeometry[] = [];
    for (const part of [...parts, ...eyes]) {
      part.computeBoundingSphere();
      expect(part.boundingSphere!.radius, avatar.id).toBeGreaterThan(0);
      part.addEventListener("dispose", () => disposed.push(part));
    }
    disposeCharacter(model);
    expect(disposed.length).toBe(parts.length + eyes.length);
    expect(new Set(disposed).size).toBe(disposed.length);
  }
});

declare global {
  interface Window {
    emotePeaks: number[];
    remoteBeats: { scheduled: number; cancelled: number };
    gestures: { time: number; z: number; left: number; right: number; remote: number }[];
  }
}

test("the picker animates the free paw, walking cancels early and room events target the sender", async ({ page }) => {
  let connection: WebSocketRoute;
  const sent: ClientMessage[] = [];
  await page.routeWebSocket("**/parties/cozy-room-server/**", (socket) => {
    connection = socket;
    socket.onMessage((raw) => {
      const msg: ClientMessage = JSON.parse(String(raw));
      if (msg.type === "ns_event" || msg.type === "freshen_up") sent.push(msg);
    });
  });
  const send = (message: ServerMessage) => connection.send(JSON.stringify(message));
  await page.addInitScript((key) => {
    sessionStorage.setItem(key, JSON.stringify({
      roomSlug: "tavern", position: [0, 0, 0.65], rotationY: 0, name: "Pip",
      avatarId: "honey-bear", color: "#3e6955", hatColor: "#97435a",
      heldItem: "Hot Cocoa", portionsLeft: 3, role: null, savedAt: Date.now(),
    }));
    const observer = new EventTarget();
    Object.assign(window, { __THREE_DEVTOOLS__: observer, gestures: [] });
    observer.addEventListener("observe", (event) => {
      const scene = (event as CustomEvent<Scene>).detail;
      if (!scene.isScene) return;
      scene.onAfterRender = () => {
        const guest = scene.getObjectByName("local-player");
        const other = scene.getObjectByName("jun");
        if (!guest || !other) return;
        window.gestures.push({
          time: performance.now(), z: guest.position.z,
          left: guest.getObjectByName("left-paw")!.position.y,
          right: guest.getObjectByName("right-paw")!.position.y,
          remote: other.getObjectByName("left-paw")!.position.y,
        });
      };
    });
  }, RELOAD_SNAPSHOT_KEY);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect.poll(() => !!connection).toBe(true);
  const jun: PlayerState = {
    id: "jun", name: "Jun", color: "#387779", hatColor: "#365f4d", avatarId: "snow-fox",
    position: [2, 0, 1], rotationY: 0, role: null, heldItem: null, joinedAt: 1,
  };
  send({ type: "welcome", selfId: "me", recentChat: [], roomState: {}, players: { jun } });
  await page.waitForFunction(() => window.gestures.length > 2);
  // Give software WebGL a fixed 60 ms per rendered frame. A slow runner
  // must not finish the whole stretch while Playwright sends the walk key.
  await page.evaluate(() => {
    const start = performance.now();
    const firstFrame = window.gestures.length;
    performance.now = () => start + (window.gestures.length - firstFrame) * 60;
  });
  await page.getByLabel("Spatial chat").press("2");
  send({ type: "chat", message: {
    id: "greeting", senderName: "Jun", senderId: "jun", text: "Hi!",
    position: [2, 0, 1], timestamp: Date.now(),
  } });
  send({ type: "chat", message: {
    id: "jun-laughs", senderName: "Jun", senderId: "jun", text: "laughs",
    position: [2, 0, 1], timestamp: Date.now(), kind: "action", mentionedIds: ["me"],
  } });
  const log = page.getByRole("log");
  const actionLine = log.locator('[data-chat-kind="action"]');
  await expect(actionLine.locator("div").first()).toHaveText("Jun laughs", { timeout: 15_000 });
  await expect(actionLine).toHaveCSS("font-style", "italic");
  await expect(page.getByRole("status")).toHaveCount(0);
  // Action lines stay in the chat log and do not replace spoken overhead bubbles.
  await expect(page.locator("[data-avatar-id]").filter({ hasText: "Jun" })).toContainText("Hi!");
  await expect(page.locator("[data-avatar-id]").filter({ hasText: "Jun" })).not.toContainText("laughs");
  await log.focus();
  await expect(log).toHaveCSS("overflow-y", "auto");
  // The walk handler prevents the browser's default arrow-key scrolling.
  const canScroll = await log.evaluate((element) => element.dispatchEvent(
    new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }),
  ));
  expect(canScroll).toBe(true);
  const trigger = page.getByRole("button", { name: "Emotes", exact: true });
  await trigger.click();
  const bar = page.getByRole("group", { name: "Choose an emote" });
  await expect(bar.getByRole("button")).toHaveCount(emoteIds.length + 1);
  const soap = bar.getByRole("button", { name: "Freshen up" });
  await expect(soap).toBeDisabled();
  for (const [index, id] of emoteIds.entries()) {
    await expect(bar.getByRole("button", { name: emotes[id].label, exact: true }))
      .toHaveAttribute("aria-keyshortcuts", String(index + 1));
  }
  for (const [width, height] of [[390, 844], [320, 568], [1280, 720]]) {
    await page.setViewportSize({ width, height });
    await expect(bar).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
    expect(await bar.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
    const picker = (await bar.boundingBox())!;
    const messages = (await log.boundingBox())!;
    expect(messages.y + messages.height).toBeLessThan(picker.y);
    if (width < 640) {
      const pad = (await page.getByRole("group", { name: "Drag to walk" }).boundingBox())!;
      expect(picker.y + picker.height).toBeLessThan(pad.y);
    }
  }
  await page.setViewportSize({ width: 568, height: 320 });
  const landscapePicker = (await bar.boundingBox())!;
  const landscapeLog = (await log.boundingBox())!;
  expect(landscapeLog.x).toBeGreaterThan(landscapePicker.x + landscapePicker.width);
  await page.setViewportSize({ width: 320, height: 650 });
  await bar.getByRole("button", { name: "Yawn" }).click();
  const event = { type: "ns_event", namespace: EMOTE_NAMESPACE, event: EMOTE_EVENT } as const;
  await expect.poll(() => sent).toEqual([{ ...event, payload: "yawn" }]);
  await page.waitForFunction(() => window.gestures.some((frame) => frame.left > 1));
  await page.keyboard.down("s");
  await page.waitForFunction(() => window.gestures.at(-1)!.z > 2.5);
  await page.keyboard.up("s");
  const frames = await page.evaluate(() => window.gestures);
  const raised = frames.find((frame) => frame.left > 1)!;
  expect(raised.right).toBeCloseTo(0.707);
  const lowered = frames.find((frame) => frame.z > 1 && frame.left < 0.7);
  expect(lowered!.time - raised.time).toBeLessThan(1500);

  send({ ...event, payload: "yawn", senderId: "me", timestamp: Date.now() });
  // Jun waves immediately after their final step, before the next render.
  send({ type: "player_updated", player: { ...jun, position: [2, 0, 1.2] } });
  send({ ...event, payload: "wave", senderId: "jun", timestamp: Date.now() });
  await page.waitForFunction(() => window.gestures.some((frame) => frame.remote > 1));
  await page.waitForFunction(() => window.gestures.at(-1)!.remote < 0.6);
  const after = await page.evaluate((n) => window.gestures.slice(n), frames.length);
  expect(after.every((frame) => frame.left < 0.7)).toBe(true);

  // Keep the scheduled beats alive even on slow software renderers. Only an
  // explicit cancellation should stop them as Pip walks out of earshot.
  const listenerZ = await page.evaluate(() => {
    window.remoteBeats = { scheduled: 0, cancelled: 0 };
    const stop = AudioScheduledSourceNode.prototype.stop;
    AudioScheduledSourceNode.prototype.stop = function (at) {
      if (at === undefined) window.remoteBeats.cancelled++;
      else window.remoteBeats.scheduled++;
      stop.call(this, at === undefined ? at : at + 30);
    };
    return window.gestures.at(-1)!.z;
  });
  send({ type: "player_updated", player: { ...jun, position: [0, 0, listenerZ - 8.9] } });
  send({ ...event, payload: "clap", senderId: "jun", timestamp: Date.now() });
  await page.waitForFunction(() => window.remoteBeats.scheduled > 0);
  const beats = await page.evaluate(() => window.remoteBeats);
  expect(beats.cancelled).toBe(0);
  await page.keyboard.down("s");
  await page.waitForFunction(z => window.gestures.at(-1)!.z > z + 0.1, listenerZ);
  await page.keyboard.up("s");
  await expect.poll(() => page.evaluate(() => window.remoteBeats.cancelled)).toBe(beats.scheduled);

  await page.keyboard.press("3");
  await expect.poll(() => sent.at(-1)).toEqual({ ...event, payload: "dance" });

  send({ type: "player_joined", player: { ...jun, id: "me", name: "Pip", wispsAt: Date.now() - 60_000 } });
  await trigger.click();
  await expect(soap).toBeEnabled();
  // Enter is the room's chat shortcut; Space activates focused HUD controls.
  await soap.press("Space");
  await expect(bar).toBeHidden();
  await expect(trigger).toBeFocused();
  await expect.poll(() => sent.slice(2)).toEqual([{ type: "freshen_up" }]);
});

test("all nine gestures reach a second guest and their sounds respect distance and mute", async ({ page }) => {
  test.setTimeout(90_000);
  const worker = await unstable_dev("party/room.ts", {
    port: 0, persist: false, logLevel: "error",
    experimental: { disableExperimentalWarning: true, disableDevRegistry: true },
  });
  const peer = new WebSocket(`ws://127.0.0.1:${worker.port}/parties/cozy-room-server/tavern`);
  const received: string[] = [];
  peer.addEventListener("message", event => {
    const frame: ServerMessage = JSON.parse(event.data);
    if (frame.type === "ns_event" && frame.namespace === EMOTE_NAMESPACE && frame.event === EMOTE_EVENT) {
      received.push(String(frame.payload));
    }
  });
  try {
    await once(peer, "open");
    peer.send(JSON.stringify({ type: "join", name: "Jun", position: [-8.13, 0, 6.28] }));
    await connectToParty(page, worker.port);
    await observeWorld(page);
    await page.setViewportSize({ width: 640, height: 420 });
    await page.addInitScript(key => {
      sessionStorage.setItem(key, JSON.stringify({
        roomSlug: "tavern", seatId: "reading-center", position: [-12.13, 0, 6.28], rotationY: 0,
        name: "Pip", avatarId: "mochi-penguin", color: "#3e6955", hatColor: "#97435a",
        heldItem: null, savedAt: Date.now(),
      }));
      window.emotePeaks = [];
      const ramp = AudioParam.prototype.linearRampToValueAtTime;
      AudioParam.prototype.linearRampToValueAtTime = function (value, at) {
        window.emotePeaks.push(value);
        return ramp.call(this, value, at);
      };
    }, RELOAD_SNAPSHOT_KEY);
    await page.goto("/?style=2", { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => !!window.cafeScene);
    // A room-only socket appears in the scene without joining the global directory.
    await expect(page.locator("[data-avatar-id]").filter({ hasText: "Jun" })).toHaveCount(1);
    await expect(page.getByRole("button", { name: /Stand up$/ })).toBeVisible();
    const peaks = () => page.evaluate(() => window.emotePeaks.splice(0));
    const signatures = new Set<string>();
    let localHeart = 0;
    await page.keyboard.press("Shift");
    await peaks();
    for (const [index, id] of emoteIds.entries()) {
      await page.keyboard.press(String(index + 1));
      await expect.poll(() => received.at(-1)).toBe(id);
      await page.waitForFunction(id => {
        const figure = window.cafeScene.getObjectByName("local-player")!.getObjectByName("pose")!;
        const burst = figure.getObjectByName("emote:" + id);
        return figure.rotation.y === 0 && burst?.children.length === 3 &&
          burst.children.every(mesh => mesh.type === "Mesh" && "isInstancedMesh" in mesh);
      }, id);
      const cue = await peaks();
      expect(cue.length).toBeGreaterThan(0);
      signatures.add(JSON.stringify(cue));
      if (id === "heart") localHeart = cue[0];
      // Let each gesture run to completion, including the server cooldown.
      await page.waitForFunction(id => !window.cafeScene.getObjectByName("emote:" + id), id);
    }
    expect(received).toEqual(emoteIds);
    expect(signatures.size).toBe(emoteIds.length);

    const emit = (payload: string) => peer.send(JSON.stringify({
      type: "ns_event", namespace: EMOTE_NAMESPACE, event: EMOTE_EVENT, payload,
    }));
    emit("heart");
    await page.waitForFunction(() => !!window.cafeScene.getObjectByName("emote:heart"));
    expect((await peaks())[0] / localHeart).toBeCloseTo(0.32 * (1 - 4 / 9) ** 2);
    await page.waitForFunction(() => !window.cafeScene.getObjectByName("emote:heart"));
    // Cross the 9 m hearing radius in a single server-authorized stride.
    peer.send(JSON.stringify({ type: "move", position: [-2.63, 0, 6.28], rotationY: 0 }));
    emit("party");
    await page.waitForFunction(() => !!window.cafeScene.getObjectByName("emote:party"));
    expect(await peaks()).toEqual([]);

    // Advance the input clock independently of Web Audio so even a slow
    // renderer repeats Clap before its scheduled beats have finished.
    const restart = await page.evaluate(cooldown => {
      const now = performance.now;
      const stop = AudioScheduledSourceNode.prototype.stop;
      let cancelled = 0;
      AudioScheduledSourceNode.prototype.stop = function (at) {
        if (at === undefined) cancelled++;
        stop.call(this, at);
      };
      const clap = () => {
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "9", bubbles: true }));
        return window.emotePeaks.splice(0);
      };
      try {
        const next = performance.now();
        performance.now = () => next - cooldown;
        const first = clap();
        performance.now = () => next;
        const second = clap();
        return { first, second, cancelled };
      } finally {
        performance.now = now;
        AudioScheduledSourceNode.prototype.stop = stop;
      }
    }, EMOTE_COOLDOWN_MS);
    expect(restart.first.length).toBeGreaterThan(0);
    expect(restart.cancelled).toEqual(restart.first.length);
    expect(restart.second).toEqual(restart.first);
    await page.waitForFunction(() => !!window.cafeScene.getObjectByName("emote:clap"));
    await page.waitForFunction(() => !window.cafeScene.getObjectByName("emote:clap"));

    await page.getByRole("button", { name: /change character/ }).click();
    await page.getByRole("switch", { name: "Notification chimes" }).click();
    await page.keyboard.press("Escape");
    await page.keyboard.press("8");
    await page.waitForFunction(() => !!window.cafeScene.getObjectByName("emote:laugh"));
    expect(await peaks()).toEqual([]);
  } finally {
    peer.close();
    await worker.stop();
  }
});

test("server posts emote action lines with its own cooldown and blocks client forgery", async () => {
  const worker = await unstable_dev("party/room.ts", {
    port: 0, persist: false, logLevel: "error",
    experimental: { disableExperimentalWarning: true, disableDevRegistry: true },
  });
  const phillip = new WebSocket(`ws://127.0.0.1:${worker.port}/parties/cozy-room-server/tavern`);
  const jun = new WebSocket(`ws://127.0.0.1:${worker.port}/parties/cozy-room-server/tavern`);
  const chats: SpatialChatMessage[] = [];
  const events: string[] = [];
  let junWelcomed = false;
  jun.addEventListener("message", (event) => {
    const frame: ServerMessage = JSON.parse(event.data);
    if (frame.type === "welcome") junWelcomed = true;
    if (frame.type === "chat") chats.push(frame.message);
    if (frame.type === "ns_event" && frame.namespace === EMOTE_NAMESPACE && frame.event === EMOTE_EVENT) {
      events.push(String(frame.payload));
    }
  });
  const emit = (socket: WebSocket, payload: string) => socket.send(JSON.stringify({
    type: "ns_event", namespace: EMOTE_NAMESPACE, event: EMOTE_EVENT, payload,
  }));
  try {
    await Promise.all([once(phillip, "open"), once(jun, "open")]);
    phillip.send(JSON.stringify({ type: "join", name: "phillip", position: [0, 0, 0] }));
    jun.send(JSON.stringify({ type: "join", name: "Jun", position: [1, 0, 0] }));
    await expect.poll(() => junWelcomed).toBe(true);

    // Laugh posts a third-person action line from the server.
    emit(phillip, "laugh");
    await expect.poll(() => chats.length).toBe(1);
    expect(chats[0]).toMatchObject({ senderName: "phillip", text: "laughs", kind: "action" });
    expect(chats[0].mentions).toBeUndefined();
    expect(chats[0].mentionedIds).toBeUndefined();

    // A second emote after EMOTE_COOLDOWN_MS plays the emote but respects the longer chat action cooldown.
    await new Promise((r) => setTimeout(r, EMOTE_COOLDOWN_MS + 80));
    emit(phillip, "wave");
    await expect.poll(() => events).toEqual(["laugh", "wave"]);
    expect(chats).toHaveLength(1);

    // Non-chat emotes (e.g. heart) never post a chat line, while wave from another guest does.
    emit(jun, "heart");
    await expect.poll(() => events).toEqual(["laugh", "wave", "heart"]);
    expect(chats).toHaveLength(1);
    await new Promise((r) => setTimeout(r, EMOTE_COOLDOWN_MS + 80));
    emit(jun, "wave");
    await expect.poll(() => chats.length).toBe(2);
    expect(chats[1]).toMatchObject({ senderName: "Jun", text: "waves", kind: "action" });

    // Clients cannot forge action messages via normal chat frames.
    jun.send(JSON.stringify({ type: "chat", text: "laughs", kind: "action" }));
    await expect.poll(() => chats.length).toBe(3);
    expect(chats[2]).toMatchObject({ senderName: "Jun", text: "laughs" });
    expect(chats[2].kind).toBeUndefined();
  } finally {
    phillip.close();
    jun.close();
    await worker.stop();
  }
});

test("M toggles the emote menu when idle, respects typing and other menus, and stays discoverable", async ({ page }) => {
  const sent: ClientMessage[] = [];
  await page.routeWebSocket("**/parties/cozy-room-server/**", (socket) => {
    socket.onMessage((raw) => {
      const msg: ClientMessage = JSON.parse(String(raw));
      if (msg.type === "ns_event") sent.push(msg);
    });
    socket.send(JSON.stringify({ type: "welcome", selfId: "me", recentChat: [], roomState: {}, players: {} }));
  });

  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto("/", { waitUntil: "domcontentloaded" });

  const trigger = page.getByRole("button", { name: "Emotes", exact: true });
  const bar = page.getByRole("group", { name: "Choose an emote" });
  const chat = page.getByRole("textbox", { name: "Spatial chat" });
  await expect(trigger).toBeVisible({ timeout: 20_000 });
  await expect(trigger).toHaveAttribute("aria-keyshortcuts", "M");
  await expect(bar).toBeHidden();

  // Pressing M toggles the emote menu open and closed without colliding with walking.
  await page.keyboard.press("m");
  await expect(bar).toBeVisible();
  await expect(trigger).toHaveAttribute("aria-expanded", "true");
  await expect(trigger).toBeFocused();

  await page.keyboard.press("m");
  await expect(bar).toBeHidden();
  await expect(trigger).toHaveAttribute("aria-expanded", "false");
  await expect(trigger).toBeFocused();

  // Shift+M is ignored so modified keys do not toggle the menu.
  await page.keyboard.press("Shift+M");
  await expect(bar).toBeHidden();

  // Pressing M then a digit plays that emote and closes the menu.
  await page.keyboard.press("m");
  await expect(bar).toBeVisible();
  await page.keyboard.press("1");
  await expect(bar).toBeHidden();
  await expect.poll(() => sent).toEqual([{
    type: "ns_event",
    namespace: EMOTE_NAMESPACE,
    event: EMOTE_EVENT,
    payload: "wave",
  }]);

  // Typing M inside chat writes into the input instead of opening the menu.
  await chat.click();
  await chat.pressSequentially("mocha");
  await expect(chat).toHaveValue("mocha");
  await expect(bar).toBeHidden();
  await chat.fill("");

  // Pressing M while focused on the chat history toggle keeps chat expanded instead of collapsing it.
  const expandChat = page.getByRole("button", { name: "Expand chat" });
  await expandChat.click();
  const collapseChat = page.getByRole("button", { name: "Collapse chat" });
  await expect(collapseChat).toBeFocused();
  await page.keyboard.press("m");
  await expect(bar).toBeHidden();
  await expect(collapseChat).toBeVisible();
  await chat.press("Escape");

  // Pressing M while another HUD menu (Stickers or Café Menu) is open does not stack menus.
  const stickers = page.getByRole("button", { name: "Stickers", exact: true });
  await stickers.click();
  await expect(page.getByRole("region", { name: "Choose a sticker" })).toBeVisible();
  await page.keyboard.press("m");
  await expect(bar).toBeHidden();
  await page.keyboard.press("Escape");

  // Café Menu -> Help & controls documents the M shortcut.
  const menu = page.getByRole("button", { name: "Menu", exact: true });
  await menu.click();
  const panel = page.getByRole("region", { name: "Cafe menu" });
  await panel.locator("summary").filter({ hasText: "Help & controls" }).click();
  await expect(panel).toContainText("Open or close the emote menu");
  await page.keyboard.press("m");
  await expect(bar).toBeHidden();
});

test.describe("touch emote menu parity", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

  test("tapping the Emotes button opens and closes the emote menu on mobile touch", async ({ page }) => {
    await page.routeWebSocket("**/parties/cozy-room-server/**", (socket) => {
      socket.send(JSON.stringify({ type: "welcome", selfId: "me", recentChat: [], roomState: {}, players: {} }));
    });
    await page.goto("/", { waitUntil: "domcontentloaded" });

    const trigger = page.getByRole("button", { name: "Emotes", exact: true });
    const bar = page.getByRole("group", { name: "Choose an emote" });
    await expect(trigger).toBeVisible({ timeout: 20_000 });
    await expect(bar).toBeHidden();

    await trigger.tap();
    await expect(bar).toBeVisible();
    await expect(bar).toBeInViewport({ ratio: 1 });

    await trigger.tap();
    await expect(bar).toBeHidden();
  });
});

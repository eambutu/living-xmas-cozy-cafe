import { expect, test, type WebSocketRoute } from "@playwright/test";
import type { Scene } from "three";
import type { ClientMessage, PlayerState, ServerMessage } from "../party/protocol";
import { EMOTE_EVENT, EMOTE_NAMESPACE, EmoteMotion, emotes } from "../src/core/avatars/emotes";
import { RELOAD_SNAPSHOT_KEY } from "../src/core/reloadSnapshot";

test("cheer hops twice, dance alternates feet and spin exits by the short arc", () => {
  const motion = new EmoteMotion();
  const { pose } = motion;
  motion.play("cheer", 0);
  for (const quarter of [1, 2, 3]) {
    motion.update(emotes.cheer.duration * quarter / 4, false);
    expect(pose.hop).toBeCloseTo(quarter === 2 ? 0 : 0.32);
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
});

declare global {
  interface Window {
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
      if (msg.type === "ns_event") sent.push(msg);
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
  const log = page.getByRole("log");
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
  await expect(bar.getByRole("button")).toHaveCount(5);
  await expect(bar).toBeInViewport({ ratio: 1 });
  await page.setViewportSize({ width: 320, height: 650 });
  await expect(bar).toBeInViewport({ ratio: 1 });
  const picker = (await bar.boundingBox())!;
  const messages = (await log.boundingBox())!;
  const pad = (await page.getByRole("group", { name: "Drag to walk" }).boundingBox())!;
  expect(messages.y + messages.height).toBeLessThan(picker.y);
  expect(picker.y + picker.height).toBeLessThan(pad.y);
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
  await page.keyboard.press("3");
  await expect.poll(() => sent.at(-1)).toEqual({ ...event, payload: "dance" });
});

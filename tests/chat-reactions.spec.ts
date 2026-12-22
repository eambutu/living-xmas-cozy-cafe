import { expect, test } from "@playwright/test";
import { once } from "node:events";
import { unstable_dev } from "wrangler";
import type { ServerMessage } from "../party/protocol";
import { connectToParty } from "./world";

test.describe.configure({ timeout: 120_000 });

test("hovering the overhead bubble opens reactions, never the chat log", async ({ page }) => {
  await page.routeWebSocket("**/parties/cozy-room-server/**", (socket) => socket.onMessage((raw) => {
    const frame = JSON.parse(String(raw));
    if (frame.type === "join") {
      const message = {
        id: "greeting", senderName: "Guest-123", senderId: "me", text: "Warm wishes!",
        position: [0, 0, 3], timestamp: Date.now(),
      };
      socket.send(JSON.stringify({ type: "welcome", selfId: "me", players: {}, recentChat: [message], roomState: {} }));
    }
    if (frame.type === "chat_reaction") {
      socket.send(JSON.stringify({ type: "chat_reaction", messageId: frame.messageId, reactions: { me: frame.emoji } }));
    }
  }));
  await page.clock.setFixedTime(Date.now());
  await page.goto("/", { waitUntil: "domcontentloaded" });
  const input = page.getByRole("textbox", { name: "Spatial chat" });
  const bubble = page.locator("[data-avatar-id]").getByRole("button", { name: /^React to / });
  const picker = page.getByRole("group", { name: "Choose a reaction" });
  await expect(bubble).toHaveText("Warm wishes!", { timeout: 20000 });
  await expect(picker).toBeHidden();
  await bubble.hover();
  await expect(picker).toBeVisible();
  await expect(picker.getByRole("button", { name: /^Block / })).toHaveCount(0);
  await page.keyboard.press("Enter");
  await expect(input).toBeFocused();
  await input.press("Escape");
  await page.mouse.move(0, 0);
  await expect(picker).toBeHidden();
  await bubble.hover();
  await picker.getByRole("button", { name: "Heart" }).click();
  await expect(picker).toBeHidden();
  await input.focus();
  const log = page.getByRole("log", { name: "Nearby spatial chat" });
  await log.hover();
  await expect(log).toContainText("❤️ 1");
  await expect(log.getByRole("button")).toHaveCount(0);
  await expect(picker).toBeHidden();
  await page.screenshot({ path: "smoke-screenshots/chat-readonly.png" });
});

test.describe("mobile", () => {
  test.use({ viewport: { width: 320, height: 640 }, hasTouch: true });

  test("guests can add and undo a shared chat reaction by touch", async ({ page }) => {
    const worker = await unstable_dev("party/room.ts", {
      port: 0, persist: false, logLevel: "error",
      experimental: { disableExperimentalWarning: true, disableDevRegistry: true },
    });
    const maple = new WebSocket(`ws://127.0.0.1:${worker.port}/parties/cozy-room-server/tavern?_pk=maple`);
    const updates: ServerMessage[] = [];
    let messageId = "";
    maple.onmessage = ({ data }) => {
      const frame: ServerMessage = JSON.parse(data);
      if (frame.type === "chat") messageId = frame.message.id;
      if (frame.type === "chat_reaction") updates.push(frame);
    };
    try {
      await once(maple, "open");
      maple.send(JSON.stringify({ type: "join", name: "Maple", position: [1.4, 0, 3] }));
      await connectToParty(page, worker.port);
      // Keep the eight-second bubble alive on slow software WebGL runners.
      await page.clock.setFixedTime(Date.now());
      await page.goto("/", { waitUntil: "domcontentloaded" });
      await expect(page.locator("[data-guest-nametag]").filter({ hasText: "Maple" })).toBeVisible({ timeout: 20000 });
      maple.send(JSON.stringify({ type: "chat", text: "Welcome!" }));
      await expect.poll(() => messageId).not.toBe("");
      const log = page.getByRole("log", { name: "Nearby spatial chat" });
      const trigger = page.locator("[data-avatar-id]").getByRole("button", { name: "React to Maple's message" });
      await expect(trigger).toHaveText("Welcome!", { timeout: 20000 });
      await expect(log.getByRole("button")).toHaveCount(0);
      await trigger.tap();
      const picker = page.getByRole("group", { name: "Choose a reaction" });
      await expect(picker.getByRole("button")).toHaveCount(5);
      for (const name of ["Heart", "Laugh", "Snowflake", "Coffee"]) {
        await expect(picker.getByRole("button", { name })).toHaveAttribute("aria-pressed", "false");
      }
      const block = picker.getByRole("button", { name: "Block Maple" });
      await expect(block).toBeVisible();
      expect((await block.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await expect(picker).toBeInViewport({ ratio: 1 });
      maple.send(JSON.stringify({ type: "move", position: [-1.4, 0, 3], rotationY: 0 }));
      await expect.poll(async () => (await trigger.boundingBox())?.x, { timeout: 15000 }).toBeLessThan(30);
      await expect(picker).toBeInViewport({ ratio: 1 });
      const coffee = picker.getByRole("button", { name: "Coffee" });
      const target = await coffee.boundingBox();
      expect(target?.width).toBeGreaterThanOrEqual(44);
      expect(target?.height).toBeGreaterThanOrEqual(44);
      await coffee.tap();
      await expect(log).toContainText("☕ 1");
      await expect.poll(() => updates.length).toBe(1);
      maple.send(JSON.stringify({ type: "chat_reaction", messageId, emoji: "☕" }));
      await expect(log).toContainText("☕ 2");
      await trigger.press("Space");
      await expect(coffee).toHaveAttribute("aria-pressed", "true");
      await page.screenshot({ path: "smoke-screenshots/chat-reactions.png" });
      await page.keyboard.press("Escape");
      await expect(trigger).toBeFocused();
      await expect(picker).toBeHidden();
      await trigger.tap();
      await coffee.tap();
      await expect(log).toContainText("☕ 1");
      await expect.poll(() => updates.at(-1)).toEqual({ type: "chat_reaction", messageId, reactions: { maple: "☕" } });
      await trigger.tap();
      await expect(picker).toBeVisible();
      maple.send(JSON.stringify({ type: "move", position: [-3.5, 0, 3], rotationY: 0 }));
      await expect(trigger).not.toBeInViewport({ timeout: 15000 });
      await expect(picker).toBeHidden();
      maple.close();
      await expect(log).not.toContainText("☕");
      await expect(log.locator("[data-chat-kind]")).toHaveCount(1);
    } finally {
      maple.close();
      await worker.stop();
    }
  });
});

import { expect, test } from "@playwright/test";
import { once } from "node:events";
import { unstable_dev } from "wrangler";
import type { ServerMessage } from "../party/protocol";
import { connectToParty } from "./world";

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
    maple.send(JSON.stringify({ type: "join", name: "Maple" }));
    maple.send(JSON.stringify({ type: "chat", text: "Welcome!" }));
    await expect.poll(() => messageId).not.toBe("");
    await connectToParty(page, worker.port);
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await page.getByRole("textbox", { name: "Spatial chat" }).tap();
    const log = page.getByRole("log", { name: "Nearby spatial chat" });
    const trigger = log.getByRole("button", { name: "React to Maple's message" });
    await trigger.tap();
    const picker = log.getByRole("group", { name: "Choose a reaction" });
    await expect(picker.getByRole("button")).toHaveCount(4);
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
    await trigger.press("Enter");
    await expect(coffee).toHaveAttribute("aria-pressed", "true");
    await page.screenshot({ path: "smoke-screenshots/chat-reactions.png" });
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
    await expect(picker).toBeHidden();
    await trigger.tap();
    await coffee.press("Space");
    await expect(log).toContainText("☕ 1");
    await expect.poll(() => updates.at(-1)).toEqual({ type: "chat_reaction", messageId, reactions: { maple: "☕" } });
    maple.close();
    await expect(log).not.toContainText("☕");
    await expect(log.locator("[data-chat-kind]")).toHaveCount(1);
  } finally {
    maple.close();
    await worker.stop();
  }
});

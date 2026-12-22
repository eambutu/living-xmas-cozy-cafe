import { expect, test } from "@playwright/test";
import type { ClientMessage, PlayerState, ServerMessage } from "../party/protocol";
import { observeWorld, watchRender } from "./world";

test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

test("tap to throw, see the shared flight and splat, and keep the opt-out on reload", async ({ page }) => {
  const sent: ClientMessage[] = [];
  const jun: PlayerState = {
    id: "jun", name: "Jun", color: "#387779", hatColor: "#365f4d",
    position: [0.6, 0, 1.6], rotationY: 0, role: null, heldItem: null, joinedAt: 1,
  };
  await observeWorld(page);
  await page.routeWebSocket("**/parties/cozy-room-server/**", (socket) => {
    const send = (msg: ServerMessage) => socket.send(JSON.stringify(msg));
    socket.onMessage((raw) => {
      const msg: ClientMessage = JSON.parse(String(raw));
      sent.push(msg);
      if (msg.type === "join") {
        send({ type: "welcome", selfId: "me", players: { jun }, recentChat: [], roomState: {}, serverTime: Date.now() });
      }
      if (msg.type === "throw_snowball") {
        send({ type: "snowball", senderId: "me", targetId: msg.targetId, from: [-0.9, 0, 1.6], at: Date.now() });
      }
    });
  });
  await page.goto("/?room=town-square");
  await page.waitForFunction(() => !!window.cafeScene?.getObjectByName("jun"));
  const participants = page.getByRole("button", { name: /^Participants/ });
  const toss = page.getByRole("button", { name: "Throw snowball" });
  const play = page.getByRole("switch", { name: /^Snowball play/ });
  const flight = await watchRender(page, "flight", (scene) => !!scene.getObjectByName("snowball")?.visible);
  const hit = await watchRender(page, "hit", (scene) => {
    const splat = scene.getObjectByName("snowball-splat");
    return !!splat?.visible && splat.position.x === scene.getObjectByName("jun")?.position.x;
  });
  await participants.tap();
  await toss.tap();
  await expect.poll(() => sent.filter((msg) => msg.type === "throw_snowball")).toEqual([
    { type: "throw_snowball", targetId: "jun" },
  ]);
  await flight();
  await hit();
  await participants.tap();
  await expect(toss).toBeEnabled({ timeout: 10_000 });
  await play.tap();
  await expect(toss).toHaveCount(0);
  await expect.poll(() => sent).toContainEqual({ type: "update_profile", snowballsOff: true });
  await page.reload();
  await expect.poll(() => sent.some((msg) => msg.type === "join" && msg.snowballsOff)).toBe(true);
  await participants.tap();
  await expect(play).not.toBeChecked();
  await expect(toss).toHaveCount(0);
});

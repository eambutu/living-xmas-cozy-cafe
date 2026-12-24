import { expect, test, type Page, type WebSocketRoute } from "@playwright/test";
import type { PlayerState, ServerMessage } from "../party/protocol";
import { BLOCKED_GUESTS_STORAGE_KEY } from "../src/core/features/moderation/blockList";
import { observeWorld } from "./world";

test.use({ viewport: { width: 1024, height: 576 } });

const reaction = "Phew! A stinky guest is nearby";
const expectReaction = expect.configure({ timeout: 15_000 });
const pip: PlayerState = {
  id: "pip", name: "Pip", avatarId: "snow-fox", position: [1.75, 0, 0.65], rotationY: -0.4,
  color: "#3e6955", hatColor: "#97435a", heldItem: null, role: null, joinedAt: 1, wispsAt: 1,
};

async function visit(page: Page, players: Record<string, PlayerState>, serverTime = Date.now()) {
  await observeWorld(page);
  let room: WebSocketRoute;
  const send = (message: ServerMessage) => room.send(JSON.stringify(message));
  await page.routeWebSocket("**/parties/cozy-room-server/**", (socket) => {
    room = socket;
    send({ type: "welcome", selfId: "me", players, recentChat: [], roomState: {}, serverTime });
  });
  await page.goto("/?style=2", { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.cafeScene?.getObjectByName("pip"));
  await expect(page.locator('[data-guest-nametag="pip"]')).toBeVisible({ timeout: 25_000 });
  return send;
}

test("only a close, unblocked guest triggers one local grimace in either camera", async ({ page }) => {
  await page.addInitScript((key) => localStorage.setItem(key, JSON.stringify(["blocked"])), BLOCKED_GUESTS_STORAGE_KEY);
  const far: PlayerState = { ...pip, position: [1.75, 0, -1] };
  const send = await visit(page, { pip: far, hidden: { ...pip, id: "hidden", visitorId: "blocked" } });
  const face = page.getByRole("img", { name: reaction });
  const nameplate = page.locator("[data-avatar-id]").filter({ hasText: "Guest-123" });
  await expect(nameplate).toBeVisible();
  await expect(face).toHaveCount(0);

  send({ type: "player_updated", player: pip });
  await expectReaction(nameplate.getByRole("img", { name: reaction })).toBeInViewport();
  await expect(face).toHaveCount(1);
  await page.keyboard.press("f");
  const profile = page.getByRole("button", { name: /change character/ });
  await expectReaction(profile.getByRole("img", { name: reaction })).toBeInViewport();
  send({ type: "player_updated", player: far });
  await expectReaction(face).toHaveCount(0);
  await page.keyboard.press("f");
  send({ type: "player_updated", player: pip });
  await expectReaction(nameplate.getByRole("img", { name: reaction })).toBeInViewport();
});

test.describe("stinky guests on touch screens", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

  test("ignore your own wisps, react at onset, respect the switch and clear on wash or departure", async ({ page }) => {
    test.setTimeout(90_000);
    await page.clock.install();
    const now = Date.now();
    const fresh = { ...pip, wispsAt: now + 5 * 60_000 };
    const send = await visit(page, { pip: fresh, me: { ...pip, id: "me", position: [0, 0, 0.65] } }, now);
    const face = page.getByRole("img", { name: reaction });
    await expect(face).toHaveCount(0);
    await page.clock.fastForward(6 * 60_000);
    await expectReaction(face).toBeInViewport();
    await page.getByRole("button", { name: /change character/ }).tap();
    const toggle = page.getByRole("switch", { name: /Stinky wisps/ });
    await toggle.tap();
    await expectReaction(face).toHaveCount(0);
    await toggle.tap();
    await page.getByRole("region", { name: "Your character" }).getByRole("button", { name: "Close" }).tap();
    await expectReaction(face).toBeInViewport();
    send({ type: "player_updated", player: { ...pip, wispsAt: now + 11 * 60_000 } });
    await expectReaction(face).toHaveCount(0);
    send({ type: "player_joined", player: { ...pip, id: "jun", name: "Jun" } });
    await expectReaction(face).toBeInViewport();
    send({ type: "player_left", id: "jun" });
    await expectReaction(face).toHaveCount(0);
  });
});

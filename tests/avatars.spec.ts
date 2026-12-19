import { expect, test } from "@playwright/test";
import type { ClientMessage, PlayerState } from "../party/protocol";
import { avatars, isAvatarId } from "../src/core/avatars/catalog";

// Compact 16:9 desktop viewport cuts SwiftShader CPU pixel work while staying at >=1024px desktop layout.
test.use({ viewport: { width: 1024, height: 576 } });

test("switch characters live, see another guest switch, and keep the selection on reload", async ({ page }) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });

  const joins: (string | undefined)[] = [];
  const changes: string[] = [];
  const friend: PlayerState = {
    id: "friend",
    name: "Pip",
    position: [2, 0, 0.65],
    rotationY: 0,
    color: "#3e6955",
    hatColor: "#97435a",
    heldItem: "Hot Cocoa",
    role: null,
    joinedAt: 1,
  };
  await page.routeWebSocket("**/parties/cozy-room-server/**", (socket) => {
    socket.send(JSON.stringify({
      type: "welcome", selfId: "me", players: { friend }, recentChat: [], roomState: {},
    }));
    socket.onMessage((raw) => {
      const message = JSON.parse(String(raw)) as ClientMessage;
      if (message.type === "join") joins.push(message.avatarId);
      if (message.type === "update_profile" && message.avatarId) {
        changes.push(message.avatarId);
        socket.send(JSON.stringify({
          type: "player_updated", player: { ...friend, avatarId: message.avatarId },
        }));
      }
    });
  });

  await page.goto("/", { waitUntil: "domcontentloaded" });
  const guest = page.locator("[data-avatar-id]").filter({ hasText: "Guest-" });
  const pip = page.locator("[data-avatar-id]").filter({ hasText: "Pip" });
  await expect(pip).toHaveAttribute("data-avatar-id", "honey-bear", { timeout: 15_000 });
  await expect.poll(() => isAvatarId(joins[0])).toBe(true);
  await expect(guest).toHaveAttribute("data-avatar-id", joins[0]!);
  await page.getByRole("button", { name: /change character/ }).press("Enter");
  await expect(page.getByLabel("Display name")).toBeFocused();
  const picker = page.getByRole("group", { name: "Choose your character" });
  await expect(picker.getByRole("button")).toHaveCount(avatars.length);

  for (const { id, name } of avatars) {
    const button = picker.getByRole("button", { name, exact: true });
    await button.click();
    await expect(button).toHaveAttribute("aria-pressed", "true");
    await expect(guest).toHaveAttribute("data-avatar-id", id);
    await expect(pip).toHaveAttribute("data-avatar-id", id);
  }
  expect(changes).toEqual(avatars.map(({ id }) => id));
  await expect(pip).toContainText("Hot Cocoa");
  await page.keyboard.press("Escape");
  await expect(picker).toBeHidden();
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(guest).toHaveAttribute("data-avatar-id", "polar-bear", { timeout: 15_000 });
  await expect.poll(() => joins[1]).toBe("polar-bear");
  expect(errors).toEqual([]);
});

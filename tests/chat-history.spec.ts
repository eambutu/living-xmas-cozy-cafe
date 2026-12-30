import { expect, test } from "@playwright/test";
import { observeWorld } from "./world";
import { RELOAD_SNAPSHOT_KEY } from "../src/core/features/presence/reloadSnapshot";

const conversation = [
  "Has anyone seen the first snow?",
  "Just a few flakes by the door.",
  "I saved us a table.",
  "By the window?",
  "Right next to the tree.",
  "Perfect. I’ll bring the tea.",
  "Want a slice of cake?",
  "Yes please!",
  "The ginger cake is still warm.",
  "I can smell it from here.",
  "Any requests for the record player?",
  "Something quiet with piano.",
  "I know just the one.",
  "Listen to that opening chord.",
  "Oh, I remember this song!",
  "Look outside now.",
  "The whole street is turning white.",
  "Let’s stay for one more song.",
];

test.describe("short landscape", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 320 } });

  test.beforeEach(async ({ page }) => {
    const jun = { id: "jun", name: "Jun", color: "#123456", hatColor: "#654321" };
    await page.routeWebSocket("**/parties/cozy-room-server/**", socket => {
      const player = { ...jun, position: [1, 0, -1], rotationY: 0, role: null, heldItem: null, joinedAt: 1 };
      socket.send(JSON.stringify({ type: "welcome", selfId: "me", players: { jun: player }, recentChat: [], roomState: {} }));
      socket.send(JSON.stringify({ type: "presence", roomSlug: "tavern", playerId: "me", token: "test" }));
    });
    await page.routeWebSocket("**/parties/world-server/**", socket => {
      const guests = [{ ...jun, roomSlug: "tavern", playerId: "jun" }];
      socket.send(JSON.stringify({ type: "directory", selfId: "me", guests }));
    });
  });

  test("Participants receives DM taps over Idea Drop", async ({ page }) => {
    await page.goto("/?open=idea-intake", { waitUntil: "domcontentloaded" });
    await expect(page.locator('[data-overlay="idea-intake"]')).toBeVisible();
    await page.getByRole("button", { name: /Participants.*in world/ }).tap();
    await page.getByRole("region", { name: "Participants" }).getByRole("button", { name: "DM" }).tap();
    await expect(page.getByRole("log", { name: "Direct messages" })).toBeVisible();
  });

  test("character controls receive taps over Idea Drop", async ({ page }) => {
    await page.goto("/?open=idea-intake", { waitUntil: "domcontentloaded" });
    await expect(page.locator('[data-overlay="idea-intake"]')).toBeVisible();
    await page.getByRole("button", { name: /change character/ }).tap();
    const name = page.getByRole("textbox", { name: "Display name" });
    await name.tap({ timeout: 5000 });
    await expect(name).toBeFocused();
  });

  test("the guest card receives DM taps above the walk stick", async ({ page }) => {
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("button", { name: /Participants.*in world/ })).toBeVisible();
    await page.getByRole("button", { name: "Jun", exact: true }).press("Space");
    await page.getByRole("dialog", { name: "Jun actions" }).getByRole("button", { name: "DM" }).tap();
    await expect(page.getByRole("log", { name: "Direct messages" })).toBeVisible();
  });
});

for (const touch of [false, true]) {
  const device = touch ? "phone" : "desktop";
  test.describe(device, () => {
    test.use({ hasTouch: touch, isMobile: touch, viewport: touch ? { width: 320, height: 640 } : { width: 1280, height: 720 } });

    test("empty nearby chat welcomes guests until the first message", async ({ page }) => {
      await observeWorld(page);
      await page.routeWebSocket("**/parties/**", socket => socket.close());
      await page.goto("/", { waitUntil: "domcontentloaded" });
      await page.waitForFunction(() => !!window.cafeScene);
      const field = page.getByRole("textbox", { name: "Spatial chat" });
      const welcome = page.getByTestId("chat-empty");
      const log = page.getByRole("log", { name: "Nearby spatial chat" });
      await expect(welcome).toBeHidden();
      if (touch) await field.tap();
      else await field.click();
      await expect(field).toBeFocused();
      await expect(field).toHaveAttribute("placeholder", "Message…");
      const invitation = welcome.getByText("Say hello to guests nearby.");
      await expect(invitation).toBeInViewport({ ratio: 1 });
      await expect(log).toHaveCount(0);
      await page.screenshot({ path: `smoke-screenshots/chat-empty-${device}.png` });
      await field.fill("/");
      await expect(page.getByRole("listbox", { name: "Chat commands" })).toBeVisible();
      await expect(welcome).toBeHidden();
      await field.fill("");
      const expand = page.getByRole("button", { name: "Expand chat" });
      if (touch) await expand.tap();
      else await expand.click();
      await expect(log).toContainText("It’s quiet here");
      await expect(invitation).toBeInViewport({ ratio: 1 });
      await page.screenshot({ path: `smoke-screenshots/chat-empty-expanded-${device}.png` });
      await field.fill("Hello from the hearth!");
      if (touch) await page.getByRole("button", { name: "Send", exact: true }).tap();
      else await field.press("Enter");
      await expect(log).toContainText("Hello from the hearth!");
      await expect(welcome).toHaveCount(0);
    });

    test("expanded history leaves the top hockey dock accessible", async ({ page }) => {
      await page.setViewportSize(touch ? { width: 390, height: 640 } : { width: 800, height: 520 });
      if (touch) await page.addInitScript(() => localStorage.setItem("cozy-cafe:tutorial:v1", "move"));
      await page.addInitScript(key => {
        sessionStorage.setItem(key, JSON.stringify({
          roomSlug: "skating-rink", position: [-1, 0, -1.6], rotationY: 0, name: "Pip", avatarId: "honey-bear",
          color: "#387779", hatColor: "#97435a", heldItem: null, savedAt: Date.now(),
        }));
      }, RELOAD_SNAPSHOT_KEY);
      let joined = false;
      await page.routeWebSocket("**/parties/cozy-room-server/**", socket => {
        socket.send(JSON.stringify({ type: "welcome", selfId: "me", players: {}, recentChat: [], roomState: {} }));
        socket.onMessage(raw => {
          const msg = JSON.parse(String(raw));
          if (msg.event === "hockey" && msg.payload === "join") joined = true;
        });
      });
      await page.goto("/?room=skating-rink", { waitUntil: "domcontentloaded" });
      const join = page.getByRole("button", { name: "Join hockey" });
      await expect(join).toBeVisible({ timeout: 15000 });
      if (touch) await expect(page.getByRole("complementary", { name: "Tavern tutorial" })).toBeVisible();
      await page.getByRole("textbox", { name: "Spatial chat" }).focus();
      await page.getByRole("button", { name: "Expand chat" }).click();
      const collapse = page.getByRole("button", { name: "Collapse chat" });
      await expect(collapse).toBeInViewport({ ratio: 1 });
      const dock = (await join.boundingBox())!;
      expect((await collapse.boundingBox())!.y).toBeGreaterThan(dock.y + dock.height);
      if (touch) {
        await join.tap({ trial: true });
        await page.setViewportSize({ width: 390, height: 300 });
        await expect(collapse).toBeInViewport({ ratio: 1 });
        await join.tap({ timeout: 5000 });
        await expect.poll(() => joined).toBe(true);
        await page.setViewportSize({ width: 390, height: 640 });
        await page.getByRole("button", { name: "Skip", exact: true }).tap();
        await page.getByRole("textbox", { name: "Spatial chat" }).focus();
        await page.getByRole("button", { name: "Expand chat" }).tap();
        await join.tap({ trial: true });
      } else await join.click({ trial: true });
    });

    test("expand nearby history, read older messages and return to a draft", async ({ page }) => {
      test.setTimeout(90_000);
      await observeWorld(page);
      let sendMessage!: (text: string, distance?: number) => void;
      let walkAway!: () => void;
      await page.routeWebSocket("**/parties/cozy-room-server/**", socket => {
        const message = (text: string, i: number) => ({
          id: String(i), senderId: i === 2 || i === 4 ? "jun" : "maple", senderName: i === 2 || i === 4 ? "Jun" : "Maple",
          text, position: [0, 0, 0], timestamp: Date.now() - 60_000,
        });
        let nextId = 30;
        walkAway = () => socket.send(JSON.stringify({
          type: "player_updated",
          player: { id: "jun", name: "Jun", position: [50, 0, 0], rotationY: 0, color: "#123456", hatColor: "#654321", heldItem: null },
        }));
        sendMessage = (text, distance = 0) => socket.send(JSON.stringify({
          type: "chat", message: { ...message(text, nextId++), position: [distance, 0, 0] },
        }));
        socket.onMessage(raw => {
          const frame = JSON.parse(String(raw));
          if (frame.type === "chat") {
            if (frame.text === "Too soon!") {
              socket.send(JSON.stringify({ type: "error", code: "RATE_LIMITED", message: "Slow down" }));
              sendMessage("The kettle is warm.");
            } else sendMessage(frame.text);
          }
          if (frame.type !== "join") return;
          const recentChat = [
            { ...message("Out of earshot", -1), position: [50, 0, 0] },
            ...Array.from({ length: 29 }, (_, i) => message(conversation[i % conversation.length], i)),
          ];
          socket.send(JSON.stringify({ type: "welcome", selfId: "me", players: {}, recentChat, roomState: {} }));
        });
      });
      await page.goto("/", { waitUntil: "domcontentloaded" });
      await page.waitForFunction(() => !!window.cafeCamera);
      const field = page.getByRole("textbox", { name: "Spatial chat" });
      const log = page.getByRole("log", { name: "Nearby spatial chat" });
      const rows = log.locator("[data-chat-kind]");
      const expand = page.getByRole("button", { name: "Expand chat" });
      const collapse = page.getByRole("button", { name: "Collapse chat" });
      if (touch) await field.tap();
      else await page.keyboard.press("Enter");
      await expect(expand).toBeVisible();
      await expect(rows).toHaveCount(12);
      const compact = (await log.boundingBox())!;
      if (touch) {
        await field.fill("Count me in!");
        await expand.tap();
      } else {
        await page.keyboard.press("Tab");
        await expect(expand).toBeFocused();
        await page.keyboard.press("Space");
        await log.press("/");
        await expect(field).toBeFocused();
        await expect(field).toHaveValue("/");
        await field.press("Escape");
        await field.fill("Count me in!");
        await log.press("Enter");
        await expect(field).toBeFocused();
      }
      await expect(collapse).toBeInViewport({ ratio: 1 });
      await expect(rows).toHaveCount(29);
      await expect(log).not.toContainText("Out of earshot");
      // Scrolling rounds to whole pixels even at fractional viewport heights.
      await expect(rows.last()).toBeInViewport({ ratio: 0.95 });
      const large = (await log.boundingBox())!;
      expect(large.height).toBeGreaterThan(compact.height * 2);
      if (touch) {
        const stick = page.getByRole("group", { name: "Drag to walk" });
        expect(large.y + large.height).toBeLessThan((await stick.boundingBox())!.y);
        await page.locator("[data-walk-zone]").tap({ trial: true });
      } else {
        expect(large.width).toBeGreaterThan(compact.width);
      }
      await page.screenshot({ path: `smoke-screenshots/chat-expanded-${device}.png` });
      await log.evaluate(el => { el.scrollTop = 0; });
      await expect(rows.first()).toBeInViewport({ ratio: 1 });
      sendMessage("Tea is ready!");
      await expect(log).toContainText("Tea is ready!");
      await expect(rows.first()).toBeInViewport({ ratio: 1 });
      await expect(rows).toHaveCount(30);
      const anchor = rows.nth(4);
      const top = await anchor.evaluate(row => {
        const log = row.parentElement!;
        log.style.overflowAnchor = "none";
        log.scrollTop += row.getBoundingClientRect().top - log.getBoundingClientRect().top;
        return row.getBoundingClientRect().top;
      });
      await expect(rows.first()).not.toBeInViewport();
      if (touch) sendMessage("The kettle is warm.");
      else {
        await field.fill("Too soon!");
        await field.press("Enter");
        await field.fill("Count me in!");
      }
      await expect(rows.last()).toContainText("The kettle is warm.");
      await expect(rows.nth(3)).toContainText(conversation[4]);
      expect(Math.abs((await rows.nth(3).boundingBox())!.y - top)).toBeLessThan(1);
      // An unheard message is ignored rather than evicting an audible row.
      sendMessage("Out of earshot", 50);
      await expect(rows).toHaveCount(30);
      await expect(log).not.toContainText("Out of earshot");
      await expect(rows.nth(3)).toContainText(conversation[4]);
      expect(Math.abs((await rows.nth(3).boundingBox())!.y - top)).toBeLessThan(1);
      const nextTop = (await rows.nth(4).boundingBox())!.y;
      walkAway();
      await expect(rows).toHaveCount(28);
      await expect(rows.nth(2)).toContainText(conversation[5]);
      expect(Math.abs((await rows.nth(2).boundingBox())!.y - nextTop)).toBeLessThan(1);
      if (touch) await collapse.tap();
      else await collapse.press("Space");
      await expect(rows).toHaveCount(12);
      await expect(rows.last()).toBeInViewport({ ratio: 0.95 });
      await expect(field).toHaveValue("Count me in!");
      if (touch) {
        await expand.tap();
        await page.getByRole("button", { name: "Send", exact: true }).tap();
        await expect(rows.last()).toContainText("Count me in!");
        await expect(collapse).toBeVisible();
        await expect(field).toBeFocused();
        await page.setViewportSize({ width: 480, height: 235 });
        await expect(collapse).toBeInViewport({ ratio: 1 });
        await collapse.tap();
        await expect(expand).toBeInViewport({ ratio: 1 });
        await expand.tap();
        await expect(collapse).toBeVisible();
      }
      await page.keyboard.press("Escape");
      await expect(expand).toBeHidden();
      await expect(collapse).toBeHidden();
    });
  });
}

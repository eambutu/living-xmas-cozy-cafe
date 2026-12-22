import { expect, test, type Page } from "@playwright/test";
import type { ClientMessage, ServerMessage } from "../party/protocol";
import { RELOAD_SNAPSHOT_KEY } from "../src/core/reloadSnapshot";
import { observeWorld, watchRender } from "./world";

test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

const smooch = { type: "ns_event", namespace: "town-square", event: "smooch", payload: null } as const;

async function enterSquare(page: Page) {
  const sent: ClientMessage[] = [];
  let send: (msg: ServerMessage) => void;
  await observeWorld(page);
  await page.routeWebSocket("**/parties/cozy-room-server/**", (socket) => {
    send = (msg) => socket.send(JSON.stringify(msg));
    socket.onMessage((raw) => {
      const msg: ClientMessage = JSON.parse(String(raw));
      if (msg.type === "join") {
        send({ type: "welcome", selfId: "me", players: {}, recentChat: [], roomState: {}, serverTime: Date.now() });
      }
      if (msg.type === "ns_event") {
        sent.push(msg);
        send({ ...msg, senderId: "me", timestamp: Date.now() });
      }
    });
  });
  await page.goto("/?room=town-square");
  await expect(page.getByTitle("Connected to PartyKit")).toBeVisible({ timeout: 15_000 });
  await page.waitForFunction(() => !!window.cafeScene?.getObjectByName("snowman-smooch"));
  return {
    sent,
    receive: () => send({ ...smooch, senderId: "jun", timestamp: Date.now() }),
    button: page.getByRole("button", { name: "Smooch snowman" }),
  };
}

test("K and tap smooch the nearby snowman without taking over chat or Boop", async ({ page }) => {
  await page.addInitScript((key) => {
    sessionStorage.setItem(key, JSON.stringify({
      roomSlug: "town-square", position: [5.1, 0, -2.1], rotationY: 0, name: "Maple",
      color: "#387779", hatColor: "#97435a", savedAt: Date.now(),
    }));
  }, RELOAD_SNAPSHOT_KEY);
  const { button, sent } = await enterSquare(page);
  await expect(button).toHaveAttribute("aria-keyshortcuts", "K");
  await expect(page.getByRole("button", { name: "Boop the snowman" })).toHaveAttribute("aria-keyshortcuts", "E");
  const chat = page.getByRole("textbox", { name: "Spatial chat" });
  await chat.press("k");
  await expect(chat).toHaveValue("k");
  await chat.blur();
  await page.keyboard.press("Control+k");
  expect(sent).toEqual([]);

  for (const trigger of ["keyboard", "tap"]) {
    const popped = await watchRender(page, trigger, (scene) => {
      const burst = scene.getObjectByName("snowman-smooch");
      return !!burst?.visible && burst.children[0].scale.x > 1 && burst.children[1].position.y > 1.33;
    });
    if (trigger === "keyboard") {
      await page.keyboard.press("k");
    } else {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await button.tap();
    }
    await popped();
    await page.waitForFunction(() => !window.cafeScene.getObjectByName("snowman-smooch")?.visible);
  }
  expect(sent).toEqual([smooch, smooch]);
});

test("distant guests see a peer's smooch but cannot initiate one", async ({ page }) => {
  const { button, sent, receive } = await enterSquare(page);
  await expect(button).toHaveCount(0);
  const popped = await watchRender(page, "peer", (scene) => !!scene.getObjectByName("snowman-smooch")?.visible);
  await page.keyboard.press("k");
  receive();
  await popped();
  expect(sent).toEqual([]);
});

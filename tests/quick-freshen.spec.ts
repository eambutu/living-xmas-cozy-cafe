import { expect, test, type Page, type WebSocketRoute } from "@playwright/test";
import type { ClientMessage, PlayerState } from "../party/protocol";
import { WISP_DELAY_MS } from "../party/protocol/presence";
import { observeWorld } from "./world";

const MINUTE = 60_000;

async function setupRoom(page: Page, initialWispOffsetMs: number) {
  await observeWorld(page);
  await page.clock.install();
  const epoch = Date.now();
  let washes = 0;
  let clockOffsetMs = 0;
  let room!: WebSocketRoute;

  const makeSelf = (now: number, wispsAt: number): PlayerState => ({
    id: "me",
    name: "Maple",
    color: "#3e6955",
    hatColor: "#97435a",
    avatarId: "snow-fox",
    position: [0, 0, 0],
    rotationY: 0,
    heldItem: null,
    role: null,
    joinedAt: now,
    wispsAt,
  });

  await page.routeWebSocket("**/parties/cozy-room-server/**", (socket) => {
    room = socket;
    const now = epoch + clockOffsetMs;
    socket.send(JSON.stringify({
      type: "welcome",
      selfId: "me",
      players: {},
      recentChat: [],
      roomState: {},
      serverTime: now,
    }));
    socket.onMessage((raw) => {
      const message = JSON.parse(String(raw)) as ClientMessage;
      const currentNow = epoch + clockOffsetMs;
      if (message.type === "join") {
        socket.send(JSON.stringify({
          type: "player_joined",
          player: makeSelf(currentNow, currentNow + initialWispOffsetMs),
        }));
      } else if (message.type === "freshen_up") {
        washes++;
        socket.send(JSON.stringify({
          type: "player_updated",
          player: makeSelf(currentNow, currentNow + WISP_DELAY_MS),
        }));
      }
    });
  });

  const advance = async (ms: number) => {
    clockOffsetMs += ms;
    await page.clock.fastForward(ms);
  };

  const wispCount = () => page.evaluate(() => {
    const group = window.cafeScene?.getObjectByName("local-player")?.getObjectByName("stinky-wisps");
    if (!group) return null;
    return group.visible ? group.children.filter((child) => child.visible).length : 0;
  });

  return {
    advance,
    wispCount,
    washes: () => washes,
    getRoom: () => room,
  };
}

test.describe("Quick freshen button on desktop", () => {
  test.use({ viewport: { width: 1024, height: 576 } });

  test("appears when wisps arrive, washes off in one click, and keeps emote tray freshen working", async ({ page }) => {
    test.setTimeout(90_000);
    const { advance, wispCount, washes } = await setupRoom(page, WISP_DELAY_MS);

    await page.goto("/?room=tavern&name=Maple", { waitUntil: "domcontentloaded" });
    await expect.poll(wispCount, { timeout: 25_000 }).toBe(0);

    const quickButton = page.getByTestId("quick-freshen-button");
    await expect(quickButton).toHaveCount(0);

    // Advance past the 5-minute wisp delay; wisps and the quick Freshen up button appear.
    await advance(6 * MINUTE);
    await expect.poll(wispCount, { timeout: 15_000 }).toBeGreaterThanOrEqual(1);
    await expect(quickButton).toBeVisible();
    await expect(quickButton).toHaveAccessibleName("Freshen up");
    await expect(quickButton).toBeInViewport({ ratio: 1 });

    // One click washes off without opening the Emotes menu.
    await quickButton.click();
    await expect.poll(washes).toBe(1);
    await expect(quickButton).toHaveCount(0);
    await expect.poll(wispCount, { timeout: 15_000 }).toBe(0);

    // Existing Emotes tray Freshen up button still coexists and works.
    await advance(2_000);
    await page.getByRole("button", { name: "Emotes", exact: true }).click();
    const tray = page.getByRole("group", { name: "Choose an emote" });
    const traySoap = tray.getByRole("button", { name: "Freshen up" });
    await expect(traySoap).toBeEnabled();
    await traySoap.click();
    await expect(tray).toBeHidden();
    await expect.poll(washes).toBe(2);
  });
});

test.describe("Quick freshen button on mobile touch", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

  test("renders as a touch-sized button when wispy and freshens on tap", async ({ page }) => {
    test.setTimeout(90_000);
    const { wispCount, washes } = await setupRoom(page, -MINUTE);

    await page.goto("/?room=tavern&name=Maple", { waitUntil: "domcontentloaded" });
    await expect.poll(wispCount, { timeout: 25_000 }).toBeGreaterThanOrEqual(1);

    const quickButton = page.getByTestId("quick-freshen-button");
    await expect(quickButton).toBeVisible();
    await expect(quickButton).toBeInViewport({ ratio: 1 });
    const box = (await quickButton.boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);

    await quickButton.tap();
    await expect.poll(washes).toBe(1);
    await expect(quickButton).toHaveCount(0);
    await expect.poll(wispCount, { timeout: 15_000 }).toBe(0);
  });
});

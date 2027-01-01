import { expect, test, type Page } from "@playwright/test";
import { prepTime, requestOrder, sharedCounter, transfer } from "../party/servings";
import type { PlayerState } from "../party/protocol";
import { RELOAD_SNAPSHOT_KEY } from "../src/core/features/presence/reloadSnapshot";
import { observeWorld, pauseBeforeWalking } from "./world";

const item = "Iced Lavender Latte";
const guest: PlayerState = {
  id: "maple", name: "Maple", position: [3.43, 0, -4.99], rotationY: 0,
  color: "#387779", hatColor: "#97435a", heldItem: null, role: null, joinedAt: 0,
};

test("the room accepts lavender lattes as drinks and allows collection", () => {
  const order = { id: "latte", source: sharedCounter, item, phase: "preparing" } as const;
  expect(requestOrder(guest, order, "barista")).toEqual({ ...order, phase: "queued" });
  expect(requestOrder(guest, { ...order, direct: true })).toMatchObject({ item, phase: "preparing" });
  expect(prepTime(item)).toBe(prepTime("Espresso"));
  const owner = { ...guest, order: { ...order, phase: "ready" as const } };
  expect(transfer({ type: "take_order", owner: guest.id, id: order.id }, {}, guest, owner)?.heldItem).toBe(item);
});

async function visit(page: Page, station = "") {
  await observeWorld(page);
  await page.routeWebSocket("**/parties/**", socket => socket.close());
  await page.route("**/api/state/**", route => route.fulfill({ json: { value: null } }));
  await page.goto("/?open=bar-counter&style=2" + station);
  await page.waitForFunction(() => !!window.cafeCamera);
}

test("the espresso machine prepares an iced glass without steam and hands it over", async ({ page }) => {
  await visit(page, "&station=espresso-machine");
  const menu = page.getByRole("dialog", { name: "Espresso machine" });
  await menu.getByRole("button", { name: item }).click();
  await page.waitForFunction(() => {
    const brewing = window.cafeScene.getObjectByName("brewing-mug");
    return !!brewing?.getObjectByName("iced-glass") && !brewing.getObjectByName("drink-steam");
  });
  await expect(page.getByRole("button", { name: `Sip ${item}, 3 sips left` })).toBeEnabled({ timeout: 10_000 });
});

test.describe("touch counter service", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test("order, pick up and finish the latte in three sips", async ({ page }) => {
    test.setTimeout(90_000);
    await page.clock.install();
    await page.addInitScript(({ key, guest }) => {
      sessionStorage.setItem(key, JSON.stringify({ ...guest, roomSlug: "tavern", savedAt: Date.now() }));
    }, { key: RELOAD_SNAPSHOT_KEY, guest });
    await visit(page);
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    const menu = page.getByRole("dialog", { name: "Winter menu" });
    await expect(menu.getByRole("button", { name: item })).toBeVisible();
    await pauseBeforeWalking(page);
    await page.screenshot({ path: "smoke-screenshots/lavender-menu.png" });
    await button(item).tap();
    await expect(button(`Brewing · ${item}`)).toBeAttached();
    await page.clock.fastForward(32);
    await page.waitForFunction(() => !!window.cafeScene.getObjectByName("pickup:bar-counter")?.getObjectByName("iced-glass"));
    await page.clock.fastForward(prepTime(item));
    const pickup = button(`Pick up ${item}`);
    await expect(pickup).toBeAttached();
    await page.clock.fastForward(32);
    await pickup.tap();
    await page.clock.fastForward(32);
    await page.waitForFunction(() => !!window.cafeScene.getObjectByName("local-player")?.getObjectByName("iced-glass"));
    await button("Menu").tap();
    await page.getByRole("switch", { name: "First-person view", exact: true }).tap();
    await page.clock.fastForward(32);
    await page.waitForFunction(() => !window.cafeScene.getObjectByName("local-player")!.visible);
    await button(`Sip ${item}, 3 sips left`).tap();
    await page.clock.fastForward(500);
    expect(await page.evaluate(() => {
      const sip = window.cafeScene.getObjectByName("first-person-sip");
      return sip?.visible && !!sip.getObjectByName("iced-glass");
    })).toBe(true);
    await page.screenshot({ path: "smoke-screenshots/lavender-sip.png" });
    await page.clock.fastForward(800);
    await button(`Sip ${item}, 2 sips left`).tap();
    await page.clock.fastForward(1300);
    await button(`Sip ${item}, 1 sip left`).tap();
    await page.clock.fastForward(1300);
    await expect(page.getByRole("button", { name: /^Sip Iced Lavender Latte/ })).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => !!window.cafeScene.getObjectByName("iced-glass"))).toBe(false);
  });
});

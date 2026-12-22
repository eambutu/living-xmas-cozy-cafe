import { expect, test, type Page } from "@playwright/test";
import { unstable_dev } from "wrangler";
import { RELOAD_SNAPSHOT_KEY } from "../src/core/features/presence/reloadSnapshot";
import { connectToParty, observeWorld, waitForParty, watchRender } from "./world";

test.use({ viewport: { width: 1024, height: 640 } });

async function visit(page: Page, name: string, x: number, z: number) {
  await observeWorld(page);
  await page.addInitScript(({ key, name, x, z }) => {
    sessionStorage.setItem(key, JSON.stringify({
      roomSlug: "beach", position: [x, 0, z], rotationY: -0.3, name,
      avatarId: name === "Pip" ? "mochi-penguin" : "honey-bear",
      color: "#387779", hatColor: "#97435a", heldItem: null, savedAt: Date.now(),
    }));
  }, { key: RELOAD_SNAPSHOT_KEY, name, x, z });
  await page.goto("/?room=beach");
  await page.waitForFunction(() => !!window.cafeScene?.getObjectByName("interactable:water-cooler"));
}

test("a cooler preview cannot serve drinks from beach spawn", async ({ page }) => {
  await page.routeWebSocket("**/parties/**", socket => socket.close());
  await page.goto("/?open=water-cooler");
  const menu = page.getByRole("dialog", { name: "Water Cooler" });
  await expect(menu.getByRole("status")).toContainText("Walk up to the cooler");
  await expect(menu.getByRole("button", { name: "Pour Ice water" })).toBeDisabled();
  await expect(menu.getByRole("button", { name: "Pour Lemonade" })).toBeDisabled();
});

test("the cooler serves ice water offline without replacing a partly finished drink", async ({ page }) => {
  await page.routeWebSocket("**/parties/**", socket => socket.close());
  await visit(page, "Pip", 8.35, -4.77);
  const prompt = page.getByRole("button", { name: "Pour a drink" });
  await expect(prompt).toHaveAttribute("aria-keyshortcuts", "E");
  await page.keyboard.press("e");
  const menu = page.getByRole("dialog", { name: "Water Cooler" });
  await expect(menu).toBeVisible();
  await page.screenshot({ path: "smoke-screenshots/water-cooler-menu.png" });
  const poured = await watchRender(page, "water", scene => !!scene.getObjectByName("pour:Ice water")?.visible);
  await menu.getByRole("button", { name: "Pour Ice water" }).click();
  await poured();
  await page.getByRole("button", { name: "Sip Ice water, 3 sips left" }).click();
  const remaining = page.getByRole("button", { name: "Sip Ice water, 2 sips left" });
  await expect(remaining).toBeEnabled();
  await prompt.press("Space");
  await expect(menu.getByRole("button", { name: "Pour Lemonade" })).toBeDisabled();
  await expect(menu.getByRole("status")).toContainText("Free your paws");
  await menu.getByRole("button", { name: "Close" }).click();
  await expect(remaining).toBeEnabled();
});

test("a second guest sees the tap run, the lemonade cup and the last sip", async ({ page, context }) => {
  test.setTimeout(150_000);
  const worker = await unstable_dev("party/room.ts", {
    port: 0, persist: false, logLevel: "error",
    experimental: { disableExperimentalWarning: true, disableDevRegistry: true },
  });
  try {
    const peer = await context.newPage();
    await connectToParty(page, worker.port);
    await connectToParty(peer, worker.port);
    await visit(page, "Pip", 8.35, -4.77);
    await waitForParty(page, "beach");
    await visit(peer, "Jun", 5.3, -3.6);
    await waitForParty(peer, "beach");
    const poured = await watchRender(peer, "lemonade", scene =>
      !!scene.getObjectByName("pour:Lemonade")?.visible && !scene.getObjectByName("pour:Ice water")?.visible);
    await page.getByRole("button", { name: "Pour a drink" }).press("Space");
    await page.getByRole("button", { name: "Pour Lemonade" }).click();
    await poured();
    const hasCup = () => peer.evaluate(() =>
      !!window.cafeScene.getObjectByName("players:beach")?.getObjectByName("cup:Lemonade"));
    await expect.poll(hasCup).toBe(true);
    await peer.screenshot({ path: "smoke-screenshots/water-cooler-guest.png" });
    await expect(peer.getByRole("button", { name: /^Sip Lemonade/ })).toHaveCount(0);
    for (const count of [3, 2, 1]) {
      await page.getByRole("button", { name: new RegExp("^Sip Lemonade, " + count) }).click();
    }
    await expect.poll(hasCup).toBe(false);
    await expect.poll(() => peer.evaluate(() => window.cafeScene.getObjectByName("pour:Lemonade")?.visible)).toBe(false);
  } finally {
    await worker.stop();
  }
});

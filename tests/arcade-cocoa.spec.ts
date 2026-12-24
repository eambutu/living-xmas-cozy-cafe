import { expect, test, type Page } from "@playwright/test";
import { unstable_dev } from "wrangler";
import { arcadeServingSpots } from "../party/arcade-layout";
import { initialSettings, transfer } from "../party/servings";
import type { PlayerState, ServerMessage } from "../party/protocol";
import { RELOAD_SNAPSHOT_KEY } from "../src/core/features/presence/reloadSnapshot";
import { connectToParty, observeWorld, project, waitForParty } from "./world";

test("Arcade cocoa stays separate from Tavern dishes and requires free paws within reach", () => {
  const settings = initialSettings("arcade");
  expect(Object.keys(settings).sort()).toEqual(["arcade-back", "arcade-front"]);
  const player: PlayerState = {
    id: "pip", name: "Pip", position: [-2.15, 0, 3.04], rotationY: 0,
    color: "#333333", hatColor: "#333333", heldItem: null, role: null, joinedAt: 0,
  };
  const slot = "arcade-front";
  const take = { type: "take_dish", slot, id: settings[slot]!.id } as const;
  expect(transfer(take, initialSettings(), player)).toBeUndefined();
  expect(transfer(take, settings, { ...player, position: [0, 0, 1.4] })).toBeUndefined();
  expect(transfer(take, settings, { ...player, heldItem: "Hot Cocoa", portionsLeft: 1 })).toBeUndefined();
  const picked = transfer(take, settings, player)!;
  expect(picked.heldItem).toBe("Hot Cocoa");
  expect(transfer(take, picked.settings, player)).toBeUndefined();
});

async function visit(page: Page, seatId?: string) {
  await observeWorld(page);
  await page.addInitScript(({ key, seatId }) => {
    sessionStorage.setItem(key, JSON.stringify({
      roomSlug: "arcade", position: [-1.65, 0, 3.4], rotationY: -1.9, seatId,
      name: seatId ? "Pip" : "Maple", avatarId: seatId ? "mochi-penguin" : "honey-bear",
      color: "#387779", hatColor: "#97435a", heldItem: null, savedAt: Date.now(),
    }));
  }, { key: RELOAD_SNAPSHOT_KEY, seatId });
  await page.goto("/?room=arcade");
  await page.waitForFunction(() => !!window.cafeScene?.getObjectByName("setting:arcade-back"));
}

function saucers(page: Page) {
  return page.evaluate(() => {
    const hasCup = (id: string) => !!window.cafeScene.getObjectByName(id)?.getObjectByName("saucer");
    return { front: hasCup("setting:arcade-front"), back: hasCup("setting:arcade-back"), held: hasCup("local-player") };
  });
}

test("a friend can pick up the same partly sipped mug from the lounge table", async ({ page, context }) => {
  test.setTimeout(120_000);
  const worker = await unstable_dev("party/room.ts", {
    port: 0, persist: false, logLevel: "error",
    experimental: { disableExperimentalWarning: true, disableDevRegistry: true },
  });
  try {
    const friend = await context.newPage();
    await connectToParty(page, worker.port);
    await connectToParty(friend, worker.port);
    await visit(page);
    await waitForParty(page, "arcade");
    const pickup = page.getByRole("button", { name: "Pick up Hot Cocoa" });
    await expect(pickup).toHaveAttribute("data-target", "setting:arcade-front");
    await page.screenshot({ path: "smoke-screenshots/arcade-table.png" });
    await visit(friend, "beanbag-honey");
    await waitForParty(friend, "arcade");
    await expect.poll(() => saucers(friend)).toEqual({ front: true, back: true, held: false });
    await page.keyboard.press("e");
    await expect(page.getByRole("button", { name: "Sip Hot Cocoa, 3 sips left" })).toBeEnabled();
    await expect.poll(() => saucers(page)).toEqual({ front: false, back: true, held: true });
    await expect.poll(() => saucers(friend)).toEqual({ front: false, back: true, held: false });
    await page.screenshot({ path: "smoke-screenshots/arcade-cocoa.png" });
    await page.keyboard.press("c");
    await expect(page.getByRole("button", { name: "Sip Hot Cocoa, 2 sips left" })).toBeEnabled();
    await page.getByRole("button", { name: "Set down Hot Cocoa" }).press("Space");
    await expect.poll(() => saucers(page)).toEqual({ front: true, back: true, held: false });
    await friend.getByRole("button", { name: "Pick up Hot Cocoa" }).press("Space");
    await friend.getByRole("button", { name: "Sip Hot Cocoa, 2 sips left" }).click();
    await friend.getByRole("button", { name: "Sip Hot Cocoa, 1 sip left" }).click();
    await expect.poll(() => saucers(friend)).toEqual({ front: false, back: true, held: false });

    // A third guest has their welcome but hasn't sent join when the lounge empties.
    const arriving = new WebSocket(`ws://127.0.0.1:${worker.port}/parties/cozy-room-server/arcade`);
    try {
      const frames: ServerMessage[] = [];
      arriving.addEventListener("message", event => frames.push(JSON.parse(event.data)));
      await expect.poll(() => frames.find(frame => frame.type === "welcome")?.settings?.["arcade-front"]).toBeNull();
      await Promise.all([page.close(), friend.close()]);
      await expect.poll(() => frames.find(frame => frame.type === "serving_changed")?.settings["arcade-front"]?.item)
        .toBe("Hot Cocoa");
    } finally {
      arriving.close();
    }
  } finally {
    await worker.stop();
  }
});

test("the floating pickup and set-down prompts take mouse clicks", async ({ page }) => {
  await page.routeWebSocket("**/parties/**", socket => socket.close());
  await visit(page);
  await page.getByRole("button", { name: "Pick up Hot Cocoa" }).click();
  await expect.poll(() => saucers(page)).toEqual({ front: false, back: true, held: true });
  await page.getByRole("button", { name: "Set down Hot Cocoa" }).click();
  await expect.poll(() => saucers(page)).toEqual({ front: true, back: true, held: false });
});

test.describe("touch", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

  test("tap the back cocoa from the berry beanbag and sip offline", async ({ page }) => {
    await page.routeWebSocket("**/parties/**", socket => socket.close());
    await visit(page, "beanbag-berry");
    const pickup = page.getByRole("button", { name: "Pick up Hot Cocoa" });
    await expect(pickup).toHaveAttribute("data-target", "setting:arcade-back");
    const [x, y, z] = arcadeServingSpots["arcade-back"];
    const mug = await project(page, [x, y + 0.16, z]);
    await page.touchscreen.tap(mug.x, mug.y);
    await page.getByRole("button", { name: "Sip Hot Cocoa, 3 sips left" }).tap();
    await expect(page.getByRole("button", { name: "Sip Hot Cocoa, 2 sips left" })).toBeEnabled();
    await expect.poll(() => saucers(page)).toEqual({ front: true, back: false, held: true });
  });
});

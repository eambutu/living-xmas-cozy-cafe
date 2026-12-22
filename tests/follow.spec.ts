import { expect, test, type Page } from "@playwright/test";
import { unstable_dev } from "wrangler";
import { ROOM_JOIN_TIMEOUT_MS } from "../party/protocol";
import { RELOAD_SNAPSHOT_KEY } from "../src/core/features/presence/reloadSnapshot";
import { connectToParty, observeWorld, waitForParty, openRooms } from "./world";

const participantsPill = (page: Page) => page.getByRole("button", { name: /^Participants/ });
const participantsPanel = (page: Page) => page.getByRole("region", { name: "Participants" });
const followPill = (page: Page) => page.getByTestId("following-pill");
const guestCard = (page: Page) => page.getByTestId("guest-card");

async function watchSeatedSwitch(page: Page) {
  // Keep the samples in the runner: a blocked renderer can't answer a post-timeout evaluate.
  const timeline: string[] = [];
  await page.exposeFunction("recordSeatedSwitch", (sample: unknown) => {
    if (timeline.length >= 12 || typeof sample !== "string" || sample.length > 100) return;
    if (/^\+\d{1,6}ms (armed|arcade-click|other-click|change) veil=(0|1|unknown) title=(tavern|arcade|unknown) welcome=(tavern|arcade|pending|unknown)$/.test(sample)) {
      timeline.push(sample);
    }
  });
  await page.addInitScript((deadline) => {
    if (window !== window.top) return;
    let start: number | undefined;
    let previous = "";
    function sample(event: string) {
      if (start === undefined) return;
      const text = document.querySelector('h1[aria-labelledby="room-title"] #room-title')?.textContent;
      const title = text === "The Hearth & Mug Tavern" ? "tavern" : text === "Backroom Arcade" ? "arcade" : "unknown";
      const opacity = document.querySelector<HTMLElement>('[data-testid="room-veil"]')?.style.opacity;
      const room = window.cafePartyWelcomed ?? "pending";
      const welcome = room === "tavern" || room === "arcade" || room === "pending" ? room : "unknown";
      const state = `veil=${opacity === "0" || opacity === "1" ? opacity : "unknown"} title=${title} welcome=${welcome}`;
      if (event !== "change" || state !== previous) {
        previous = state;
        const { recordSeatedSwitch } = window as typeof window & { recordSeatedSwitch: (sample: string) => Promise<void> };
        void recordSeatedSwitch(`+${Math.round(performance.now() - start)}ms ${event} ${state}`);
      }
    }
    document.addEventListener("click", function onClick(event) {
      const button = event.target instanceof Element && event.target.closest("button");
      if (start === undefined) {
        if (!button || !button.matches('h1 button[aria-label="Menu"]')) return;
        start = performance.now();
        sample("armed");
        return;
      }
      document.removeEventListener("click", onClick, true);
      sample(button && button.textContent?.trim() === "Backroom Arcade" ? "arcade-click" : "other-click");
      const veil = document.querySelector('[data-testid="room-veil"]');
      const heading = document.querySelector('h1[aria-labelledby="room-title"]');
      const observer = new MutationObserver(() => sample("change"));
      if (veil) observer.observe(veil, { attributes: true, attributeFilter: ["style"] });
      if (heading) observer.observe(heading, { subtree: true, childList: true, characterData: true });
      window.setTimeout(() => observer.disconnect(), deadline);
    }, true);
  }, ROOM_JOIN_TIMEOUT_MS);
  return timeline;
}

async function visit(
  page: Page,
  port: number,
  name: string,
  avatarId: string,
  roomSlug: string,
  position: [number, number, number],
) {
  await connectToParty(page, port);
  await observeWorld(page);
  await page.addInitScript(({ key, name, avatarId, roomSlug, position }) => {
    sessionStorage.setItem(key, JSON.stringify({
      name, avatarId, roomSlug, rotationY: 0, position,
      color: "#387779", hatColor: "#97435a", savedAt: Date.now(),
    }));
  }, { key: RELOAD_SNAPSHOT_KEY, name, avatarId, roomSlug, position });
  await page.goto("/?style=2", { waitUntil: "domcontentloaded" });
  await waitForParty(page, roomSlug);
  await expect(participantsPill(page)).toHaveAccessibleName(/in world/, { timeout: 20_000 });
  await page.waitForFunction(() => !!window.cafeCamera);
}

async function localPosition(page: Page): Promise<[number, number, number]> {
  return page.evaluate(() => {
    const p = window.cafeScene.getObjectByName("local-player")!.position;
    return [p.x, p.y, p.z];
  });
}

async function distanceBetween(a: Page, b: Page): Promise<number> {
  const [pa, pb] = await Promise.all([localPosition(a), localPosition(b)]);
  return Math.hypot(pa[0] - pb[0], pa[2] - pb[2]);
}

test("guest action card, persistent follow across rooms, nearby seating, and stop triggers", async ({ page, browser }) => {
  test.setTimeout(240_000);
  const worker = await unstable_dev("party/room.ts", {
    port: 0, persist: false, logLevel: "error",
    experimental: { disableExperimentalWarning: true, disableDevRegistry: true },
  });
  const phillip = await browser.newPage({ viewport: { width: 560, height: 440 } });

  try {
    const timeline = await watchSeatedSwitch(phillip).catch(() => ["observer unavailable"]);
    await page.setViewportSize({ width: 800, height: 600 });
    // Let both tabs join before either scene monopolizes software rendering.
    await Promise.all([
      visit(page, worker.port, "Kip", "honey-bear", "tavern", [0, 0, 2.2]),
      visit(phillip, worker.port, "Phillip", "snow-fox", "tavern", [0.8, 0, -1.6]),
    ]);
    for (const guest of [page, phillip]) {
      await expect(participantsPill(guest)).toHaveAccessibleName(/2 guests in world/, { timeout: 15_000 });
    }

    // 1. Clicking another guest's name tag opens the Kissaten guest action card.
    const phillipTag = page.locator("[data-guest-nametag]").filter({ hasText: "Phillip" });
    await expect(phillipTag).toBeVisible({ timeout: 15_000 });
    await phillipTag.click();
    await expect(guestCard(page)).toBeVisible();
    await expect(guestCard(page).getByRole("button", { name: "DM" })).toBeVisible();
    await expect(guestCard(page).getByRole("button", { name: "Follow" })).toBeVisible();
    await expect(guestCard(page).getByRole("button", { name: "Walk to" })).toBeVisible();

    // Clicking DM on the guest card opens the DM thread directly.
    await guestCard(page).getByRole("button", { name: "DM" }).click();
    await expect(guestCard(page)).toBeHidden();
    await expect(participantsPanel(page)).toBeVisible();
    await expect(page.getByRole("log", { name: "Direct messages" })).toBeVisible();
    await participantsPanel(page).getByRole("button", { name: /Guests/ }).click();

    // 2. Participants list has Follow right next to DM.
    const phillipRow = participantsPanel(page).getByRole("listitem").filter({ hasText: "Phillip" });
    await expect(phillipRow.getByRole("button", { name: "DM" })).toBeVisible();
    await expect(phillipRow.getByRole("button", { name: "Follow" })).toBeVisible();

    // Start following Phillip from Participants list.
    await phillipRow.getByRole("button", { name: "Follow" }).click();
    await expect(participantsPanel(page)).toBeHidden();
    await expect(followPill(page)).toBeVisible();
    await expect(followPill(page)).toContainText("Following Phillip");
    await expect(followPill(page).getByRole("button", { name: "Stop" })).toBeVisible();

    // Phillip sees the one-time toast and subtle name tag note.
    await expect(phillip.getByRole("status").filter({ hasText: "Kip is following you" })).toBeVisible({ timeout: 10_000 });
    await expect(phillip.locator("[data-guest-nametag]").filter({ hasText: "Kip" })).toContainText("Following you");

    // 3. Kip walks to polite distance (~1.2m) from Phillip.
    await expect.poll(async () => {
      const d = await distanceBetween(page, phillip);
      return d >= 0.85 && d <= 1.65;
    }, { timeout: 20_000 }).toBe(true);

    // Phillip walks away; Kip keeps replanning and follows.
    await phillip.keyboard.down("s");
    await phillip.waitForFunction(
      () => window.cafeScene.getObjectByName("local-player")!.position.z > 1.2,
      undefined,
      { timeout: 15_000 },
    );
    await phillip.keyboard.up("s");
    await expect.poll(async () => {
      const d = await distanceBetween(page, phillip);
      return d >= 0.85 && d <= 1.65;
    }, { timeout: 20_000 }).toBe(true);

    // 4. Phillip sits on a window stool; Kip automatically sits on a free nearby stool.
    await phillip.keyboard.down("a");
    await phillip.waitForFunction(
      () => window.cafeScene.getObjectByName("local-player")!.position.x < -1.2,
      undefined,
      { timeout: 15_000 },
    );
    await phillip.keyboard.up("a");
    await phillip.keyboard.down("w");
    await phillip.waitForFunction(
      () => window.cafeScene.getObjectByName("local-player")!.position.z < -3.5,
      undefined,
      { timeout: 15_000 },
    );
    await phillip.keyboard.up("w");
    await phillip.keyboard.down("a");
    await phillip.waitForFunction(
      () => window.cafeScene.getObjectByName("local-player")!.position.x < -2.8,
      undefined,
      { timeout: 15_000 },
    );
    await phillip.keyboard.up("a");
    const sitPrompt = phillip.locator("button[data-target]").filter({ hasText: /Sit/ }).first();
    await expect(sitPrompt).toBeVisible({ timeout: 15_000 });
    await sitPrompt.press("Space");
    await expect(phillip.getByRole("button", { name: /Stand up/ })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole("button", { name: /Stand up/ })).toBeVisible({ timeout: 20_000 });

    // 5. Phillip switches rooms to Backroom Arcade; Kip follows across the room change.
    await openRooms(phillip);
    try {
      await phillip.getByRole("button", { name: "Backroom Arcade" }).click();
      await expect(phillip.getByRole("heading", { name: "Backroom Arcade" })).toBeVisible({ timeout: ROOM_JOIN_TIMEOUT_MS });
    } catch (error) {
      console.error("Seated Arcade switch:", timeline.join(" | ") || "no samples received");
      throw error;
    }
    async function followToArcade() {
      await waitForParty(phillip, "arcade");
      for (const x of [0, 4]) {
        await page.waitForFunction((x) => window.cafePartyWelcomed === "arcade" ||
          (window.cafeScene.getObjectByName("local-player")?.position.x ?? -Infinity) > x,
        x, { timeout: ROOM_JOIN_TIMEOUT_MS });
      }
      await waitForParty(page, "arcade");
    }
    // Check the full trip against the original deadline, including the walk.
    await Promise.all([
      expect(page.getByRole("heading", { name: "Backroom Arcade" })).toBeVisible({ timeout: ROOM_JOIN_TIMEOUT_MS + 10_000 }),
      followToArcade(),
    ]);
    await expect(followPill(page)).toContainText("Following Phillip");
    await expect.poll(async () => distanceBetween(page, phillip), { timeout: 25_000 }).toBeLessThanOrEqual(1.65);

    // 6. Manual movement stops follow and clears the follower badge.
    await page.keyboard.down("a");
    await expect(followPill(page)).toBeHidden({ timeout: 5_000 });
    await page.keyboard.up("a");
    await expect(phillip.locator("[data-guest-nametag]").filter({ hasText: "Kip" })).not.toContainText("Following you");

    // 7. Escape stops follow.
    await page.locator("[data-guest-nametag]").filter({ hasText: "Phillip" }).click();
    await guestCard(page).getByRole("button", { name: "Follow" }).click();
    await expect(followPill(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(followPill(page)).toBeHidden();

    // 8. Stop button stops follow.
    await page.locator("[data-guest-nametag]").filter({ hasText: "Phillip" }).click();
    await guestCard(page).getByRole("button", { name: "Follow" }).click();
    await expect(followPill(page)).toBeVisible();
    await followPill(page).getByRole("button", { name: "Stop" }).click();
    await expect(followPill(page)).toBeHidden();

    // 9. Target leaving stops follow automatically.
    await page.locator("[data-guest-nametag]").filter({ hasText: "Phillip" }).click();
    await guestCard(page).getByRole("button", { name: "Follow" }).click();
    await expect(followPill(page)).toBeVisible();
    await phillip.close();
    await expect(followPill(page)).toBeHidden({ timeout: 10_000 });
  } finally {
    await phillip.close();
    await worker.stop();
  }
});

test("following a guest continues when they walk through room portals", async ({ page, browser }) => {
  test.setTimeout(180_000);
  const worker = await unstable_dev("party/room.ts", {
    port: 0, persist: false, logLevel: "error",
    experimental: { disableExperimentalWarning: true, disableDevRegistry: true },
  });
  const phillip = await browser.newPage({ viewport: { width: 560, height: 440 } });

  try {
    await page.setViewportSize({ width: 800, height: 600 });
    await visit(page, worker.port, "Kip", "honey-bear", "tavern", [4.8, 0, -1.75]);
    await visit(phillip, worker.port, "Phillip", "snow-fox", "tavern", [6.0, 0, -1.75]);
    for (const guest of [page, phillip]) {
      await expect(participantsPill(guest)).toHaveAccessibleName(/2 guests in world/, { timeout: 15_000 });
    }

    await page.locator("[data-guest-nametag]").filter({ hasText: "Phillip" }).click();
    await guestCard(page).getByRole("button", { name: "Follow" }).click();
    await expect(followPill(page)).toContainText("Following Phillip");

    // Phillip walks through the Backroom Arcade portal.
    await expect(phillip.getByRole("button", { name: "Enter Backroom Arcade" })).toBeVisible({ timeout: 15_000 });
    await phillip.keyboard.press("e");
    await expect(phillip.getByRole("heading", { name: "Backroom Arcade" })).toBeVisible({ timeout: ROOM_JOIN_TIMEOUT_MS });
    await waitForParty(phillip, "arcade");

    await expect(page.getByRole("heading", { name: "Backroom Arcade" })).toBeVisible({ timeout: ROOM_JOIN_TIMEOUT_MS + 10_000 });
    await waitForParty(page, "arcade");
    await expect(followPill(page)).toContainText("Following Phillip");
    await expect.poll(async () => distanceBetween(page, phillip), { timeout: 25_000 }).toBeLessThanOrEqual(1.65);

    // Phillip walks back through the Tavern portal.
    await expect(phillip.getByRole("button", { name: "Enter Back to Tavern" })).toBeVisible({ timeout: 15_000 });
    await phillip.keyboard.press("e");
    await expect(phillip.getByRole("heading", { name: "The Hearth & Mug Tavern" })).toBeVisible({ timeout: ROOM_JOIN_TIMEOUT_MS });
    await waitForParty(phillip, "tavern");

    await expect(page.getByRole("heading", { name: "The Hearth & Mug Tavern" })).toBeVisible({ timeout: ROOM_JOIN_TIMEOUT_MS + 10_000 });
    await waitForParty(page, "tavern");
    await expect(followPill(page)).toContainText("Following Phillip");
  } finally {
    await phillip.close();
    await worker.stop();
  }
});

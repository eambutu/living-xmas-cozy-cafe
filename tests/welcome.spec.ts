import { expect, test } from "@playwright/test";
import { unstable_dev } from "wrangler";
import { guestName, MAX_NAME_LENGTH, ROOM_JOIN_TIMEOUT_MS } from "../party/protocol";
import { connectToParty, observeWorld } from "./world";

test.use({ storageState: { cookies: [], origins: [] } });

test("names need a visible character and keep joined emoji and accents", () => {
  expect(guestName(" \u200B\u200D\uFE0F\u2800 ")).toBe("");
  expect(guestName("\u200B".repeat(MAX_NAME_LENGTH) + "A")).toBe("");
  const name = "Cafe\u0301 \u{1F469}\u200D\u{1F373}";
  expect(guestName(name)).toBe(name);
});

test("the display name limit keeps complete emoji at the boundary", () => {
  const fox = "\u{1F98A}";
  const prefix = "M".repeat(MAX_NAME_LENGTH - 2);
  expect(guestName(prefix + fox)).toBe(prefix + fox);
  expect(guestName(prefix + "y" + fox)).toBe(prefix + "y");
});

test("the first introduction joins the room and directory, then survives reload", async ({ page, browser }) => {
  test.setTimeout(120_000);
  const worker = await unstable_dev("party/room.ts", {
    port: 0, persist: false, logLevel: "error",
    experimental: { disableExperimentalWarning: true, disableDevRegistry: true },
  });
  const viewport = { width: 480, height: 420 };
  const host = await browser.newPage({ viewport });
  try {
    await connectToParty(host, worker.port);
    await host.goto("/?name=Jun", { waitUntil: "domcontentloaded" });
    const participants = host.getByRole("button", { name: /^Participants/ });
    await expect(participants).toHaveAccessibleName(/1 guest in world/, { timeout: ROOM_JOIN_TIMEOUT_MS });
    await participants.press("Space");
    const guests = host.getByRole("region", { name: "Participants" }).getByRole("listitem");
    await expect(guests).toContainText(["Jun"]);

    await page.setViewportSize(viewport);
    await connectToParty(page, worker.port);
    await observeWorld(page, "room:tavern");
    const sockets: string[] = [];
    page.on("websocket", socket => {
      if (socket.url().includes("/parties/")) sockets.push(socket.url());
    });
    await page.goto("/", { waitUntil: "domcontentloaded" });
    const welcome = page.getByRole("dialog", { name: /Welcome to/ });
    const input = welcome.getByRole("textbox");
    await expect(welcome).toBeVisible({ timeout: Math.max(ROOM_JOIN_TIMEOUT_MS, 30_000) });
    await expect(input).toBeFocused();
    await page.waitForFunction(() => !!window.cafeScene);
    await input.fill("   ");
    await expect(welcome.getByRole("button", { name: "Enter the Tavern" })).toBeDisabled();
    await input.fill("\u200B");
    await expect(welcome.getByRole("button", { name: "Enter the Tavern" })).toBeDisabled();
    await welcome.getByRole("button", { name: "Random cozy name" }).press("Enter");
    await expect(input).toHaveValue(/\S/);
    await input.fill("  Maple Tea  ");
    expect(await page.evaluate(() => localStorage.getItem("cozy-cafe:guest-profile:v1"))).toBeNull();
    expect(await page.evaluate(() => localStorage.getItem("cozy-cafe:avatar"))).toBeNull();
    expect(await page.evaluate(() => !!window.cafeScene.getObjectByName("local-player"))).toBe(false);
    await expect(guests).toHaveCount(1);
    expect(sockets).toEqual([]);

    await input.press("Enter");
    await expect(welcome).toBeHidden();
    await expect(guests).toHaveCount(2, { timeout: ROOM_JOIN_TIMEOUT_MS });
    await expect(guests.locator("strong")).toHaveText(["Jun", "Maple Tea"]);
    const avatar = page.locator("[data-avatar-id]").filter({ hasText: "Maple Tea" });
    await expect(avatar).toHaveText("Maple Tea", { timeout: ROOM_JOIN_TIMEOUT_MS });
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem("cozy-cafe:guest-profile:v1")!).name)).toBe("Maple Tea");
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByRole("button", { name: /Rename Maple Tea/ })).toBeVisible({ timeout: Math.max(ROOM_JOIN_TIMEOUT_MS, 30_000) });
    await expect(welcome).toHaveCount(0);
  } finally {
    await host.close();
    await worker.stop();
  }
});

test("a name link only introduces guests without a saved name", async ({ page }) => {
  await page.goto("/?name=Jun&style=1");
  const profile = page.getByRole("button", { name: /Rename Jun/ });
  await expect(profile).toBeVisible({ timeout: ROOM_JOIN_TIMEOUT_MS });
  await expect(page).toHaveURL(/\?style=1$/);
  await page.goto("/?name=Other");
  await expect(profile).toBeVisible({ timeout: ROOM_JOIN_TIMEOUT_MS });
  await expect(page).toHaveURL(/\/$/);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("cozy-cafe:guest-profile:v1")!).name)).toBe("Jun");
});

test("a blank link asks for a bounded name before opening the requested menu", async ({ page }) => {
  await page.goto("/?name=%20%E2%80%8B&open=idea-intake");
  await expect(page.getByRole("heading", { name: /Welcome to Devin Cloud Basement/ })).toBeVisible({ timeout: ROOM_JOIN_TIMEOUT_MS });
  const input = page.getByRole("textbox", { name: "What should we call you?" });
  await input.fill("M".repeat(MAX_NAME_LENGTH + 3));
  await expect(input).toHaveValue("M".repeat(MAX_NAME_LENGTH));
  await page.getByRole("button", { name: "Enter the Room" }).click();
  await expect(page.locator('[data-overlay="idea-intake"]')).toBeVisible();
});

for (const [width, height] of [[1280, 720], [390, 844], [320, 568]]) {
  test.describe(`welcome at ${width}×${height}`, () => {
    const mobile = width < 640;
    test.use({ viewport: { width, height }, hasTouch: mobile, isMobile: mobile });

    test("fits over the rendered tavern", async ({ page }) => {
      await observeWorld(page, "room:tavern");
      await page.goto("/?style=2", { waitUntil: "domcontentloaded" });
      const dialog = page.getByRole("dialog", { name: /Welcome to/ });
      await expect(dialog).toBeVisible({ timeout: ROOM_JOIN_TIMEOUT_MS });
      await page.waitForFunction(() => !!window.cafeScene);
      await page.evaluate(() => document.fonts.ready);
      if (mobile) await expect(dialog.getByRole("textbox")).not.toBeFocused();
      else await expect(dialog.getByRole("textbox")).toBeFocused();
      for (const element of [page.locator("html"), page.getByRole("main"), dialog]) {
        expect(await element.evaluate(el => [el.scrollWidth - el.clientWidth, el.scrollHeight - el.clientHeight])).toEqual([0, 0]);
      }
      await expect(dialog).toBeInViewport({ ratio: 1 });
      await page.screenshot({ path: `smoke-screenshots/welcome-${width}.png` });
    });
  });
}

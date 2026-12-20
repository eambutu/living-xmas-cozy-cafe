import { expect, test, type Page } from "@playwright/test";
import { unstable_dev } from "wrangler";
import { resolveMentions } from "../party/mentions";
import { RELOAD_SNAPSHOT_KEY } from "../src/core/reloadSnapshot";
import { connectToParty, observeWorld } from "./world";

test("mentions match whole names, prefer the longest match and ping duplicate names once", () => {
  const guests = [{ id: "1", name: "Jun" }, { id: "2", name: "Jun Lee" }, { id: "3", name: "jun lee" }];
  expect(resolveMentions("Hi @Jun Lee! @JUN LEE", guests)).toEqual({
    mentions: [{ start: 3, end: 11 }, { start: 13, end: 21 }], mentionedIds: ["2", "3"],
  });
  expect(resolveMentions("hello@jun.com @Juniper @Jun-2", guests)).toBeUndefined();
  expect(resolveMentions("@ΟΣ", [{ id: "4", name: "οσ" }])?.mentionedIds).toEqual(["4"]);
  expect(resolveMentions("@α\u0345\u0301", [{ id: "8", name: "ᾴ" }])?.mentionedIds).toEqual(["8"]);
  expect(resolveMentions("@STRASSE!", [{ id: "6", name: "Straße" }])).toEqual({
    mentions: [{ start: 0, end: 8 }], mentionedIds: ["6"],
  });
  expect(resolveMentions("@PIN", [{ id: "7", name: "pın" }])).toBeUndefined();
  expect(resolveMentions("@i\u0307pek! @İpek", [{ id: "5", name: "İpek" }])).toEqual({
    mentions: [{ start: 0, end: 6 }, { start: 8, end: 13 }], mentionedIds: ["5"],
  });
});

test("autocomplete preserves handles and exact names with overlapping suggestions", async ({ page }) => {
  await page.routeWebSocket("**/parties/cozy-room-server/**", (socket) => {
    const guests = ["Juniper", "Jun", "@jun", "Jun Lee", "οσ", "Jose\u0301", "Maple", "Jun @Maple"].map((name) => ({
      id: name, name, position: [1, 0, 1], rotationY: 0, color: "#387779", hatColor: "#97435a",
      role: null, heldItem: null, joinedAt: 1,
    }));
    socket.send(JSON.stringify({
      type: "welcome", selfId: "me", recentChat: [], roomState: {},
      players: Object.fromEntries(guests.map((guest) => [guest.id, guest])),
    }));
  });
  await page.goto("/");
  const chat = page.getByRole("textbox", { name: "Spatial chat" });
  await chat.fill("@Jose");
  await expect(page.getByRole("option")).toHaveText("@Jose\u0301");
  await chat.fill("@ΟΣ");
  await expect(page.getByRole("option")).toHaveText("@οσ");
  await chat.fill("Hello @@j");
  await expect(page.getByRole("option")).toHaveText("@@jun");
  await chat.press("Tab");
  await expect(chat).toHaveValue("Hello @@jun ");
  await chat.fill("@J Lee");
  await chat.press("Home");
  await chat.press("ArrowRight");
  await chat.press("ArrowRight");
  await page.getByRole("option", { name: "@Jun", exact: true }).click();
  await expect(chat).toHaveValue("@Jun  Lee");
  await chat.fill("@Jun @Map");
  await page.getByRole("option", { name: "@Maple", exact: true }).click();
  await expect(chat).toHaveValue("@Jun  @Maple ");
  await chat.fill("@Map");
  await expect(page.getByRole("option")).toHaveText("@Maple");
  await chat.press("Enter");
  await expect(chat).toHaveValue("@Maple ");
  await expect(chat).toBeFocused();
  await chat.fill("@jUn");
  await expect(page.getByRole("option").first()).toHaveText("@Jun");
  await chat.press("Enter");
  await expect(chat).toHaveValue("");
  await expect(chat).not.toBeFocused();
});

async function visit(page: Page, port: number, name: string, avatarId: string, seatId: string) {
  await connectToParty(page, port);
  await observeWorld(page);
  await page.addInitScript(({ key, name, avatarId, seatId }) => {
    sessionStorage.setItem(key, JSON.stringify({
      roomSlug: "tavern", name, avatarId, seatId, position: [-3, 0, 0], rotationY: 0,
      color: "#387779", hatColor: "#97435a", savedAt: Date.now(),
    }));
  }, { key: RELOAD_SNAPSHOT_KEY, name, avatarId, seatId });
  await page.goto("/?style=2", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("button", { name: /^Participants.*in world/ })).toBeVisible({ timeout: 20_000 });
  await page.waitForFunction(() => !!window.cafeCamera);
}

function visibility(page: Page, hidden: boolean) {
  return page.evaluate((hidden) => {
    Object.defineProperties(document, {
      hidden: { configurable: true, value: hidden },
      visibilityState: { configurable: true, value: hidden ? "hidden" : "visible" },
    });
    document.dispatchEvent(new Event("visibilitychange"));
  }, hidden);
}

test("a seated guest goes away, receives a tap and mention, then returns", async ({ browser, page }) => {
  test.setTimeout(150_000);
  const worker = await unstable_dev("party/room.ts", {
    port: 0, persist: false, logLevel: "error",
    experimental: { disableExperimentalWarning: true, disableDevRegistry: true },
  });
  const jun = await browser.newPage({ viewport: { width: 600, height: 500 } });
  try {
    // Keep the hidden guest's animation frames paused while advancing the
    // real visibility timer, so only the observer needs to render continuously.
    await jun.clock.install();
    await jun.addInitScript(() => {
      const notes: number[] = [];
      Object.assign(window, { notes });
      const start = OscillatorNode.prototype.start;
      OscillatorNode.prototype.start = function (at) {
        notes.push(this.frequency.value);
        start.call(this, at);
      };
    });
    const notes = () => jun.evaluate(() => (window as Window & { notes: number[] }).notes);
    await visit(jun, worker.port, "Jun", "honey-bear", "reading-left");
    await jun.keyboard.press("Shift");
    await jun.clock.pauseAt(await jun.evaluate(() => Date.now() + 500));
    const title = await jun.title();
    await page.setViewportSize({ width: 1280, height: 800 });
    // Submit two identical taps on the wire to exercise the server cooldown
    // independently of the button becoming disabled on acknowledgement.
    await page.addInitScript(() => {
      const send = WebSocket.prototype.send;
      WebSocket.prototype.send = function (data) {
        send.call(this, data);
        if (typeof data === "string" && data.includes('"shoulder_tap"')) send.call(this, data);
      };
    });
    await visit(page, worker.port, "Maple", "snow-fox", "reading-right");
    const list = page.getByRole("button", { name: /^Participants.*2 guests in world/ });
    await expect(list).toBeVisible();
    const plate = page.locator("[data-avatar-id=honey-bear]").filter({ hasText: "Jun" });
    await expect(plate).toBeVisible();
    await visibility(jun, true);
    await jun.clock.fastForward(10_000);
    await visibility(jun, false);
    await jun.clock.fastForward(11_000);
    await expect(plate).not.toContainText("Away from tab");
    await visibility(jun, true);
    await jun.clock.fastForward(19_999);
    await expect(plate).not.toContainText("Away from tab");
    await jun.clock.fastForward(1);
    await expect(plate).toContainText("Away from tab", { timeout: 15_000 });
    const tap = plate.getByRole("button", { name: "Tap on shoulder" });
    await expect(tap).toBeInViewport({ timeout: 15_000 });
    await page.waitForFunction(() => ["laptop", "headphones"].every((name) => {
      const prop = window.cafeScene.getObjectByName(name);
      return prop?.visible && prop.scale.x > 0.99 && prop.children.length > 0;
    }));
    await page.screenshot({ path: "smoke-screenshots/away-seated.png" });
    await list.click();
    const row = page.getByRole("region", { name: "Participants" }).getByRole("listitem").filter({ hasText: "Jun" });
    await expect(row).toContainText("Away from tab");
    await expect(row.getByRole("button", { name: "Tap on shoulder" })).toBeEnabled();
    await page.screenshot({ path: "smoke-screenshots/away-directory.png" });
    await page.keyboard.press("Escape");
    await tap.click();
    await expect(jun).toHaveTitle("(1) Tap from Maple — " + title);
    await expect(jun.getByRole("status")).toContainText("Maple tapped your shoulder!");
    await expect(plate.getByRole("button", { name: "*taps shoulder*" })).toBeDisabled();
    await expect.poll(notes).toContain(440);

    const chat = page.getByRole("textbox", { name: "Spatial chat" });
    await chat.fill("Cocoa for @j");
    await page.getByRole("option", { name: /@Jun/ }).click();
    await expect(chat).toHaveValue("Cocoa for @Jun ");
    await chat.fill("Cocoa for @jUn!");
    await chat.press("Enter");
    await expect(jun).toHaveTitle("(2) @mention from Maple — " + title);
    await expect(jun.getByRole("status")).toContainText("Maple mentioned you");
    await expect.poll(notes).toContain(784);
    await expect(page.getByRole("log").locator("mark")).toHaveText("@jUn");
    await expect(page.locator("[data-avatar-id=snow-fox] mark")).toHaveText("@jUn");
    await chat.blur();
    await page.screenshot({ path: "smoke-screenshots/away-mention.png" });

    await visibility(jun, false);
    await expect(jun).toHaveTitle(title);
    await expect(plate).not.toContainText("Away from tab");
    await expect(tap).toHaveCount(0);
    await page.waitForFunction(() => !window.cafeScene.getObjectByName("laptop") &&
      !window.cafeScene.getObjectByName("headphones"));
    await list.click();
    await expect(row).not.toContainText("Away from tab");
    await expect(row.getByRole("button", { name: "Tap on shoulder" })).toHaveCount(0);
  } finally {
    await jun.close();
    await worker.stop();
  }
});

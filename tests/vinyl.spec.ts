import { expect, test } from "@playwright/test";
import { ROOM_JOIN_TIMEOUT_MS } from "../party/protocol";

declare global {
  interface Window {
    vinylNotes: number;
    vinylContext?: BaseAudioContext;
  }
}

test("music box keeps scheduling after close and the HUD controls only my audio", async ({ page }) => {
  test.setTimeout(90_000);
  await page.routeWebSocket("**/parties/cozy-room-server/**", () => {});
  await page.addInitScript(() => {
    const start = OscillatorNode.prototype.start;
    window.vinylNotes = 0;
    OscillatorNode.prototype.start = function (time) {
      window.vinylNotes++;
      window.vinylContext = this.context;
      start.call(this, time);
    };
  });
  const notes = () => page.evaluate(() => window.vinylNotes);
  const player = page.getByRole("dialog", { name: "Vinyl Record Player" });
  const pill = page.getByRole("group", { name: "Now playing" });
  const title = pill.getByRole("button", { name: /Winter Hearth Waltz/ });
  const mute = pill.getByRole("button", { name: "Mute record player", exact: true });
  await page.goto("/?interactable=record-player&style=2");
  await expect(pill).toHaveCount(0);
  await player.getByRole("button", { name: /Cozy Music Box/ }).click();
  await player.getByRole("button", { name: /Winter Hearth Waltz/ }).click();
  await player.getByRole("button", { name: "Play & Listen" }).click();
  await expect.poll(notes).toBeGreaterThan(0);
  await player.getByRole("button", { name: "Close" }).click();
  await expect(player).toHaveCount(0);
  const atClose = await notes();
  await expect.poll(notes).toBeGreaterThan(atClose);
  await expect(page.locator("[data-avatar-id]")).toBeVisible({ timeout: 20_000 });

  for (const width of [1280, 390, 320]) {
    await page.setViewportSize({ width, height: width === 1280 ? 720 : 844 });
    const menu = page.getByRole("button", { name: "Menu", exact: true });
    const profile = page.getByRole("button", { name: /change character/ });
    for (const control of [menu, title, mute, profile]) {
      await expect(control).toBeInViewport({ ratio: 1 });
      await control.click({ trial: true });
    }
    expect(await page.getByRole("main").evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
    expect(await pill.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
    await page.screenshot({ path: `smoke-screenshots/vinyl-${width}.png` });
  }

  await mute.click();
  await expect.poll(() => page.evaluate(() => window.vinylContext?.state)).toBe("closed");
  await title.click();
  await expect(player.getByRole("button", { name: "Pause" })).toBeVisible();
  await expect(player.getByRole("button", { name: "Listen Locally" })).toBeVisible();
  const atMute = await notes();
  await pill.getByRole("button", { name: "Unmute record player" }).click();
  await expect.poll(notes).toBeGreaterThan(atMute);
  await player.getByRole("button", { name: "Pause" }).click();
  await expect(pill).toHaveCount(0);
  expect(await page.evaluate(() => window.vinylContext?.state)).toBe("running");
});

test("a spinning room waits for consent, preserves the YouTube frame and remembers personal mute", async ({ page }) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  const writes: string[] = [];
  await page.routeWebSocket("**/parties/cozy-room-server/**", socket => {
    socket.onMessage(raw => {
      const message = JSON.parse(String(raw));
      if (message.type === "ns_state_set") writes.push(message.namespace);
    });
    socket.send(JSON.stringify({
      type: "welcome", selfId: "guest", players: {}, recentChat: [],
      roomState: { "record-player": { playback: { currentTrackId: "curated-cafe-jazz", isPlaying: true } } },
    }));
  });
  let loads = 0;
  await page.route("https://www.youtube-nocookie.com/embed/**", route => {
    loads++;
    return route.fulfill({ contentType: "text/html", body: "<body>Record</body>" });
  });
  const player = page.getByRole("dialog", { name: "Vinyl Record Player" });
  const pill = page.getByRole("group", { name: "Now playing" });
  const title = pill.getByRole("button", { name: /Cozy Cafe Jazz/ });
  const listen = pill.getByRole("button", { name: "Unmute record player" });
  const frame = page.locator('iframe[title="Cozy Cafe Jazz Piano Radio"]');
  const menu = page.getByRole("button", { name: "Menu", exact: true });
  await page.goto("/");
  await expect(listen).toBeVisible();
  await expect(frame).toHaveCount(0);
  await listen.click();
  await expect(frame).toHaveAttribute("src", /Dx5qFachd3A.*autoplay=1/);
  await expect.poll(() => loads).toBe(1);
  await title.click();
  await expect(frame).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(player).toHaveCount(0);
  await expect(frame).toBeAttached();
  await title.click();
  await expect(frame).toBeVisible();
  expect(loads).toBe(1);

  await page.reload();
  await expect(title).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(listen).toBeVisible();
  await expect(frame).toHaveCount(0);
  await page.keyboard.press("ArrowLeft");
  await expect(frame).toBeAttached();
  await pill.getByRole("button", { name: "Mute record player", exact: true }).click();
  await expect(frame).toHaveCount(0);
  await page.reload();
  await title.click();
  await expect(listen).toBeVisible();
  await expect(frame).toHaveCount(0);
  await listen.click();
  await expect(frame).toBeVisible();
  await menu.click();
  await page.getByRole("switch", { name: "Notification chimes" }).click();
  await expect(frame).toHaveCount(0);
  await page.getByRole("switch", { name: "Notification chimes" }).click();
  await expect(frame).toBeVisible();
  await page.getByRole("button", { name: "Backroom Arcade" }).click();
  await expect(page.getByRole("heading", { name: "Backroom Arcade" })).toBeVisible({ timeout: ROOM_JOIN_TIMEOUT_MS });
  await expect(frame).toHaveCount(0);
  await expect(pill).toHaveCount(0);
  expect(writes).not.toContain("record-player");
  expect(errors).toEqual([]);
});

test("YouTube can still be started manually without moveBefore", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(Element.prototype, "moveBefore", { value: undefined }));
  await page.routeWebSocket("**/parties/cozy-room-server/**", () => {});
  await page.route("https://www.youtube-nocookie.com/embed/**", route => route.fulfill({
    contentType: "text/html", body: "<body>Record</body>",
  }));
  await page.goto("/?interactable=record-player");
  const player = page.getByRole("dialog", { name: "Vinyl Record Player" });
  await player.getByRole("button", { name: "Play & Listen" }).click();
  await player.getByRole("button", { name: "Show YouTube controls" }).click();
  const controls = page.getByRole("dialog", { name: "YouTube controls" });
  await expect(controls.locator("iframe")).toBeVisible();
  await controls.getByRole("button", { name: "Close" }).click();
  await player.getByRole("button", { name: "Close" }).click();
  await expect(page.locator('iframe[title="Cozy Cafe Jazz Piano Radio"]')).toBeAttached();
});

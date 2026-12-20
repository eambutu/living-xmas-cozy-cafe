import { expect, test } from "@playwright/test";
import { ROOM_JOIN_TIMEOUT_MS } from "../party/protocol";

declare global {
  interface Window {
    vinylNotes: number;
    vinylContext?: BaseAudioContext;
    vinylRamp?: number;
  }
}

test("music box keeps scheduling after close and the HUD controls only my audio", async ({ page }) => {
  test.setTimeout(90_000);
  await page.routeWebSocket("**/parties/cozy-room-server/**", () => {});
  await page.addInitScript(() => {
    const start = OscillatorNode.prototype.start;
    window.vinylNotes = 0;
    const target = AudioParam.prototype.setTargetAtTime;
    AudioParam.prototype.setTargetAtTime = function (value, at, timeConstant) {
      if (timeConstant === 0.04) window.vinylRamp = value;
      return target.call(this, value, at, timeConstant);
    };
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
  const volume = player.getByRole("slider", { name: "Music volume" });
  await expect(volume).toHaveValue("70");
  await volume.press("Home");
  await expect.poll(() => page.evaluate(() => window.vinylRamp)).toBe(0);
  await volume.press("End");
  await expect.poll(() => page.evaluate(() => window.vinylRamp)).toBeCloseTo(0.24);
  await volume.fill("42");
  await expect.poll(() => page.evaluate(() => window.vinylRamp)).toBeCloseTo(0.42 * 0.24);
  await expect(pill).toContainText("42%");
  await player.getByRole("button", { name: "Close" }).click();
  await expect(player).toHaveCount(0);
  const atClose = await notes();
  await expect.poll(notes).toBeGreaterThan(atClose);
  await expect(page.locator("[data-avatar-id]")).toBeVisible({ timeout: 20_000 });

  for (const [width, height] of [[1280, 720], [390, 844], [320, 568]]) {
    await page.setViewportSize({ width, height });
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
  await expect(volume).toHaveValue("42");
  const atMute = await notes();
  await pill.getByRole("button", { name: "Unmute record player" }).click();
  await expect.poll(notes).toBeGreaterThan(atMute);
  await expect(volume).toHaveValue("42");
  await mute.click();
  await volume.press("ArrowLeft");
  await expect(volume).toHaveValue("41");
  await expect(pill.getByRole("button", { name: "Unmute record player" })).toBeVisible();
  await volume.press("ArrowRight");
  await expect(mute).toBeVisible();
  await expect(volume).toHaveValue("42");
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
    return route.fulfill({ contentType: "text/html", body: `
      <body><button>Set YouTube volume</button><button id="mute">Mute video</button><script>
        document.getElementById("mute").onclick = () => { document.body.dataset.audible = "muted"; };
        document.querySelector("button").onclick = () => {
          parent.postMessage(JSON.stringify({ event: "infoDelivery", info: { volume: 36 } }),
            new URL(location.href).searchParams.get("origin"));
        };
        window.addEventListener("message", event => {
          const message = JSON.parse(event.data);
          if (message.event === "listening") {
            parent.postMessage(JSON.stringify({ event: "onReady" }), event.origin);
          } else if (message.func === "setVolume") {
            document.body.dataset.volume = message.args[0];
          } else if (message.func === "unMute") {
            document.body.dataset.audible = document.body.dataset.volume;
          } else if (message.func === "mute") {
            document.body.dataset.audible = "muted";
          }
        });
      </script></body>` });
  });
  const player = page.getByRole("dialog", { name: "Vinyl Record Player" });
  const pill = page.getByRole("group", { name: "Now playing" });
  const title = pill.getByRole("button", { name: /Cozy Cafe Jazz/ });
  const listen = pill.getByRole("button", { name: "Unmute record player" });
  const frame = page.locator('iframe[title="Cozy Cafe Jazz Piano Radio"]');
  const embed = frame.contentFrame().locator("body");
  const volume = player.getByRole("slider", { name: "Music volume" });
  const menu = page.getByRole("button", { name: "Menu", exact: true });
  await page.goto("/");
  await expect(listen).toBeVisible();
  await expect(frame).toHaveCount(0);
  await listen.click();
  await expect(frame).toHaveAttribute("src", /Dx5qFachd3A.*autoplay=1/);
  await expect(frame).toHaveAttribute("src", /enablejsapi=1/);
  await expect(embed).toHaveAttribute("data-audible", "70");
  await expect.poll(() => loads).toBe(1);
  await title.click();
  await expect(frame).toBeVisible();
  await embed.getByRole("button", { name: "Mute video" }).click();
  await volume.press("ArrowLeft");
  await expect(embed).toHaveAttribute("data-volume", "69");
  await expect(embed).toHaveAttribute("data-audible", "muted");
  await volume.press("Home");
  await expect(embed).toHaveAttribute("data-volume", "0");
  await expect(embed).toHaveAttribute("data-audible", "muted");
  await volume.fill("52");
  await expect(embed).toHaveAttribute("data-audible", "52");
  await embed.getByRole("button", { name: "Set YouTube volume" }).click();
  await expect(volume).toHaveValue("36");
  await expect(pill).toContainText("36%");
  await expect(embed).toHaveAttribute("data-volume", "52"); // No command echo.
  await menu.click();
  const roomVolume = page.getByRole("region", { name: "Cafe menu" }).getByRole("slider", { name: "Music volume" });
  await expect(roomVolume).toHaveValue("36");
  await roomVolume.press("ArrowRight");
  await expect(volume).toHaveValue("37");
  await expect(embed).toHaveAttribute("data-volume", "37");
  await expect.poll(() => page.evaluate(() => localStorage.getItem("cozy-cafe:music-volume"))).toBe("0.37");
  await menu.click();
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
  await expect(embed).toHaveAttribute("data-audible", "37");
  await pill.getByRole("button", { name: "Mute record player", exact: true }).click();
  await expect(frame).toHaveCount(0);
  await page.reload();
  await title.click();
  await expect(listen).toBeVisible();
  await expect(frame).toHaveCount(0);
  await expect(volume).toHaveValue("37");
  await listen.click();
  await expect(frame).toBeVisible();
  await expect(embed).toHaveAttribute("data-audible", "37");
  await menu.click();
  await page.getByRole("switch", { name: "Notification chimes" }).click();
  await expect(frame).toHaveCount(0);
  await roomVolume.fill("60");
  await expect(frame).toHaveCount(0);
  await expect(pill).toContainText("Muted · 60%");
  await expect(listen).toHaveAttribute("title", /60%/);
  await page.getByRole("switch", { name: "Notification chimes" }).click();
  await expect(frame).toBeVisible();
  await expect(embed).toHaveAttribute("data-audible", "60");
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

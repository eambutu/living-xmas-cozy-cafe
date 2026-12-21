import { expect, test, type Page } from "@playwright/test";
import { openRooms } from "./world";
import { ROOM_JOIN_TIMEOUT_MS } from "../party/protocol";
import { DEFAULT_PLAYLIST, sanitizeQueueTracks } from "../src/sdk/vinyl/playlist";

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

async function spinningRoom(page: Page) {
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
  return writes;
}

test("a spinning room waits for consent, preserves the YouTube frame and remembers personal mute", async ({ page }) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  const writes = await spinningRoom(page);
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
  await volume.press("ArrowRight");
  await expect(volume).toHaveValue("37");
  await expect(embed).toHaveAttribute("data-volume", "37");
  await expect.poll(() => page.evaluate(() => localStorage.getItem("cozy-cafe:music-volume"))).toBe("0.37");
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
  const profile = page.getByRole("button", { name: /change character/ });
  await profile.click();
  await page.getByRole("switch", { name: "Notification chimes" }).click();
  await expect(frame).toHaveCount(0);
  await profile.click();
  await volume.fill("60");
  await expect(frame).toHaveCount(0);
  await expect(pill).toContainText("Muted · 60%");
  await expect(listen).toHaveAttribute("title", /Your character.*60%/);
  await profile.click();
  await page.getByRole("switch", { name: "Notification chimes" }).click();
  await expect(frame).toBeVisible();
  await expect(embed).toHaveAttribute("data-audible", "60");
  await openRooms(page);
  await page.getByRole("button", { name: "Backroom Arcade" }).click();
  await expect(page.getByRole("heading", { name: "Backroom Arcade" })).toBeVisible({ timeout: ROOM_JOIN_TIMEOUT_MS });
  await expect(frame).toHaveCount(0);
  await expect(title).toHaveCount(0);
  await expect(pill.getByRole("button", { name: /Open Arcade Disco/ })).toBeVisible();
  await expect(pill.getByRole("button", { name: "Unmute arcade music" })).toBeVisible();
  expect(writes).not.toContain("record-player");
  expect(errors).toEqual([]);
});

test("guests can dismiss a silent sign-in prompt and retry locally after a YouTube error", async ({ page }) => {
  test.setTimeout(90_000);
  const writes = await spinningRoom(page);
  let loads = 0;
  await page.route("https://www.youtube-nocookie.com/embed/**", route => {
    const attempt = ++loads;
    return route.fulfill({ contentType: "text/html; charset=utf-8", body: attempt === 1
      ? '<body style="background:#181818;color:white;font:16px system-ui;display:grid;place-items:center">Sign in to confirm you’re not a bot</body>'
      : `<body><script>
          window.addEventListener("message", event => {
            const message = JSON.parse(event.data);
            if (message.event === "listening") {
              parent.postMessage({ event: "onReady" }, event.origin);
            } else if (${attempt} === 2 && message.func === "addEventListener" && message.args[0] === "onError") {
              parent.postMessage(JSON.stringify({ event: "onError", info: 150 }), event.origin);
            } else if (message.func === "setVolume") {
              document.body.dataset.volume = message.args[0];
            }
          });
        </script></body>` });
  });
  const pill = page.getByRole("group", { name: "Now playing" });
  const retry = pill.getByRole("button", { name: "Retry YouTube playback" });
  const dismiss = page.getByRole("button", { name: "Dismiss YouTube player" });
  const frame = page.locator('iframe[title="Cozy Cafe Jazz Piano Radio"]');
  const embed = frame.contentFrame().locator("body");
  await page.goto("/");
  await expect(page.locator("[data-avatar-id]")).toBeVisible({ timeout: 20_000 });
  await pill.getByRole("button", { name: "Unmute record player" }).click();
  await expect(embed).toContainText("Sign in to confirm you’re not a bot");
  await page.screenshot({ path: "smoke-screenshots/youtube-sign-in.png" });
  await dismiss.press("Enter");
  await expect(frame).toHaveCount(0);
  await expect(pill).toContainText("YouTube closed");
  await retry.click();
  await expect(pill).toContainText("YouTube unavailable");
  await expect(frame).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Spatial chat" })).toBeInViewport();
  await page.screenshot({ path: "smoke-screenshots/youtube-retry.png" });
  await page.setViewportSize({ width: 320, height: 568 });
  await expect(retry).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole("button", { name: /change character/ })).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: "smoke-screenshots/youtube-mobile-retry.png" });
  await retry.click();
  await expect(embed).toHaveAttribute("data-volume", "70");
  await expect(frame).toBeInViewport({ ratio: 1 });
  await expect(retry).toHaveCount(0);
  await dismiss.click();
  await expect(frame).toHaveCount(0);
  await expect(retry).toBeVisible();
  expect(loads).toBe(3);
  expect(writes).not.toContain("record-player");
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("cozy-cafe:vinyl:v1")!).muted)).toBe(false);
});

test("skipping clears a YouTube error but respects a guest's dismissal", async ({ page }) => {
  test.setTimeout(90_000);
  await page.routeWebSocket("**/parties/cozy-room-server/**", () => {});
  await page.route("https://www.youtube-nocookie.com/embed/**", route => route.fulfill({
    contentType: "text/html",
    body: route.request().url().includes("Dx5qFachd3A")
      ? '<script>parent.postMessage({event:"onError", info:100}, new URL(location.href).searchParams.get("origin"))</script>'
      : "<body>Record</body>",
  }));
  await page.goto("/?interactable=record-player");
  const player = page.getByRole("dialog", { name: "Vinyl Record Player" });
  const next = player.getByRole("button", { name: "Skip / Next" });
  const retry = page.getByRole("button", { name: "Retry YouTube playback" });
  const volume = player.getByRole("slider", { name: "Music volume" });
  await player.getByRole("button", { name: "Play & Listen" }).click();
  await expect(retry).toBeVisible({ timeout: 20_000 });
  await volume.fill("80");
  await expect(retry).toBeVisible();
  await player.getByRole("button", { name: /Cozy Music Box/ }).click();
  await expect(player.getByRole("button", { name: "Listen Locally" })).toBeVisible();
  await player.getByRole("button", { name: "YouTube Jukebox" }).click();
  await expect(page.getByRole("group", { name: "Now playing" })).toContainText("YouTube unavailable");
  await next.click();
  await expect(page.locator("iframe")).toHaveAttribute("src", /S-4hwfyK-XQ/);
  await page.getByRole("button", { name: "Dismiss YouTube player" }).click();
  await volume.fill("90");
  await expect(page.locator("iframe")).toHaveCount(0);
  await next.click();
  await expect(player.getByRole("heading", { name: /Chillhop/ })).toBeVisible();
  await expect(retry).toBeVisible();
  await expect(page.locator("iframe")).toHaveCount(0);
  await player.getByRole("button", { name: /Cozy Music Box/ }).click();
  await expect(retry).toHaveCount(0);
  await expect(player.getByRole("button", { name: "Listen Locally" })).toBeVisible();
  await player.getByRole("button", { name: "YouTube Jukebox" }).click();
  await expect(retry).toBeVisible();
  await expect(page.locator("iframe")).toHaveCount(0);
  await player.getByRole("button", { name: "Keep music muted" }).click();
  await expect(page.getByRole("button", { name: "Unmute record player" })).toBeVisible();
  await expect(page.locator("iframe")).toHaveCount(0);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("cozy-cafe:vinyl:v1")!).muted)).toBe(true);
});

test("the live YouTube player stays visible without moveBefore", async ({ page }) => {
  test.setTimeout(90_000);
  await page.addInitScript(() => Object.defineProperty(Element.prototype, "moveBefore", { value: undefined }));
  await page.routeWebSocket("**/parties/cozy-room-server/**", () => {});
  await page.route("https://www.youtube-nocookie.com/embed/**", route => route.fulfill({
    contentType: "text/html", body: "<body>Record</body>",
  }));
  await page.goto("/?interactable=record-player");
  const player = page.getByRole("dialog", { name: "Vinyl Record Player" });
  await player.getByRole("button", { name: "Play & Listen" }).click();
  const frame = page.locator('iframe[title="Cozy Cafe Jazz Piano Radio"]');
  for (const [width, height] of [[1280, 720], [390, 844], [320, 568], [844, 390], [480, 320]]) {
    await page.setViewportSize({ width, height });
    await expect(frame).toBeInViewport({ ratio: 1 });
    await page.getByRole("button", { name: "Dismiss YouTube player" }).click({ trial: true });
    const box = await frame.boundingBox();
    expect(box!.width).toBeGreaterThanOrEqual(200);
    expect(box!.height).toBeGreaterThanOrEqual(200);
    const sheet = await player.boundingBox();
    expect(sheet!.y + sheet!.height <= box!.y || sheet!.x + sheet!.width <= box!.x).toBe(true);
    await player.getByRole("button", { name: "Close" }).click({ trial: true });
  }
  await player.getByRole("button", { name: /Add track/ }).click();
  await player.getByLabel("YouTube URL").click();
  await page.getByRole("button", { name: /Participants/ }).click();
  const people = page.getByRole("region", { name: "Participants" });
  await expect(people).toBeInViewport({ ratio: 1 });
  await people.getByRole("button", { name: "Close" }).click();
  await page.setViewportSize({ width: 460, height: 360 });
  await player.getByRole("button", { name: "Pause" }).click({ trial: true });
  await player.getByRole("button", { name: "Cancel" }).click();
  await expect(frame).toBeInViewport({ ratio: 1 });
  await player.getByRole("button", { name: "Close" }).click();
  const chat = page.getByRole("textbox", { name: "Spatial chat" });
  await expect(chat).toBeInViewport({ ratio: 1 });
  const stickers = page.getByRole("button", { name: "Stickers", exact: true });
  await stickers.click();
  const firstSticker = page.getByRole("region", { name: "Choose a sticker" }).getByRole("button").first();
  await expect(firstSticker).toBeInViewport({ ratio: 1 });
  await firstSticker.click({ trial: true });
  await stickers.click();
  await expect(chat).toBeInViewport({ ratio: 1 });
  await page.setViewportSize({ width: 320, height: 480 });
  await expect(frame).toBeInViewport({ ratio: 1 });
  await expect(chat).toBeInViewport({ ratio: 1 });
  await chat.click();
  await expect(chat).toBeFocused();
});

test("the compact crate supports keyboard queueing, transport and removal", async ({ page }) => {
  test.setTimeout(90_000);
  await page.routeWebSocket("**/parties/cozy-room-server/**", () => {});
  await page.goto("/?interactable=record-player");
  const player = page.getByRole("dialog", { name: "Vinyl Record Player" });
  const button = (name: string) => player.getByRole("button", { name, exact: true });
  const crate = player.getByRole("list", { name: "Shared record crate" });
  const first = crate.getByRole("button").first();
  const add = button("+ Add track");
  const url = player.getByLabel("YouTube URL");
  await expect(url).toBeHidden();
  await expect(player).not.toContainText(/Added by|Queued by|last updated by/);
  for (const [width, height] of [[1280, 720], [390, 844], [320, 568]]) {
    await page.setViewportSize({ width, height });
    for (const control of [button("Play"), player.getByRole("slider"), add, first]) {
      await expect(control).toBeInViewport({ ratio: 1 });
    }
    await page.screenshot({ path: `smoke-screenshots/crate-${width}.png` });
  }
  await add.press("Enter");
  await page.keyboard.press("Tab");
  await expect(url).toBeFocused();
  await url.fill("https://example.org/");
  await button("Queue").click();
  await expect(player.getByRole("alert")).toContainText("valid YouTube");
  await url.fill("https://youtu.be/abcdefghijk");
  await player.getByLabel("Optional track title").fill("Night Train");
  await button("Queue").click();
  await expect(url).toBeHidden();
  await expect(add).toBeFocused();
  await button("Night Train").click();
  const title = player.getByRole("heading", { name: "Night Train" });
  await expect(title).toBeVisible();
  await button("Skip / Next").click();
  await expect(first).toHaveAttribute("aria-current", "true");
  await button("Prev").click();
  await expect(title).toBeVisible();
  await button("Pause").click();
  await button("Play").click();
  await expect(button("Listen Locally")).toBeVisible();
  await expect(page.locator("iframe")).toHaveCount(0);
  await button("Remove Night Train").click();
  await expect(title).toHaveCount(0);
  await expect(first).toHaveAttribute("aria-current", "true");
});

test("Lofi Girl winter study beats uses the embeddable replacement and migrates persisted queues", async ({ page }) => {
  test.setTimeout(90_000);
  const curated = DEFAULT_PLAYLIST.find(track => track.id === "curated-lofi-girl");
  expect(curated?.videoId).toBe("S-4hwfyK-XQ");

  const migrated = sanitizeQueueTracks([
    { id: "curated-lofi-girl", videoId: "jfKfPfyJRdk", title: "Lofi Girl — Winter Study Beats", addedBy: "House Crate" },
    { id: "yt-existing", videoId: "S-4hwfyK-XQ", title: "Already Queued Winter Mix", addedBy: "Guest" },
    { id: "yt-custom", videoId: "jfKfPfyJRdk", title: "Guest Custom Track", addedBy: "Guest" },
  ]);
  expect(migrated.map(track => [track.id, track.videoId])).toEqual([
    ["curated-lofi-girl", "S-4hwfyK-XQ"],
    ["yt-custom", "jfKfPfyJRdk"],
  ]);

  const writes: string[] = [];
  await page.routeWebSocket("**/parties/cozy-room-server/**", socket => {
    socket.onMessage(raw => {
      const msg = JSON.parse(String(raw));
      if (msg.type === "ns_state_set") writes.push(msg.namespace);
    });
    socket.send(JSON.stringify({
      type: "welcome", selfId: "guest", players: {}, recentChat: [],
      roomState: {
        "record-player": {
          queue: DEFAULT_PLAYLIST.map(track =>
            track.id === "curated-lofi-girl" ? { ...track, videoId: "jfKfPfyJRdk" } : track,
          ),
          playback: { currentTrackId: "curated-lofi-girl", isPlaying: true },
        },
      },
    }));
  });
  await page.route("https://www.youtube-nocookie.com/embed/**", route => route.fulfill({
    contentType: "text/html",
    body: "<body>Lofi Girl Winter Mix</body>",
  }));

  await page.goto("/?interactable=record-player");
  const player = page.getByRole("dialog", { name: "Vinyl Record Player" });
  await expect(player.getByRole("heading", { name: /Lofi Girl/ })).toBeVisible({ timeout: 20_000 });
  await player.getByRole("button", { name: "Listen Locally" }).click();
  const frame = page.locator('iframe[title="Lofi Girl — Winter Study Beats"]');
  await expect(frame).toBeVisible();
  await expect(frame).toHaveAttribute("src", /https:\/\/www\.youtube-nocookie\.com\/embed\/S-4hwfyK-XQ\?/);
  await expect(frame).toBeInViewport({ ratio: 1 });
  expect(writes).not.toContain("record-player");
});

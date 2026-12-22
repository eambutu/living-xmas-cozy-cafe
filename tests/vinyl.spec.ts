import { expect, test, type Page } from "@playwright/test";
import { openRooms } from "./world";
import { ROOM_JOIN_TIMEOUT_MS } from "../party/protocol";
import {
  DEFAULT_PLAYLIST,
  resolveSyncedPlayback,
  resolveTrackAudioUrl,
  sanitizePlaybackState,
  sanitizeQueueTracks,
} from "../src/sdk/vinyl/playlist";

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

async function spinningRoom(
  page: Page,
  playback?: Record<string, unknown>,
) {
  const writes: string[] = [];
  await page.routeWebSocket("**/parties/cozy-room-server/**", socket => {
    socket.onMessage(raw => {
      const message = JSON.parse(String(raw));
      if (message.type === "ns_state_set") writes.push(message.namespace);
    });
    socket.send(JSON.stringify({
      type: "welcome",
      selfId: "guest",
      serverTime: Date.now(),
      players: {},
      recentChat: [],
      roomState: {
        "record-player": {
          playback: playback ?? {
            currentTrackId: "curated-cafe-jazz",
            isPlaying: true,
            startedAt: Date.now() - 2_000,
            pausedAtSec: 0,
          },
        },
      },
    }));
  });
  return writes;
}

test("native ambient audio waits for gesture, uses no iframe, and remembers per-guest volume and mute", async ({ page }) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  const writes = await spinningRoom(page);

  const player = page.getByRole("dialog", { name: "Vinyl Record Player" });
  const pill = page.getByRole("group", { name: "Now playing" });
  const title = pill.getByRole("button", { name: /Cozy Cafe Jazz Piano/ });
  const listen = pill.getByRole("button", { name: "Unmute record player" });
  const audio = page.locator("audio[data-ambient-audio]");
  const volume = player.getByRole("slider", { name: "Music volume" });

  await page.goto("/");
  await expect(listen).toBeVisible();
  await expect(page.locator("iframe")).toHaveCount(0);
  await expect(audio).toHaveJSProperty("paused", true, { timeout: 15_000 });

  await listen.click();
  await expect(page.locator("iframe")).toHaveCount(0);
  await expect(audio).toHaveAttribute("data-track-id", "curated-cafe-jazz");
  await expect.poll(() => audio.evaluate((el: HTMLAudioElement) => el.src)).toMatch(/\/audio\/ambient\/cafe-jazz-piano\.mp3/);
  await expect.poll(() => audio.evaluate((el: HTMLAudioElement) => el.paused)).toBe(false);
  await expect.poll(() => audio.evaluate((el: HTMLAudioElement) => el.volume)).toBeCloseTo(0.7, 2);

  await title.click();
  await expect(player).toContainText("Cozy Tavern House Ensemble · CC0 1.0");
  await volume.fill("37");
  await expect.poll(() => audio.evaluate((el: HTMLAudioElement) => el.volume)).toBeCloseTo(0.37, 2);
  await expect(pill).toContainText("37%");
  await expect.poll(() => page.evaluate(() => localStorage.getItem("cozy-cafe:music-volume"))).toBe("0.37");

  await page.keyboard.press("Escape");
  await expect(player).toHaveCount(0);
  await expect.poll(() => audio.evaluate((el: HTMLAudioElement) => el.paused)).toBe(false);

  // Returning listener waits for a trusted gesture before starting audio.
  await page.reload();
  await expect(title).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(listen).toBeVisible();
  await expect(audio).toHaveJSProperty("paused", true, { timeout: 15_000 });
  await page.keyboard.press("ArrowLeft");
  await expect(audio).toHaveJSProperty("paused", false, { timeout: 15_000 });
  await expect.poll(() => audio.evaluate((el: HTMLAudioElement) => el.volume)).toBeCloseTo(0.37, 2);

  // Local mute persists across reload without mutating room state.
  await pill.getByRole("button", { name: "Mute record player", exact: true }).click();
  await expect.poll(() => audio.evaluate((el: HTMLAudioElement) => el.paused)).toBe(true);
  await page.reload();
  await title.click();
  await expect(listen).toBeVisible();
  await expect(volume).toHaveValue("37");
  await listen.click();
  await expect.poll(() => audio.evaluate((el: HTMLAudioElement) => el.paused)).toBe(false);

  // Master Cafe sound mute silences native ambient audio and restores it when re-enabled.
  const profile = page.getByRole("button", { name: /change character/ });
  await profile.click();
  await page.getByRole("switch", { name: "Notification chimes" }).click();
  await expect.poll(() => audio.evaluate((el: HTMLAudioElement) => el.paused)).toBe(true);
  await profile.click();
  await volume.fill("60");
  await expect(pill).toContainText("Muted · 60%");
  await profile.click();
  await page.getByRole("switch", { name: "Notification chimes" }).click();
  await expect.poll(() => audio.evaluate((el: HTMLAudioElement) => el.paused)).toBe(false);
  await expect.poll(() => audio.evaluate((el: HTMLAudioElement) => el.volume)).toBeCloseTo(0.6, 2);

  // Switching rooms stops ambient audio and hands off to Arcade Disco cleanly.
  await openRooms(page);
  await page.getByRole("button", { name: "Backroom Arcade" }).click();
  await expect(page.getByRole("heading", { name: "Backroom Arcade" })).toBeVisible({ timeout: ROOM_JOIN_TIMEOUT_MS });
  await expect(audio).toHaveCount(0);
  await expect(pill.getByRole("button", { name: /Open Arcade Disco/ })).toBeVisible();
  expect(writes).not.toContain("record-player");
  expect(errors).toEqual([]);
});

test("joining mid-track syncs to the shared track and position, and reconnects resync", async ({ page }) => {
  test.setTimeout(90_000);
  // 42 seconds after track 0 (32s) started => 10 seconds into track 1 ("Winter Study Lo-Fi").
  const startedAt = Date.now() - 42_000;
  let pushUpdate: ((msg: object) => void) | null = null;
  await page.routeWebSocket("**/parties/cozy-room-server/**", socket => {
    pushUpdate = (msg) => socket.send(JSON.stringify(msg));
    socket.send(JSON.stringify({
      type: "welcome",
      selfId: "guest",
      serverTime: Date.now(),
      players: {},
      recentChat: [],
      roomState: {
        "record-player": {
          playback: {
            currentTrackId: "curated-cafe-jazz",
            isPlaying: true,
            startedAt,
            pausedAtSec: 0,
          },
        },
      },
    }));
  });

  const pill = page.getByRole("group", { name: "Now playing" });
  const audio = page.locator("audio[data-ambient-audio]");
  await page.goto("/");
  await expect(pill).toContainText("Winter Study Lo-Fi");
  await pill.getByRole("button", { name: "Unmute record player" }).click();
  await expect(audio).toHaveAttribute("data-track-id", "curated-lofi-winter");
  await expect.poll(() => audio.evaluate((el: HTMLAudioElement) => el.currentTime)).toBeGreaterThanOrEqual(8);
  await expect.poll(() => audio.evaluate((el: HTMLAudioElement) => el.paused)).toBe(false);

  // Room skips to track 3 mid-way through — client immediately syncs track & position.
  pushUpdate!({
    type: "ns_state_updated",
    serverTime: Date.now(),
    namespace: "record-player",
    key: "playback",
    senderId: "other-guest",
    value: {
      currentTrackId: "curated-hearth",
      isPlaying: true,
      startedAt: Date.now() - 12_000,
      pausedAtSec: 0,
      updatedBy: "Maple",
    },
  });
  await expect(pill).toContainText("Crackling Winter Hearth");
  await expect(audio).toHaveAttribute("data-track-id", "curated-hearth");
  await expect.poll(() => audio.evaluate((el: HTMLAudioElement) => el.currentTime)).toBeGreaterThanOrEqual(10);
});

test("playback failures retry, skip broken tracks, and recover without blocking the room", async ({ page }) => {
  test.setTimeout(90_000);
  const writes = await spinningRoom(page);
  let failMode: "first" | "all" | "none" = "first";
  let firstTrackRequests = 0;

  await page.route("**/audio/ambient/*.mp3*", async route => {
    const url = route.request().url();
    if (failMode === "all") {
      return route.fulfill({ status: 503, body: "unavailable" });
    }
    if (failMode === "first" && url.includes("cafe-jazz-piano.mp3")) {
      firstTrackRequests++;
      return route.fulfill({ status: 500, body: "broken" });
    }
    const response = await route.fetch();
    return route.fulfill({
      response,
      headers: { ...response.headers(), "cache-control": "no-store" },
    });
  });

  const pill = page.getByRole("group", { name: "Now playing" });
  const audio = page.locator("audio[data-ambient-audio]");
  await page.goto("/");
  await expect(page.locator("[data-avatar-id]")).toBeVisible({ timeout: 20_000 });
  await pill.getByRole("button", { name: "Unmute record player" }).click();

  // Retries the failing track once, then gracefully skips to the next playable track.
  await expect(audio).toHaveAttribute("data-track-id", "curated-lofi-winter", { timeout: 10_000 });
  await expect(pill).toContainText("Winter Study Lo-Fi");
  expect(firstTrackRequests).toBeGreaterThanOrEqual(2);
  await expect.poll(() => audio.evaluate((el: HTMLAudioElement) => el.paused)).toBe(false);

  // If every track is unreachable, show Retry without blocking chat or the room.
  failMode = "all";
  await pill.getByRole("button", { name: /Open Vinyl Record Player/ }).click();
  const player = page.getByRole("dialog", { name: "Vinyl Record Player" });
  await player.getByRole("button", { name: "Skip / Next" }).click();
  const retry = pill.getByRole("button", { name: "Retry ambient audio" });
  await expect(retry).toBeVisible({ timeout: 25_000 });
  await expect(pill).toContainText("Audio unavailable");
  await player.getByRole("button", { name: "Close" }).click();
  const chat = page.getByRole("textbox", { name: "Spatial chat" });
  await expect(chat).toBeInViewport({ ratio: 1 });
  await chat.click();
  await expect(chat).toBeFocused();

  // Once the CDN recovers, clicking Retry resumes playback seamlessly.
  failMode = "none";
  await retry.click();
  await expect(retry).toHaveCount(0, { timeout: 10_000 });
  await expect.poll(() => audio.evaluate((el: HTMLAudioElement) => el.paused)).toBe(false);
  expect(writes).toContain("record-player");
});

test("the compact crate supports keyboard transport, removal, and restoring house tracks", async ({ page }) => {
  test.setTimeout(90_000);
  await page.routeWebSocket("**/parties/cozy-room-server/**", () => {});
  await page.goto("/?interactable=record-player");
  const player = page.getByRole("dialog", { name: "Vinyl Record Player" });
  const button = (name: string) => player.getByRole("button", { name, exact: true });
  const crate = player.getByRole("list", { name: "Shared record crate" });
  const first = crate.getByRole("button").first();

  for (const [width, height] of [[1280, 720], [390, 844], [320, 568]]) {
    await page.setViewportSize({ width, height });
    for (const control of [button("Play"), player.getByRole("slider"), first]) {
      await expect(control).toBeInViewport({ ratio: 1, timeout: 15_000 });
    }
    await page.screenshot({ path: `smoke-screenshots/crate-${width}.png` });
  }

  await button("Skip / Next").click();
  await expect(player.getByRole("heading", { name: "Winter Study Lo-Fi" })).toBeVisible();
  await button("Prev").click();
  await expect(player.getByRole("heading", { name: "Cozy Cafe Jazz Piano" })).toBeVisible();
  await button("Pause").click();
  await button("Play").click();
  await expect(button("Listen Locally")).toBeVisible();
  await expect(page.locator("iframe")).toHaveCount(0);

  await button("Remove Winter Study Lo-Fi").click();
  await expect(crate.getByText("Winter Study Lo-Fi")).toHaveCount(0);
  const addFromLibrary = button("+ Add from library");
  await expect(addFromLibrary).toBeVisible();
  await addFromLibrary.click();
  await player.getByRole("list", { name: "House crate library" }).getByRole("button", { name: "Add" }).click();
  await expect(crate.getByText("Winter Study Lo-Fi")).toBeVisible();
});

test("playlist sync math, CDN URL resolution, licensing metadata, and legacy queue migration", () => {
  // Every curated track carries attribution and license metadata.
  for (const track of DEFAULT_PLAYLIST) {
    expect(track.artist.length).toBeGreaterThan(0);
    expect(track.license.length).toBeGreaterThan(0);
    expect(track.attribution.length).toBeGreaterThan(0);
    expect(track.durationSec).toBeGreaterThan(0);
    expect(resolveTrackAudioUrl(track, "")).toBe(`/${track.audioPath}`);
    expect(resolveTrackAudioUrl(track, "https://audio.cozytavern.club/")).toBe(
      `https://audio.cozytavern.club/${track.audioPath}`,
    );
  }
  expect(resolveTrackAudioUrl({ audioPath: "../secret.mp3" })).toBeNull();
  expect(resolveTrackAudioUrl({ audioPath: "https://evil.example/x.mp3" })).toBeNull();

  // Continuous playlist wraps across all 4 tracks (32 + 32 + 32 + 28 = 124s).
  const tracks = [...DEFAULT_PLAYLIST];
  const base = {
    currentTrackId: tracks[0].id,
    isPlaying: true,
    startedAt: 1_000_000,
    pausedAtSec: 0,
    updatedBy: null,
  };
  const midFirst = resolveSyncedPlayback(tracks, base, 1_000_000 + 15_000);
  expect(midFirst.track.id).toBe("curated-cafe-jazz");
  expect(midFirst.positionSec).toBeCloseTo(15, 2);

  const midSecond = resolveSyncedPlayback(tracks, base, 1_000_000 + 40_000);
  expect(midSecond.track.id).toBe("curated-lofi-winter");
  expect(midSecond.positionSec).toBeCloseTo(8, 2);

  const wrapped = resolveSyncedPlayback(tracks, base, 1_000_000 + 130_000);
  expect(wrapped.track.id).toBe("curated-cafe-jazz");
  expect(wrapped.positionSec).toBeCloseTo(6, 2);

  // Legacy persisted YouTube queues migrate cleanly to the native ambient catalog.
  const migrated = sanitizeQueueTracks([
    { id: "curated-lofi-girl", videoId: "jfKfPfyJRdk", title: "Lofi Girl — Winter Study Beats" },
    { id: "yt-custom", videoId: "abcdefghijk", title: "Legacy YouTube Track" },
  ]);
  expect(migrated.map(t => [t.id, t.audioPath])).toEqual([
    ["curated-lofi-winter", "audio/ambient/winter-lofi-beats.mp3"],
  ]);

  const migratedPlayback = sanitizePlaybackState(
    { currentTrackId: "curated-lofi-girl", isPlaying: true },
    migrated,
  );
  expect(migratedPlayback.currentTrackId).toBe("curated-lofi-winter");
  expect(migratedPlayback.isPlaying).toBe(true);

  // Legacy playing state without startedAt still shares a deterministic synced position.
  const legacySynced = resolveSyncedPlayback(tracks, { ...migratedPlayback, startedAt: null }, 1_000_045_000);
  expect(legacySynced.positionSec).toBeGreaterThan(0);

  // Guest-supplied credit strings cannot spoof canonical house catalog metadata.
  const spoofed = sanitizeQueueTracks([
    {
      id: "curated-cafe-jazz",
      audioPath: "audio/ambient/cafe-jazz-piano.mp3",
      title: "Spoofed Title",
      artist: "Fake Artist",
      license: "Fake License",
      attribution: "Spoofed Attribution",
    },
  ]);
  expect(spoofed[0]?.title).toBe("Cozy Cafe Jazz Piano");
  expect(spoofed[0]?.artist).toBe("Cozy Tavern House Ensemble");
  expect(spoofed[0]?.license).toBe("CC0 1.0");
});

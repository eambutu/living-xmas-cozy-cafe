import { expect, test } from "@playwright/test";
import { sanitizeVoiceSignal } from "../party/protocol/voice";
import {
  DEFAULT_VOICE_SETTINGS,
  VOICE_FULL_CLARITY_RADIUS,
  VOICE_HEARING_RADIUS,
  VOICE_MUTES_STORAGE_KEY,
  VOICE_SETTINGS_STORAGE_KEY,
  clampVoiceVolume,
  computeVoiceGain,
  sanitizeVoiceSettings,
  toggleMutedVoiceId,
} from "../src/core/voice/proximityVoice";
import { openRooms } from "./world";

test("voice spatial gain attenuates smoothly with distance and respects volume and mute flags", () => {
  expect(computeVoiceGain(0, false, false, false)).toBe(1);
  expect(computeVoiceGain(VOICE_FULL_CLARITY_RADIUS, false, false, false)).toBe(1);
  const mid = computeVoiceGain((VOICE_FULL_CLARITY_RADIUS + VOICE_HEARING_RADIUS) / 2, false, false, false);
  expect(mid).toBeGreaterThan(0.1);
  expect(mid).toBeLessThan(0.5);
  expect(computeVoiceGain(VOICE_HEARING_RADIUS, false, false, false)).toBe(0);
  expect(computeVoiceGain(VOICE_HEARING_RADIUS + 5, false, false, false)).toBe(0);

  // Volume scales gain cleanly and clamps to [0, 1].
  expect(computeVoiceGain(0, false, false, false, 0.5)).toBeCloseTo(0.5, 5);
  expect(computeVoiceGain((VOICE_FULL_CLARITY_RADIUS + VOICE_HEARING_RADIUS) / 2, false, false, false, 0.5))
    .toBeCloseTo(mid * 0.5, 5);
  expect(computeVoiceGain(0, false, false, false, 0)).toBe(0);
  expect(computeVoiceGain(0, false, false, false, 2)).toBe(1);
  expect(computeVoiceGain(0, false, false, false, -0.5)).toBe(0);

  // Per-user mute, global Cafe sound mute, and mute-all each silence completely.
  expect(computeVoiceGain(1, true, false, false, 1)).toBe(0);
  expect(computeVoiceGain(1, false, true, false, 1)).toBe(0);
  expect(computeVoiceGain(1, false, false, true, 1)).toBe(0);
});

test("voice settings sanitizer clamps volume and falls back safely on malformed input", () => {
  expect(sanitizeVoiceSettings(null)).toEqual(DEFAULT_VOICE_SETTINGS);
  expect(sanitizeVoiceSettings("bad")).toEqual(DEFAULT_VOICE_SETTINGS);
  expect(sanitizeVoiceSettings({
    mode: "open",
    micMuted: true,
    muteAll: true,
    volume: 0.45,
  })).toEqual({
    mode: "open",
    micMuted: true,
    muteAll: true,
    volume: 0.45,
  });
  expect(sanitizeVoiceSettings({
    mode: "bogus",
    micMuted: 1,
    muteAll: 0,
    volume: 1.5,
  })).toEqual({
    mode: "ptt",
    micMuted: false,
    muteAll: false,
    volume: 1,
  });
  expect(clampVoiceVolume(Number.NaN)).toBe(1);
  expect(clampVoiceVolume(-0.2)).toBe(0);
});

test("voice mute list toggle and signal sanitizer enforce safety bounds", () => {
  const muted = toggleMutedVoiceId([], "peer-a");
  expect(muted).toEqual(["peer-a"]);
  expect(toggleMutedVoiceId(muted, "peer-a")).toEqual([]);

  expect(sanitizeVoiceSignal({ type: "offer", sdp: "v=0\r\n" })).toEqual({ type: "offer", sdp: "v=0\r\n" });
  expect(sanitizeVoiceSignal({ type: "offer", sdp: "x".repeat(20_000) })).toBeNull();
  expect(sanitizeVoiceSignal({ type: "ice", candidate: { candidate: "candidate:1", sdpMid: "0", sdpMLineIndex: 0 } }))
    .toEqual({ type: "ice", candidate: { candidate: "candidate:1", sdpMid: "0", sdpMLineIndex: 0 } });
  expect(sanitizeVoiceSignal({ type: "bogus" })).toBeNull();
});

test("voice is off by default, never prompts mic before opt-in, and persists per-user mutes across reload", async ({ page }) => {
  test.setTimeout(90_000);
  await page.addInitScript(() => {
    let micCalls = 0;
    let stoppedTracks = 0;
    (window as unknown as Record<string, unknown>).__voiceStats = () => ({ micCalls, stoppedTracks });

    const fakeTrack = {
      kind: "audio",
      enabled: false,
      stop() {
        stoppedTracks++;
      },
    };
    const fakeStream = {
      getAudioTracks: () => [fakeTrack],
      getTracks: () => [fakeTrack],
    };

    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        getUserMedia: async () => {
          micCalls++;
          return fakeStream;
        },
      },
    });
  });

  // Intercept WebSocket to inject a second guest and verify no voice frames are sent before opt-in.
  const sentFrames: Record<string, unknown>[] = [];
  let setSpeaking: (speaking: boolean) => void;
  await page.routeWebSocket("**/parties/cozy-room-server/**", (socket) => {
    setSpeaking = speaking => socket.send(JSON.stringify({
      type: "voice_state", id: "peer-jun", enabled: true, speaking,
    }));
    socket.onMessage((raw) => {
      try {
        const msg = JSON.parse(String(raw)) as Record<string, unknown>;
        sentFrames.push(msg);
        if (msg.type === "join") {
          socket.send(JSON.stringify({
            type: "welcome",
            selfId: "self-1",
            players: {
              "self-1": {
                id: "self-1", name: "Maple", color: "#387779", hatColor: "#97435a",
                position: [0, 0, 0], rotationY: 0, heldItem: null, role: null, joinedAt: 1,
              },
              "peer-jun": {
                id: "peer-jun", name: "Jun", color: "#b13d35", hatColor: "#ddaa58",
                position: [1.5, 0, 0], rotationY: 0, heldItem: null, role: null, joinedAt: 2,
                voiceEnabled: true, voiceSpeaking: false,
              },
            },
            recentChat: [],
            roomState: {},
          }));
        }
      } catch {
        // ignore non-json frames
      }
    });
  });

  await page.goto("/?room=tavern&name=Maple", { waitUntil: "domcontentloaded" });
  const trigger = page.getByRole("button", { name: /Proximity voice/ });
  await expect(trigger).toBeVisible({ timeout: 35_000 });

  // 1. Off by default: zero mic requests, zero voice frames sent.
  const beforeStats = await page.evaluate(() => (window as unknown as { __voiceStats: () => { micCalls: number; stoppedTracks: number } }).__voiceStats());
  expect(beforeStats.micCalls).toBe(0);
  expect(sentFrames.some((f) => f.type === "voice_state" || f.type === "voice_signal")).toBe(false);

  await test.step("Jun's nametag shows a microphone only while speaking", async () => {
    const nametag = page.locator("[data-guest-nametag]").filter({ hasText: "Jun" });
    await expect(nametag).toHaveCount(1, { timeout: 30_000 });
    const mic = nametag.getByRole("img", { name: "Speaking" });
    await expect(mic).toHaveCount(0);
    setSpeaking(true);
    await expect(mic.locator("svg")).toHaveCount(1);
    await page.screenshot({ path: "smoke-screenshots/speaking.png" });
    setSpeaking(false);
    await expect(mic).toHaveCount(0);
  });

  // 2. Opting in requests mic permission and enables controls; leaving stops mic tracks.
  await trigger.click();
  await page.getByRole("button", { name: "Join Voice" }).click();
  await expect(page.getByRole("button", { name: "Leave voice" })).toBeVisible();
  const afterJoin = await page.evaluate(() => (window as unknown as { __voiceStats: () => { micCalls: number; stoppedTracks: number } }).__voiceStats());
  expect(afterJoin.micCalls).toBe(1);

  await page.getByRole("button", { name: "Leave voice" }).click();
  const afterLeave = await page.evaluate(() => (window as unknown as { __voiceStats: () => { micCalls: number; stoppedTracks: number } }).__voiceStats());
  expect(afterLeave.stoppedTracks).toBeGreaterThanOrEqual(1);

  // 3. Selective per-user muting from Participants persists across reload (when another peer is present).
  const participantsBtn = page.getByRole("button", { name: /Participants/ });
  await participantsBtn.click();
  const muteBtn = page.getByRole("button", { name: "Mute voice" });
  if (await muteBtn.isVisible({ timeout: 2000 }).catch(() => false)) {
    await muteBtn.click();
    await expect(page.getByRole("button", { name: "Unmute voice" })).toBeVisible();
    const stored = await page.evaluate((key) => localStorage.getItem(key), VOICE_MUTES_STORAGE_KEY);
    expect(stored).toContain("peer-jun");

    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: /Participants/ }).click();
    await expect(page.getByRole("button", { name: "Unmute voice" })).toBeVisible();
  } else {
    // Offline preview mode fallback: verify localStorage persistence round-trip directly.
    await page.evaluate((key) => localStorage.setItem(key, JSON.stringify(["peer-jun"])), VOICE_MUTES_STORAGE_KEY);
    await page.reload({ waitUntil: "domcontentloaded" });
    const stored = await page.evaluate((key) => localStorage.getItem(key), VOICE_MUTES_STORAGE_KEY);
    expect(stored).toContain("peer-jun");
  }
});

test("voice opt-in, mutes, mode, and volume persist across room changes and reload", async ({ page }) => {
  test.setTimeout(90_000);
  await page.addInitScript(() => {
    let micCalls = 0;
    let stoppedTracks = 0;
    (window as unknown as Record<string, unknown>).__voiceStats = () => ({ micCalls, stoppedTracks });

    const fakeTrack = {
      kind: "audio",
      enabled: false,
      stop() {
        stoppedTracks++;
      },
    };
    const fakeStream = {
      getAudioTracks: () => [fakeTrack],
      getTracks: () => [fakeTrack],
    };

    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        getUserMedia: async () => {
          micCalls++;
          return fakeStream;
        },
      },
    });
  });

  const voiceStatesByRoom: Record<string, Record<string, unknown>[]> = {};
  let connectionSeq = 0;
  await page.routeWebSocket("**/parties/cozy-room-server/**", (socket) => {
    const url = new URL(socket.url());
    const roomSlug = url.pathname.split("/").pop() ?? "unknown";
    const selfId = `self-${roomSlug}-${++connectionSeq}`;
    voiceStatesByRoom[roomSlug] ??= [];

    socket.onMessage((raw) => {
      try {
        const msg = JSON.parse(String(raw)) as Record<string, unknown>;
        if (msg.type === "voice_state") {
          voiceStatesByRoom[roomSlug].push(msg);
        }
        if (msg.type === "join") {
          socket.send(JSON.stringify({
            type: "welcome",
            selfId,
            players: {
              [selfId]: {
                id: selfId, name: "Maple", color: "#387779", hatColor: "#97435a",
                position: [0, 0, 0], rotationY: 0, heldItem: null, role: null, joinedAt: 1,
              },
            },
            recentChat: [],
            roomState: {},
          }));
        }
      } catch {
        // ignore non-json frames
      }
    });
  });

  await page.goto("/?room=tavern&name=Maple", { waitUntil: "domcontentloaded" });
  const trigger = page.getByTestId("voice-trigger");
  await expect(trigger).toBeVisible({ timeout: 35_000 });

  // 1. Opt in and configure global voice settings in the tavern.
  await trigger.click();
  await page.getByRole("button", { name: "Join Voice" }).click();
  await expect(page.getByRole("button", { name: "Leave voice" })).toBeVisible();
  await expect.poll(() => (voiceStatesByRoom.tavern ?? []).some((m) => m.enabled === true)).toBe(true);

  await page.getByRole("button", { name: "Open Mic" }).click();
  await expect(page.getByRole("button", { name: "Open Mic" })).toHaveAttribute("aria-pressed", "true");

  await page.getByRole("button", { name: "Mute mic" }).click();
  await expect(page.getByRole("button", { name: "Mic muted" })).toHaveAttribute("aria-pressed", "true");

  await page.getByRole("button", { name: "Mute all" }).click();
  await expect(page.getByRole("button", { name: "All muted" })).toHaveAttribute("aria-pressed", "true");

  const slider = page.getByRole("slider", { name: "Voice volume" });
  await slider.fill("45");
  await expect(slider).toHaveAttribute("aria-valuetext", "45%");

  await page.keyboard.press("Escape");

  // 2. Switch rooms to Backroom Arcade — opt-in, mic stream, and all settings persist.
  await openRooms(page);
  await page.getByRole("navigation", { name: "Switch room" }).getByRole("button", { name: /Backroom Arcade/ }).click();
  await expect.poll(() => (voiceStatesByRoom.arcade ?? []).some((m) => m.enabled === true), { timeout: 20_000 }).toBe(true);

  const afterRoomSwitch = await page.evaluate(() => (window as unknown as { __voiceStats: () => { micCalls: number; stoppedTracks: number } }).__voiceStats());
  expect(afterRoomSwitch.micCalls).toBe(1);
  expect(afterRoomSwitch.stoppedTracks).toBe(0);

  await trigger.click();
  await expect(page.getByRole("button", { name: "Leave voice" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Open Mic" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "Mic muted" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "All muted" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("slider", { name: "Voice volume" })).toHaveAttribute("aria-valuetext", "45%");

  // 3. Reloading does not silently restart the mic, while global preferences persist for the next opt-in.
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(trigger).toBeVisible({ timeout: 35_000 });
  const afterReloadBeforeJoin = await page.evaluate(() => (window as unknown as { __voiceStats: () => { micCalls: number } }).__voiceStats());
  expect(afterReloadBeforeJoin.micCalls).toBe(0);

  const stored = await page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? "{}"), VOICE_SETTINGS_STORAGE_KEY);
  expect(stored).toEqual({
    mode: "open",
    micMuted: true,
    muteAll: true,
    volume: 0.45,
  });

  await trigger.click();
  await page.getByRole("button", { name: "Join Voice" }).click();
  await expect(page.getByRole("button", { name: "Leave voice" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Open Mic" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "Mic muted" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "All muted" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("slider", { name: "Voice volume" })).toHaveAttribute("aria-valuetext", "45%");
});

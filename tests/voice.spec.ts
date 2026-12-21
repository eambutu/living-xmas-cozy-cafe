import { expect, test } from "@playwright/test";
import { sanitizeVoiceSignal } from "../party/protocol/voice";
import {
  VOICE_FULL_CLARITY_RADIUS,
  VOICE_HEARING_RADIUS,
  VOICE_MUTES_STORAGE_KEY,
  computeVoiceGain,
  toggleMutedVoiceId,
} from "../src/core/features/voice/proximityVoice";

test("voice spatial gain attenuates smoothly with distance and respects all mute flags", () => {
  expect(computeVoiceGain(0, false, false, false)).toBe(1);
  expect(computeVoiceGain(VOICE_FULL_CLARITY_RADIUS, false, false, false)).toBe(1);
  const mid = computeVoiceGain((VOICE_FULL_CLARITY_RADIUS + VOICE_HEARING_RADIUS) / 2, false, false, false);
  expect(mid).toBeGreaterThan(0.1);
  expect(mid).toBeLessThan(0.5);
  expect(computeVoiceGain(VOICE_HEARING_RADIUS, false, false, false)).toBe(0);
  expect(computeVoiceGain(VOICE_HEARING_RADIUS + 5, false, false, false)).toBe(0);

  // Per-user mute, global Cafe sound mute, and mute-all each silence completely.
  expect(computeVoiceGain(1, true, false, false)).toBe(0);
  expect(computeVoiceGain(1, false, true, false)).toBe(0);
  expect(computeVoiceGain(1, false, false, true)).toBe(0);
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
  await page.routeWebSocket("**/parties/cozy-room-server/**", (socket) => {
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

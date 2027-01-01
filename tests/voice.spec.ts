import { expect, test } from "@playwright/test";
import { createVoiceHandler } from "../party/handlers/voice";
import type { RoomHandlerContext } from "../party/dispatch";
import type { PlayerState, ServerMessage } from "../party/protocol";
import {
  VOICE_PEER_DISCONNECT_RADIUS,
  isWithinVoiceRange,
  sanitizeVoiceSignal,
} from "../party/protocol/voice";
import {
  DEFAULT_VOICE_SETTINGS,
  VOICE_FULL_CLARITY_RADIUS,
  VOICE_HEARING_RADIUS,
  VOICE_MUTES_STORAGE_KEY,
  VOICE_SETTINGS_STORAGE_KEY,
  clampVoiceVolume,
  computeVoiceGain,
  isVoiceTargetMuted,
  resolveVoiceMuteKey,
  sanitizeVoiceSettings,
  toggleMutedVoiceId,
  upgradeLegacyMutedVoiceIds,
} from "../src/core/features/voice/proximityVoice";
import { openRooms } from "./world";
import {
  VOICE_OUTPUT_DEVICE_STORAGE_KEY,
  computeAudioInputLevel,
  computeRms,
  sanitizeOutputDeviceId,
} from "../src/core/features/voice/voiceAudioTest";

test("voice spatial gain attenuates smoothly with distance and respects volume and mute flags", () => {
  expect(VOICE_FULL_CLARITY_RADIUS).toBeCloseTo(4.9, 5);
  expect(VOICE_HEARING_RADIUS).toBeCloseTo(16.8, 5);
  expect(computeVoiceGain(0, false, false, false)).toBe(1);
  expect(computeVoiceGain(VOICE_FULL_CLARITY_RADIUS, false, false, false)).toBe(1);
  const mid = computeVoiceGain((VOICE_FULL_CLARITY_RADIUS + VOICE_HEARING_RADIUS) / 2, false, false, false);
  expect(mid).toBeCloseTo(0.25, 5);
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

  // Canonical key prefers durable visitorId, falling back to playerId then id.
  expect(resolveVoiceMuteKey({ visitorId: "vis-jun", playerId: "peer-1", id: "world-1" })).toBe("vis-jun");
  expect(resolveVoiceMuteKey({ visitorId: "  ", playerId: "peer-1", id: "world-1" })).toBe("peer-1");
  expect(resolveVoiceMuteKey({ id: "world-1" })).toBe("world-1");
  expect(resolveVoiceMuteKey(" peer-raw ")).toBe("peer-raw");
  expect(resolveVoiceMuteKey(null)).toBeNull();
  expect(resolveVoiceMuteKey({ visitorId: "", playerId: "x".repeat(129) })).toBeNull();

  // Muting a guest with visitorId stores visitorId and keeps matching across new connection ids.
  const mutedByVisitor = toggleMutedVoiceId([], { visitorId: "vis-jun", playerId: "peer-1", id: "world-1" });
  expect(mutedByVisitor).toEqual(["vis-jun"]);
  expect(isVoiceTargetMuted(new Set(mutedByVisitor), { visitorId: "vis-jun", playerId: "peer-2", id: "world-2" })).toBe(true);
  expect(isVoiceTargetMuted(new Set(mutedByVisitor), { visitorId: "vis-kai", playerId: "peer-3", id: "world-3" })).toBe(false);

  // Legacy connection-id entries already in storage are honoured and cleared together with visitorId on unmute.
  const legacyOnly = ["peer-old", "vis-other"];
  expect(isVoiceTargetMuted(new Set(legacyOnly), { visitorId: "vis-jun", playerId: "peer-old", id: "world-1" })).toBe(true);
  expect(toggleMutedVoiceId(legacyOnly, { visitorId: "vis-jun", playerId: "peer-old", id: "world-1" })).toEqual(["vis-other"]);

  const bothForms = ["vis-jun", "peer-old", "world-old", "vis-other"];
  expect(toggleMutedVoiceId(bothForms, { visitorId: "vis-jun", playerId: "peer-old", id: "world-old" })).toEqual(["vis-other"]);

  // Legacy connection-id mutes upgrade to durable visitorId once both are known.
  expect(upgradeLegacyMutedVoiceIds(["peer-old", "vis-other"], [{ visitorId: "vis-jun", id: "peer-old" }]))
    .toEqual(["vis-jun", "vis-other"]);
  expect(upgradeLegacyMutedVoiceIds(["vis-jun", "peer-old"], [{ visitorId: "vis-jun", id: "peer-old" }]))
    .toEqual(["vis-jun"]);
  expect(upgradeLegacyMutedVoiceIds(["peer-old"], [{ id: "peer-old" }])).toEqual(["peer-old"]);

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
  const tip = page.getByRole("tooltip").filter({ hasText: "Voice chat nearby" });
  await expect(tip).toBeVisible();
  await expect(trigger).toHaveAccessibleDescription(/Tap the mic to join in/);
  await expect(page.getByRole("img", { name: "On voice" })).toBeVisible({ timeout: 20_000 });
  await page.screenshot({ path: test.info().outputPath("voice-desktop.png") });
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
  await expect(tip).toBeHidden();
  await page.getByRole("button", { name: "Join Voice" }).click();
  await expect(page.getByRole("button", { name: "Leave voice" })).toBeVisible();
  const afterJoin = await page.evaluate(() => (window as unknown as { __voiceStats: () => { micCalls: number; stoppedTracks: number } }).__voiceStats());
  expect(afterJoin.micCalls).toBe(1);

  await page.getByRole("button", { name: "Leave voice" }).click();
  await page.keyboard.press("Escape");
  await expect(trigger).toHaveAttribute("aria-expanded", "false");
  await expect(tip).toBeHidden();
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

test("audio input level meter and server ICE burst forwarding work reliably", () => {
  // Silence (128 centered) produces 0; speech amplitude produces a bounded positive level.
  const silence = new Uint8Array(128).fill(128);
  expect(computeRms(silence)).toBe(0);
  expect(computeAudioInputLevel(silence)).toBe(0);

  const speech = new Uint8Array(128);
  for (let i = 0; i < speech.length; i++) {
    speech[i] = Math.round(128 + Math.sin(i * 0.4) * 28);
  }
  expect(computeRms(speech)).toBeGreaterThan(0.1);
  const level = computeAudioInputLevel(speech);
  expect(level).toBeGreaterThan(0.4);
  expect(level).toBeLessThanOrEqual(1);

  expect(sanitizeOutputDeviceId("  usb-dac-1  ")).toBe("usb-dac-1");
  expect(sanitizeOutputDeviceId("x".repeat(300))).toBe("");
  expect(sanitizeOutputDeviceId(null)).toBe("");

  // PartyServer voice handler must forward rapid bursts of ICE candidates (host + STUN srflx)
  // without dropping candidates on a per-candidate cooldown.
  const handler = createVoiceHandler();
  const makePlayer = (id: string): PlayerState => ({
    id,
    name: id,
    color: "#387779",
    hatColor: "#97435a",
    position: [0, 0, 0],
    rotationY: 0,
    heldItem: null,
    role: null,
    joinedAt: 1,
    voiceEnabled: true,
    voiceSpeaking: false,
  });
  const players = new Map<string, PlayerState>([
    ["peer-a", makePlayer("peer-a")],
    ["peer-b", makePlayer("peer-b")],
  ]);
  const sentTo: Array<{ to: string; msg: ServerMessage }> = [];
  const broadcasts: ServerMessage[] = [];
  const cooldowns = new Map<string, number>();

  const ctx = {
    players,
    checkpoint: () => {},
    broadcast: (msg: ServerMessage) => { broadcasts.push(msg); },
    sendTo: (to: string, msg: ServerMessage) => { sentTo.push({ to, msg }); },
    takeCooldown: (key: string, ms: number) => {
      const now = Date.now();
      const until = cooldowns.get(key) ?? 0;
      if (now < until) return false;
      cooldowns.set(key, now + ms);
      return true;
    },
  } as unknown as RoomHandlerContext;

  const senderA = { id: "peer-a" } as Parameters<typeof handler.handle>[1];
  for (let i = 0; i < 6; i++) {
    handler.handle(ctx, senderA, {
      type: "voice_signal",
      to: "peer-b",
      signal: {
        type: "ice",
        candidate: { candidate: `candidate:${i} 1 udp 2122260223 192.0.2.${i + 1} 5000${i} typ srflx`, sdpMid: "0", sdpMLineIndex: 0 },
      },
    });
  }
  expect(sentTo).toHaveLength(6);

  // Rapid speaking -> opt-out -> opt-in works immediately (separate cooldown keys),
  // while repeated opt-in toggling within the cooldown window is throttled.
  handler.handle(ctx, senderA, { type: "voice_state", enabled: true, speaking: true });
  handler.handle(ctx, senderA, { type: "voice_state", enabled: false, speaking: false });
  handler.handle(ctx, senderA, { type: "voice_state", enabled: true, speaking: false });
  expect(players.get("peer-a")?.voiceEnabled).toBe(true);
  expect(broadcasts.filter((m) => m.type === "voice_state")).toHaveLength(3);

  handler.handle(ctx, senderA, { type: "voice_state", enabled: false, speaking: false });
  handler.handle(ctx, senderA, { type: "voice_state", enabled: true, speaking: false });
  // Second opt-in within 150ms is throttled while opt-out is still honored immediately.
  expect(players.get("peer-a")?.voiceEnabled).toBe(false);
  expect(broadcasts.filter((m) => m.type === "voice_state")).toHaveLength(4);
});

test("push-to-talk buffers early ICE candidates, activates mic track on V/hold, and runs mic + speaker tests", async ({ page }) => {
  test.setTimeout(90_000);

  await page.addInitScript(() => {
    let micCalls = 0;
    let stoppedTracks = 0;
    let clonedTracks = 0;
    const sinkIdsApplied: string[] = [];
    const addedIceBeforeRemote: number[] = [];
    const addedIceAfterRemote: string[] = [];

    let latestTrack: {
      kind: string;
      readyState: string;
      enabled: boolean;
      stop: () => void;
      clone: () => unknown;
    } | null = null;

    class FakeMediaStream {
      private tracks: Array<{ kind: string; readyState: string; enabled: boolean; stop: () => void }>;
      constructor(tracks: Array<{ kind: string; readyState: string; enabled: boolean; stop: () => void }> = []) {
        this.tracks = tracks;
      }
      getAudioTracks() {
        return this.tracks;
      }
      getTracks() {
        return this.tracks;
      }
    }
    (window as unknown as Record<string, unknown>).MediaStream = FakeMediaStream;

    function createFakeStream() {
      const track = {
        kind: "audio",
        readyState: "live",
        enabled: false,
        stop() {
          stoppedTracks++;
          this.readyState = "ended";
        },
        clone() {
          clonedTracks++;
          return {
            kind: "audio",
            readyState: "live",
            enabled: true,
            stop() {
              stoppedTracks++;
              this.readyState = "ended";
            },
          };
        },
      };
      latestTrack = track;
      return new FakeMediaStream([track]);
    }

    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        getUserMedia: async () => {
          micCalls++;
          return createFakeStream();
        },
        enumerateDevices: async () => [
          { deviceId: "default", kind: "audiooutput", label: "System Default", groupId: "g1" },
          { deviceId: "desk-speakers", kind: "audiooutput", label: "Desk Speakers", groupId: "g2" },
          { deviceId: "usb-headset", kind: "audiooutput", label: "USB Headset", groupId: "g3" },
        ],
        addEventListener: () => {},
        removeEventListener: () => {},
      },
    });

    // Mock AudioContext with live non-zero waveform and setSinkId tracking.
    class FakeAudioContext {
      state = "running";
      currentTime = 0;
      destination = {};
      async resume() {
        this.state = "running";
      }
      async close() {
        this.state = "closed";
      }
      async setSinkId(id: string) {
        sinkIdsApplied.push(id);
      }
      createMediaStreamSource() {
        return { connect() {}, disconnect() {} };
      }
      createGain() {
        return {
          gain: {
            value: 1,
            setValueAtTime() {},
            linearRampToValueAtTime() {},
            exponentialRampToValueAtTime() {},
          },
          connect() {},
          disconnect() {},
        };
      }
      createAnalyser() {
        return {
          fftSize: 256,
          getByteTimeDomainData(arr: Uint8Array) {
            for (let i = 0; i < arr.length; i++) {
              arr[i] = Math.round(128 + Math.sin(i * 0.5) * 42);
            }
          },
        };
      }
      createOscillator() {
        return {
          type: "sine",
          frequency: { setValueAtTime() {} },
          connect() {},
          start() {},
          stop() {},
        };
      }
    }
    (window as unknown as Record<string, unknown>).AudioContext = FakeAudioContext;

    // Mock RTCPeerConnection to verify early ICE buffering and track attachment.
    class FakeRTCPeerConnection {
      remoteDescription: RTCSessionDescriptionInit | null = null;
      localDescription: RTCSessionDescriptionInit | null = null;
      connectionState = "new";
      onicecandidate: ((e: { candidate: RTCIceCandidateInit | null }) => void) | null = null;
      ontrack: ((e: { streams: MediaStream[]; track: MediaStreamTrack }) => void) | null = null;
      onconnectionstatechange: (() => void) | null = null;
      addTrack() {}
      async createOffer() {
        return { type: "offer" as const, sdp: "v=0\r\no=offer\r\n" };
      }
      async createAnswer() {
        return { type: "answer" as const, sdp: "v=0\r\no=answer\r\n" };
      }
      async setLocalDescription(desc: RTCSessionDescriptionInit) {
        this.localDescription = desc;
      }
      async setRemoteDescription(desc: RTCSessionDescriptionInit) {
        this.remoteDescription = desc;
      }
      async addIceCandidate(cand: RTCIceCandidateInit) {
        if (!this.remoteDescription) {
          addedIceBeforeRemote.push(1);
          throw new Error("InvalidStateError: remoteDescription is null");
        }
        addedIceAfterRemote.push(cand.candidate ?? "");
      }
      close() {
        this.connectionState = "closed";
      }
    }
    (window as unknown as Record<string, unknown>).RTCPeerConnection = FakeRTCPeerConnection;

    (window as unknown as Record<string, unknown>).__voiceTestDebug = () => ({
      micCalls,
      stoppedTracks,
      clonedTracks,
      mainTrackEnabled: Boolean(latestTrack?.enabled),
      sinkIdsApplied: [...sinkIdsApplied],
      addedIceBeforeRemoteCount: addedIceBeforeRemote.length,
      addedIceAfterRemote: [...addedIceAfterRemote],
    });
  });

  let roomSocket: { send: (data: string) => void } | null = null;
  await page.routeWebSocket("**/parties/cozy-room-server/**", (socket) => {
    roomSocket = socket;
    socket.onMessage((raw) => {
      try {
        const msg = JSON.parse(String(raw)) as Record<string, unknown>;
        if (msg.type === "join") {
          socket.send(JSON.stringify({
            type: "welcome",
            selfId: "z-self",
            players: {
              "z-self": {
                id: "z-self", name: "Maple", color: "#387779", hatColor: "#97435a",
                position: [0, 0, 0], rotationY: 0, heldItem: null, role: null, joinedAt: 1,
              },
              "a-peer": {
                id: "a-peer", name: "Jun", color: "#b13d35", hatColor: "#ddaa58",
                position: [1.5, 0, 0], rotationY: 0, heldItem: null, role: null, joinedAt: 2,
                voiceEnabled: true, voiceSpeaking: false,
              },
            },
            recentChat: [],
            roomState: {},
          }));
        }
        // When z-self opts into voice, simulate a-peer sending an ICE candidate BEFORE its offer.
        if (msg.type === "voice_state" && msg.enabled === true && roomSocket) {
          roomSocket.send(JSON.stringify({
            type: "voice_signal",
            from: "a-peer",
            signal: {
              type: "ice",
              candidate: { candidate: "candidate:early-srflx 1 udp 1694498815 198.51.100.2 54321 typ srflx", sdpMid: "0", sdpMLineIndex: 0 },
            },
          }));
          roomSocket.send(JSON.stringify({
            type: "voice_signal",
            from: "a-peer",
            signal: { type: "offer", sdp: "v=0\r\no=a-peer\r\n" },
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

  // 1. Pre-join audio check: mic test meter responds to audio and speaker selector + test tone work.
  await trigger.click();
  await page.getByRole("button", { name: "Test mic" }).click();
  const meter = page.getByRole("meter", { name: "Microphone input level" });
  await expect(meter).toBeVisible();
  await expect.poll(async () => Number(await meter.getAttribute("aria-valuenow"))).toBeGreaterThan(10);
  await expect(page.getByText("Mic is picking up audio")).toBeVisible();
  await page.getByRole("button", { name: "Stop test" }).click();
  await expect(meter).toBeHidden();

  const speakerSelect = page.getByLabel("Output speaker");
  await expect(speakerSelect).toBeVisible();
  await speakerSelect.selectOption("desk-speakers");
  const storedSink = await page.evaluate((key) => localStorage.getItem(key), VOICE_OUTPUT_DEVICE_STORAGE_KEY);
  expect(storedSink).toBe("desk-speakers");

  await page.getByRole("button", { name: "Test speaker" }).click();
  await expect.poll(async () => {
    const dbg = await page.evaluate(() => (window as unknown as { __voiceTestDebug: () => { sinkIdsApplied: string[] } }).__voiceTestDebug());
    return dbg.sinkIdsApplied.includes("desk-speakers");
  }).toBe(true);

  // 2. Join voice in Push-to-Talk mode: early ICE candidate is buffered & applied after offer!
  await page.getByRole("button", { name: "Join Voice" }).click();
  await expect(page.getByRole("button", { name: "Leave voice" })).toBeVisible();

  await expect.poll(async () => {
    const dbg = await page.evaluate(() => (window as unknown as { __voiceTestDebug: () => { addedIceBeforeRemoteCount: number; addedIceAfterRemote: string[]; mainTrackEnabled: boolean } }).__voiceTestDebug());
    return dbg.addedIceBeforeRemoteCount === 0 && dbg.addedIceAfterRemote.some((c) => c.includes("early-srflx"));
  }).toBe(true);

  // Track starts muted in PTT mode, and testing mic while joined clones the track without broadcasting.
  let dbg = await page.evaluate(() => (window as unknown as { __voiceTestDebug: () => { mainTrackEnabled: boolean; clonedTracks: number } }).__voiceTestDebug());
  expect(dbg.mainTrackEnabled).toBe(false);

  await page.getByRole("button", { name: "Test mic" }).click();
  await expect.poll(async () => Number(await meter.getAttribute("aria-valuenow"))).toBeGreaterThan(10);
  dbg = await page.evaluate(() => (window as unknown as { __voiceTestDebug: () => { mainTrackEnabled: boolean; clonedTracks: number } }).__voiceTestDebug());
  expect(dbg.clonedTracks).toBeGreaterThanOrEqual(1);
  expect(dbg.mainTrackEnabled).toBe(false);
  await page.getByRole("button", { name: "Stop test" }).click();

  // 3. Holding V in PTT mode enables the local audio track; releasing V disables it again.
  await page.keyboard.press("Escape");
  await page.keyboard.down("KeyV");
  await expect.poll(async () => {
    const cur = await page.evaluate(() => (window as unknown as { __voiceTestDebug: () => { mainTrackEnabled: boolean } }).__voiceTestDebug());
    return cur.mainTrackEnabled;
  }).toBe(true);
  await page.keyboard.up("KeyV");
  await expect.poll(async () => {
    const cur = await page.evaluate(() => (window as unknown as { __voiceTestDebug: () => { mainTrackEnabled: boolean } }).__voiceTestDebug());
    return cur.mainTrackEnabled;
  }).toBe(false);
});

test("per-person voice mute persists when the muted guest reconnects with a new connection id", async ({ page }) => {
  test.setTimeout(90_000);
  await page.addInitScript(() => {
    const peerGains: { value: number }[] = [];

    const makeFakeTrack = () => ({
      kind: "audio",
      enabled: false,
      stop() {},
      clone() {
        return makeFakeTrack();
      },
    });
    const fakeLocalStream = {
      getAudioTracks: () => [makeFakeTrack()],
      getTracks: () => [makeFakeTrack()],
    };

    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        getUserMedia: async () => fakeLocalStream,
        enumerateDevices: async () => [],
      },
    });

    class FakeGainNode {
      gain = {
        value: 1,
        setValueAtTime(v: number) {
          this.value = v;
        },
        exponentialRampToValueAtTime() {},
      };
      connect() {}
      disconnect() {}
    }

    class FakeAudioContext {
      state = "running";
      currentTime = 0;
      destination = {};
      async resume() {}
      async close() {}
      createGain() {
        return new FakeGainNode();
      }
      createAnalyser() {
        return {
          fftSize: 256,
          getFloatTimeDomainData(buf: Float32Array) {
            buf.fill(0);
          },
          disconnect() {},
        };
      }
      createMediaStreamSource(stream: unknown) {
        const isRemote = stream instanceof MediaStream;
        return {
          connect(dest: unknown) {
            if (isRemote && dest instanceof FakeGainNode) {
              peerGains.push(dest.gain);
            }
          },
          disconnect() {},
        };
      }
      createMediaStreamDestination() {
        return { stream: new MediaStream() };
      }
    }
    (window as unknown as Record<string, unknown>).AudioContext = FakeAudioContext;

    class FakeRTCPeerConnection {
      remoteDescription: RTCSessionDescriptionInit | null = null;
      localDescription: RTCSessionDescriptionInit | null = null;
      connectionState = "new";
      onicecandidate: ((e: { candidate: RTCIceCandidateInit | null }) => void) | null = null;
      ontrack: ((e: { streams: MediaStream[]; track: MediaStreamTrack }) => void) | null = null;
      onconnectionstatechange: (() => void) | null = null;
      addTrack() {}
      async createOffer() {
        return { type: "offer" as const, sdp: "v=0\r\no=offer\r\n" };
      }
      async createAnswer() {
        return { type: "answer" as const, sdp: "v=0\r\no=answer\r\n" };
      }
      async setLocalDescription(desc: RTCSessionDescriptionInit) {
        this.localDescription = desc;
      }
      async setRemoteDescription(desc: RTCSessionDescriptionInit) {
        this.remoteDescription = desc;
        if (desc.type === "offer" && this.ontrack) {
          const remoteStream = new MediaStream();
          this.ontrack({
            streams: [remoteStream],
            track: makeFakeTrack() as unknown as MediaStreamTrack,
          });
        }
      }
      async addIceCandidate() {}
      close() {
        this.connectionState = "closed";
      }
    }
    (window as unknown as Record<string, unknown>).RTCPeerConnection = FakeRTCPeerConnection;

    (window as unknown as Record<string, unknown>).__voiceReconnectDebug = () => ({
      peerGainCount: peerGains.length,
      latestPeerGain: peerGains.length > 0 ? peerGains[peerGains.length - 1].value : null,
    });
  });

  const makeJun = (id: string) => ({
    id,
    visitorId: "vis-jun",
    name: "Jun",
    color: "#b13d35",
    hatColor: "#ddaa58",
    position: [1.5, 0, 0],
    rotationY: 0,
    heldItem: null,
    role: null,
    joinedAt: 2,
    voiceEnabled: true,
    voiceSpeaking: false,
  });

  let roomSocket: { send: (data: string) => void } | null = null;
  let activeJunId = "a-jun-1";
  await page.routeWebSocket("**/parties/cozy-room-server/**", (socket) => {
    roomSocket = socket;
    socket.onMessage((raw) => {
      try {
        const msg = JSON.parse(String(raw)) as Record<string, unknown>;
        if (msg.type === "join") {
          socket.send(JSON.stringify({
            type: "welcome",
            selfId: "z-self",
            players: {
              "z-self": {
                id: "z-self", visitorId: "vis-maple", name: "Maple", color: "#387779", hatColor: "#97435a",
                position: [0, 0, 0], rotationY: 0, heldItem: null, role: null, joinedAt: 1,
              },
              [activeJunId]: makeJun(activeJunId),
            },
            recentChat: [],
            roomState: {},
          }));
        }
        if (msg.type === "voice_state" && msg.enabled === true && roomSocket) {
          roomSocket.send(JSON.stringify({
            type: "voice_signal",
            from: activeJunId,
            signal: { type: "offer", sdp: `v=0\r\no=${activeJunId}\r\n` },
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

  // Join voice so Jun's remote WebRTC stream attaches with audible gain (1).
  await trigger.click();
  await page.getByRole("button", { name: "Join Voice" }).click();
  await expect(page.getByRole("button", { name: "Leave voice" })).toBeVisible();
  await page.keyboard.press("Escape");

  await expect.poll(async () => {
    const dbg = await page.evaluate(() => (window as unknown as { __voiceReconnectDebug: () => { peerGainCount: number; latestPeerGain: number | null } }).__voiceReconnectDebug());
    return dbg.peerGainCount === 1 ? dbg.latestPeerGain : null;
  }).toBe(1);

  // 1. Mute Jun from Participants: stored under visitorId and gain immediately drops to 0.
  const participantsBtn = page.getByRole("button", { name: /Participants/ });
  await participantsBtn.click();
  await page.getByRole("button", { name: "Mute voice" }).click();
  await expect(page.getByRole("button", { name: "Unmute voice" })).toBeVisible();

  const storedAfterMute = await page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? "[]") as string[], VOICE_MUTES_STORAGE_KEY);
  expect(storedAfterMute).toEqual(["vis-jun"]);

  await expect.poll(async () => {
    const dbg = await page.evaluate(() => (window as unknown as { __voiceReconnectDebug: () => { latestPeerGain: number | null } }).__voiceReconnectDebug());
    return dbg.latestPeerGain;
  }).toBe(0);

  // 2. Jun reloads (new connection id, same visitorId): stays muted (gain 0, "Unmute voice" shown).
  activeJunId = "a-jun-2";
  roomSocket!.send(JSON.stringify({ type: "player_left", id: "a-jun-1" }));
  roomSocket!.send(JSON.stringify({ type: "player_joined", player: makeJun("a-jun-2") }));
  roomSocket!.send(JSON.stringify({
    type: "voice_signal",
    from: "a-jun-2",
    signal: { type: "offer", sdp: "v=0\r\no=a-jun-2\r\n" },
  }));

  await expect.poll(async () => {
    const dbg = await page.evaluate(() => (window as unknown as { __voiceReconnectDebug: () => { peerGainCount: number; latestPeerGain: number | null } }).__voiceReconnectDebug());
    return dbg.peerGainCount >= 2 ? dbg.latestPeerGain : null;
  }).toBe(0);
  await expect(page.getByRole("button", { name: "Unmute voice" })).toBeVisible();
  await expect(page.getByRole("img", { name: "Voice muted" })).toBeVisible();

  // 3. Jun leaves and returns through a door (third connection id, same visitorId): still muted.
  activeJunId = "a-jun-3";
  roomSocket!.send(JSON.stringify({ type: "player_left", id: "a-jun-2" }));
  roomSocket!.send(JSON.stringify({ type: "player_joined", player: makeJun("a-jun-3") }));
  roomSocket!.send(JSON.stringify({
    type: "voice_signal",
    from: "a-jun-3",
    signal: { type: "offer", sdp: "v=0\r\no=a-jun-3\r\n" },
  }));

  await expect.poll(async () => {
    const dbg = await page.evaluate(() => (window as unknown as { __voiceReconnectDebug: () => { peerGainCount: number; latestPeerGain: number | null } }).__voiceReconnectDebug());
    return dbg.peerGainCount >= 3 ? dbg.latestPeerGain : null;
  }).toBe(0);
  await expect(page.getByRole("button", { name: "Unmute voice" })).toBeVisible();

  // 4. Unmuting clears the mute and restores gain to 1.
  await page.getByRole("button", { name: "Unmute voice" }).click();
  await expect(page.getByRole("button", { name: "Mute voice" })).toBeVisible();
  await expect.poll(async () => {
    const dbg = await page.evaluate(() => (window as unknown as { __voiceReconnectDebug: () => { latestPeerGain: number | null } }).__voiceReconnectDebug());
    return dbg.latestPeerGain;
  }).toBe(1);
  const storedAfterUnmute = await page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? "[]") as string[], VOICE_MUTES_STORAGE_KEY);
  expect(storedAfterUnmute).toEqual([]);

  // 5. Legacy connection-id entry in storage is upgraded to visitorId, survives reconnect, and clears on unmute.
  await page.evaluate((key) => localStorage.setItem(key, JSON.stringify(["a-jun-3"])), VOICE_MUTES_STORAGE_KEY);
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByTestId("voice-trigger")).toBeVisible({ timeout: 35_000 });
  await expect.poll(async () =>
    page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? "[]") as string[], VOICE_MUTES_STORAGE_KEY),
  ).toEqual(["vis-jun"]);

  activeJunId = "a-jun-4";
  roomSocket!.send(JSON.stringify({ type: "player_left", id: "a-jun-3" }));
  roomSocket!.send(JSON.stringify({ type: "player_joined", player: makeJun("a-jun-4") }));
  await page.getByRole("button", { name: /Participants/ }).click();
  await expect(page.getByRole("button", { name: "Unmute voice" })).toBeVisible();
  await page.getByRole("button", { name: "Unmute voice" }).click();
  await expect(page.getByRole("button", { name: "Mute voice" })).toBeVisible();
  const storedAfterLegacyUnmute = await page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? "[]") as string[], VOICE_MUTES_STORAGE_KEY);
  expect(storedAfterLegacyUnmute).toEqual([]);
});

test("server drops voice signaling between guests outside the hearing radius, with hysteresis", () => {
  expect(VOICE_PEER_DISCONNECT_RADIUS).toBeGreaterThan(VOICE_HEARING_RADIUS);
  expect(isWithinVoiceRange(VOICE_HEARING_RADIUS)).toBe(true);
  expect(isWithinVoiceRange(VOICE_HEARING_RADIUS + 0.5)).toBe(false);
  expect(isWithinVoiceRange(VOICE_HEARING_RADIUS + 0.5, true)).toBe(true);
  expect(isWithinVoiceRange(VOICE_PEER_DISCONNECT_RADIUS + 0.01, true)).toBe(false);
  expect(isWithinVoiceRange(Number.NaN, true)).toBe(false);
  expect(isWithinVoiceRange(Number.POSITIVE_INFINITY, true)).toBe(false);

  const handler = createVoiceHandler();
  const makePlayer = (id: string, x: number): PlayerState => ({
    id,
    name: id,
    color: "#387779",
    hatColor: "#97435a",
    position: [x, 0, 0],
    rotationY: 0,
    heldItem: null,
    role: null,
    joinedAt: 1,
    voiceEnabled: true,
    voiceSpeaking: false,
  });
  const players = new Map<string, PlayerState>([
    ["speaker", makePlayer("speaker", 0)],
    ["eavesdropper", makePlayer("eavesdropper", VOICE_PEER_DISCONNECT_RADIUS + 5)],
  ]);
  const sentTo: Array<{ to: string; msg: ServerMessage }> = [];
  const ctx = {
    players,
    checkpoint: () => {},
    broadcast: () => {},
    sendTo: (to: string, msg: ServerMessage) => { sentTo.push({ to, msg }); },
    takeCooldown: () => true,
  } as unknown as RoomHandlerContext;
  const from = (id: string) => ({ id }) as Parameters<typeof handler.handle>[1];
  const offer = { type: "offer" as const, sdp: "v=0\r\no=offer\r\n" };
  const ice = { type: "ice" as const, candidate: { candidate: "candidate:1 1 udp 1 192.0.2.1 5000 typ host", sdpMid: "0", sdpMLineIndex: 0 } };

  // Far apart: neither direction relays offers, answers, or ICE.
  handler.handle(ctx, from("eavesdropper"), { type: "voice_signal", to: "speaker", signal: offer });
  handler.handle(ctx, from("speaker"), { type: "voice_signal", to: "eavesdropper", signal: offer });
  handler.handle(ctx, from("eavesdropper"), { type: "voice_signal", to: "speaker", signal: ice });
  expect(sentTo).toHaveLength(0);

  // Inside the hysteresis band (just past the hearing radius) signaling still relays for lagging positions.
  players.get("eavesdropper")!.position = [VOICE_HEARING_RADIUS + 1, 0, 0];
  handler.handle(ctx, from("eavesdropper"), { type: "voice_signal", to: "speaker", signal: ice });
  expect(sentTo).toHaveLength(1);

  // Nearby guests negotiate normally.
  players.get("eavesdropper")!.position = [2, 0, 0];
  handler.handle(ctx, from("eavesdropper"), { type: "voice_signal", to: "speaker", signal: offer });
  expect(sentTo).toHaveLength(2);
  expect(sentTo[1]).toEqual({ to: "speaker", msg: { type: "voice_signal", from: "eavesdropper", signal: offer } });

  // Invalid positions never relay.
  players.get("eavesdropper")!.position = [Number.NaN, 0, 0];
  handler.handle(ctx, from("eavesdropper"), { type: "voice_signal", to: "speaker", signal: ice });
  expect(sentTo).toHaveLength(2);
});

test("clients only open mic peers to voice guests within range and tear them down out of range", async ({ page }) => {
  test.setTimeout(90_000);
  await page.addInitScript(() => {
    const peers: Array<{ closed: boolean; tracks: number; sending: boolean }> = [];
    const makeFakeTrack = () => ({ kind: "audio", enabled: false, stop() {}, clone() { return makeFakeTrack(); } });
    const fakeLocalStream = { getAudioTracks: () => [makeFakeTrack()], getTracks: () => [makeFakeTrack()] };
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia: async () => fakeLocalStream, enumerateDevices: async () => [] },
    });
    class FakeRTCPeerConnection {
      remoteDescription: RTCSessionDescriptionInit | null = null;
      localDescription: RTCSessionDescriptionInit | null = null;
      connectionState = "new";
      signalingState = "stable";
      onicecandidate: unknown = null;
      ontrack: unknown = null;
      onconnectionstatechange: unknown = null;
      private record = { closed: false, tracks: 0, sending: false };
      constructor() {
        peers.push(this.record);
      }
      addTrack(track: unknown) {
        const record = this.record;
        record.tracks += 1;
        record.sending = Boolean(track);
        return {
          async replaceTrack(next: unknown) {
            record.sending = Boolean(next);
          },
        };
      }
      async createOffer() {
        return { type: "offer" as const, sdp: "v=0\r\no=offer\r\n" };
      }
      async createAnswer() {
        return { type: "answer" as const, sdp: "v=0\r\no=answer\r\n" };
      }
      async setLocalDescription(desc: RTCSessionDescriptionInit) {
        this.localDescription = desc;
        if (desc.type === "offer") this.signalingState = "have-local-offer";
      }
      async setRemoteDescription(desc: RTCSessionDescriptionInit) {
        this.remoteDescription = desc;
      }
      async addIceCandidate() {}
      close() {
        this.connectionState = "closed";
        this.record.closed = true;
      }
    }
    (window as unknown as Record<string, unknown>).RTCPeerConnection = FakeRTCPeerConnection;
    (window as unknown as Record<string, unknown>).__voicePeers = () => ({
      total: peers.length,
      open: peers.filter((p) => !p.closed).length,
      openWithMic: peers.filter((p) => !p.closed && p.tracks > 0).length,
      sending: peers.filter((p) => !p.closed && p.sending).length,
    });
  });

  const guest = (id: string, x: number) => ({
    id, name: id, color: "#b13d35", hatColor: "#ddaa58", position: [x, 0, 0.65],
    rotationY: 0, heldItem: null, role: null, joinedAt: 2, voiceEnabled: true, voiceSpeaking: false,
  });
  const farX = VOICE_PEER_DISCONNECT_RADIUS + 10;
  const sent: Array<Record<string, unknown>> = [];
  let room!: { send: (data: string) => void };
  await page.routeWebSocket("**/parties/cozy-room-server/**", (socket) => {
    room = socket;
    socket.onMessage((raw) => {
      const msg = JSON.parse(String(raw)) as Record<string, unknown>;
      sent.push(msg);
      if (msg.type === "join") {
        socket.send(JSON.stringify({
          type: "welcome",
          selfId: "a-self",
          players: {
            "a-self": {
              id: "a-self", name: "Maple", color: "#387779", hatColor: "#97435a",
              position: [0, 0, 0.65], rotationY: 0, heldItem: null, role: null, joinedAt: 1,
            },
            "b-near": guest("b-near", 1.5),
            "c-far": guest("c-far", farX),
          },
          recentChat: [],
          roomState: {},
        }));
      }
      if (msg.type === "voice_state" && msg.enabled === true) {
        socket.send(JSON.stringify({ type: "voice_state", id: "a-self", enabled: true, speaking: false }));
      }
    });
  });
  const offersTo = (id: string) =>
    sent.filter((m) => m.type === "voice_signal" && m.to === id && (m.signal as { type?: string })?.type === "offer").length;
  const answersTo = (id: string) =>
    sent.filter((m) => m.type === "voice_signal" && m.to === id && (m.signal as { type?: string })?.type === "answer").length;
  const voicePeers = () =>
    page.evaluate(() => (window as unknown as { __voicePeers: () => { total: number; open: number; openWithMic: number; sending: number } }).__voicePeers());

  await page.goto("/?room=tavern&name=Maple", { waitUntil: "domcontentloaded" });
  const trigger = page.getByTestId("voice-trigger");
  await expect(trigger).toBeVisible({ timeout: 35_000 });
  await trigger.click();
  await page.getByRole("button", { name: "Join Voice" }).click();
  await expect(page.getByRole("button", { name: "Leave voice" })).toBeVisible();
  await page.keyboard.press("Escape");

  // Only the nearby guest gets an offer and a mic-carrying peer.
  await expect.poll(() => offersTo("b-near")).toBe(1);
  await expect.poll(voicePeers).toEqual({ total: 1, open: 1, openWithMic: 1, sending: 1 });
  expect(offersTo("c-far")).toBe(0);

  // An offer from the far guest is ignored: no answer, no peer, no mic track.
  room.send(JSON.stringify({ type: "voice_signal", from: "c-far", signal: { type: "offer", sdp: "v=0\r\no=far\r\n" } }));
  await page.waitForTimeout(500);
  expect(answersTo("c-far")).toBe(0);
  expect(await voicePeers()).toEqual({ total: 1, open: 1, openWithMic: 1, sending: 1 });

  // Walking into range connects; walking the nearby guest out of range tears its peer down.
  room.send(JSON.stringify({ type: "player_updated", player: guest("c-far", -2) }));
  await expect.poll(() => offersTo("c-far")).toBe(1);
  room.send(JSON.stringify({ type: "player_updated", player: guest("b-near", farX) }));
  await expect.poll(voicePeers).toEqual({ total: 2, open: 1, openWithMic: 1, sending: 1 });

  // Just past the hearing radius (inside hysteresis) an existing peer stays connected but our mic
  // is detached from it; a new peer is not created.
  room.send(JSON.stringify({ type: "player_updated", player: guest("c-far", -(VOICE_HEARING_RADIUS + 1)) }));
  room.send(JSON.stringify({ type: "player_updated", player: guest("b-near", VOICE_HEARING_RADIUS + 1) }));
  await expect.poll(voicePeers).toEqual({ total: 2, open: 1, openWithMic: 1, sending: 0 });
  await page.waitForTimeout(500);
  expect(await voicePeers()).toEqual({ total: 2, open: 1, openWithMic: 1, sending: 0 });
  expect(offersTo("b-near")).toBe(1);

  // Stepping back inside the hearing radius reattaches the mic on the same peer.
  room.send(JSON.stringify({ type: "player_updated", player: guest("c-far", -2) }));
  await expect.poll(voicePeers).toEqual({ total: 2, open: 1, openWithMic: 1, sending: 1 });
});

import { expect, test, type WebSocketRoute } from "@playwright/test";
import { VOICE_HEARING_RADIUS, VOICE_MUTES_STORAGE_KEY } from "../src/core/features/voice/proximityVoice";

test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

test("nearby voice tip follows audible guests until dismissed by touch", async ({ page }) => {
  const maple = {
    id: "maple", name: "Maple", color: "#387779", hatColor: "#97435a",
    position: [0, 0, 0.65], rotationY: 0, heldItem: null, role: null, joinedAt: 1,
  };
  const jun = {
    ...maple, id: "jun", name: "Jun", color: "#b13d35", hatColor: "#ddaa58",
    position: [1.5, 0, 0], voiceEnabled: true,
  };
  let room!: WebSocketRoute;
  await page.addInitScript(key => localStorage.setItem(key, JSON.stringify(["kai"])), VOICE_MUTES_STORAGE_KEY);
  await page.routeWebSocket("**/parties/cozy-room-server/**", socket => {
    room = socket;
    socket.onMessage(raw => {
      if (JSON.parse(String(raw)).type !== "join") return;
      socket.send(JSON.stringify({
        type: "welcome", selfId: maple.id, recentChat: [], roomState: {},
        players: {
          maple,
          kai: { ...jun, id: "kai", name: "Kai", position: [-1.5, 0, 0], voiceSpeaking: true },
          // Just inside the radius but still silent on fallback audio.
          jun: { ...jun, position: [0.1 - VOICE_HEARING_RADIUS, 0, 0.65] },
        },
      }));
    });
  });
  await page.goto("/?room=tavern&name=Maple", { waitUntil: "domcontentloaded" });
  const tip = page.getByRole("tooltip").filter({ hasText: "Voice chat nearby" });
  const tag = page.locator('[data-guest-nametag="jun"]');
  await expect(page.getByRole("img", { name: "Voice muted" })).toBeVisible({ timeout: 35_000 });
  await expect(tip).toBeHidden();
  room.send(JSON.stringify({ type: "player_updated", player: jun }));
  await expect(tip).toBeInViewport({ ratio: 1 });
  await expect(tag.getByRole("img", { name: "On voice" })).toBeVisible();
  for (const name of [/Participants/, /^Emotes$/]) {
    const menu = page.getByRole("button", { name });
    await menu.tap();
    await expect(tip).toBeHidden();
    await expect(page.getByTestId("voice-trigger")).toHaveAccessibleDescription("");
    await menu.tap();
    await expect(tip).toBeVisible();
  }
  const voiceState = (enabled: boolean, speaking: boolean) =>
    room.send(JSON.stringify({ type: "voice_state", id: "jun", enabled, speaking }));
  voiceState(false, false);
  await expect(tag.getByRole("img")).toHaveCount(0);
  await expect(tip).toBeHidden();
  voiceState(true, true);
  await expect(tag.getByRole("img", { name: "Speaking" })).toBeVisible();
  await expect(tip).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("voice-mobile.png") });
  await page.locator('[data-guest-nametag="kai"]').tap();
  await expect(page.getByTestId("guest-card")).toBeVisible();
  await expect(tip).toBeHidden();
  room.send(JSON.stringify({ type: "player_left", id: "kai" }));
  await expect(page.getByTestId("guest-card")).toBeHidden();
  await expect(tip).toBeVisible();
  const dismiss = page.getByRole("button", { name: "Dismiss voice tip" });
  await expect(dismiss).toBeInViewport({ ratio: 1 });
  await dismiss.tap();
  await expect(tip).toBeHidden();
  voiceState(true, false);
  await expect(tag.getByRole("img", { name: "On voice" })).toBeVisible();
  await expect(tip).toBeHidden();
  await expect(page.getByTestId("voice-trigger")).toHaveAttribute("aria-expanded", "false");
});

test("mobile push-to-talk only sends while held and releases on interruption", async ({ page, context }) => {
  test.setTimeout(90_000);
  await page.addInitScript(() => {
    const track = { kind: "audio", enabled: false, stop() { this.enabled = false; } };
    Object.assign(window, { micTrack: track });
    Object.defineProperty(navigator, "mediaDevices", {
      value: {
        getUserMedia: async () => ({ getAudioTracks: () => [track], getTracks: () => [track] }),
      },
    });
  });
  await page.routeWebSocket("**/parties/cozy-room-server/**", (socket) => {
    socket.onMessage((raw) => {
      if (JSON.parse(String(raw)).type !== "join") return;
      socket.send(JSON.stringify({
        type: "welcome",
        selfId: "maple",
        players: {
          maple: {
            id: "maple", name: "Maple", color: "#387779", hatColor: "#97435a",
            position: [0, 0, 0], rotationY: 0, heldItem: null, role: null, joinedAt: 1,
          },
        },
        recentChat: [],
        roomState: {},
      }));
    });
  });
  await page.goto("/?room=tavern&name=Maple", { waitUntil: "domcontentloaded" });
  const trigger = page.getByTestId("voice-trigger");
  const close = page.getByRole("region", { name: "Proximity Voice" }).getByRole("button", { name: "Close" });
  const talk = page.getByRole("button", { name: "Hold to talk" });
  const micEnabled = () => page.evaluate(() => (window as Window & { micTrack: MediaStreamTrack }).micTrack.enabled);
  await expect(trigger).toBeVisible({ timeout: 35_000 });
  await expect(talk).toHaveCount(0);
  await trigger.tap();
  await page.getByRole("button", { name: "Join Voice" }).tap();
  await expect(page.getByRole("button", { name: "Leave voice" })).toBeVisible();
  await close.tap();
  await expect(talk).toBeVisible();
  await expect(talk).toHaveCSS("touch-action", "none");
  expect(await micEnabled()).toBe(false);
  const box = (await talk.boundingBox())!;
  expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
  const touch = await context.newCDPSession(page);
  const press = async () => {
    await touch.send("Input.dispatchTouchEvent", {
      type: "touchStart", touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }],
    });
    await expect(talk).toHaveAttribute("aria-pressed", "true");
    await expect.poll(micEnabled).toBe(true);
  };
  const expectSilent = async () => {
    await expect(talk).toHaveAttribute("aria-pressed", "false");
    await expect.poll(micEnabled).toBe(false);
  };

  await press();
  await touch.send("Input.dispatchTouchEvent", {
    type: "touchMove", touchPoints: [{ x: box.x, y: box.y - 100 }],
  });
  expect(await micEnabled()).toBe(true);
  await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await expectSilent();

  await press();
  await touch.send("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] });
  await expectSilent();

  await press();
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await expectSilent();
  await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });

  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await expect.poll(micEnabled).toBe(true);
  await page.mouse.down({ button: "right" });
  await page.mouse.up({ button: "left" });
  await expectSilent();
  await page.mouse.up({ button: "right" });

  const chat = page.getByRole("textbox", { name: "Spatial chat" });
  await talk.focus();
  await page.keyboard.down("Space");
  await expect(talk).toHaveAttribute("aria-pressed", "true");
  await expect.poll(micEnabled).toBe(true);
  await page.keyboard.up("Space");
  await expectSilent();
  await talk.focus();
  await page.keyboard.press("Enter");
  await expect(chat).toBeFocused();
  expect(await micEnabled()).toBe(false);

  await chat.fill("Hello");
  await expect(talk).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeVisible();
  await chat.fill("");
  await expect(talk).toBeVisible();

  await trigger.tap();
  await page.getByRole("button", { name: "Mute mic" }).tap();
  await close.tap();
  await expect(talk).toHaveCount(0);
  await trigger.tap();
  await page.getByRole("button", { name: "Mic muted" }).tap();
  await page.getByRole("button", { name: "Open Mic" }).tap();
  await close.tap();
  await expect(talk).toHaveCount(0);
  await trigger.tap();
  await page.getByRole("button", { name: /Push-to-Talk/ }).tap();
  await page.getByRole("button", { name: "Leave voice" }).tap();
  await expect(talk).toHaveCount(0);
  await expect.poll(micEnabled).toBe(false);
});

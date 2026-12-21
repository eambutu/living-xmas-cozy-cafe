import { once } from "node:events";
import { expect, test } from "@playwright/test";
import { unstable_dev } from "wrangler";
import { DISCO_LEAD_MS, musicBoxIds, type ServerMessage } from "../party/protocol";
import { needsBeatSync, TRACKS } from "../src/sdk/vinyl/audio";
import { EmoteMotion } from "../src/core/avatars/emotes";
import { RELOAD_SNAPSHOT_KEY } from "../src/core/features/presence/reloadSnapshot";
import { audioBeat, discoBeat, discoSong, onDanceFloor } from "../src/sdk/vinyl/disco";
import { connectToParty, observeWorld, openRooms, waitForParty } from "./world";

test("only catalog picks drive the shared loop, including for late listeners", () => {
  expect(TRACKS.map(track => track.id)).toEqual(musicBoxIds);
  const now = 100_000;
  const song = discoSong({ id: "winter-hearth-waltz", startedAt: now }, now);
  expect(song.track.title).toBe("Winter Hearth Waltz");
  expect(discoBeat(song, now - 300)).toBe(0);
  expect(audioBeat(song, now - 300)).toBeCloseTo(-0.42);
  expect(discoBeat(song, now + 60_000)).toBe(84);
  for (const invalid of [null, "silent-night", { id: "other", startedAt: 1 },
    { id: "silent-night", startedAt: now * 2 }, { id: "silent-night", startedAt: -1 }]) {
    expect(discoSong(invalid, now).track.id).toBe("jingle-bells");
  }
});

test("music follows clock corrections without restarting at the loop seam", () => {
  const track = TRACKS[0];
  expect(needsBeatSync(track, 2, 2.05, 2.2)).toBe(false);
  expect(needsBeatSync(track, -0.1, track.loopBeats - 0.1, 0)).toBe(false);
  expect(needsBeatSync(track, 2, 5, 2.2)).toBe(true);
  expect(needsBeatSync(track, track.loopBeats + 2, 2, 2.2)).toBe(true);
});

test("the floor loop yields to emotes and fades on departure", () => {
  expect(onDanceFloor({ x: 0, z: 1.4 })).toBe(false);
  expect(onDanceFloor({ x: 0, z: -1 })).toBe(true);
  expect(onDanceFloor({ x: 2.51, z: -1 })).toBe(false);
  const motion = new EmoteMotion();
  motion.update(0, false, 0.5);
  expect(motion.pose.rightUp).toBeGreaterThan(motion.pose.leftUp);
  motion.update(600, false, 1.5);
  expect(motion.pose.leftUp).toBeGreaterThan(motion.pose.rightUp);
  expect(motion.active).toBeNull();
  motion.play("wave", 700);
  motion.update(1100, false, 2.5);
  expect(motion.expression()).toBe("wink");
  motion.update(3000, false, 5);
  motion.update(3300, false, 5.5);
  expect(motion.expression()).toBe("smile");
  motion.update(3400, true);
  motion.update(3700, false);
  expect(motion.pose).toEqual(new EmoteMotion().pose);
});

test("the arcade timestamps requests and limits back-to-back switches across guests", async () => {
  const worker = await unstable_dev("party/room.ts", {
    port: 0, persist: false, logLevel: "error",
    experimental: { disableExperimentalWarning: true, disableDevRegistry: true },
  });
  const guests = ["Maple", "Cedar"].map(() => new WebSocket(`ws://127.0.0.1:${worker.port}/parties/cozy-room-server/arcade`));
  const picks: Extract<ServerMessage, { type: "ns_state_updated" }>[] = [];
  guests[0].addEventListener("message", event => {
    const msg: ServerMessage = JSON.parse(event.data);
    if (msg.type === "ns_state_updated") picks.push(msg);
  });
  const pick = (guest: WebSocket, id: string) => guest.send(JSON.stringify({
    type: "ns_state_set", namespace: "arcade-disco", key: "song", value: { id, startedAt: 1 },
  }));
  try {
    await Promise.all(guests.map(async (guest, index) => {
      await once(guest, "open");
      guest.send(JSON.stringify({ type: "join", name: index ? "Cedar" : "Maple", position: [0, 0, 0] }));
    }));
    const now = Date.now();
    guests[0].send(JSON.stringify({ type: "ns_state_set", namespace: "arcade-disco", key: "other", value: true }));
    pick(guests[0], "unknown");
    pick(guests[0], "silent-night");
    await expect.poll(() => picks.length).toBe(1);
    expect(picks[0].serverTime).toBeGreaterThanOrEqual(now);
    expect(picks[0].value).toEqual({ id: "silent-night", startedAt: picks[0].serverTime! + DISCO_LEAD_MS });
    pick(guests[1], "jingle-bells");
    // A following write confirms the second guest's preceding request was processed.
    guests[1].send(JSON.stringify({ type: "ns_state_set", namespace: "arcade", key: "seen", value: true }));
    await expect.poll(() => picks.at(-1)?.value).toBe(true);
    expect(picks).toHaveLength(2);
    expect(picks[1].serverTime).toBeUndefined();
  } finally {
    guests.forEach(guest => guest.close());
    await worker.stop();
  }
});

test("two guests dance together and share songs but not listening or Tavern settings", async ({ page, browser, baseURL }) => {
  test.setTimeout(120_000);
  const worker = await unstable_dev("party/room.ts", {
    port: 0, persist: false, logLevel: "error",
    experimental: { disableExperimentalWarning: true, disableDevRegistry: true },
  });
  const other = await browser.newPage({ baseURL, viewport: { width: 1280, height: 800 } });
  try {
    await page.setViewportSize({ width: 1280, height: 800 });
    const guests = [page, other];
    const tavern = { source: "music-box", muted: true, musicBoxTrackId: "silent-night" };
    await Promise.all(guests.map(async (guest, i) => {
      await connectToParty(guest, worker.port);
      await observeWorld(guest);
      await guest.addInitScript(({ i, key, tavern }) => {
        const start = OscillatorNode.prototype.start;
        window.vinylNotes = 0;
        OscillatorNode.prototype.start = function (time) {
          window.vinylNotes++;
          start.call(this, time);
        };
        const name = i ? "Cedar" : "Maple";
        localStorage.setItem("cozy-cafe:guest-profile:v1", JSON.stringify({ name }));
        localStorage.setItem("cozy-cafe:vinyl:v1", JSON.stringify(tavern));
        localStorage.setItem("cozy-cafe:music-volume", "0.32");
        sessionStorage.setItem(key, JSON.stringify({
          name, savedAt: Date.now(), roomSlug: "arcade", position: [i ? 1.04 : -0.54, 0, -0.84],
          rotationY: i ? -0.25 : 0.25, color: i ? "#357e73" : "#b54936", hatColor: "#ca6b36",
          avatarId: i ? "snow-fox" : "honey-bear",
        }));
      }, { i, key: RELOAD_SNAPSHOT_KEY, tavern });
      await guest.goto("/?room=arcade&style=2", { waitUntil: "domcontentloaded" });
      await waitForParty(guest, "arcade", 30_000);
      await guest.waitForFunction(() => {
        const scene = window.cafeScene;
        const players = scene?.getObjectByName("players:arcade")?.children;
        return scene?.getObjectByName("disco-floor") && players?.length === 2 &&
          players.every(p => p.getObjectByName("pose")!.position.y > 0.06);
      });
      expect(await guest.evaluate(() => {
        const dancers: string[] = [];
        window.cafeScene.getObjectByName("disco-floor")!.traverse(({ name }) => {
          if (name.startsWith("dancer:")) dancers.push(name);
        });
        return dancers;
      })).toEqual([]);
    }));
    await page.keyboard.press("e");
    const menu = page.getByRole("dialog", { name: "Arcade Disco" });
    await expect(menu).toContainText("Stand on the glowing tiles to dance.");
    await menu.getByRole("button", { name: /Winter Hearth Waltz/ }).click();
    await expect(other.getByRole("button", { name: "Open Arcade Disco · Winter Hearth Waltz" })).toBeVisible();
    await menu.getByRole("slider").fill("86");
    await menu.getByRole("button", { name: "Listen", exact: true }).click();
    await menu.getByRole("slider").fill("48");
    await menu.getByRole("button", { name: "Close" }).click();
    await expect(page.getByRole("button", { name: "Mute arcade music", exact: true })).toBeVisible();
    await expect(other.getByRole("button", { name: "Unmute arcade music" })).toBeVisible();
    await other.getByRole("button", { name: /Open Arcade Disco/ }).click();
    await other.getByRole("button", { name: /Jingle Bells/ }).click();
    await expect(page.getByRole("button", { name: "Open Arcade Disco · Jingle Bells" })).toBeVisible();
    await expect(other.getByRole("button", { name: /Jingle Bells/, pressed: true })).toBeVisible();
    const notes = () => page.evaluate(() => window.vinylNotes);
    const before = await notes();
    await expect.poll(notes, { timeout: 10_000 }).toBeGreaterThan(before);
    await page.screenshot({ path: "smoke-screenshots/arcade-dance.png" });
    await other.screenshot({ path: "smoke-screenshots/arcade-requests.png" });
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem("cozy-cafe:vinyl:v1")!))).toEqual(tavern);
    expect(await page.evaluate(() => localStorage.getItem("cozy-cafe:music-volume"))).toBe("0.32");
    await page.keyboard.down("s");
    await page.waitForFunction(() => window.cafeScene.getObjectByName("local-player")!.position.z > 0.3);
    await page.keyboard.up("s");
    await page.waitForFunction(() => window.cafeScene.getObjectByName("local-player")!.getObjectByName("pose")!.position.y === 0);
    await openRooms(page);
    await page.getByRole("navigation", { name: "Switch room" }).getByRole("button", { name: /Hearth & Mug Tavern/ }).click();
    await waitForParty(page, "tavern", 30_000);
    await expect(page.getByRole("group", { name: "Now playing in the room" })).toHaveCount(0);
    await expect(other.getByRole("button", { name: /Jingle Bells/, pressed: true })).toBeVisible();
    await openRooms(page);
    await page.getByRole("button", { name: "Backroom Arcade", exact: true }).click();
    await waitForParty(page, "arcade", 30_000);
    await expect(page.getByRole("button", { name: "Unmute arcade music" })).toBeVisible();
  } finally {
    await other.close();
    await worker.stop();
  }
});

import { expect, test } from "@playwright/test";
import type { Scene } from "three";
import type { ClientMessage, Vec3 } from "../party/protocol";
import { ALL_ROOMS } from "../src/core/generated-content";
import type { RoomDefinition } from "../src/sdk/types";

interface Frame {
  room: string;
  guests: number;
  position: Vec3;
  facing: number;
  lift: number;
  camera: Vec3;
  yaw: number;
  pitch: number;
}

declare global {
  interface Window {
    roomFrames: Frame[];
  }
}

// At this aspect the follow camera uses its unscaled height and distance.
test.use({ viewport: { width: 890, height: 500 } });

test("a deep link, corner walk and seated room change land at spawn on the first frame", async ({ page }) => {
  test.setTimeout(90_000);
  const tavern = ALL_ROOMS.find((room) => room.slug === "tavern")!;
  const arcade = ALL_ROOMS.find((room) => room.slug === "arcade")!;

  // Read the transforms Three actually rendered. A settled screenshot or
  // socket position alone misses a one-frame ghost, glide or seated pose.
  await page.addInitScript(() => {
    const observer = new EventTarget();
    Object.assign(window, { __THREE_DEVTOOLS__: observer, roomFrames: [] });
    observer.addEventListener("observe", (event) => {
      const scene = (event as CustomEvent<Scene>).detail;
      if (!scene.isScene) return;
      scene.onAfterRender = (_renderer, _scene, camera) => {
        const players = scene.children.find((child) => child.name.startsWith("players:"));
        const bear = players?.getObjectByName("local-player");
        if (!players || !bear) return;
        window.roomFrames.push({
          room: players.name.slice("players:".length),
          guests: players.children.length,
          position: bear.position.toArray(),
          facing: bear.rotation.y,
          lift: bear.getObjectByName("pose")!.position.y,
          camera: camera.position.toArray(),
          yaw: camera.rotation.y,
          pitch: camera.rotation.x,
        });
      };
    });
  });

  // Populate the first tavern visit, then withhold welcome in both rooms.
  // Leaving must clear remote players without help from the next socket.
  const joins: Vec3[] = [];
  await page.routeWebSocket(/\/parties\/cozy-room-server\//, (socket) => {
    socket.onMessage((data) => {
      const message = JSON.parse(String(data)) as ClientMessage;
      if (message.type !== "join") return;
      joins.push(message.position!);
      if (joins.length === 2) {
        const guest = { ...message, id: "visitor", name: "Jun", position: [2, 0, 0], joinedAt: 1 };
        socket.send(JSON.stringify({
          type: "welcome", selfId: "me", players: { visitor: guest }, recentChat: [], roomState: {},
        }));
      }
    });
  });

  async function checkSpawn(room: RoomDefinition, withVisitor = false) {
    await page.waitForFunction((slug) => window.roomFrames.at(-3)?.room === slug, room.slug);
    const frames = await page.evaluate(() => window.roomFrames.splice(0));
    if (joins.length === 1) expect(frames[0].room).toBe(arcade.slug);
    const [x, y, z] = room.spawnPosition;
    for (const frame of frames.filter((frame) => frame.room === room.slug)) {
      expect(frame.position).toEqual(room.spawnPosition);
      expect(frame.facing).toBe(0);
      expect(frame.lift).toBe(0);
      expect(frame.camera[0]).toBeCloseTo(x, 6);
      expect(frame.camera[1]).toBeCloseTo(y + 8.4, 6);
      expect(frame.camera[2]).toBeCloseTo(z + 14.65, 6);
      expect(frame.yaw).toBe(0);
      expect(frame.pitch).toBeCloseTo(room === tavern ? -0.368 : -0.395);
      if (!withVisitor) expect(frame.guests).toBe(1);
    }
    await expect(page.getByTestId("guest-count")).toHaveText(withVisitor ? "2 guests" : "1 guest");
    await expect(page.getByRole("button", { name: /Stand/ })).toHaveCount(0);
  }

  async function switchTo(room: RoomDefinition) {
    await page.getByRole("button", { name: "Menu", exact: true }).click();
    await page.getByRole("navigation", { name: "Switch room" })
      .getByRole("button", { name: room.title, exact: true }).click();
    await expect(page.getByRole("heading", { name: room.title })).toBeVisible();
  }

  await page.goto("/?room=arcade&style=1", { waitUntil: "domcontentloaded" });
  await checkSpawn(arcade);
  await switchTo(tavern);
  await checkSpawn(tavern, true);
  await page.keyboard.down("s");
  await page.waitForFunction((z) => window.roomFrames.at(-1)?.position[2] === z, tavern.bounds.maxZ);
  await page.keyboard.up("s");
  await page.keyboard.down("d");
  await page.waitForFunction((x) => window.roomFrames.at(-1)?.position[0] === x, tavern.bounds.maxX);
  expect(await page.evaluate(() => window.roomFrames.at(-1)?.position))
    .toEqual([tavern.bounds.maxX, 0, tavern.bounds.maxZ]);
  // Switch with a direction held to catch input leaking into the next room.
  await switchTo(arcade);
  await checkSpawn(arcade);
  await page.keyboard.up("d");

  await page.keyboard.down("s");
  await page.waitForFunction((z) => (window.roomFrames.at(-1)?.position[2] ?? 0) > z, arcade.spawnPosition[2]);
  await page.keyboard.up("s");
  const firstStep = await page.evaluate((z) =>
    window.roomFrames.find((frame) => frame.position[2] !== z)!.position, arcade.spawnPosition[2]);
  expect(firstStep[0]).toBe(arcade.spawnPosition[0]);
  expect(firstStep[2] - arcade.spawnPosition[2]).toBeGreaterThan(0);
  expect(firstStep[2] - arcade.spawnPosition[2]).toBeLessThan(0.35);
  await switchTo(tavern);
  await checkSpawn(tavern);

  // Approach the bar stools. The diagonal toward the bistro table
  // also puts the guestbook candle in reach of E.
  await page.keyboard.down("d");
  await page.keyboard.down("w");
  // Stop as soon as a stool comes into reach. Its prompt stays quiet in motion.
  const approaching = page.locator('button[data-target^="seat:bar-counter."][aria-keyshortcuts="E"]');
  await expect(approaching).toHaveCSS("opacity", "0", { timeout: 15_000 });
  await page.keyboard.up("d");
  await page.keyboard.up("w");
  const sit = page.getByRole("button", { name: "Sit", exact: true });
  await expect(sit).toBeVisible({ timeout: 15_000 });
  await expect(sit).toHaveAttribute("aria-keyshortcuts", "E");
  await expect(sit).toHaveCSS("opacity", "1");
  await page.keyboard.press("e");
  await page.waitForFunction(() => (window.roomFrames.at(-1)?.lift ?? 0) > 0.4);
  await switchTo(arcade);
  await checkSpawn(arcade);
  await expect.poll(() => joins).toEqual(
    [arcade, tavern, arcade, tavern, arcade].map((room) => room.spawnPosition),
  );
});

import { expect, test, type Page } from "@playwright/test";
import { unstable_dev } from "wrangler";
import { finish, gate, spacing, type Run } from "../src/content/interactables/toboggan/course";
import { createGame } from "../src/content/interactables/toboggan/game";
import { displayLane } from "../src/content/interactables/toboggan/slope";
import { RELOAD_SNAPSHOT_KEY } from "../src/core/features/presence/reloadSnapshot";
import { connectToParty, observeWorld, waitForParty } from "./world";

test("every course has a continuous bell line; bumps cost just one gate", () => {
  for (let route = 0; route < 16; route++) {
    let lane = 2;
    for (let i = 0; i < finish / spacing - 1; i++) {
      const row = gate(i, route);
      expect(row).toMatch(/^[.BTRLS]{5}$/);
      const next = row.indexOf("B");
      expect(next).toBeGreaterThanOrEqual(0);
      expect(Math.abs(next - lane)).toBeLessThanOrEqual(1);
      lane = next;
    }
  }
  const solo = createGame();
  expect((solo.snapshot() as Run).blue).toBeNull();
  for (let i = 0; i < 20; i++) solo.step(0.1, 0);
  expect(solo.score).toBe(30);
  for (let i = 0; i < 20; i++) solo.step(0.1, 0);
  expect(solo.score).toBe(30);
  for (let i = 0; i < 20; i++) solo.step(0.1, 0);
  expect(solo.score).toBe(40);
});

test("independent sleds can share bells and finish together or win outright", () => {
  for (const target of ["p1", "p2", "draw"]) {
    const round = createGame({ players: 2 });
    for (let i = 0; !round.finished && i < 2400; i++) {
      const { distance, route, red, blue } = round.snapshot() as Run;
      const index = Math.floor(distance / spacing);
      const bell = index < 24 ? gate(index, route).indexOf("B") : 2;
      round.step(1 / 60, target === "p2" ? -1 : Math.sign(bell - red.lane),
        target === "p1" ? 1 : Math.sign(bell - blue!.lane));
    }
    expect(round.finished).toBe(true);
    expect(round.winner).toBe(target);
    expect(round.score).toBe(720);
    if (target !== "p2") expect(round.p1Score).toBe(720);
    if (target !== "p1") expect(round.p2Score).toBe(720);
    expect((round.snapshot() as Run).distance).toBe(500);
  }
});

test("overlapping sleds stay distinct and inside their scored lanes", () => {
  for (const [red, blue] of [[2.49, 2.49], [1.51, 1.5], [2.49, 2.5], [3.51, 3.49], [0, 0], [4, 4]]) {
    const first = displayLane(red, blue, false);
    const second = displayLane(blue, red, true);
    expect(Math.abs(first - Math.round(red))).toBeLessThan(0.5);
    expect(Math.abs(second - Math.round(blue))).toBeLessThan(0.5);
    expect(Math.abs(first - second)).toBeGreaterThan(0.6);
  }
});

function game(page: Page) {
  const dialog = page.getByRole("dialog", { name: "Toboggan Run" });
  const pad = dialog.getByRole("group", { name: "Game controls" });
  return { dialog, key: (name: string) => pad.getByRole("button", { name, exact: true }) };
}

test.describe("touch", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

  test("tap the town-square sled, ride solo offline and pause", async ({ page }) => {
    await observeWorld(page);
    await page.routeWebSocket("**/parties/**", socket => socket.close());
    await page.addInitScript(key => {
      sessionStorage.setItem(key, JSON.stringify({
        roomSlug: "town-square", position: [2.65, 0, -0.65], rotationY: Math.PI,
        name: "Maple", avatarId: "honey-bear", savedAt: Date.now(),
        color: "#387779", hatColor: "#97435a",
      }));
    }, RELOAD_SNAPSHOT_KEY);
    await page.goto("/?room=town-square", { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => !!window.cafeScene?.getObjectByName("halo:toboggan"));
    const ride = page.getByRole("button", { name: /Ride the toboggan/ });
    await expect(ride).toBeInViewport();
    await ride.tap();
    const { dialog, key } = game(page);
    await key("Join").tap();
    await key("Start").tap();
    await key("Start Solo").tap();
    await expect(dialog).toContainText("PTS 00030", { timeout: 10_000 });
    await key("Right").tap();
    await key("Pause").tap();
    await expect(dialog.getByRole("status")).toHaveText("Paused");
    // The shared arcade controls debounce the pause/resume toggle for 200 ms.
    await page.waitForTimeout(210);
    await key("Resume").tap();
    await expect(key("Pause")).toBeEnabled();
  });
});

test("two guests share scores, the result and a rematch on PartyServer", async ({ page, browser }) => {
  test.setTimeout(120_000);
  const worker = await unstable_dev("party/room.ts", {
    port: 0, persist: false, logLevel: "error",
    experimental: { disableExperimentalWarning: true, disableDevRegistry: true },
  });
  const friend = await browser.newPage({ viewport: { width: 390, height: 580 } });
  try {
    let mirrored: Run | undefined;
    friend.on("websocket", socket => socket.on("framereceived", ({ payload }) => {
      const msg = JSON.parse(String(payload));
      if (msg.type === "ns_event" && msg.namespace === "toboggan" && msg.event === "snap") {
        mirrored = msg.payload.data;
      }
    }));
    await Promise.all([page, friend].map(async (guest, i) => {
      await connectToParty(guest, worker.port);
      await guest.addInitScript(name => {
        localStorage.setItem("cozy-cafe:guest-profile:v1", JSON.stringify({ name }));
      }, i ? "Cedar" : "Maple");
      await guest.goto("/?room=town-square&open=toboggan");
      await waitForParty(guest, "town-square");
    }));
    const host = game(page);
    const guest = game(friend);
    await host.key("Join").click();
    await guest.key("Join P2").click();
    await expect(host.dialog).toContainText("Cedar");
    await host.key("Start").click();
    await expect(guest.key("Playing P2")).toBeVisible();
    await page.keyboard.down("ArrowLeft");
    await friend.keyboard.down("ArrowRight");
    await expect.poll(() => [mirrored?.red.lane, mirrored?.blue?.lane], { timeout: 10_000 }).toEqual([0, 4]);
    await expect(guest.dialog).toContainText(/P1 \d+ · P2 [1-9]/, { timeout: 20_000 });
    await page.screenshot({ path: "smoke-screenshots/toboggan-race.png" });
    const outcome = host.dialog.getByRole("status");
    await expect(outcome).toContainText(/(P[12] wins!|Draw!) \d+–\d+ · \d+ pts/, { timeout: 75_000 });
    await page.keyboard.up("ArrowLeft");
    await friend.keyboard.up("ArrowRight");
    await expect(guest.dialog.getByRole("status")).toHaveText(await outcome.innerText());
    await guest.key("Rematch").click();
    await expect(outcome).toContainText("wants a rematch!");
    await host.key("Rematch").click();
    await expect(guest.key("Playing P2")).toBeVisible();
    await expect(guest.dialog).toContainText("P1 0 · P2 0");
  } finally {
    await friend.close();
    await worker.stop();
  }
});

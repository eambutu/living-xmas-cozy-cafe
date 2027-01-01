import { expect, test, type Page } from "@playwright/test";
import { once } from "node:events";
import { unstable_dev } from "wrangler";
import type { DirectionalLight } from "three";
import { factory } from "../src/content/interactables/world-feed/factory";
import { ALL_INTERACTABLES, ALL_ROOMS } from "../src/generated-content";
import { buildFloor, canStand, doorwayArrival, stationRoute, walk } from "../src/core/floor";
import { repoUrl, type WorldFeed } from "../src/sdk/worldFeed";
import { visit } from "./basement-helpers";
import { connectToParty, project, waitForParty, watchRender } from "./world";
import { confirmGitHubPost } from "./github-write";

test("Idea Drop replaces the launchpad and leaves the old postbox site walkable", () => {
  const room = ALL_ROOMS.find(room => room.slug === "basement")!;
  const items = ALL_INTERACTABLES.filter(item => item.roomSlug === room.slug);
  expect(items.some(item => item.slug === "agent-launchpad")).toBe(false);
  expect(items.filter(item => item.slug === "idea-intake")).toMatchObject([
    { position: [-4.43, 0, -0.66] },
  ]);
  const floor = buildFloor(room, items);
  expect(canStand([-4.43, 0, -0.66], floor)).toBe(false);
  expect(canStand([-5.65, 0, -0.66], floor)).toBe(true);
  expect(canStand([-2.94, 0, 4.51], floor)).toBe(true);
});

test("the stairwell, spawn and Idea Drop approach are clear of solid equipment", () => {
  const room = ALL_ROOMS.find(room => room.slug === "basement")!;
  const floor = buildFloor(room, ALL_INTERACTABLES.filter(item => item.roomSlug === room.slug));
  const mat = doorwayArrival(room, "tavern", floor)!;
  expect(canStand(mat.position, floor)).toBe(true);
  expect(canStand(room.spawnPosition, floor)).toBe(true);
  expect(walk([0, 0, 3], 0, -5, floor)[2]).toBeCloseTo(1.75);
  for (const obstacle of floor.obstacles) expect(canStand([obstacle.x, 0, obstacle.z], floor)).toBe(false);
  expect(floor.seats.some(seat => seat.id.startsWith("cloud-pod"))).toBe(false);
  const approach: [number, number, number] = [-3.86, 0, 0.76];
  expect(canStand(approach, floor)).toBe(true);
  expect(stationRoute(mat.position, approach, floor)).not.toBeNull();
  expect(stationRoute(room.spawnPosition, approach, floor)).not.toBeNull();
});

test.describe("basement disco ball on a phone", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
  let worker: Awaited<ReturnType<typeof unstable_dev>>;
  test.beforeAll(async () => {
    worker = await unstable_dev("party/room.ts", {
      port: 0, persist: false, logLevel: "error",
      experimental: { disableExperimentalWarning: true, disableDevRegistry: true },
    });
  });
  test.afterAll(() => worker?.stop());

  test("the disco impact stays above the receipt from the left of Idea Drop", async ({ page }) => {
    await connectToParty(page, worker.port);
    const prompt = "Hang paper stars by the fireplace";
    await page.route("**/api/github/intake", route => route.fulfill({ json: {
      mode: "created", number: 123, issueUrl: repoUrl + "/issues/123", queued: false, author: "Guest", snippet: prompt,
    } }));
    await visit(page, "basement", [-5.58, 0, -0.66]);
    await page.getByRole("button", { name: "Prompt a Change" }).tap();
    await page.getByLabel("Your idea").fill(prompt);
    const impact = await watchRender(page, "disco finish", (scene, camera) => {
      const ring = scene.getObjectByName("idea-impact");
      const sheet = document.querySelector('[data-overlay="idea-intake"]');
      if (!ring?.visible || !sheet || ring.position.y < 3) return false;
      const point = ring.position.clone().project(camera);
      return Math.abs(point.x) < 0.85 && point.y < 0.85 &&
        (1 - point.y) * innerHeight / 2 < sheet.getBoundingClientRect().top;
    });
    await page.getByRole("button", { name: "Send request to factory" }).tap();
    await confirmGitHubPost(page);
    await impact();
  });

  test("tapping the globe grows it above the aisle, then bursts into sparkles", async ({ page }) => {
    test.setTimeout(120_000);
    await connectToParty(page, worker.port);
    // Hold the first request to separate instant input feedback from confirmed growth.
    let release!: () => void;
    const delayed = new Promise<void>(resolve => { release = resolve; });
    await page.routeWebSocket("**/parties/cozy-room-server/**", socket => {
      const server = socket.connectToServer();
      socket.onMessage(async raw => {
        const msg = JSON.parse(String(raw));
        if (msg.type === "ns_state_set" && msg.key === "discoBall") await delayed;
        server.send(raw);
      });
    });
    await visit(page);
    await waitForParty(page, "basement");
    await expect(page.getByTestId("room-veil")).toHaveCSS("opacity", "0", { timeout: 20_000 });
    await page.waitForFunction(() => !!window.cafeScene.getObjectByName("basement-disco-ball"));
    const center = await page.evaluate(() => {
      const ball = window.cafeScene.getObjectByName("basement-disco-ball")!;
      return ball.getWorldPosition(ball.position.clone()).toArray();
    });
    expect(center[1] - 0.43 * 1.05 ** 16).toBeGreaterThan(2.68);
    const point = await project(page, center);
    const radius = () => page.evaluate(() => window.cafeScene.getObjectByName("basement-disco-ball")!.scale.x);
    const tapped = await watchRender(page, "tap", scene => !!scene.getObjectByName("disco-tap")?.visible);
    const confirmed = await watchRender(page, "growth", scene => !!scene.getObjectByName("disco-growth")?.visible);
    await page.touchscreen.tap(point.x, point.y);
    await tapped();
    expect(await radius()).toBe(0.43);
    const growthVisible = () => page.evaluate(() => window.cafeScene.getObjectByName("disco-growth")!.visible);
    expect(await growthVisible()).toBe(false);
    release();
    await confirmed();
    await expect.poll(radius).toBeCloseTo(0.43 * 1.05, 5);
    await page.screenshot({ path: "smoke-screenshots/basement-disco-phone.png" });
    const popped = await watchRender(page, "burst", scene =>
      !!scene.getObjectByName("disco-sparkles")?.visible && !!scene.getObjectByName("disco-growth")?.visible);
    for (let i = 1; i < 16; i++) await page.touchscreen.tap(point.x, point.y);
    await popped();
    await expect.poll(radius).toBe(0.43);
    await expect.poll(growthVisible).toBe(false);
  });
});

test("E takes the basement hatch to the upstairs mat and back", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 960, height: 540 });
  await visit(page, "tavern", [6.5, 0, 11.45]);
  for (const [target, slug] of [["to-basement", "basement"], ["upstairs", "tavern"]]) {
    const prompt = page.locator('[data-target="portal:' + target + '"]');
    await expect(prompt).toHaveAttribute("aria-keyshortcuts", "E");
    await expect(prompt).toHaveCSS("opacity", "1", { timeout: 20_000 });
    await page.keyboard.press("e");
    await page.waitForFunction(slug => !!window.cafeScene.getObjectByName("players:" + slug), slug);
    await expect(page.getByTestId("room-veil")).toHaveCSS("opacity", "0", { timeout: 20_000 });
  }
});

test("wall, holo inspection and Idea Drop respond to clicks", async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.setViewportSize({ width: 1600, height: 900 });
  const response = page.waitForResponse("**/api/github/feed");
  await visit(page);
  const feed: WorldFeed = await (await response).json();
  const click = async (x: number, y: number, z: number) => {
    const point = await project(page, [x, y, z]);
    await page.mouse.click(point.x, point.y);
  };
  const capture = async (name: string) => {
    await page.mouse.move(1, 1);
    await page.screenshot({ path: "smoke-screenshots/basement-" + name + ".png" });
  };
  await page.waitForFunction(() => !!window.cafeScene.getObjectByName("world-feed-display"));
  await capture("wide");
  const originalCameraX = await page.evaluate(() => window.cafeCamera.position.x);
  await click(-2.8, 2.86, -4.7);
  const wall = page.getByRole("dialog", { name: "Devin World Feed" });
  await expect(wall).toBeVisible();
  const tabs = wall.getByRole("group", { name: "World feed", exact: true });
  await expect(tabs.getByRole("button", { name: /Health|Prompters/ })).toHaveCount(0);
  await expect(tabs.getByRole("combobox", { name: "Contributor" })).toBeVisible();
  const latest = feed.pulls[0];
  const taskLinks = wall.getByRole("article").getByRole("link", { name: "PR #" + latest.number + " ·" });
  await expect(taskLinks.first()).toHaveAttribute("href", latest.url);
  await expect(wall.getByRole("link", { name: /^(Recently updated|Archived) PR #/ })).toHaveCount(0);
  const pipeline = wall.getByRole("combobox", { name: "Stage", exact: true });
  for (const [stage, items] of Object.entries(factory(feed).lanes)) {
    await expect(pipeline.getByRole("option", { name: `${stage} (${items.length})`, exact: true })).toBeAttached();
  }
  await capture("feed");
  await expect(tabs.getByRole("combobox", { name: "View" })).toHaveValue("Group by stage");
  await expect(wall.getByRole("button", { name: "Propose an Idea", exact: true })).toBeVisible();
  if (feed.issues.length) {
    const { number, area } = feed.issues[0];
    await expect(wall.getByRole("button", { name: area, exact: true })).toHaveCount(0);
    // Live guidance such as “No action” can appear between the number and badge.
    const summary = wall.getByRole("article").getByRole("button", { name: `#${number} ` });
    await expect(summary.getByText(area, { exact: true })).toBeVisible();
  }
  await page.keyboard.press("Escape");
  // The stage counts are part of the TV, not a separate mode switch.
  await page.waitForFunction(x => Math.abs(window.cafeCamera.position.x - x) < 0.05, originalCameraX);
  await click(3.07, 3.68, -4.61);
  await expect(wall).toBeVisible();
  const view = tabs.getByRole("combobox", { name: "View" });
  await expect(view).toHaveValue("Group by stage");
  await view.selectOption("Sort by recent activity");
  await expect(view).toHaveValue("Sort by recent activity");
  await view.selectOption("Group by stage");
  await expect(pipeline).toBeVisible();
  await page.keyboard.press("Escape");
  for (const mode of ["Building", "Queued", "Shipped"]) {
    await click(2.06, 1.22, -0.34);
    await page.waitForFunction(mode => !!window.cafeScene.getObjectByName("hologram:" + mode), mode);
  }
  await click(-4.43, 1.83, -0.66);
  await expect(page.getByRole("dialog", { name: "Prompt a Change" })).toBeVisible();
  expect(errors).toEqual([]);
});

test("rapid legacy console replies stay local after the first room celebration", async () => {
  const worker = await unstable_dev("party/room.ts", {
    port: 0, persist: false, logLevel: "error",
    experimental: { disableExperimentalWarning: true, disableDevRegistry: true },
  });
  const url = "ws://127.0.0.1:" + worker.port + "/parties/cozy-room-server/basement";
  const operator = new WebSocket(url);
  const peer = new WebSocket(url);
  const replies: string[][] = [[], []];
  try {
    await Promise.all([operator, peer].map(async (socket, i) => {
      socket.addEventListener("message", event => {
        const frame = JSON.parse(event.data);
        if (frame.type === "ns_event") replies[i].push(frame.payload);
      });
      await once(socket, "open");
      socket.send(JSON.stringify({ type: "join", name: i ? "Guest" : "Maple" }));
    }));
    for (const payload of ["unknown", "ship", "coffee", "meow"]) {
      operator.send(JSON.stringify({ type: "ns_event", namespace: "devin-console", event: "celebrate", payload }));
    }
    // An unrelated event marks the end of the sequence on both sockets.
    operator.send(JSON.stringify({ type: "ns_event", namespace: "test", event: "marker", payload: "end" }));
    await expect.poll(() => replies).toEqual([["ship", "coffee", "meow", "end"], ["ship", "end"]]);
  } finally {
    operator.close();
    peer.close();
    await worker.stop();
  }
});

test("vault fades for both the switch operator and a later arrival", async ({ page, context }) => {
  test.setTimeout(120_000);
  const worker = await unstable_dev("party/room.ts", {
    port: 0, persist: false, logLevel: "error",
    experimental: { disableExperimentalWarning: true, disableDevRegistry: true },
  });
  const level = (page: Page) => page.evaluate(() =>
    (window.cafeScene.getObjectByName("vault-light") as DirectionalLight).intensity);
  try {
    await connectToParty(page, worker.port);
    await visit(page, "basement", [-5.84, 0, 0.59]);
    const toggle = page.locator('[data-target="vault-glow"]');
    await expect(toggle).toHaveAttribute("aria-keyshortcuts", "E");
    await page.keyboard.press("e");
    await expect.poll(() => level(page), { timeout: 15000 }).toBeCloseTo(0.47);
    const peer = await context.newPage();
    await connectToParty(peer, worker.port);
    await visit(peer);
    await expect.poll(() => level(peer), { timeout: 15000 }).toBeCloseTo(0.47);
    await peer.screenshot({ path: "smoke-screenshots/basement-night.png" });
    await page.getByTestId("world-canvas").locator("canvas").hover({ position: await project(page, [-6.52, 1.19, 0.28]) });
    await toggle.click();
    await expect.poll(() => level(peer), { timeout: 15000 }).toBeCloseTo(2.17);
  } finally {
    await worker.stop();
  }
});

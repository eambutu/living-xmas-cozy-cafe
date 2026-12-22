import { expect, test, type Page } from "@playwright/test";
import { parseIssue } from "../src/app/api/github/feed/parse";
import { ALL_INTERACTABLES, ALL_ROOMS } from "../src/generated-content";
import { buildFloor, canStand, stationRoute, toWorld } from "../src/core/floor";
import { dockStock, sortMail, stops, transfers } from "../src/content/interactables/factory-floor/mail";
import { boxColor, rack } from "../src/content/interactables/factory-floor/workshop";
import { Model } from "../src/sdk/model";
import { repoUrl, sampleFeed, type WorldFeed } from "../src/sdk/worldFeed";
import { visit } from "./basement-helpers";
import { pauseBeforeWalking, project } from "./world";

function factoryFeed(): WorldFeed {
  const issue = (number: number, title: string, labels: string[]) => parseIssue({
    number, title, labels, state: "open", updated_at: "2026-12-20T04:51:38Z",
  })[0];
  return {
    sampleIssues: false, samplePulls: false,
    issues: [
      issue(61, "Snowflake mail", ["intake"]),
      issue(62, "A cocoa cart", ["status:triage"]),
      issue(63, "Rooftop garden", ["roadmap", "status:ready"]),
      issue(64, "Lantern walk", ["roadmap", "status:in-progress"]),
    ],
    pulls: [
      { ...sampleFeed.pulls[0], number: 65, url: repoUrl + "/pull/65", title: "Warm the hearth", state: "open", merged: false, checks: "running" },
      { ...sampleFeed.pulls[1], title: "Winter bells" },
    ],
  };
}

test("factory parcels follow the same issue and PR through linked work and merges", () => {
  const feed = factoryFeed();
  const start = sortMail(feed);
  expect(Object.values(start).map(lane => lane.map(t => t.key))).toEqual([
    ["idea-61"], ["idea-62"], ["idea-63"], ["idea-64"], ["pr-65"], ["pr-42"], [],
  ]);
  feed.pulls[0].linkedIssues = [63];
  feed.pulls[0].draft = true;
  const drafts = sortMail(feed);
  expect(drafts.building.map(t => t.key)).toEqual(["idea-63", "idea-64", "pr-65"]);
  expect(transfers(start, drafts)).toMatchObject([{ from: 2, to: 3 }, { from: 4, to: 3 }]);
  const pending = transfers(start, drafts);
  expect(dockStock(drafts, 3, pending).mail.map(t => t.key)).toEqual(["idea-63", "idea-64"]);
  expect(dockStock(drafts, 4, pending).outbound).toMatchObject([
    { key: "pr-65", detail: "Leaving for Building · Draft" },
  ]);
  expect(dockStock(drafts, 3, pending.slice(1)).arrival?.ticket.key).toBe("pr-65");
  expect(dockStock(drafts, 4, pending.slice(1)).outbound).toEqual([]);
  expect(transfers(drafts, sortMail(feed), pending)).toEqual(pending);
  feed.pulls[0].draft = false;
  const review = sortMail(feed);
  // The PR is still at Review, so returning there cancels its queued trip.
  expect(transfers(drafts, review, pending)).toEqual([
    { from: 3, to: 4, ticket: review.review[0] },
  ]);
  expect(review.review.map(t => t.key)).toEqual(["idea-63", "pr-65"]);
  Object.assign(feed.pulls[0], { merged: true, state: "closed" });
  Object.assign(feed.issues[2], { state: "closed", status: "Shipped" });
  const shipped = sortMail(feed);
  const rerouted = transfers(drafts, shipped, pending);
  expect(rerouted).toMatchObject([
    { from: 3, to: 5, ticket: { key: "idea-63" } },
    { from: 4, to: 5, ticket: { key: "pr-65" } },
  ]);
  expect(dockStock(shipped, 4, rerouted).outbound[0].detail).toContain("Leaving for Merged");
  expect(transfers(review, sortMail(feed))).toMatchObject([{ from: 4, to: 5 }, { from: 4, to: 5 }]);
  expect(transfers(start, sortMail({ ...feed, sampleIssues: true, samplePulls: true }))).toEqual([]);
});

test("factory queue requires an explicit ready label, not just the default queue", () => {
  const feed = factoryFeed();
  feed.issues[2].labels = ["roadmap"];
  const line = sortMail(feed);
  expect(line.ready).toEqual([]);
  expect(line.triage.map(t => t.key)).toContain("idea-63");
});

test("factory floor leaves the former signpost clear and each machine reachable from spawn", () => {
  const room = ALL_ROOMS.find(room => room.slug === "basement")!;
  const items = ALL_INTERACTABLES.filter(item => item.roomSlug === room.slug);
  const floor = buildFloor(room, items);
  expect(items.some(item => item.slug === "devin-console")).toBe(false);
  expect(canStand([4.43, 0, -0.66], floor)).toBe(true);
  const line = items.find(item => item.slug === "factory-floor")!;
  const formerSign: [number, number, number] = [4.35, 0, -1.74];
  expect(canStand(formerSign, floor)).toBe(true);
  expect(stationRoute(room.spawnPosition, formerSign, floor)).not.toBeNull();
  expect(Math.hypot(line.position[0] - formerSign[0], line.position[2] - formerSign[2]))
    .toBeGreaterThan(line.interactionRadius!);
  expect(line.stations).toHaveLength(7);
  for (const station of line.stations!) {
    expect(canStand(toWorld(line.position, station.position), floor)).toBe(false);
    expect(stationRoute(room.spawnPosition, toWorld(line.position, station.approach), floor)).not.toBeNull();
  }
});

test("factory racks fit a box for every waiting ticket below the belt", () => {
  const ticket = sortMail(factoryFeed()).ready[0];
  for (const count of [1, 9, 60, 90]) {
    const model = new Model("holiday");
    rack(model, Array.from({ length: count }, (_, i) => ({ ...ticket, key: "idea-" + i })));
    const boxes = model.parts.get("box")!.filter(({ color }) => "#" + color.getHexString() === boxColor(ticket));
    const centers = new Set(boxes.map(({ matrix }) => matrix.elements.slice(12, 14).join(",")));
    expect(centers.size).toBe(count);
    expect(boxes.every(({ matrix: { elements: e } }) =>
      Math.abs(e[12]) + e[0] / 2 <= 0.86 && e[13] + e[5] / 2 < 0.68)).toBe(true);
  }
});

async function visitFactory(page: Page, feed = factoryFeed()) {
  const declined = { ...feed.issues[0], number: 66, title: "Summer picnic", state: "closed", status: "Declined", url: repoUrl + "/issues/66" };
  await page.route("**/api/github/feed", route => route.fulfill({ json: { ...feed, issues: [...feed.issues, declined] } }));
  await page.routeWebSocket("**:1999/parties/**", () => {});
  await visit(page, "basement", [15.48, 0, 2.74]);
  await page.waitForFunction(() => !!window.cafeScene.getObjectByName("parcel:idea-66"));
  await expect(page.getByTestId("room-veil")).toHaveCSS("opacity", "0", { timeout: 20_000 });
}

test("factory robots receive a moving idea on a real stage change and idle at empty docks", async ({ page }) => {
  test.setTimeout(90_000);
  await page.clock.install();
  const feed = factoryFeed();
  await visitFactory(page, feed);
  await pauseBeforeWalking(page);
  feed.issues[2].status = "In Progress";
  feed.issues[2].labels = ["roadmap", "status:in-progress"];
  await page.clock.fastForward(60_000);

  const advance = async (ms: number) => {
    await page.clock.fastForward(ms);
    return page.evaluate(() => {
      const dock = window.cafeScene.getObjectByName("dock:building")!;
      return {
        x: dock.getObjectByName("parcel:idea-63")?.parent?.position.x,
        z: dock.getObjectByName("parcel:idea-63")?.parent?.position.z,
        arm: dock.getObjectByName("arm:building")!.rotation.x,
      };
    });
  };
  await expect.poll(async () => (await advance(100)).x, { timeout: 15_000 }).toBeLessThan(-2);
  const front = await advance(16);
  const crossing = await advance(1300);
  expect(crossing.x).toBeGreaterThan(-2);
  expect(crossing.x).toBeLessThan(0);
  expect(crossing.arm).toBe(0);
  const arrived = await advance(2100);
  expect(arrived.x).toBeCloseTo(0);
  expect(front.z! - arrived.z!).toBeGreaterThan(0.65);
  expect(arrived.arm).toBeGreaterThan(0.1);
  expect(await page.evaluate(() => window.cafeScene.getObjectByName("arm:ready")!.rotation.x)).toBe(0);
});

test("factory floor opens a station's live manifest from its parcel", async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1760, height: 900 });
  const feed = factoryFeed();
  for (let i = 0; i < 6; i++) {
    feed.issues.push({ ...feed.issues[1], number: 70 + i, title: "Winter proposal " + i });
  }
  await visitFactory(page, feed);
  expect(await page.evaluate(ids => ids.every(id => {
    const robot = window.cafeScene.getObjectByName("robot:" + id);
    return robot?.children.length && window.cafeScene.getObjectByName("arm:" + id)?.children.length;
  }), stops.map(stop => stop.id))).toBe(true);
  await page.screenshot({ path: "smoke-screenshots/factory-floor.png" });
  const point = await project(page, [17.64, 1.49, -1.49]);
  await page.mouse.click(point.x, point.y);
  const sheet = page.getByRole("dialog", { name: "Tavern Factory" });
  await expect(sheet.getByRole("combobox")).toHaveValue("review", { timeout: 20_000 });
  await expect(sheet.getByRole("link", { name: /Warm the hearth/ })).toHaveAttribute("href", repoUrl + "/pull/65");
  await sheet.getByRole("combobox").selectOption("declined");
  await expect(sheet.getByRole("link", { name: /Summer picnic/ })).toHaveAttribute("href", repoUrl + "/issues/66");
});

test.describe("factory floor on a phone", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });
  test("tap a robot with reduced motion, inspect the issue and switch stations", async ({ page }) => {
    test.setTimeout(90_000);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await visitFactory(page);
    await page.screenshot({ path: "smoke-screenshots/factory-docks-phone.png" });
    expect(await page.evaluate(() => window.cafeScene.getObjectByName("arm:building")!.rotation.x)).toBe(0);
    const point = await project(page, [15.48, 2.5, -2.85]);
    await page.touchscreen.tap(point.x, point.y);
    const sheet = page.getByRole("dialog", { name: "Tavern Factory" });
    await expect(sheet.getByRole("combobox")).toHaveValue("building", { timeout: 20_000 });
    await expect(sheet.getByRole("link", { name: /Lantern walk/ })).toBeVisible();
    expect(await sheet.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await page.screenshot({ path: "smoke-screenshots/factory-phone.png" });
    await sheet.getByRole("combobox").selectOption("ready");
    await expect(sheet.getByRole("link", { name: /Rooftop garden/ })).toBeVisible();
    await sheet.getByRole("button", { name: "Close" }).tap();
    await expect(sheet).toBeHidden();
  });
});

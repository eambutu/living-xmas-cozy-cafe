import { expect, test, type Page } from "@playwright/test";
import { parseIssue } from "../src/app/api/github/feed/parse";
import { ALL_INTERACTABLES, ALL_ROOMS } from "../src/generated-content";
import { buildFloor, canStand, restorePosition, stationRoute, toWorld } from "../src/core/floor";
import { bays, dispatchSnapshot, dockStock, sortMail, stops, transfers } from "../src/content/interactables/factory-floor/mail";
import { hologram } from "../src/content/interactables/factory-floor/hologram";
import { assignSlots, boxColor, inspectionSlots, rack, rackGrid, slots } from "../src/content/interactables/factory-floor/workshop";
import { Model } from "../src/sdk/model";
import { repoUrl, sampleFeed, type WorldFeed } from "../src/sdk/worldFeed";
import { visit } from "./basement-helpers";
import { hoverPoint, pauseBeforeWalking, project } from "./world";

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
  // The queued PR never left Review. Its linked idea is filed without a second launch.
  expect(rerouted).toMatchObject([{ from: 4, to: 5, ticket: { key: "pr-65" } }]);
  expect(transfers(review, shipped)).toEqual(rerouted);
  expect(transfers(drafts, shipped)).toEqual([]);
  expect(transfers(shipped, shipped)).toEqual([]);
  expect(transfers(start, sortMail({ ...feed, sampleIssues: true, samplePulls: true }))).toEqual([]);
});

test("stale open snapshots cannot relaunch a shipped PR or suppress a different merge", () => {
  const feed = factoryFeed();
  const archived = sortMail(feed);
  const gap = dispatchSnapshot(archived, sortMail({ ...feed, pulls: feed.pulls.slice(0, 1) }));
  expect(gap.merged).toEqual(archived.merged);
  const fallback = dispatchSnapshot(gap, sortMail(sampleFeed));
  expect(fallback.merged.filter(ticket => ticket.kind === "PR")).toEqual(archived.merged);
  feed.pulls[1] = { ...feed.pulls[1], merged: false, state: "open" };
  const stale = sortMail(feed);
  let previous = dispatchSnapshot(fallback, stale);
  expect(transfers(archived, previous)).toEqual([]);
  previous = dispatchSnapshot(previous, stale);
  expect(transfers(previous, archived)).toEqual([]);
  for (const pull of feed.pulls) Object.assign(pull, { merged: true, state: "closed" });
  expect(transfers(previous, sortMail(feed))).toMatchObject([{ from: 4, to: 5, ticket: { key: "pr-65" } }]);
});

test("new shipments displace older drawers rather than growing the archive across feed gaps", () => {
  const feed = factoryFeed();
  const archived = sortMail(feed);
  const pulls = Array.from({ length: 50 }, (_, i) => ({ ...feed.pulls[1], number: 100 + i }));
  const next = sortMail({ ...feed, pulls });
  expect(dispatchSnapshot(archived, next).merged).toEqual(next.merged);
  const old = { ...feed.pulls[1], mergedAt: "2020-01-01T00:00:00Z", updatedAt: "2026-12-25T00:00:00Z" };
  expect(dispatchSnapshot(next, sortMail({ ...feed, pulls: [old] })).merged).toEqual(next.merged);
});

test("stale Review and draft rows preserve active and queued deliveries and their drawers", () => {
  const feed = factoryFeed();
  feed.pulls[1] = { ...feed.pulls[0], number: 67 };
  const review = sortMail(feed);
  const shipped = sortMail({ ...feed, pulls: feed.pulls.map(pull => ({ ...pull, merged: true, state: "closed" })) });
  const pending = transfers(review, shipped);
  expect(pending).toHaveLength(2);
  feed.pulls[1].draft = true;
  const snapshot = dispatchSnapshot(shipped, sortMail(feed));
  expect(snapshot).toEqual(shipped);
  const ongoing = transfers(shipped, snapshot, pending);
  expect(ongoing).toEqual(pending);
  expect(dockStock(snapshot, 5, ongoing).mail.map(t => t.key)).toEqual(["pr-65"]);
  expect(dockStock(snapshot, 4, ongoing).outbound.map(t => t.key)).toEqual(["pr-67"]);
  expect(transfers(snapshot, shipped, ongoing.slice(1))).toEqual(pending.slice(1));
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
  expect(line.colliders).toHaveLength(8); // Seven pads and the rear wall clearance.
  expect(bays.declined.z).toBe(bays.intake.z);
  expect(bays.declined.x).toBeGreaterThan(bays.intake.x);
  expect(bays.declined.x).toBeLessThanOrEqual(bays.ready.x);
  // The former continuous counter is now an open cross aisle.
  for (let x = 8.5; x < room.bounds.maxX; x += 0.25) expect(canStand([x, 0, -0.4], floor)).toBe(true);
  expect(room.bounds.maxX).toBeGreaterThan(38);
  const rear = [bays.triage, bays.ready, bays.building, bays.review];
  for (let i = 1; i < rear.length; i++) {
    const left = rear[i - 1].x + rear[i - 1].width / 2;
    const right = rear[i].x - rear[i].width / 2;
    expect(right - left).toBeGreaterThan(1.4);
    const gap = toWorld(line.position, [(left + right) / 2, 0, 0]);
    expect(stationRoute(room.spawnPosition, gap, floor)).not.toBeNull();
  }
  // The launch pad sits opposite Review, beyond the two illuminated aisle strips.
  expect(bays.review.z + bays.review.depth / 2).toBeLessThan(3.02);
  expect(bays.merged.z - bays.merged.depth * bays.merged.scale / 2).toBeGreaterThan(4.78);
  expect(Math.abs(bays.merged.x - bays.review.x)).toBeLessThan(bays.review.width / 2);
  for (const z of [3.02, 3.9, 4.78]) {
    expect(canStand(toWorld(line.position, [bays.merged.x, 0, z]), floor)).toBe(true);
  }
  expect(stationRoute(room.spawnPosition, [35.85, 0, -3.46], floor)).not.toBeNull();
  for (const station of line.stations!) {
    expect(canStand(toWorld(line.position, station.position), floor)).toBe(false);
    expect(stationRoute(room.spawnPosition, toWorld(line.position, station.approach), floor)).not.toBeNull();
  }
});

test("re-enabling the factory restores guests behind the rear gantries to spawn", () => {
  const room = ALL_ROOMS.find(room => room.slug === "basement")!;
  const items = ALL_INTERACTABLES.filter(item => item.roomSlug === room.slug);
  const off = buildFloor(room, items.filter(item => item.slug !== "factory-floor"));
  const on = buildFloor(room, items);
  for (const x of [room.bounds.maxX, 20.46, 10.5]) {
    const position: [number, number, number] = [x, 0, room.bounds.minZ];
    expect(canStand(position, off)).toBe(true);
    expect(restorePosition(position, on, room.spawnPosition)).toEqual(room.spawnPosition);
  }
});

test("the blueprint gains framing, then Review and Merged share one diff cartridge", () => {
  const models = stops.map(({ id }) => {
    const model = new Model("holiday");
    hologram(model, id);
    return model.parts;
  });
  const [sketch, survey, plan, framing, inspection, finished, returned] = models;
  const beams = (parts: Model["parts"]) => parts.get("glow")!.length;
  expect(beams(sketch)).toBeLessThan(beams(survey));
  expect(beams(survey)).toBeLessThan(beams(plan));
  expect(plan.has("box")).toBe(false);
  expect(framing.get("box")!.length).toBeGreaterThan(8);
  expect(inspection).toEqual(finished);
  expect(finished.has("cone")).toBe(false);
  const colors = finished.get("glow")!.map(p => p.color.getHexString());
  expect(colors.filter(c => c === "65ffba")).toHaveLength(3);
  expect(colors.filter(c => c === "ff8878")).toHaveLength(2);
  expect(returned.has("box")).toBe(false);
  expect(returned.has("cone")).toBe(false);
});

test("every factory ticket has exactly one workstation or drawer, including queued transfers", () => {
  const ticket = sortMail(factoryFeed()).ready[0];
  for (const { id } of stops) {
    const capacity = slots[id].length;
    const mail = Array.from({ length: capacity + 2 }, (_, i) => ({ ...ticket, key: "idea-" + i }));
    const outbound = [{ ...ticket, key: "leaving" }];
    const { occupied, waiting } = assignSlots(id, mail, outbound, capacity + 1);
    if (id === "merged") {
      expect(occupied).toEqual([]);
      expect(waiting).toEqual([...mail, ...outbound]);
      continue;
    }
    expect(occupied[0]).toBe(mail[capacity + 1]);
    expect(occupied).toHaveLength(capacity);
    expect(waiting).toEqual([mail[capacity], mail[0], ...outbound]);
    expect([...occupied, ...waiting].map(t => t.key).sort()).toEqual([...mail, ...outbound].map(t => t.key).sort());
    expect(assignSlots(id, [], outbound)).toEqual({ occupied: [], waiting: outbound });
  }
});

test("factory racks fit every numbered drawer within the cabinet or counter", () => {
  const ticket = sortMail(factoryFeed()).ready[0];
  for (const { id } of stops) for (const count of [1, 9, 60, 90]) {
    const model = new Model("holiday");
    rack(model, id, Array.from({ length: count }, (_, i) => ({ ...ticket, key: "idea-" + i })));
    const boxes = model.parts.get("box")!.filter(({ color }) => "#" + color.getHexString() === boxColor(ticket));
    const centers = new Set(boxes.map(({ matrix }) => matrix.elements.slice(12, 14).join(",")));
    expect(centers.size).toBe(count);
    const grid = rackGrid(id, count);
    boxes.forEach(({ matrix: { elements: e } }, i) => {
      expect(grid.indexAt(e[12], e[13])).toBe(i);
      if (id === "merged") {
        expect(Math.abs(e[12] + 1.16) + e[0] / 2).toBeLessThan(1.06);
        expect(Math.abs(e[13] - 2.04) + e[5] / 2).toBeLessThan(0.76);
      } else {
        expect(Math.abs(e[12]) + e[0] / 2).toBeLessThanOrEqual(bays[id].width / 2 - 0.25);
        expect(Math.abs(e[13] - 0.51) + e[5] / 2).toBeLessThan(0.27);
      }
    });
  }
});

async function visitFactory(page: Page, feed = factoryFeed(), position = [21.1, 0, 3.92]) {
  const declined = { ...feed.issues[0], number: 66, title: "Summer picnic", state: "closed", status: "Declined", url: repoUrl + "/issues/66" };
  await page.route("**/api/github/feed", route => route.fulfill({ json: { ...feed, issues: [declined, ...feed.issues] } }));
  await page.route("**/api/github/feed?prompters=1", route => route.fulfill({ json: [] }));
  await page.routeWebSocket("**:1999/parties/**", () => {});
  await visit(page, "basement", position);
  await page.waitForFunction(() => !!window.cafeScene.getObjectByName("parcel:idea-66"));
  await expect(page.getByTestId("room-veil")).toHaveCSS("opacity", "0", { timeout: 20_000 });
}

test("factory robots receive a moving idea on a real stage change and idle at empty docks", async ({ page }) => {
  test.setTimeout(90_000);
  await page.clock.install();
  const feed = factoryFeed();
  feed.issues.push({ ...feed.issues[1], number: 70 });
  await visitFactory(page, feed);
  await pauseBeforeWalking(page);
  const center = () => page.evaluate(() => window.cafeScene.getObjectsByProperty("name", "projection:triage")
    .find(p => p.parent!.position.x === 0)?.parent!.name);
  const first = await center();
  await page.clock.fastForward(4900);
  await expect.poll(center).toBe(first === "parcel:idea-62" ? "parcel:idea-70" : "parcel:idea-62");
  feed.issues[2].status = "In Progress";
  feed.issues[2].labels = ["roadmap", "status:in-progress"];
  await page.clock.fastForward(60_000);

  const advance = async (ms: number) => {
    await page.clock.fastForward(ms);
    return page.evaluate(() => {
      const dock = window.cafeScene.getObjectByName("dock:building")!;
      const parcel = dock.getObjectByName("parcel:idea-63");
      const position = parcel?.parent?.position;
      return {
        x: position?.x, y: position?.y, z: position?.z,
        plan: parcel?.getObjectByName("incoming:ready")?.visible,
        framed: parcel?.getObjectByName("projection:building")?.visible,
        arm: dock.getObjectByName("welding-arm")!.rotation.x,
        scan: dock.getObjectByName("scanner:building")!.position.y,
        scanners: dock.getObjectsByProperty("name", "scanner:building").filter(s => s.visible).length,
        tips: dock.getObjectsByProperty("name", "welding-tip").filter(t => t.visible).length,
      };
    });
  };
  await expect.poll(async () => (await advance(100)).x, { timeout: 15_000 }).toBeLessThan(-2);
  const front = await advance(16);
  const crossing = await advance(1300);
  expect(front.x).toBeCloseTo(bays.ready.x);
  expect(crossing.x).toBeGreaterThan(bays.ready.x * 0.75);
  expect(crossing.x).toBeLessThan(0);
  expect(crossing.y).toBeGreaterThan(3);
  expect(crossing.plan).toBe(true);
  expect(crossing.framed).toBe(false);
  expect(crossing.arm).toBe(0);
  expect(crossing).toMatchObject({ scanners: 1, tips: 1 });
  const arrived = await advance(2100);
  expect(arrived.x).toBeCloseTo(0);
  expect(arrived.y).toBeCloseTo(0);
  expect(arrived.plan).toBe(false);
  expect(arrived.framed).toBe(true);
  expect(arrived.scan).toBeGreaterThan(crossing.scan);
  expect(arrived).toMatchObject({ scanners: 2, tips: 2 });
  expect(front.z! - arrived.z!).toBeGreaterThan(0.65);
  expect(Math.abs(arrived.arm)).toBeGreaterThan(0.1);
  expect(await page.evaluate(() => {
    const scene = window.cafeScene;
    return {
      idle: scene.getObjectsByProperty("name", "welding-arm").slice(2).every(arm => arm.rotation.x === 0),
      active: scene.getObjectsByProperty("name", "projection:building").map(p => p.parent!.name).sort(),
    };
  })).toEqual({ idle: true, active: ["parcel:idea-63", "parcel:idea-64"] });
  expect(await page.evaluate(() => !!window.cafeScene.getObjectByName("press-input"))).toBe(false);
  expect(await page.evaluate(() => !!window.cafeScene.getObjectByName("projection:ready"))).toBe(false);
});

async function modelCenter(page: Page, name: string, height: number, depth = 0, x = 0) {
  return page.evaluate(({ name, height, depth, x }) => {
    const model = window.cafeScene.getObjectByName(name)!;
    return model.localToWorld(model.position.clone().set(x, height, depth)).toArray();
  }, { name, height, depth, x });
}

async function modelPoint(page: Page, name: string, height = 0) {
  return project(page, await modelCenter(page, name, height));
}

test("factory previews follow individual holograms and drawers without taking over station clicks", async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1536, height: 768 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  const feed = factoryFeed();
  const idea = feed.issues[3];
  idea.title = "Visitor idea (cozy) — Lantern walk";
  idea.area = "Rooms";
  idea.requester = "Juniper · tavern · receipt";
  idea.labels.push("intake");
  idea.createdAt = new Date(Date.now() - 2 * 86_400_000).toISOString();
  feed.pulls[0].createdAt = new Date(Date.now() - 3_700_000).toISOString();
  feed.pulls[1].linkedIssues = [64];
  await page.route("**/api/github/feed?comments=*", route => route.fulfill({ json: { comments: [], more: false } }));
  feed.issues.push({ ...idea, number: 70, title: "Under review", hideIdeaPreview: true });
  for (let i = 1; i <= 7; i++) {
    feed.issues.push({ ...idea, number: 70 + i, title: "Snowy path " + i });
  }
  await visitFactory(page, feed, [24, 0, 3.92]);
  const hover = async (name: string, y = 0.48, z = 0) => hoverPoint(page, await modelCenter(page, name, y, z));
  const card = page.getByRole("tooltip");
  await hover("parcel:idea-64");
  await expect(card).toContainText("Idea #64 · Building");
  await expect(card).toContainText("Requested 2 days ago by Juniper");
  await expect(card).toContainText("Lantern walk");
  await expect(card).not.toContainText(/Visitor idea|receipt|Click to read/);
  await expect(card).toHaveCSS("pointer-events", "none");
  await page.screenshot({ path: "smoke-screenshots/factory-preview.png" });
  await hover("parcel:idea-70");
  await expect(card).toHaveCount(0);
  await hover("parcel:idea-71");
  await expect(card).toContainText("Snowy path 1");
  await page.keyboard.press("Escape");
  await expect(card).toHaveCount(0);
  await hover("drawers:building", 0.51, 1.505);
  await expect(card).toContainText("Snowy path 7");
  await expect(card).toContainText("Requested 2 days ago by Juniper");
  await page.mouse.move(4, 4);
  await expect(card).toHaveCount(0);
  const point = await hover("parcel:pr-65");
  await expect(card).toContainText("PR #65 · Checks running");
  await expect(card).toContainText("Opened 1 hour ago");
  await expect(card).toContainText("Warm the hearth");
  await page.mouse.click(point.x, point.y);
  const sheet = page.getByRole("dialog", { name: "Tavern Factory" });
  await expect(sheet.getByRole("combobox")).toHaveValue("review", { timeout: 20_000 });
  await expect(card).toHaveCount(0);
  const pull = sheet.getByRole("button", { name: /Warm the hearth/ });
  await expect(pull).toContainText("Opened 1 hour ago");
  await expect(pull).not.toContainText(/Requested|Checks running.*Checks running/);
  await sheet.getByRole("combobox").selectOption("building");
  const ticket = sheet.getByRole("article").filter({ has: page.getByRole("link", { name: /Lantern walk/ }) });
  const summary = ticket.getByRole("button", { name: /Lantern walk/ });
  await expect(summary).toContainText("Requested 2 days ago by Juniper");
  await expect(summary).not.toContainText(/Visitor idea|receipt|No linked PR|Rooms/);
  await expect(summary.locator("time")).toHaveAttribute("datetime", idea.createdAt);
  await expect(ticket.getByRole("link", { name: /PR #42/ })).toBeVisible();
  await expect(ticket).not.toHaveText(/Winter bells/, { useInnerText: true });
  await summary.click();
  await expect(summary).toContainText("Building · Rooms");
  await expect(ticket).toContainText("PR #42 · Shipped · Winter bells", { useInnerText: true });
});

function busyFactoryFeed() {
  const feed = factoryFeed();
  for (let i = 0; i < 6; i++) {
    feed.issues.push({ ...feed.issues[1], number: 70 + i, title: "Winter proposal " + i });
  }
  for (let i = 0; i < 7; i++) {
    feed.issues.push({ ...feed.issues[3], number: 90 + i, title: "Winter build " + i });
    feed.pulls.push({ ...feed.pulls[0], number: 80 + i, title: "Winter update " + i, url: repoUrl + "/pull/" + (80 + i) });
  }
  return feed;
}

test("the parked rocket leaves the last Review ticket visible from the far side", async ({ page }) => {
  await page.setViewportSize({ width: 2048, height: 900 });
  await visitFactory(page, busyFactoryFeed(), [33.37, 0, 5.2]);
  await page.screenshot({ path: "smoke-screenshots/factory-sightline.png" });
  await hoverPoint(page, await modelCenter(page, "parcel:pr-86", -0.08, 0.82));
  await expect(page.getByRole("tooltip")).toContainText("PR #86");
});

test("factory floor opens a station's live manifest from its hologram", async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 2048, height: 900 });
  const feed = busyFactoryFeed();
  await visitFactory(page, feed, [25.1, 0, 3.92]);
  expect(await page.evaluate(ids => ids.every(id => {
    return window.cafeScene.getObjectByName("projection:" + id)?.children.length;
  }), stops.filter(stop => stop.id !== "merged").map(stop => stop.id))).toBe(true);
  expect(await page.evaluate(() => !!window.cafeScene.getObjectByName("drawers:merged"))).toBe(true);
  expect(await page.evaluate(() => {
    const scene = window.cafeScene;
    return {
      cans: scene.getObjectsByProperty("name", "canister").length,
      arms: scene.getObjectsByProperty("name", "welding-arm").length,
      tools: ["scanner:triage", "press-input", "scanner:building", "robot:review", "scanner:review", "deploy-rocket", "robot:declined"]
        .every(name => scene.getObjectByName(name)?.children.length),
    };
  })).toEqual({ cans: 3, arms: 8, tools: true });
  for (const id of ["building", "review"] as const) {
    const projected = await page.evaluate(id => {
      const scene = window.cafeScene;
      const pads = scene.getObjectsByProperty("name", "projection:" + id);
      return {
        parcels: pads.map(p => p.parent!.name).sort(),
        positions: new Set(pads.map(p => p.getWorldPosition(p.position.clone()).toArray().join(","))).size,
        scanners: scene.getObjectsByProperty("name", "scanner:" + id).length,
        drawers: !!scene.getObjectByName("drawers:" + id),
      };
    }, id);
    expect(projected).toEqual({
      parcels: sortMail(feed)[id].map(t => "parcel:" + t.key).sort(), positions: 8, scanners: 8, drawers: false,
    });
  }
  expect(await page.evaluate(() => window.cafeScene.getObjectsByProperty("name", "projection:triage").length)).toBe(3);
  await page.screenshot({ path: "smoke-screenshots/factory-floor.png" });
  // The foreground gantry must not cover the lower-right inspection ticket.
  await hoverPoint(page, await modelCenter(page, "parcel:pr-86", -0.08, 0.82));
  await expect(page.getByRole("tooltip")).toContainText("PR #86");
  const point = await modelPoint(page, "projection:review", 0.48);
  await page.mouse.click(point.x, point.y);
  const sheet = page.getByRole("dialog", { name: "Tavern Factory" });
  await expect(sheet.getByRole("combobox")).toHaveValue("review", { timeout: 20_000 });
  await expect(sheet.getByRole("link", { name: /Warm the hearth/ })).toHaveAttribute("href", repoUrl + "/pull/65");
  await sheet.getByRole("combobox").selectOption("declined");
  await expect(sheet.getByRole("link", { name: /Summer picnic/ })).toHaveAttribute("href", repoUrl + "/issues/66");
});

test("pressing E on the declined bay shows the decline reason and opens issue comments", async ({ page }) => {
  test.setTimeout(90_000);
  const feed = factoryFeed();
  feed.issues.push(
    {
      ...feed.issues[0],
      number: 66,
      title: "Summer picnic",
      state: "closed",
      status: "Declined",
      createdAt: new Date(Date.now() - 90_000_000).toISOString(),
      url: repoUrl + "/issues/66",
      declineReason: { kind: "superseded", ref: 12 },
      triageNote: { author: "eambutu", snippet: "Superseded by #12, which adds the courtyard picnic.", url: repoUrl + "/issues/66#issuecomment-1" },
    },
    {
      ...feed.issues[0],
      number: 67,
      title: "Duplicate sled race",
      state: "closed",
      status: "Declined",
      url: repoUrl + "/issues/67",
      declineReason: { kind: "duplicate" },
    },
  );
  const commentRequests: string[] = [];
  await page.route("**/api/github/feed", route => route.fulfill({ json: feed }));
  await page.route("**/api/github/feed?prompters=1", route => route.fulfill({ json: [] }));
  await page.route("**/api/github/feed?comments=*", route => {
    const url = new URL(route.request().url());
    commentRequests.push(url.searchParams.get("comments") ?? "");
    return route.fulfill({
      json: {
        comments: [
          { id: 901, author: "eambutu", body: "Superseded by #12, which covers the courtyard picnic table too." },
        ],
        more: false,
        hidden: false,
      },
    });
  });
  await page.routeWebSocket("**:1999/parties/**", () => {});

  const floorLine = ALL_INTERACTABLES.find(item => item.slug === "factory-floor")!;
  const declinedStation = floorLine.stations!.find(station => station.id === "declined")!;
  const approach = toWorld(floorLine.position, declinedStation.approach!);
  await visit(page, "basement", approach);
  await page.waitForFunction(() => !!window.cafeScene.getObjectByName("parcel:idea-66"));
  await expect(page.getByTestId("room-veil")).toHaveCSS("opacity", "0", { timeout: 20_000 });
  await expect(page.getByRole("button", { name: /Inspect Declined/ })).toBeVisible({ timeout: 15_000 });
  await page.screenshot({ path: "smoke-screenshots/factory-return.png" });

  await page.keyboard.press("e");
  const sheet = page.getByRole("dialog", { name: "Tavern Factory" });
  await expect(sheet.getByRole("combobox")).toHaveValue("declined", { timeout: 15_000 });
  await expect(sheet.getByRole("combobox").getByRole("option")).toHaveText([
    "Intake · 1", "Triage · 1", "Declined · 2", "Ready · 1", "Building · 1", "PR / Review · 1", "Merged · 1",
  ]);

  const picnic = sheet.getByRole("article").filter({ has: page.getByRole("link", { name: /Summer picnic/ }) });
  await expect(picnic.getByRole("button", { name: /Summer picnic/ })).toContainText("Requested 1 day ago");
  await expect(picnic.locator("[data-decline-kind='superseded']")).toContainText("Superseded");
  await expect(picnic.getByRole("link", { name: "See #12 ↗" })).toHaveAttribute("href", repoUrl + "/issues/12");
  await expect(picnic.getByRole("blockquote")).toContainText("Superseded by #12, which adds the courtyard picnic.");
  await expect(picnic.getByRole("link", { name: "View closing note ↗" })).toHaveAttribute("href", repoUrl + "/issues/66#issuecomment-1");

  const dup = sheet.getByRole("article").filter({ has: page.getByRole("link", { name: /Duplicate sled race/ }) });
  await expect(dup.locator("time")).toHaveCount(0);
  await expect(dup.locator("[data-decline-kind='duplicate']")).toContainText("Another idea already covers this.");
  await expect(dup).toContainText("No closing note available here.");

  // Comments stay lazy until the user opens them.
  expect(commentRequests).toEqual([]);
  const summary = picnic.getByRole("button", { name: /Summer picnic/ });
  await expect(sheet.getByRole("button", { name: "View comments" })).toHaveCount(0);
  await expect(summary).toHaveAttribute("aria-expanded", "false");
  await summary.click();

  const discussion = picnic.getByRole("region", { name: "Comments on #66" });
  await expect(discussion).toContainText("Superseded by #12, which covers the courtyard picnic table too.");
  expect(commentRequests).toEqual(["66"]);

  await expect(picnic.getByRole("button", { name: "Hide comments" })).toHaveCount(0);
  await expect(summary).toHaveAttribute("aria-expanded", "true");
  await summary.click();
  await expect(summary).toHaveAttribute("aria-expanded", "false");
  await expect(discussion).toHaveCount(0);
});

test("busy bays keep overflow separate from occupied pads, even without rotation", async ({ page }) => {
  test.setTimeout(90_000);
  await page.emulateMedia({ reducedMotion: "reduce" });
  const feed = factoryFeed();
  for (let i = 0; i < 4; i++) {
    feed.issues.push(
      { ...feed.issues[0], number: 100 + i },
      { ...feed.issues[1], number: 110 + i },
      { ...feed.issues[2], number: 120 + i },
      { ...feed.issues[0], number: 130 + i, state: "closed", status: "Declined" },
    );
    feed.pulls.push({ ...feed.pulls[1], number: 140 + i });
  }
  for (let i = 0; i < 9; i++) {
    feed.issues.push({ ...feed.issues[3], number: 150 + i });
    feed.pulls.push({ ...feed.pulls[0], number: 160 + i });
  }
  await visitFactory(page, feed, [13, 0, 2]);
  const counts = await page.evaluate(ids => ids.map(id => {
    const scene = window.cafeScene;
    const projections = scene.getObjectsByProperty("name", "projection:" + id);
    const drawers = scene.getObjectByName("drawers:" + id);
    // Each instanced drawer has a body and a brass pull.
    const boxes = drawers?.getObjectByProperty("isInstancedMesh", true);
    return [projections.length, boxes && "count" in boxes ? Number(boxes.count) / 2 : 0];
  }), stops.map(s => s.id));
  expect(counts).toEqual([[3, 2], [3, 2], [1, 4], [8, 2], [8, 2], [0, 5], [3, 2]]);
  await page.screenshot({ path: "smoke-screenshots/factory-queues.png" });
});

test("inspection fits seven queued holograms around the active scanner", () => {
  expect(inspectionSlots).toHaveLength(7);
  for (const [x, , z] of inspectionSlots) {
    expect(Math.abs(x) + 0.48).toBeLessThan(bays.review.width / 2);
    expect(Math.abs(z) + 0.48).toBeLessThan(bays.review.depth / 2);
    expect(Math.abs(x)).toBeGreaterThan(1.2);
  }
});

const launchView = [27.1, 0, 0.44];

async function flight(page: Page, ms: number) {
  await page.clock.fastForward(ms);
  return page.evaluate(() => {
    const scene = window.cafeScene;
    const ship = scene.getObjectByName("deploy-rocket")!;
    const cargo = scene.getObjectByName("dock:merged")!.getObjectByName("cargo");
    const boxes = scene.getObjectByName("drawers:merged")?.getObjectByProperty("isInstancedMesh", true);
    return {
      x: ship.position.x, y: ship.position.y, scale: ship.scale.x,
      thrust: ship.getObjectByName("exhaust")!.visible, glow: scene.getObjectByName("ignition")!.visible,
      ticket: cargo?.children[0]?.name, px: cargo?.position.x, py: cargo?.position.y, pz: cargo?.position.z,
      filed: boxes && "count" in boxes ? Number(boxes.count) / 2 : 0,
    };
  });
}

const parked = { x: 1.04, y: 1.4, scale: 1, thrust: false, glow: false, ticket: undefined };

test("past merges stay filed through rotation, feed refreshes and deployments", async ({ page }) => {
  test.setTimeout(90_000);
  let version = "initial";
  await page.route("**/api/version", route => route.fulfill({ json: { version, commitMessage: version } }));
  await page.clock.install();
  const feed = factoryFeed();
  for (let i = 0; i < 49; i++) feed.pulls.push({ ...feed.pulls[1], number: 100 + i });
  await visitFactory(page, feed, launchView);
  await pauseBeforeWalking(page);
  expect(await flight(page, 100)).toMatchObject({ ...parked, filed: 50 });
  await page.screenshot({ path: "smoke-screenshots/factory-archive.png" });
  expect(await flight(page, 6200)).toMatchObject({ ...parked, filed: 50 });
  version = "new-build";
  feed.pulls.reverse();
  await flight(page, 60_000);
  await expect(page.getByRole("status").getByTitle("new-build")).toBeVisible();
  expect(await flight(page, 500)).toMatchObject({ ...parked, filed: 50 });
  expect(await flight(page, 3000)).toMatchObject({ ...parked, filed: 50 });
});

test("a reviewed PR reaches the hatch, rides the rocket and settles in its drawer once", async ({ page }) => {
  test.setTimeout(90_000);
  await page.clock.install();
  const feed = factoryFeed();
  await visitFactory(page, feed, launchView);
  await pauseBeforeWalking(page);
  expect(await flight(page, 100)).toMatchObject({ ...parked, filed: 1 });
  Object.assign(feed.pulls[0], { merged: true, state: "closed" });
  await flight(page, 60_000);
  await expect.poll(async () => (await flight(page, 50)).pz, { timeout: 15_000 }).toBeLessThan(-5);
  const crossing = await flight(page, 1050);
  expect(crossing).toMatchObject({ ticket: "parcel:pr-65", filed: 1, thrust: false });
  expect(crossing.py).toBeGreaterThan(4);
  await page.screenshot({ path: "smoke-screenshots/factory-crossing.png" });
  const docked = await flight(page, 1200);
  expect(docked).toMatchObject({ px: 1.04, thrust: false, y: 1.4 });
  expect(docked.py).toBeCloseTo(2.1);
  expect(await flight(page, 450)).toMatchObject({ thrust: true, glow: true });
  const rising = await flight(page, 1000);
  expect(rising).toMatchObject({ ticket: "parcel:pr-65", thrust: true, glow: false, filed: 1 });
  expect(rising.y).toBeGreaterThan(2);
  expect(rising.scale).toBeLessThan(1);
  expect(rising.px).toBeCloseTo(rising.x);
  expect(rising.py).toBeCloseTo(rising.y + 0.7 * rising.scale);
  await page.screenshot({ path: "smoke-screenshots/factory-ascent.png" });
  const delivery = await flight(page, 2000);
  const [x, y] = rackGrid("merged", 2).center(0);
  expect(delivery.px).toBeCloseTo(x);
  expect(delivery.py).toBeGreaterThan(y);
  expect(delivery.py).toBeLessThan(rising.py!);
  expect(delivery.x).toBeGreaterThan(0);
  await expect.poll(() => flight(page, 300)).toMatchObject({ ...parked, filed: 2 });
  await flight(page, 100);
  await page.screenshot({ path: "smoke-screenshots/factory-delivered.png" });
  await flight(page, 60_000);
  expect(await flight(page, 3000)).toMatchObject({ ...parked, filed: 2 });
});

test("simultaneous merges wait at Review and fly one at a time", async ({ page }) => {
  test.setTimeout(90_000);
  await page.clock.install();
  const feed = factoryFeed();
  feed.pulls[1] = { ...feed.pulls[0], number: 67 };
  await visitFactory(page, feed, launchView);
  await pauseBeforeWalking(page);
  for (const pull of feed.pulls) Object.assign(pull, { merged: true, state: "closed" });
  await flight(page, 60_000);
  await expect.poll(() => flight(page, 100), { timeout: 15_000 }).toMatchObject({ ticket: "parcel:pr-65", filed: 0 });
  expect(await page.evaluate(() => !!window.cafeScene.getObjectByName("drawers:review"))).toBe(true);
  expect(await flight(page, 3500)).toMatchObject({ ticket: "parcel:pr-65", thrust: true, filed: 0 });
  await flight(page, 3100);
  await expect.poll(() => flight(page, 100)).toMatchObject({ ticket: "parcel:pr-67", filed: 1, thrust: false });
  expect(await flight(page, 3500)).toMatchObject({ ticket: "parcel:pr-67", thrust: true, filed: 1 });
  await flight(page, 3100);
  await expect.poll(() => flight(page, 100)).toMatchObject({ ...parked, filed: 2 });
});

test("reduced motion files new merges immediately and preserves deployment notices", async ({ page }) => {
  test.setTimeout(90_000);
  await page.emulateMedia({ reducedMotion: "reduce" });
  let version = "initial";
  await page.route("**/api/version", route => route.fulfill({ json: { version, commitMessage: version } }));
  await page.clock.install();
  const feed = factoryFeed();
  await visitFactory(page, feed, launchView);
  await pauseBeforeWalking(page);
  Object.assign(feed.pulls[0], { merged: true, state: "closed" });
  version = "another-build";
  await flight(page, 60_000);
  await expect(page.getByRole("status").getByTitle("another-build")).toBeVisible();
  await expect.poll(() => flight(page, 100)).toMatchObject({ ...parked, filed: 2 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  expect(await flight(page, 3500)).toMatchObject({ ...parked, filed: 2 });
});

test.describe("factory floor on a phone", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });
  test("holding a secondary hologram previews just that ticket until release", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    const feed = factoryFeed();
    feed.issues.push({ ...feed.issues[3], number: 71, title: "Snowy path" });
    await visitFactory(page, feed);
    const point = await modelPoint(page, "parcel:idea-71", 0.48);
    const session = await page.context().newCDPSession(page);
    await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
    const preview = page.getByRole("tooltip");
    await expect(preview).toContainText("Idea #71 · Building");
    await expect(preview).toContainText("Snowy path");
    await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await expect(preview).toHaveCount(0);
  });

  test("holding a full bench's featured ticket never previews its replacement", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    const feed = factoryFeed();
    for (let i = 1; i <= slots.building.length; i++) {
      feed.issues.push({ ...feed.issues[3], number: 70 + i, title: "Winter path " + i });
    }
    await visitFactory(page, feed);
    const point = await modelPoint(page, "parcel:idea-64", 0.48);
    // Reproduce an overlapping, hidden projection without depending on the transfer frame.
    await page.evaluate(() => {
      const parcel = window.cafeScene.getObjectByName("parcel:idea-64")!;
      const hidden = window.cafeScene.getObjectByName("parcel:idea-71")!.getObjectByName("projection:building")!;
      const center = parcel.localToWorld(parcel.position.clone().set(0, 0.48, 0));
      hidden.position.copy(hidden.parent!.worldToLocal(center.lerp(window.cafeCamera.position, 0.15)));
      hidden.position.y -= 0.48;
      hidden.visible = false;
      hidden.updateMatrixWorld();
    });
    const session = await page.context().newCDPSession(page);
    await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
    const preview = page.getByRole("tooltip");
    await expect(preview).toContainText("Idea #64 · Building");
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.waitForFunction(() => window.cafeScene.getObjectByName("parcel:idea-71")?.userData.factorySlot === 0);
    await expect(preview).toHaveCount(0);
    await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  });

  test("tap a welding arm with reduced motion, inspect the issue and switch stations", async ({ page }) => {
    test.setTimeout(90_000);
    await page.emulateMedia({ reducedMotion: "reduce" });
    const feed = factoryFeed();
    feed.issues[3].title = "Visitor idea (cozy) — Lantern walk";
    feed.issues[3].createdAt = new Date(Date.now() - 420_000).toISOString();
    feed.issues[3].requester = "Juniper · tavern · receipt";
    feed.issues[2].createdAt = "invalid";
    await visitFactory(page, feed);
    await page.screenshot({ path: "smoke-screenshots/factory-docks-phone.png" });
    expect(await page.evaluate(() => window.cafeScene.getObjectByName("welding-arm")!.rotation.x)).toBe(0);
    const point = await modelPoint(page, "welding-arm", 0.7);
    await page.touchscreen.tap(point.x, point.y);
    const sheet = page.getByRole("dialog", { name: "Tavern Factory" });
    await expect(sheet.getByRole("combobox")).toHaveValue("building", { timeout: 20_000 });
    await expect(sheet.getByRole("link", { name: /Lantern walk/ })).toBeVisible();
    const summary = sheet.getByRole("button", { name: /Lantern walk/ });
    await expect(summary).toContainText("Requested 7 minutes ago by Juniper");
    await expect(summary.locator("time")).toBeInViewport();
    await expect(summary).not.toContainText(/Visitor idea|receipt|No linked PR/);
    expect(await sheet.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await page.screenshot({ path: "smoke-screenshots/factory-phone.png" });
    await sheet.getByRole("combobox").selectOption("ready");
    await expect(sheet.getByRole("paragraph").filter({ hasText: "Ready ideas may wait if builders are busy" })).toBeVisible();
    expect(await sheet.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await expect(sheet.getByRole("link", { name: /Rooftop garden/ })).toBeVisible();
    await expect(sheet.locator("time")).toHaveCount(0);
    await sheet.getByRole("button", { name: "Close" }).tap();
    await expect(sheet).toBeHidden();
  });

  test("tap the angled intake projection from the cross aisle", async ({ page }) => {
    test.setTimeout(90_000);
    await visitFactory(page, factoryFeed(), [8.79, 0, 0.72]);
    const point = await modelPoint(page, "projection:intake", 0.5);
    expect(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.tagName, point)).toBe("CANVAS");
    await page.touchscreen.tap(point.x, point.y);
    const sheet = page.getByRole("dialog", { name: "Tavern Factory" });
    await expect(sheet.getByRole("combobox")).toHaveValue("intake", { timeout: 20_000 });
    await expect(sheet.getByRole("link", { name: /Snowflake mail/ })).toBeVisible();
    await expect(page.getByRole("tooltip")).toHaveCount(0);
  });

  test("hold a shipped drawer to identify its PR on a phone", async ({ page }) => {
    const feed = factoryFeed();
    feed.pulls.push({ ...feed.pulls[1], number: 68, title: "Peppermint tea" });
    await visitFactory(page, feed, [29.5, 0, 1.75]);
    const [x, y, z] = rackGrid("merged", 2).center(1);
    const point = await project(page, await modelCenter(page, "drawers:merged", y, z, x));
    expect(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.tagName, point)).toBe("CANVAS");
    const session = await page.context().newCDPSession(page);
    await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
    const preview = page.getByRole("tooltip");
    await expect(preview).toContainText("PR #68 · Shipped");
    await expect(preview).toContainText("Peppermint tea");
    await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await expect(preview).toHaveCount(0);
  });

  test("tap the Merged rocket across the walkway", async ({ page }) => {
    test.setTimeout(90_000);
    await page.clock.install();
    const feed = factoryFeed();
    await page.route("**/api/github/feed?comments=*", route => route.fulfill({
      json: { comments: [{ id: 901, author: "eambutu", body: "Bells shipped" }], more: false, hidden: false },
    }));
    await visitFactory(page, feed, [30.35, 0, 0.44]);
    const point = await modelPoint(page, "deploy-rocket", 1.86);
    await page.touchscreen.tap(point.x, point.y);
    const sheet = page.getByRole("dialog", { name: "Tavern Factory" });
    await expect(sheet.getByRole("combobox")).toHaveValue("merged", { timeout: 20_000 });
    await expect(sheet.getByRole("link", { name: /Winter bells/ })).toBeVisible();
    Object.assign(feed, { samplePulls: true, pulls: sampleFeed.pulls });
    await page.clock.fastForward(60_000);
    await expect(sheet.getByText(/Saved shipments/)).toBeVisible();
    await sheet.getByRole("button", { name: /Winter bells/ }).tap();
    await expect(sheet.getByRole("region", { name: "Comments on #42" })).toContainText("Bells shipped");
  });

  test("declined bay shows decline reason and opens comments on a phone without overflow", async ({ page }) => {
    test.setTimeout(90_000);
    const feed = factoryFeed();
    feed.issues.push({
      ...feed.issues[0],
      number: 66,
      title: "Summer picnic",
      state: "closed",
      status: "Declined",
      url: repoUrl + "/issues/66",
      declineReason: { kind: "out-of-scope" },
      triageNote: { author: "eambutu", snippet: "Not a fit for the winter tavern.", url: repoUrl + "/issues/66" },
    });
    await page.route("**/api/github/feed", route => route.fulfill({ json: feed }));
    await page.route("**/api/github/feed?prompters=1", route => route.fulfill({ json: [] }));
    await page.route("**/api/github/feed?comments=*", route => route.fulfill({
      json: {
        comments: [{ id: 902, author: "eambutu", body: "Keeping the focus on cozy winter rooms." }],
        more: false,
        hidden: false,
      },
    }));
    await page.routeWebSocket("**:1999/parties/**", () => {});
    await page.goto("/?open=factory-floor&station=declined&name=Maple");
    const sheet = page.getByRole("dialog", { name: "Tavern Factory" });
    await expect(sheet.getByRole("combobox")).toHaveValue("declined", { timeout: 20_000 });
    const picnic = sheet.getByRole("article").filter({ has: page.getByRole("link", { name: /Summer picnic/ }) });
    await expect(picnic.locator("[data-decline-kind='out-of-scope']")).toContainText("Out of scope");
    await expect(picnic.getByRole("blockquote")).toContainText("Not a fit for the winter tavern.");
    expect(await sheet.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await expect(picnic.getByRole("button", { name: "View comments" })).toHaveCount(0);
    await picnic.getByRole("button", { name: /Summer picnic/ }).tap();
    await expect(picnic.getByRole("region", { name: "Comments on #66" })).toContainText("Keeping the focus on cozy winter rooms.");
    expect(await sheet.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  });
});

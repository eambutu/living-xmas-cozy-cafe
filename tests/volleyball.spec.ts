import { expect, test, type Page } from "@playwright/test";
import { unstable_dev } from "wrangler";
import {
  courtAction, finishPlay, serverId, leaveCourt, returnAnchor, type BeachMatch, type Side,
} from "../party/volleyball";
import { beachRecords, EMPTY_RECORDS } from "../src/content/rooms/beach/records";
import { RELOAD_SNAPSHOT_KEY } from "../src/core/reloadSnapshot";
import { connectToParty, observeWorld, waitForParty } from "./world";

function guest(id: string, side: Side) {
  return { id, position: [side === "west" ? -2 : 4, 0, 0] as [number, number, number] };
}

function join(match: BeachMatch | null, side: Side, id: string, size = 1) {
  return courtAction(match, guest(id, side), { action: "join", side, size }, 1000)!;
}

function hit(match: BeachMatch, id: string, x: number, z = 0, time = match.deadline - 5000) {
  return courtAction(match, guest(id, x > 1 ? "west" : "east"),
    { action: "bump", deadline: match.deadline, x, z }, time)!;
}

function score(match: BeachMatch, fault = false) {
  const flight = hit(match, serverId(match), match.serving === "west" ? 4 : -2, fault ? 3.21 : 0);
  return finishPlay(flight, flight.deadline)!;
}

test("doubles need four distinct players; only the server can start each rally and side-outs rotate", () => {
  const waiting = join(join(join(null, "west", "W1", 2), "east", "E1", 2), "west", "W2", 2);
  expect(waiting.ball).toBeNull();
  expect(join(waiting, "east", "W1", 2)).toBe(waiting);
  expect(join(waiting, "east", "E2")).toBe(waiting);
  expect(leaveCourt(waiting, "E1")?.teams.east).toEqual([]);
  expect(finishPlay(waiting, waiting.deadline)).toBeNull();
  const match = join(waiting, "east", "E2", 2);
  expect(hit(match, "W2", 4)).toBe(match);
  expect(hit(match, "spectator", 4)).toBe(match);
  expect(hit(match, "W1", NaN)).toBe(match);
  const retained = score(match);
  expect(serverId(retained)).toBe("W1");
  const sideOut = score(retained, true);
  expect(serverId(sideOut)).toBe("E1");
  const rotated = score(sideOut, true);
  expect(serverId(rotated)).toBe("W2");
  expect(serverId(score(rotated, true))).toBe("E2");
  expect(leaveCourt(rotated, "E1")).toBeNull();
});

test("points resolve once at the first net, out or sand contact; a legal return replaces the flight", () => {
  const match = join(join(null, "west", "W"), "east", "E");
  const short = hit(match, "W", 1.2);
  expect(finishPlay(short, short.deadline)?.point).toEqual({ side: "east", reason: "net", rally: 1 });
  expect(score(match, true).point?.reason).toBe("out");
  const flight = hit(match, "W", 4, 3.2, 2000);
  expect(finishPlay(flight, flight.deadline)?.point?.side).toBe("west");
  const inbound = hit(match, "W", 4, 0, 2000);
  const wide = hit(match, "W", 5, 0, 2000);
  expect(returnAnchor(wide.ball!, [1.5, 0, 0])[0]).toBeCloseTo(1.5);
  expect(hit(inbound, "E", -2, 0, 2200)).toBe(inbound);
  expect(hit(inbound, "E", -2, 0, inbound.deadline)).toBe(inbound);
  const returned = hit(inbound, "E", -2, 0, 3300);
  expect(finishPlay(returned, inbound.deadline)).toBe(returned);
  const end = finishPlay(returned, returned.deadline)!;
  expect(end.point).toEqual({ side: "east", reason: "sand", rally: 2 });
  expect(finishPlay(end, returned.deadline)).toBe(end);
  expect(end.longest).toBe(2);
});

test("deuce requires a two-point lead, then resets for a rematch with the other team serving", () => {
  let match = join(join(null, "east", "E"), "west", "W");
  for (let i = 0; i < 12; i++) match = score(match, true);
  match = score(match);
  expect(match.score).toEqual({ west: 7, east: 6 });
  expect(match.winner).toBeNull();
  const win = score(match);
  expect(win.winner).toBe("west");
  const rematch = finishPlay(win, win.deadline)!;
  expect(rematch.score).toEqual({ west: 0, east: 0 });
  expect(serverId(rematch)).toBe("E");
  expect(finishPlay(rematch, rematch.deadline)).toBeNull();
});

test("records bound both rankings and merge personal bests without counting a name twice", () => {
  let ranked = EMPTY_RECORDS;
  for (let i = 1; i <= 60; i++) {
    ranked = beachRecords(ranked, { winners: ["Jun", "Jun", "Guest" + i], players: ["Pip", "Guest" + i], longest: i });
  }
  expect(ranked.wins).toHaveLength(48);
  expect(ranked.rallies).toHaveLength(8);
  expect(ranked.wins[0]).toEqual({ name: "Jun", value: 60 });
  expect(ranked.rallies).toContainEqual({ name: "Pip", value: 60 });
  const repeat = beachRecords(ranked, { winners: ["Guest60"], players: ["Guest60"], longest: 1 });
  expect(repeat.wins[1]).toEqual({ name: "Guest60", value: 2 });
  expect(beachRecords({ wins: [null], rallies: "bad" } as never)).toEqual(EMPTY_RECORDS);
});

async function visit(page: Page, port: number, east = false) {
  await page.setViewportSize({ width: 900, height: 540 });
  await observeWorld(page);
  await connectToParty(page, port);
  await page.addInitScript(({ key, east }) => {
    sessionStorage.setItem(key, JSON.stringify({
      roomSlug: "beach", position: [east ? 4 : -2, 0, 0], rotationY: 0, name: east ? "Jun" : "Pip",
      color: "#387779", hatColor: "#97435a", avatarId: "honey-bear", heldItem: null, savedAt: Date.now(),
    }));
  }, { key: RELOAD_SNAPSHOT_KEY, east });
  await page.goto("/?room=beach", { waitUntil: "domcontentloaded" });
  await waitForParty(page, "beach", 30_000);
  await page.waitForFunction(() => !!window.cafeCamera);
  return page.getByRole("region", { name: "Beach volleyball" });
}

test("two guests see free play, seven shared points, a rematch and a return to free play", async ({ page, context }) => {
  test.setTimeout(150_000);
  const worker = await unstable_dev("party/room.ts", {
    port: 0, persist: false, logLevel: "error",
    experimental: { disableExperimentalWarning: true, disableDevRegistry: true },
  });
  try {
    const west = await visit(page, worker.port);
    const other = await context.newPage();
    const east = await visit(other, worker.port, true);
    await page.keyboard.press("e");
    await expect(east).toContainText("Free play · Rally 1", { timeout: 12_000 });
    await west.getByRole("button", { name: "Match" }).click();
    await west.getByRole("button", { name: /Join West/ }).click();
    await east.getByRole("button", { name: "Join 1v1" }).click();
    await east.getByRole("button", { name: /Join East/ }).click();
    await expect(west).toContainText("West serve: You");
    await expect(west.getByRole("group", { name: "Volleyball controls" })).toHaveCount(0);
    await page.keyboard.press("j");
    const saved = page.waitForResponse(response =>
      response.url().endsWith("/api/state/beach/volleyball-records") &&
      response.request().method() === "PUT" && response.ok(), { timeout: 60_000 });
    for (let point = 1; point <= 7; point++) {
      await expect(page.getByRole("button", { name: "Serve volleyball" })).toHaveAttribute("aria-keyshortcuts", "E");
      await page.keyboard.press("e");
      for (const board of [west, east]) {
        await expect(board).toContainText(`West ${point} · 0 East`, { timeout: 10_000 });
      }
      if (point === 1) await page.screenshot({ path: "smoke-screenshots/volleyball.png" });
    }
    await expect(east).toContainText("West wins!");
    expect((await saved).request().postDataJSON().value.wins[0].name).toBe("Pip");
    await expect(east).toContainText("East serve: You", { timeout: 15_000 });
    await expect(west).toContainText("West 0 · 0 East");
    await east.getByRole("button", { name: "Leave" }).click();
    await expect(west).toContainText("Free play · Rally 1");
    await expect(west.getByRole("group", { name: "Volleyball controls" })).toBeVisible();
  } finally {
    await worker.stop();
  }
});

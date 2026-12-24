import { expect, test, type APIRequestContext, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { unstable_dev } from "wrangler";
import { createGame as createBreakout } from "../src/content/rooms/arcade/breakout";
import { createGame as createCocoa } from "../src/content/rooms/arcade/cocoa";
import { createGame as createLantern } from "../src/content/rooms/arcade/lantern";
import { createGame as createSleigh } from "../src/content/rooms/arcade/sleigh";
import { isCheerKind, pruneLobby, reconcileLobby, safeDisplayName } from "../src/content/rooms/arcade/lobby";
import { mergeWins, topFive, type WinEntry } from "../src/content/rooms/arcade/play";
import { connectToParty } from "./world";

test.describe("arcade multiplayer engines and helpers", () => {
  test("all four engines support solo play and synchronized 2-player completion", () => {
    // Snowball Breakout: 1P solo vs 2P versus
    const b1 = createBreakout({ players: 1 });
    expect(b1.lives).toBe(3);
    expect(b1.status).toBe("LV 1 ×1");
    expect((b1.snapshot() as { p2?: number | null }).p2).toBeNull();

    const b2 = createBreakout({ players: 2 });
    expect(b2.lives).toBeUndefined();
    const b2Init = b2.snapshot() as { p: number; p2: number };
    b2.step(0.1, -1, 1);
    const b2Moved = b2.snapshot() as { p: number; p2: number };
    expect(b2Moved.p).toBeLessThan(b2Init.p);
    expect(b2Moved.p2).toBeGreaterThan(b2Init.p2);
    for (let i = 0; i < 4000 && !b2.finished; i++) {
      b2.step(1 / 60, -1, 1);
    }
    expect(b2.finished).toBe(true);
    expect(["p1", "p2", "draw"]).toContain(b2.winner);

    // Cocoa Catch: 1P solo vs 2P co-op
    const c1 = createCocoa({ players: 1 });
    expect(c1.lives).toBe(3);
    expect((c1.snapshot() as { m2: number | null }).m2).toBeNull();

    const c2 = createCocoa({ players: 2 });
    expect(c2.status).toBe("CO-OP ×1");
    const c2Init = c2.snapshot() as { m1: number; m2: number };
    c2.step(0.1, -1, 1);
    const c2Moved = c2.snapshot() as { m1: number; m2: number };
    expect(c2Moved.m1).toBeLessThan(c2Init.m1);
    expect(c2Moved.m2).toBeGreaterThan(c2Init.m2);
    for (let i = 0; i < 4000 && !c2.finished; i++) {
      c2.step(1 / 60, -1, -1);
    }
    expect(c2.finished).toBe(true);

    // Lantern Trail: 1P solo vs 2P versus
    const l1 = createLantern({ players: 1 });
    expect(l1.status).toBe("4 lights");
    expect((l1.snapshot() as { c2: number[] | null }).c2).toBeNull();

    const l2 = createLantern({ players: 2 });
    l2.turn?.("up");
    l2.turnP2?.("down");
    for (let i = 0; i < 600 && !l2.finished; i++) {
      l2.step(1 / 60, 0, 0);
    }
    expect(l2.finished).toBe(true);
    expect(["p1", "p2", "draw"]).toContain(l2.winner);

    // Starlight Sleigh: 1P solo vs 2P versus
    const s1 = createSleigh({ players: 1 });
    expect(s1.lives).toBe(3);
    expect((s1.snapshot() as { x2?: number | null }).x2).toBeNull();

    const s2 = createSleigh({ players: 2 });
    expect(s2.lives).toBeUndefined();
    const s2Init = s2.snapshot() as { x: number; x2: number };
    s2.step(0.1, -1, 1);
    const s2Moved = s2.snapshot() as { x: number; x2: number };
    expect(s2Moved.x).toBeLessThan(s2Init.x);
    expect(s2Moved.x2).toBeGreaterThan(s2Init.x2);
    for (let i = 0; i < 8000 && !s2.finished; i++) {
      // Steer P1 toward lane 0 obstacles periodically while P2 dodges so match completes cleanly.
      s2.step(1 / 60, i % 180 < 90 ? -1 : 1, 0);
    }
    expect(s2.finished).toBe(true);
    expect(["p1", "p2", "draw"]).toContain(s2.winner);
  });

  test("lobby pruning, cheer validation, and leaderboard helpers stay pure and safe", () => {
    const now = 50_000;
    const pruned = pruneLobby(
      {
        p1: { id: "a", name: "Maple", ts: now - 1000 },
        p2: { id: "b", name: "Cedar", ts: now - 2000 },
        spectators: [
          { id: "c", name: "Juniper", ts: now - 1000 },
          { id: "stale", name: "Old", ts: now - 20_000 },
        ],
        phase: "playing",
      },
      now,
      new Set(["a", "b", "c"]),
      "a",
    );
    expect(pruned.p1?.id).toBe("a");
    expect(pruned.p2?.id).toBe("b");
    expect(pruned.spectators.map(s => s.id)).toEqual(["c"]);
    expect(pruned.phase).toBe("playing");

    // Reconciling a stale lobby snapshot preserves a live spectator from slot events
    // without demoting players who already have newer seat timestamps.
    const reconciled = reconcileLobby(
      {
        p1: { id: "a", name: "Maple", ts: now - 500 },
        p2: { id: "b", name: "Cedar", ts: now - 400 },
        spectators: [],
        phase: "playing",
      },
      [
        { action: "spectate", role: "spectator", member: { id: "c", name: "Juniper", ts: now - 600 } },
        { action: "spectate", role: "spectator", member: { id: "a", name: "Maple", ts: now - 900 } },
      ],
      now,
      2,
      new Set(["a", "b", "c"]),
      "a",
    );
    expect(reconciled.p1?.id).toBe("a");
    expect(reconciled.p2?.id).toBe("b");
    expect(reconciled.spectators.map(s => s.id)).toEqual(["c"]);
    expect(reconciled.phase).toBe("playing");

    // A newer spectate/leave slot event moves P1 off the seat and resets phase to idle.
    const p1SteppedDown = reconcileLobby(
      reconciled,
      [
        { action: "spectate", role: "spectator", member: { id: "a", name: "Maple", ts: now - 100 } },
        { action: "leave", role: "spectator", member: { id: "c", name: "Juniper", ts: now - 100 } },
      ],
      now,
      2,
      new Set(["a", "b", "c"]),
      "b",
    );
    expect(p1SteppedDown.p1).toBeNull();
    expect(p1SteppedDown.p2?.id).toBe("b");
    expect(p1SteppedDown.spectators.map(s => s.id)).toEqual(["a"]);
    expect(p1SteppedDown.phase).toBe("idle");

    // Seat handoffs survive stale snapshots even when the former player's later
    // spectator heartbeat has a newer timestamp than the replacement claim.
    const handedOff = reconcileLobby(
      reconciled,
      [
        { action: "join", role: "p1", member: { id: "c", name: "Juniper", ts: now - 50 } },
        { action: "spectate", role: "spectator", member: { id: "a", name: "Maple", ts: now - 10 } },
      ],
      now,
      2,
      new Set(["a", "b", "c"]),
      "b",
    );
    expect(handedOff.p1?.id).toBe("c");
    expect(handedOff.p2?.id).toBe("b");
    expect(handedOff.spectators.map(s => s.id)).toEqual(["a"]);

    expect(isCheerKind("nice")).toBe(true);
    expect(isCheerKind("invalid")).toBe(false);
    expect(safeDisplayName("https://spam.example")).toBe("Guest");

    expect(topFive([{ name: "Maple", score: 100 }], [{ name: "Cedar", score: 250 }])).toEqual([
      { name: "Cedar", score: 250 },
      { name: "Maple", score: 100 },
    ]);

    const wins1 = mergeWins([], "Maple", ["Maple", "Cedar"]);
    expect(wins1).toEqual([
      { name: "Maple", wins: 1, matches: 1 },
      { name: "Cedar", wins: 0, matches: 1 },
    ]);
    const wins2 = mergeWins(wins1, "Maple", ["Maple", "Cedar"]);
    expect(wins2[0]).toEqual({ name: "Maple", wins: 2, matches: 2 });
  });
});

async function readWins(
  request: APIRequestContext,
  baseURL: string,
  slug: string,
): Promise<WinEntry[]> {
  const res = await request.get(`${baseURL}/api/state/${slug}/wins`);
  expect(res.ok()).toBe(true);
  const body = (await res.json()) as { value?: unknown };
  return Array.isArray(body.value) ? (body.value as WinEntry[]) : [];
}

interface GuestSession {
  context: BrowserContext;
  page: Page;
}

async function openGuest(
  browser: Browser,
  baseURL: string,
  port: number,
  name: string,
  slug: string,
): Promise<GuestSession> {
  const origin = new URL(baseURL).origin;
  const context = await browser.newContext({
    viewport: { width: 400, height: 520 },
    storageState: {
      cookies: [],
      origins: [{
        origin,
        localStorage: [{ name: "cozy-cafe:guest-profile:v1", value: JSON.stringify({ name }) }],
      }],
    },
  });
  const page = await context.newPage();
  await connectToParty(page, port);
  await page.goto(`${baseURL}/?room=arcade&open=${slug}`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => window.cafePartyWelcomed === "arcade", undefined, { timeout: 20_000 });
  return { context, page };
}

const CABINETS = [
  { slug: "arcade-lantern", title: "Lantern Trail", hasWinsTab: true, fourWay: true },
  { slug: "arcade-breakout", title: "Snowball Breakout", hasWinsTab: true, fourWay: false },
  { slug: "arcade-cocoa", title: "Cocoa Catch", hasWinsTab: false, fourWay: false },
  { slug: "arcade-sleigh", title: "Starlight Sleigh", hasWinsTab: true, fourWay: false },
] as const;

test.describe.serial("live 2-player matches, rematches, spectator cheers, and leaderboards", () => {
  let worker: Awaited<ReturnType<typeof unstable_dev>> | null = null;

  test.beforeAll(async () => {
    worker = await unstable_dev("party/room.ts", {
      port: 0,
      persist: false,
      logLevel: "error",
      experimental: { disableExperimentalWarning: true, disableDevRegistry: true },
    });
  });

  test.afterAll(async () => {
    await worker?.stop();
    worker = null;
  });

  for (const cabinet of CABINETS) {
    test(`${cabinet.title}: two guests complete a synced match + rematch while a third spectates and cheers`, async ({
      browser,
      baseURL,
      request,
    }) => {
      test.setTimeout(150_000);
      expect(worker).not.toBeNull();
      const port = worker!.port;
      const url = baseURL ?? "http://127.0.0.1:3000";
      const beforeWins = cabinet.hasWinsTab
        ? await readWins(request, url, cabinet.slug)
        : [];

      const [p1, p2, spec] = await Promise.all([
        openGuest(browser, url, port, "Maple", cabinet.slug),
        openGuest(browser, url, port, "Cedar", cabinet.slug),
        openGuest(browser, url, port, "Juniper", cabinet.slug),
      ]);

      try {
        const d1 = p1.page.getByRole("dialog", { name: cabinet.title });
        const d2 = p2.page.getByRole("dialog", { name: cabinet.title });
        const ds = spec.page.getByRole("dialog", { name: cabinet.title });
        await Promise.all([
          expect(d1).toBeVisible({ timeout: 15_000 }),
          expect(d2).toBeVisible({ timeout: 15_000 }),
          expect(ds).toBeVisible({ timeout: 15_000 }),
        ]);

        // P1 joins first, then P2 joins second; Spectator remains watching.
        await d1.getByRole("region", { name: "Cabinet lobby" }).getByRole("button", { name: "Join" }).click();
        await expect(d2.getByRole("region", { name: "Cabinet lobby" }).getByRole("button", { name: "Join P2" })).toBeVisible({ timeout: 10_000 });
        await d2.getByRole("region", { name: "Cabinet lobby" }).getByRole("button", { name: "Join P2" }).click();

        await expect(d1.getByRole("region", { name: "Cabinet lobby" })).toContainText("Maple", { timeout: 15_000 });
        await expect(d1.getByRole("region", { name: "Cabinet lobby" })).toContainText("Cedar", { timeout: 15_000 });
        await expect(ds.getByRole("region", { name: "Cabinet lobby" })).toContainText("1 watching", { timeout: 15_000 });

        // Spectator controls are disabled while cheer bar is available.
        const specPad = ds.getByRole("group", { name: "Game controls" });
        await expect(specPad.getByRole("button", { name: "Left" })).toBeDisabled();
        await expect(ds.getByRole("group", { name: "Spectator cheers" })).toBeVisible();

        // P1 starts the synced 2-player match.
        const p1Pad = d1.getByRole("group", { name: "Game controls" });
        const p2Pad = d2.getByRole("group", { name: "Game controls" });
        await p1Pad.getByRole("button", { name: "Start" }).click();

        await Promise.all([
          expect(p1Pad.getByRole("button", { name: "Pause" })).toBeVisible({ timeout: 10_000 }),
          expect(p2Pad.getByRole("button", { name: "Playing P2" })).toBeVisible({ timeout: 10_000 }),
          expect(specPad.getByRole("button", { name: "Watching" })).toBeVisible({ timeout: 10_000 }),
        ]);

        // In 1-life Lantern Trail, turn both players up right away: P1 starts at y=4 (5 moves
        // to the top wall) and P2 at y=8 (9 moves), so P2 wins decisively regardless of timing.
        if (cabinet.slug === "arcade-lantern") {
          await Promise.all([
            p1.page.keyboard.press("ArrowUp"),
            p2.page.keyboard.press("ArrowUp"),
          ]);
        }

        // Spectator sends a cheer; both players and spectator see it without interrupting play.
        await ds.getByRole("button", { name: "Cheer Nice!" }).click();
        await Promise.all([
          expect(d1.getByLabel("Spectator cheers feed")).toContainText("Juniper", { timeout: 5_000 }),
          expect(d2.getByLabel("Spectator cheers feed")).toContainText("Juniper", { timeout: 5_000 }),
        ]);
        if (cabinet.slug === "arcade-lantern") {
          await expect(p1Pad.getByRole("button", { name: /^(Pause|Rematch)$/ })).toBeVisible();
        } else {
          await expect(p1Pad.getByRole("button", { name: "Pause" })).toBeVisible();
        }

        // Drive P1 and P2 inputs so the match finishes cleanly with a clear winner.
        if (cabinet.slug === "arcade-lantern") {
          await expect(d1.getByRole("status")).toContainText("pts", { timeout: 60_000 });
        } else if (cabinet.slug === "arcade-sleigh") {
          // Sweep both sleds across all 5 lanes with long enough holds to cross lanes even at low software-WebGL FPS.
          const deadline = Date.now() + 90_000;
          let dir1: "ArrowLeft" | "ArrowRight" = "ArrowLeft";
          let dir2: "ArrowLeft" | "ArrowRight" = "ArrowRight";
          while (Date.now() < deadline) {
            if (await d1.getByRole("status").isVisible().catch(() => false)) break;
            await p1.page.keyboard.down(dir1);
            await p2.page.keyboard.down(dir2);
            await p1.page.waitForTimeout(1_800);
            await p1.page.keyboard.up(dir1);
            await p2.page.keyboard.up(dir2);
            dir1 = dir1 === "ArrowLeft" ? "ArrowRight" : "ArrowLeft";
            dir2 = dir2 === "ArrowLeft" ? "ArrowRight" : "ArrowLeft";
          }
          await expect(d1.getByRole("status")).toContainText("pts", { timeout: 15_000 });
        } else {
          await p1.page.keyboard.down("ArrowLeft");
          await p2.page.keyboard.down("ArrowRight");
          await expect(d1.getByRole("status")).toContainText("pts", { timeout: 90_000 });
          await p1.page.keyboard.up("ArrowLeft");
          await p2.page.keyboard.up("ArrowRight");
        }

        // Wait for natural match completion across P2 and Spectator.
        await expect(d2.getByRole("status")).toContainText("pts", { timeout: 15_000 });
        await expect(ds.getByRole("status")).toContainText("pts", { timeout: 15_000 });

        // Verify shared leaderboard tabs render and show persisted 2P records
        // relative to pre-match state so retries and repeated runs stay deterministic.
        if (cabinet.hasWinsTab) {
          const outcomeText = (await d1.getByRole("status").textContent()) ?? "";
          const winnerName = outcomeText.includes("P1 wins!")
            ? "Maple"
            : outcomeText.includes("P2 wins!")
              ? "Cedar"
              : null;
          if (cabinet.slug === "arcade-lantern") {
            expect(winnerName).not.toBeNull();
          }
          const expectedBoard = mergeWins(beforeWins, winnerName, ["Maple", "Cedar"]);
          const expectedMaple = expectedBoard.find(row => row.name === "Maple");
          const expectedCedar = expectedBoard.find(row => row.name === "Cedar");
          await expect.poll(async () => {
            const afterWins = await readWins(request, url, cabinet.slug);
            return {
              maple: afterWins.find(row => row.name === "Maple"),
              cedar: afterWins.find(row => row.name === "Cedar"),
            };
          }, { timeout: 10_000 }).toEqual({
            maple: expectedMaple,
            cedar: expectedCedar,
          });

          await ds.getByRole("button", { name: "2P Wins" }).click();
          await expect(ds.getByRole("button", { name: "2P Wins" })).toHaveAttribute("aria-pressed", "true");
          const visibleParticipants = expectedBoard
            .filter(row => row.wins > 0)
            .slice(0, 5)
            .filter(row => row.name === "Maple" || row.name === "Cedar");
          for (const participant of visibleParticipants) {
            const row = ds
              .locator("strong", { hasText: new RegExp(`^${participant.name}$`) })
              .locator("..");
            await expect(row).toContainText(
              `${participant.wins}W / ${participant.matches}G`,
              { timeout: 10_000 },
            );
          }
        }

        // Verify instant rematch flow initiated by P2 and launched by P1.
        await p2Pad.getByRole("button", { name: "Rematch" }).click();
        await expect(p2Pad.getByRole("button", { name: "Rematch Ready" })).toBeVisible();
        await expect(d1.getByRole("status")).toContainText("wants a rematch!", { timeout: 5_000 });

        await p1Pad.getByRole("button", { name: "Rematch" }).click();
        await expect(p1Pad.getByRole("button", { name: "Pause" })).toBeVisible({ timeout: 10_000 });
        await expect(p2Pad.getByRole("button", { name: "Playing P2" })).toBeVisible({ timeout: 10_000 });
      } finally {
        await Promise.all([
          p1.context.close(),
          p2.context.close(),
          spec.context.close(),
        ]);
      }
    });
  }

  test("solo play and mute-aware audio still work cleanly on a cabinet", async ({ page }) => {
    await page.addInitScript(() => {
      const notes: number[] = [];
      Object.assign(window, { arcadeNotes: notes });
      const start = OscillatorNode.prototype.start;
      OscillatorNode.prototype.start = function (at) {
        notes.push(this.frequency.value);
        start.call(this, at);
      };
    });

    await page.goto("/?room=arcade&open=arcade-sleigh", { waitUntil: "domcontentloaded" });
    const dialog = page.getByRole("dialog", { name: "Starlight Sleigh" });
    await expect(dialog).toBeVisible({ timeout: 15_000 });

    const pad = dialog.getByRole("group", { name: "Game controls" });
    await pad.getByRole("button", { name: "Join" }).click();
    await pad.getByRole("button", { name: "Start" }).click();
    const startSolo = pad.getByRole("button", { name: "Start Solo" });
    if (await startSolo.isVisible().catch(() => false)) {
      await startSolo.tap().catch(() => startSolo.click());
    }
    await expect(pad.getByRole("button", { name: "Pause" })).toBeVisible();

    // Pause and verify unmuted play emitted tones, then mute global Cafe sound
    // and verify spectator cheers emit no further oscillator notes.
    await pad.getByRole("button", { name: "Pause" }).click();
    await expect(dialog.getByRole("status")).toContainText("Paused");
    const unmutedCount = await page.evaluate(
      () => (window as Window & { arcadeNotes: number[] }).arcadeNotes.length,
    );
    expect(unmutedCount).toBeGreaterThan(0);

    const characterPicker = page.getByRole("button", { name: /change character/ });
    await characterPicker.click();
    const cafeSound = page.getByRole("switch", { name: /Cafe sound/ });
    await expect(cafeSound).toBeChecked();
    await cafeSound.click();
    await expect(cafeSound).not.toBeChecked();
    await characterPicker.click();

    const beforeMuted = await page.evaluate(
      () => (window as Window & { arcadeNotes: number[] }).arcadeNotes.length,
    );
    await dialog.getByRole("button", { name: "Spectate" }).click();
    await dialog.getByRole("button", { name: "Cheer Go!" }).click();
    await expect(dialog.getByLabel("Spectator cheers feed")).toContainText("Go!");
    const afterMuted = await page.evaluate(
      () => (window as Window & { arcadeNotes: number[] }).arcadeNotes.length,
    );
    expect(afterMuted).toBe(beforeMuted);
  });
});

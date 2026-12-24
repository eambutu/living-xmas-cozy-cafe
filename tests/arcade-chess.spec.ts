import { expect, test } from "@playwright/test";
import { chooseMove, game, play, square, type Game } from "../src/content/interactables/arcade-chess/chess";
import { RELOAD_SNAPSHOT_KEY } from "../src/core/features/presence/reloadSnapshot";
import { clickPoint, observeWorld } from "./world";

function find(state: Game, notation: string) {
  return state.moves.find(m => square(m.from) + square(m.to) + (m.promote ?? "") === notation);
}

function line(notation: string, initial = game()) {
  return notation.split(" ").reduce((state, step) => {
    const move = find(state, step);
    if (!move) throw Error("Illegal move: " + step);
    return play(state, move);
  }, initial);
}

function position(pieces: Record<string, string>, white = true) {
  const board = Array.from({ length: 64 }, (_, i) => pieces[square(i)] ?? ".").join("");
  return game({ board, white, ep: -1, rooks: [] });
}

test("standard opening move counts and legal bot replies", () => {
  const opening = game();
  expect(opening.moves).toHaveLength(20);
  const replies = opening.moves.map(move => play(opening, move));
  expect(replies.flatMap(s => s.moves)).toHaveLength(400);
  expect(replies.flatMap(s => s.moves.flatMap(m => play(s, m).moves))).toHaveLength(8902);
  for (const state of replies) expect(state.moves).toContain(chooseMove(state));
  expect(play(opening, { from: 52, to: 28 })).toBe(opening);
});

test("castling moves both pieces and requires a safe path and unmoved rook", () => {
  const ready = line("e2e4 e7e5 g1f3 b8c6 f1e2 g8f6");
  expect(line("e1g1", ready).board.slice(-4)).toBe(".RK.");
  expect(find(line("h1g1 a7a6 g1h1 a6a5", ready), "e1g1")).toBeUndefined();
  const attacked = line("e2e4 b7b6 g1f3 c8a6 g2g3 b8c6 f1g2 h7h6");
  expect(find(attacked, "e1g1")).toBeUndefined();
});

test("en passant expires immediately; promotions include underpromotion", () => {
  const ready = line("e2e4 a7a6 e4e5 d7d5");
  expect(line("e5d6", ready).board[27]).toBe(".");
  expect(find(line("a2a3 a6a5", ready), "e5d6")).toBeUndefined();
  const promotion = position({ a7: "P", e1: "K", e8: "k" });
  expect(promotion.moves.filter(m => m.promote)).toHaveLength(4);
  expect(line("a7a8n", promotion).board[0]).toBe("N");
});

test("pins, mate, stalemate and threefold repetition", () => {
  expect(find(position({ e1: "K", e2: "R", e8: "r", a8: "k" }), "e2d2")).toBeUndefined();
  const mate = line("f2f3 e7e5 g2g4 d8h4");
  expect(mate.result).toBe("Black wins by mate");
  expect(chooseMove(mate)).toBeUndefined();
  expect(position({ a8: "k", b6: "Q", c6: "K" }, false).result).toContain("stalemate");
  const repeat = line("g1f3 g8f6 f3g1 f6g8 g1f3 g8f6 f3g1 f6g8");
  expect(repeat.result).toContain("repetition");
  expect(repeat.moves).toHaveLength(0);
});

test("the 3D bistro board opens a legal game against Pip and resets", async ({ page }) => {
  await observeWorld(page, "interactable:arcade-chess");
  await page.addInitScript(key => {
    sessionStorage.setItem(key, JSON.stringify({
      roomSlug: "arcade", seatId: "bistro-0", position: [3.52, 0, 1.9], rotationY: 0,
      name: "Maple", color: "#387779", hatColor: "#b33732", avatarId: "honey-bear",
      heldItem: null, savedAt: Date.now(),
    }));
  }, RELOAD_SNAPSHOT_KEY);
  await page.goto("/?room=arcade&style=2", { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.cafeScene);
  await expect(page.getByRole("button", { name: /Stand up/ })).toBeVisible();
  await page.screenshot({ path: "smoke-screenshots/chess-seated.png" });
  await clickPoint(page, [4.6, 1.08, 1.8]);
  const sheet = page.getByRole("dialog", { name: "Candlelit Chess" });
  await expect(sheet).toBeVisible();
  await sheet.getByRole("button", { name: "e2, White pawn" }).click();
  await expect(sheet.getByRole("button", { name: "e5, empty" })).toBeDisabled();
  await expect(sheet.getByRole("button", { name: /legal move/ })).toHaveCount(2);
  await expect(sheet.getByRole("button", { name: "Reset" })).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: "smoke-screenshots/chess-desktop.png" });
  await sheet.getByRole("button", { name: "e4, empty, legal move" }).click();
  await expect(sheet.getByRole("button", { name: "e4, White pawn" })).toBeVisible();
  await expect(sheet.getByRole("status")).toHaveText("White to move");
  await expect(sheet.getByRole("button", { name: /^[a-h][5-6], Black/ })).toHaveCount(1);
  await sheet.getByRole("button", { name: "Reset" }).click();
  await expect(sheet.getByRole("button", { name: "e2, White pawn" })).toBeEnabled();
  await expect(sheet.getByRole("button", { name: /^[a-h][5-6], Black/ })).toHaveCount(0);
});

test.describe("chess on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("pass and play by tapping through checkmate and a rematch", async ({ page }) => {
    await page.goto("/?room=arcade&open=arcade-chess", { waitUntil: "domcontentloaded" });
    const sheet = page.getByRole("dialog", { name: "Candlelit Chess" });
    await expect(sheet).toBeVisible({ timeout: 20_000 });
    await sheet.getByRole("button", { name: "Pass & play" }).tap();
    const tap = (name: string) => sheet.getByRole("button", { name: new RegExp("^" + name + ",") }).tap();
    for (const point of ["f2", "f3", "e7", "e5", "g2", "g4", "d8"]) await tap(point);
    await expect(sheet.getByRole("button", { name: "h4, empty, legal move" })).toBeInViewport();
    await page.screenshot({ path: "smoke-screenshots/chess-mobile.png" });
    await tap("h4");
    await expect(sheet.getByRole("status")).toHaveText("Black wins by mate");
    await expect(sheet.getByRole("button", { name: "e2, White pawn" })).toBeDisabled();
    await sheet.getByRole("button", { name: "Reset" }).tap();
    await expect(sheet.getByRole("status")).toHaveText("White to move");
    await expect(sheet.getByRole("button", { name: "g2, White pawn" })).toBeEnabled();
    await sheet.getByRole("button", { name: "Close" }).tap();
    await expect(sheet).toBeHidden();
  });
});

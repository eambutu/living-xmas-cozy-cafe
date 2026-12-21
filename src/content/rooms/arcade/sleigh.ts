import { box, clamp, disc, flakes, glow, pine, sky, sparkle, type Canvas } from "./art";
import type { GameOptions, Round } from "./play";

interface Row {
  y: number;
  star: number;
  obstacle: number;
  drift: boolean;
  passed?: boolean;
  collected?: boolean;
  hit?: boolean;
  hit2?: boolean;
}

const laneWidth = 56;

export function emblem(c: Canvas, x: number, y: number) {
  glow(c, "#ffba33", x, y, 21);
  c.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = i * Math.PI / 5;
    const r = i % 2 === 0 ? 13 : 6;
    c.lineTo(x + Math.sin(a) * r, y - Math.cos(a) * r);
  }
  c.fillStyle = "#ffda4d";
  c.fill();
  disc(c, "#fff9af", x - 1, y - 2, 3.5);
}

function drawSleigh(
  c: Canvas,
  distance: number,
  x: number,
  lean: number,
  variant: "p1" | "p2",
  tag?: string,
) {
  const isP2 = variant === "p2";
  c.save();
  c.translate(x, 216);
  c.rotate(lean * 0.2);
  glow(c, isP2 ? "#6af0d2" : "#ff9c58", 0, 8, 33);
  for (const side of [-1, 1]) {
    box(c, isP2 ? "#95f7d8" : "#ffda71", side * 13 - 2, -20, 4, 39, 2);
    disc(c, isP2 ? "#d6fff2" : "#ffeda3", side * 13, -19, 4);
    for (let j = 0; j < 4; j++) {
      const y = 20 + (distance + j * 10) % 40;
      disc(c, isP2 ? "#95f7d8" : "#ffdc89", side * (12 + (y - 20) * 0.15), y, 3 - (y - 20) / 15);
    }
  }
  box(c, isP2 ? "#14524d" : "#842539", -12, -15, 24, 33, 6);
  box(c, isP2 ? "#2ba89a" : "#f94a43", -12, -16, 24, 29, 5);
  box(c, isP2 ? "#d6fff2" : "#fff1b4", -12, -12, 24, 4);
  box(c, isP2 ? "#d96b4a" : "#177568", -8, -5, 16, 15, 2);
  box(c, "#ffdb6f", -2, -5, 4, 15);
  box(c, "#ffdb6f", -8, 0, 16, 4);
  c.restore();

  if (tag) {
    box(c, isP2 ? "#16574c" : "#782433", x - 11, 242, 22, 12, 4);
    c.fillStyle = "#fff6de";
    c.font = "bold 9px monospace";
    c.textAlign = "center";
    c.fillText(tag, x, 251);
  }
}

function scene(
  c: Canvas,
  distance: number,
  x1: number,
  rows: Row[],
  lean1: number,
  x2?: number | null,
  lean2 = 0,
) {
  sky(c, "#181749", "#395b92");
  for (let i = 0; i < 5; i++) {
    const left = 20 + i * laneWidth;
    box(c, "#b7dbff11", left, 0, 54, 272);
    for (let j = -1; j < 7; j++) {
      const y = (distance % 42) + j * 42;
      box(c, "#98c6ff40", left, y, 2, 18);
    }
  }
  flakes(c, distance);
  for (const edge of [6, 314]) {
    box(c, "#579bd1", edge - 10, 0, 20, 272);
    for (let j = -1; j < 11; j++) {
      disc(c, "#b2e6fa", edge, distance % 28 + j * 28, 17);
      disc(c, "#f1fdff", edge, distance % 28 + j * 28, 12);
    }
  }
  const twoPlayer = typeof x2 === "number";
  for (const row of rows) {
    if (!row.collected) emblem(c, row.star, row.y);
    if (twoPlayer ? row.hit && row.hit2 : row.hit) continue;
    if (row.drift) {
      disc(c, "#b5e0ff", row.obstacle, row.y - 2, 13);
      box(c, "#91bbf2", row.obstacle - 19, row.y - 7, 38, 20, 9);
      box(c, "#fffaf0", row.obstacle - 18, row.y - 9, 36, 16, 8);
      disc(c, "#fffaf0", row.obstacle - 3, row.y - 6, 10);
      box(c, "#7ab2d4", row.obstacle - 9, row.y + 1, 17, 3, 1);
    } else pine(c, row.obstacle, row.y, 1);
  }
  drawSleigh(c, distance, x1, lean1, "p1", twoPlayer ? "P1" : undefined);
  if (twoPlayer) {
    drawSleigh(c, distance, x2, lean2, "p2", "P2");
  }
}

export function attract(c: Canvas, t: number) {
  const rows = [0, 1, 2].map(i => ({
    y: (t * 83 + i * 100) % 300 - 15, star: 104 + i * 56, obstacle: i % 2 ? 48 : 272, drift: i === 1,
  }));
  scene(
    c,
    t * 83,
    108 + 44 * Math.sin(t * 1.7),
    rows,
    Math.cos(t * 1.7),
    212 + 44 * Math.cos(t * 1.5),
    -Math.sin(t * 1.5),
  );
}

interface SleighSnap {
  d: number;
  x: number;
  ln: number;
  x2?: number | null;
  ln2?: number;
  r: [number, number, number, number, number, number, number?][];
}

export function drawSnapshot(c: Canvas, data: unknown, t: number) {
  if (!data || typeof data !== "object") return attract(c, t);
  const snap = data as Partial<SleighSnap>;
  const rows: Row[] = [];
  if (Array.isArray(snap.r)) {
    for (const item of snap.r) {
      if (!Array.isArray(item)) continue;
      rows.push({
        y: typeof item[0] === "number" && Number.isFinite(item[0]) ? clamp(item[0], -200, 360) : 0,
        star: typeof item[1] === "number" && Number.isFinite(item[1]) ? clamp(item[1], 0, 320) : 160,
        obstacle: typeof item[2] === "number" && Number.isFinite(item[2]) ? clamp(item[2], 0, 320) : 48,
        drift: Boolean(item[3]),
        collected: Boolean(item[4]),
        hit: Boolean(item[5]),
        hit2: Boolean(item[6]),
      });
      if (rows.length >= 20) break;
    }
  }
  const x2 = typeof snap.x2 === "number" && Number.isFinite(snap.x2) ? clamp(snap.x2, 36, 284) : null;
  const ln2 = typeof snap.ln2 === "number" && Number.isFinite(snap.ln2) ? clamp(snap.ln2, -1, 1) : 0;
  scene(
    c,
    typeof snap.d === "number" && Number.isFinite(snap.d) ? Math.max(0, snap.d) : 0,
    typeof snap.x === "number" && Number.isFinite(snap.x) ? clamp(snap.x, 36, 284) : 160,
    rows,
    typeof snap.ln === "number" && Number.isFinite(snap.ln) ? clamp(snap.ln, -1, 1) : 0,
    x2,
    ln2,
  );
}

export function createGame(options?: GameOptions): Round {
  const twoPlayer = options?.players === 2;
  let x1 = twoPlayer ? 104 : 160;
  let lean1 = 0;
  let x2 = 216;
  let lean2 = 0;
  let distance = 0;
  let combo1 = 1;
  let combo2 = 1;
  let score1 = 0;
  let score2 = 0;
  let lives1 = 3;
  let lives2 = 3;
  let lane = 2;
  const rows: Row[] = [{ y: 55, star: 160, obstacle: 48, drift: false }];
  const flash = sparkle();

  return {
    score: 0,
    lives: twoPlayer ? undefined : 3,
    p1Score: 0,
    p2Score: 0,
    status: twoPlayer ? "P1 0 ♥3 · P2 0 ♥3" : "×1",
    finished: false,
    step(dt, axis, axis2 = 0) {
      flash.step(dt);
      const travel = dt * Math.min(265, 105 + distance * 0.016);
      x1 = clamp(x1 + axis * dt * 278, 36, 284);
      lean1 += (axis - lean1) * dt * 10;
      if (twoPlayer) {
        x2 = clamp(x2 + axis2 * dt * 278, 36, 284);
        lean2 += (axis2 - lean2) * dt * 10;
      }
      distance += travel;
      const last = rows[rows.length - 1];
      if (last.y >= 105) {
        // A star is at most one lane away and always has a safe route.
        lane = clamp(lane + Math.floor(Math.random() * 3) - 1, 0, 4);
        const other = (lane + 1 + Math.floor(Math.random() * 4)) % 5;
        rows.push({
          y: last.y - 130, star: 48 + lane * laneWidth, obstacle: 48 + other * laneWidth, drift: Math.random() < 0.4,
        });
      }
      for (const row of rows) {
        row.y += travel;
        if (row.passed || Math.abs(row.y - 216) > 24) {
          if (!row.passed && row.y > 240) {
            row.passed = true;
            if (!row.collected) {
              combo1 = 1;
              combo2 = 1;
            }
            if (!row.hit) score1 += 5;
            if (twoPlayer && !row.hit2) score2 += 5;
          }
          continue;
        }
        if (!row.collected) {
          const got1 = Math.abs(row.star - x1) < 23;
          const got2 = twoPlayer && Math.abs(row.star - x2) < 23;
          if (got1 || got2) {
            row.collected = true;
            if (got1) {
              score1 += combo1 * 25;
              combo1 = Math.min(5, combo1 + 1);
            }
            if (got2) {
              score2 += combo2 * 25;
              combo2 = Math.min(5, combo2 + 1);
            }
            flash.start(row.star, row.y, got2 && !got1 ? "#7df7dd" : "#ffdf81");
          }
        }
        // Include the exact midpoint so parking on a lane divider carries risk.
        if (!row.hit && Math.abs(row.obstacle - x1) <= laneWidth / 2) {
          row.hit = true;
          combo1 = 1;
          lives1 = Math.max(0, lives1 - 1);
          flash.start(x1, row.y, "#ff806a");
        }
        if (twoPlayer && !row.hit2 && Math.abs(row.obstacle - x2) <= laneWidth / 2) {
          row.hit2 = true;
          combo2 = 1;
          lives2 = Math.max(0, lives2 - 1);
          flash.start(x2, row.y, "#ff806a");
        }
      }
      if (rows[0].y > 308) rows.shift();

      if (!twoPlayer) {
        this.score = score1;
        this.lives = lives1;
        this.finished = lives1 === 0;
        this.status = "×" + combo1;
        return;
      }

      if (lives1 === 0 || lives2 === 0) {
        this.finished = true;
        if (lives1 === 0 && lives2 === 0) {
          this.winner = score1 > score2 ? "p1" : score2 > score1 ? "p2" : "draw";
          this.status = this.winner === "p1" ? "P1 wins!" : this.winner === "p2" ? "P2 wins!" : "Draw!";
        } else if (lives2 === 0) {
          score1 += 100;
          this.winner = "p1";
          this.status = "P1 wins!";
        } else {
          score2 += 100;
          this.winner = "p2";
          this.status = "P2 wins!";
        }
        this.p1Score = score1;
        this.p2Score = score2;
        this.score = Math.max(score1, score2);
        return;
      }

      this.p1Score = score1;
      this.p2Score = score2;
      this.score = Math.max(score1, score2);
      this.status = `P1 ${score1} ♥${lives1} · P2 ${score2} ♥${lives2}`;
    },
    draw(c) {
      scene(c, distance, x1, rows, lean1, twoPlayer ? x2 : null, lean2);
      flash.draw(c);
    },
    snapshot(): SleighSnap {
      return {
        d: Math.round(distance),
        x: Math.round(x1),
        ln: Math.round(lean1 * 100) / 100,
        x2: twoPlayer ? Math.round(x2) : null,
        ln2: twoPlayer ? Math.round(lean2 * 100) / 100 : undefined,
        r: rows.map(row => [
          Math.round(row.y),
          row.star,
          row.obstacle,
          row.drift ? 1 : 0,
          row.collected ? 1 : 0,
          row.hit ? 1 : 0,
          row.hit2 ? 1 : 0,
        ]),
      };
    },
  };
}

import { box, clamp, disc, flakes, glow, pine, sky, sparkle, type Canvas } from "./art";
import type { Round } from "./play";

interface Row {
  y: number;
  star: number;
  obstacle: number;
  drift: boolean;
  passed?: boolean;
  collected?: boolean;
  hit?: boolean;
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

function scene(c: Canvas, distance: number, x: number, rows: Row[], lean: number) {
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
  for (const row of rows) {
    if (!row.collected) emblem(c, row.star, row.y);
    if (row.hit) continue;
    if (row.drift) {
      disc(c, "#b5e0ff", row.obstacle, row.y - 2, 13);
      box(c, "#91bbf2", row.obstacle - 19, row.y - 7, 38, 20, 9);
      box(c, "#fffaf0", row.obstacle - 18, row.y - 9, 36, 16, 8);
      disc(c, "#fffaf0", row.obstacle - 3, row.y - 6, 10);
      box(c, "#7ab2d4", row.obstacle - 9, row.y + 1, 17, 3, 1);
    } else pine(c, row.obstacle, row.y, 1);
  }
  c.save();
  c.translate(x, 216);
  c.rotate(lean * 0.2);
  glow(c, "#ff9c58", 0, 8, 33);
  for (const side of [-1, 1]) {
    box(c, "#ffda71", side * 13 - 2, -20, 4, 39, 2);
    disc(c, "#ffeda3", side * 13, -19, 4);
    for (let j = 0; j < 4; j++) {
      const y = 20 + (distance + j * 10) % 40;
      disc(c, "#ffdc89", side * (12 + (y - 20) * 0.15), y, 3 - (y - 20) / 15);
    }
  }
  box(c, "#842539", -12, -15, 24, 33, 6);
  box(c, "#f94a43", -12, -16, 24, 29, 5);
  box(c, "#fff1b4", -12, -12, 24, 4);
  box(c, "#177568", -8, -5, 16, 15, 2);
  box(c, "#ffdb6f", -2, -5, 4, 15);
  box(c, "#ffdb6f", -8, 0, 16, 4);
  c.restore();
}

export function attract(c: Canvas, t: number) {
  const rows = [0, 1, 2].map(i => ({
    y: (t * 83 + i * 100) % 300 - 15, star: 104 + i * 56, obstacle: i % 2 ? 48 : 272, drift: i === 1,
  }));
  scene(c, t * 83, 160 + 56 * Math.sin(t * 1.7), rows, Math.cos(t * 1.7));
}

interface SleighSnap {
  d: number;
  x: number;
  ln: number;
  r: [number, number, number, number, number, number][];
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
      });
      if (rows.length >= 20) break;
    }
  }
  scene(
    c,
    typeof snap.d === "number" && Number.isFinite(snap.d) ? Math.max(0, snap.d) : 0,
    typeof snap.x === "number" && Number.isFinite(snap.x) ? clamp(snap.x, 36, 284) : 160,
    rows,
    typeof snap.ln === "number" && Number.isFinite(snap.ln) ? clamp(snap.ln, -1, 1) : 0,
  );
}

export function createGame(): Round {
  let x = 160;
  let lean = 0;
  let distance = 0;
  let combo = 1;
  let lane = 2;
  const rows: Row[] = [{ y: 55, star: 160, obstacle: 48, drift: false }];
  const flash = sparkle();
  return {
    score: 0, lives: 3, status: "×1", finished: false,
    step(dt, axis) {
      flash.step(dt);
      const travel = dt * Math.min(265, 105 + distance * 0.016);
      x = clamp(x + axis * dt * 278, 36, 284);
      lean += (axis - lean) * dt * 10;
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
            if (!row.collected) combo = 1;
            if (!row.hit) this.score += 5;
          }
          continue;
        }
        if (!row.collected && Math.abs(row.star - x) < 23) {
          this.score += combo * 25;
          combo = Math.min(5, combo + 1);
          row.collected = true;
          flash.start(row.star, row.y);
        }
        // Include the exact midpoint so parking on a lane divider carries risk.
        if (!row.hit && Math.abs(row.obstacle - x) <= laneWidth / 2) {
          row.hit = true;
          combo = 1;
          this.finished = --this.lives! === 0;
          flash.start(x, row.y, "#ff806a");
        }
      }
      if (rows[0].y > 308) rows.shift();
      this.status = "×" + combo;
    },
    draw(c) {
      scene(c, distance, x, rows, lean);
      flash.draw(c);
    },
    snapshot(): SleighSnap {
      return {
        d: Math.round(distance),
        x: Math.round(x),
        ln: Math.round(lean * 100) / 100,
        r: rows.map(row => [
          Math.round(row.y),
          row.star,
          row.obstacle,
          row.drift ? 1 : 0,
          row.collected ? 1 : 0,
          row.hit ? 1 : 0,
        ]),
      };
    },
  };
}

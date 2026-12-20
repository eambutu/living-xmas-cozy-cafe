import { box, clamp, disc, flakes, glow, pine, sky, sparkle, type Canvas } from "./art";
import type { Round } from "./play";

const colors = ["#70dfcb", "#70c3fd", "#afabff", "#ffaaae", "#ffce78"];

function bricks(level: number) {
  return Array.from({ length: 8 * Math.min(7, 3 + level) }, (_, index) => {
    const row = Math.floor(index / 8);
    return {
      x: 9 + index % 8 * 38, y: 20 + row * 19,
      color: colors[(row + level - 1) % colors.length],
      hits: (index + row + level) % 4 === 0 ? 2 : 1,
    };
  });
}

export function emblem(c: Canvas, x: number, y: number) {
  glow(c, "#b4ffff", x, y, 17);
  disc(c, "#a2dbff", x, y, 6);
  disc(c, "#ffffff", x - 1, y - 1, 5);
}

function scene(c: Canvas, time: number, wall: ReturnType<typeof bricks>, paddle: number, x: number, y: number) {
  sky(c, "#08273c", "#207c7b");
  glow(c, "#68c4ae", 271, 175, 93);
  disc(c, "#fff0ce", 271, 175, 18);
  for (let i = 0; i < 11; i++) {
    pine(c, 32 * i, 234 + Math.sin(i * 9) * 10, 1 + i % 4 * 0.38);
  }
  box(c, "#113e50b3", 0, 185, 320, 87);
  flakes(c, time * 15);
  for (const brick of wall) {
    if (!brick.hits) continue;
    const { x, y, color, hits } = brick;
    box(c, "#092544", x, y + 2, 35, 15, 4);
    box(c, color, x, y, 35, 15, 4);
    box(c, "#ffffffb3", x + 2, y + 1, 31, 3, 2);
    box(c, "#16305644", x + 3, y + 11, 29, 3, 1);
    if (hits === 2) {
      box(c, "#24526b", x + 12, y + 6, 11, 4, 2);
      box(c, "#ffffff", x + 5, y + 5, 3, 4);
      box(c, "#ffffff", x + 27, y + 5, 3, 4);
    }
  }
  box(c, "#572f24", paddle - 33, 248, 66, 13, 5);
  box(c, "#d58943", paddle - 33, 246, 66, 11, 5);
  box(c, "#ffdb8d", paddle - 30, 246, 60, 3, 1);
  for (const offset of [-29, 29]) box(c, "#a2ffe0", paddle + offset - 3, 246, 6, 11, 2);
  emblem(c, x, y);
}

const preview = bricks(1);
export function attract(c: Canvas, t: number) {
  const x = 160 + Math.sin(t * 1.8) * 113;
  scene(c, t, preview, x, x, 240 - Math.abs(Math.sin(t * 2.2)) * 139);
}

interface BreakoutSnap {
  l: number;
  p: number;
  x: number;
  y: number;
  h: number[];
}

export function drawSnapshot(c: Canvas, data: unknown, t: number) {
  if (!data || typeof data !== "object") return attract(c, t);
  const snap = data as Partial<BreakoutSnap>;
  const level = typeof snap.l === "number" && Number.isFinite(snap.l) ? clamp(Math.floor(snap.l), 1, 20) : 1;
  const wall = bricks(level);
  if (Array.isArray(snap.h)) {
    for (let i = 0; i < wall.length; i++) {
      const h = snap.h[i];
      wall[i].hits = typeof h === "number" && Number.isFinite(h) ? clamp(Math.floor(h), 0, 2) : 0;
    }
  }
  scene(
    c,
    t,
    wall,
    typeof snap.p === "number" && Number.isFinite(snap.p) ? clamp(snap.p, 33, 287) : 160,
    typeof snap.x === "number" && Number.isFinite(snap.x) ? clamp(snap.x, 0, 320) : 160,
    typeof snap.y === "number" && Number.isFinite(snap.y) ? clamp(snap.y, 0, 280) : 240,
  );
}

export function createGame(): Round {
  let paddle = 160;
  let level = 1;
  let wall = bricks(level);
  let combo = 1;
  let speed = 183;
  let x = 160;
  let y = 240;
  let vx = 0;
  let vy = 0;
  let serve = 0.45;
  const flash = sparkle();

  function bounce(angle: number) {
    vx = speed * Math.sin(angle);
    vy = -speed * Math.cos(angle);
  }

  return {
    score: 0, lives: 3, status: "LV 1 ×1", finished: false,
    step(dt, axis) {
      flash.step(dt);
      paddle = clamp(paddle + axis * dt * 274, 33, 287);
      if (serve > 0) {
        x = paddle;
        y = 240;
        serve -= dt;
        if (serve <= 0) bounce(paddle > 160 ? -0.45 : 0.45);
        return;
      }
      const oldY = y;
      x += vx * dt;
      y += vy * dt;
      if (x < 6 || x > 314) {
        vx = -vx;
        x = clamp(x, 6, 314);
      }
      if (y < 6) {
        y = 6;
        vy = Math.abs(vy);
      }
      if (vy > 0 && oldY <= 240 && y >= 240 && Math.abs(x - paddle) <= 37) {
        y = 240;
        bounce((x - paddle) / 37 * 1.12);
        combo = 1;
      }
      if (y > 278) {
        this.finished = --this.lives! === 0;
        combo = 1;
        serve = 0.85;
      }
      for (const brick of wall) {
        if (!brick.hits || x <= brick.x - 6 || x >= brick.x + 41 ||
          y <= brick.y - 6 || y >= brick.y + 21) continue;
        if (oldY <= brick.y - 6 || oldY >= brick.y + 21) {
          y = vy > 0 ? brick.y - 6 : brick.y + 21;
          vy = -vy;
        } else {
          x = vx > 0 ? brick.x - 6 : brick.x + 41;
          vx = -vx;
        }
        brick.hits--;
        this.score += (brick.hits ? 5 : 20) * combo;
        combo = Math.min(4, combo + 1);
        flash.start(x, y, brick.color);
        if (wall.every(tile => !tile.hits)) {
          wall = bricks(++level);
          speed = Math.min(330, speed + 18);
          serve = 0.75;
          combo = 1;
        }
        break;
      }
      this.status = "LV " + level + " ×" + combo;
    },
    draw(c, t) {
      scene(c, t, wall, paddle, x, y);
      flash.draw(c);
    },
    snapshot(): BreakoutSnap {
      return {
        l: level,
        p: Math.round(paddle),
        x: Math.round(x),
        y: Math.round(y),
        h: wall.map(b => b.hits),
      };
    },
  };
}

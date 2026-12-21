import { box, clamp, disc, flakes, glow, pine, sky, sparkle, type Canvas } from "./art";
import type { GameOptions, Round } from "./play";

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

function drawBall(c: Canvas, x: number, y: number, variant: "p1" | "p2") {
  if (variant === "p2") {
    glow(c, "#7df7dd", x, y, 16);
    disc(c, "#5de0c4", x, y, 6);
    disc(c, "#e8fff9", x - 1, y - 1, 4.8);
    return;
  }
  emblem(c, x, y);
}

function drawPaddle(c: Canvas, paddle: number, y: number, variant: "p1" | "p2", tag?: string) {
  const isP2 = variant === "p2";
  box(c, isP2 ? "#184a45" : "#572f24", paddle - 33, y + 2, 66, 11, 5);
  box(c, isP2 ? "#2fa38b" : "#d58943", paddle - 33, y, 66, 10, 5);
  box(c, isP2 ? "#95f7d8" : "#ffdb8d", paddle - 30, y, 60, 3, 1);
  for (const offset of [-29, 29]) {
    box(c, isP2 ? "#ffe596" : "#a2ffe0", paddle + offset - 3, y, 6, 10, 2);
  }
  if (tag) {
    c.fillStyle = isP2 ? "#103532" : "#4a2417";
    c.font = "bold 8px monospace";
    c.textAlign = "center";
    c.fillText(tag, paddle, y + 8.5);
  }
}

interface BallPos {
  x: number;
  y: number;
}

function scene(
  c: Canvas,
  time: number,
  wall: ReturnType<typeof bricks>,
  paddle1: number,
  ball1: BallPos,
  paddle2?: number | null,
  ball2?: BallPos | null,
) {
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
  const twoPlayer = typeof paddle2 === "number";
  if (twoPlayer) {
    drawPaddle(c, paddle2, 233, "p2", "P2");
  }
  drawPaddle(c, paddle1, 248, "p1", twoPlayer ? "P1" : undefined);
  drawBall(c, ball1.x, ball1.y, "p1");
  if (twoPlayer && ball2) {
    drawBall(c, ball2.x, ball2.y, "p2");
  }
}

const preview = bricks(1);
export function attract(c: Canvas, t: number) {
  const x1 = 110 + Math.sin(t * 1.8) * 68;
  const x2 = 210 + Math.cos(t * 1.6) * 68;
  scene(
    c,
    t,
    preview,
    x1,
    { x: x1, y: 242 - Math.abs(Math.sin(t * 2.2)) * 135 },
    x2,
    { x: x2, y: 227 - Math.abs(Math.cos(t * 2.0)) * 125 },
  );
}

interface BreakoutSnap {
  l: number;
  p: number;
  x: number;
  y: number;
  h: number[];
  p2?: number | null;
  x2?: number;
  y2?: number;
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
  const p1 = typeof snap.p === "number" && Number.isFinite(snap.p) ? clamp(snap.p, 33, 287) : 160;
  const x1 = typeof snap.x === "number" && Number.isFinite(snap.x) ? clamp(snap.x, 0, 320) : 160;
  const y1 = typeof snap.y === "number" && Number.isFinite(snap.y) ? clamp(snap.y, 0, 280) : 242;
  const p2 = typeof snap.p2 === "number" && Number.isFinite(snap.p2) ? clamp(snap.p2, 33, 287) : null;
  const b2 = p2 !== null
    ? {
        x: typeof snap.x2 === "number" && Number.isFinite(snap.x2) ? clamp(snap.x2, 0, 320) : p2,
        y: typeof snap.y2 === "number" && Number.isFinite(snap.y2) ? clamp(snap.y2, 0, 280) : 227,
      }
    : null;
  scene(c, t, wall, p1, { x: x1, y: y1 }, p2, b2);
}

interface BallState {
  x: number;
  y: number;
  vx: number;
  vy: number;
  serve: number;
  combo: number;
  lives: number;
  score: number;
}

export function createGame(options?: GameOptions): Round {
  const twoPlayer = options?.players === 2;
  let paddle1 = twoPlayer ? 104 : 160;
  let paddle2 = 216;
  let level = 1;
  let wall = bricks(level);
  let speed = 183;
  const flash = sparkle();

  const b1: BallState = {
    x: paddle1, y: 242, vx: 0, vy: 0, serve: 0.45, combo: 1, lives: 3, score: 0,
  };
  const b2: BallState = {
    x: paddle2, y: 227, vx: 0, vy: 0, serve: 0.45, combo: 1, lives: 3, score: 0,
  };

  function bounce(ball: BallState, angle: number) {
    ball.vx = speed * Math.sin(angle);
    ball.vy = -speed * Math.cos(angle);
  }

  function stepBall(ball: BallState, paddleX: number, paddleY: number, dt: number, tint: string) {
    if (ball.serve > 0) {
      ball.x = paddleX;
      ball.y = paddleY;
      ball.serve -= dt;
      if (ball.serve <= 0) bounce(ball, paddleX > 160 ? -0.45 : 0.45);
      return;
    }
    const oldY = ball.y;
    ball.x += ball.vx * dt;
    ball.y += ball.vy * dt;
    if (ball.x < 6 || ball.x > 314) {
      ball.vx = -ball.vx;
      ball.x = clamp(ball.x, 6, 314);
    }
    if (ball.y < 6) {
      ball.y = 6;
      ball.vy = Math.abs(ball.vy);
    }
    if (ball.vy > 0 && oldY <= paddleY && ball.y >= paddleY && Math.abs(ball.x - paddleX) <= 37) {
      ball.y = paddleY;
      bounce(ball, (ball.x - paddleX) / 37 * 1.12);
      ball.combo = 1;
    }
    if (ball.y > 278) {
      ball.lives = Math.max(0, ball.lives - 1);
      ball.combo = 1;
      ball.serve = 0.85;
      ball.x = paddleX;
      ball.y = paddleY;
      return;
    }
    for (const brick of wall) {
      if (!brick.hits || ball.x <= brick.x - 6 || ball.x >= brick.x + 41 ||
        ball.y <= brick.y - 6 || ball.y >= brick.y + 21) continue;
      if (oldY <= brick.y - 6 || oldY >= brick.y + 21) {
        ball.y = ball.vy > 0 ? brick.y - 6 : brick.y + 21;
        ball.vy = -ball.vy;
      } else {
        ball.x = ball.vx > 0 ? brick.x - 6 : brick.x + 41;
        ball.vx = -ball.vx;
      }
      brick.hits--;
      ball.score += (brick.hits ? 5 : 20) * ball.combo;
      ball.combo = Math.min(4, ball.combo + 1);
      flash.start(ball.x, ball.y, tint || brick.color);
      if (wall.every(tile => !tile.hits)) {
        wall = bricks(++level);
        speed = Math.min(330, speed + 18);
        b1.serve = 0.75;
        b1.combo = 1;
        if (twoPlayer) {
          b2.serve = 0.75;
          b2.combo = 1;
        }
      }
      break;
    }
  }

  return {
    score: 0,
    lives: twoPlayer ? undefined : 3,
    p1Score: 0,
    p2Score: 0,
    status: twoPlayer ? "P1 0 ♥3 · P2 0 ♥3" : "LV 1 ×1",
    finished: false,
    step(dt, axis, axis2 = 0) {
      flash.step(dt);
      paddle1 = clamp(paddle1 + axis * dt * 274, 33, 287);
      if (!twoPlayer) {
        stepBall(b1, paddle1, 242, dt, "");
        this.score = b1.score;
        this.lives = b1.lives;
        this.finished = b1.lives === 0;
        this.status = "LV " + level + " ×" + b1.combo;
        return;
      }

      paddle2 = clamp(paddle2 + axis2 * dt * 274, 33, 287);
      stepBall(b1, paddle1, 242, dt, "#ffdf81");
      stepBall(b2, paddle2, 227, dt, "#7df7dd");

      if (b1.lives === 0 || b2.lives === 0) {
        this.finished = true;
        if (b1.lives === 0 && b2.lives === 0) {
          this.winner = b1.score > b2.score ? "p1" : b2.score > b1.score ? "p2" : "draw";
          this.status = this.winner === "p1" ? "P1 wins!" : this.winner === "p2" ? "P2 wins!" : "Draw!";
        } else if (b2.lives === 0) {
          b1.score += 100;
          this.winner = "p1";
          this.status = "P1 wins!";
        } else {
          b2.score += 100;
          this.winner = "p2";
          this.status = "P2 wins!";
        }
        this.p1Score = b1.score;
        this.p2Score = b2.score;
        this.score = Math.max(b1.score, b2.score);
        return;
      }

      this.p1Score = b1.score;
      this.p2Score = b2.score;
      this.score = Math.max(b1.score, b2.score);
      this.status = `P1 ${b1.score} ♥${b1.lives} · P2 ${b2.score} ♥${b2.lives}`;
    },
    draw(c, t) {
      scene(
        c,
        t,
        wall,
        paddle1,
        { x: b1.x, y: b1.y },
        twoPlayer ? paddle2 : null,
        twoPlayer ? { x: b2.x, y: b2.y } : null,
      );
      flash.draw(c);
    },
    snapshot(): BreakoutSnap {
      return {
        l: level,
        p: Math.round(paddle1),
        x: Math.round(b1.x),
        y: Math.round(b1.y),
        h: wall.map(b => b.hits),
        p2: twoPlayer ? Math.round(paddle2) : null,
        x2: twoPlayer ? Math.round(b2.x) : undefined,
        y2: twoPlayer ? Math.round(b2.y) : undefined,
      };
    },
  };
}

import { box, disc, glow, sparkle, type Canvas } from "./art";
import type { Direction, GameOptions, Round } from "./play";

interface Tile { x: number; y: number }
const moves = {
  left: { x: -1, y: 0 }, right: { x: 1, y: 0 },
  up: { x: 0, y: -1 }, down: { x: 0, y: 1 },
};
const tiles = Array.from({ length: 16 * 13 }, (_, i) => ({ x: i % 16, y: Math.floor(i / 16) }));
const same = (a: Tile, b: Tile) => a.x === b.x && a.y === b.y;

function lantern(c: Canvas, x: number, y: number, head: boolean, palette: "p1" | "p2" = "p1") {
  const isP2 = palette === "p2";
  const halo = isP2
    ? (head ? "#5bf0d4" : "#2eb8a6")
    : (head ? "#ffca38" : "#ff4569");
  const outer = isP2
    ? (head ? "#7df7dd" : "#3cc0b0")
    : (head ? "#ffcc52" : "#ff6c71");
  const inner = isP2
    ? (head ? "#d9fff6" : "#96ebe0")
    : (head ? "#fff3af" : "#ffb482");
  const rib = isP2 ? "#1e6e68" : "#ac354b";

  glow(c, halo, x, y, head ? 21 : 15);
  box(c, "#281533", x - 4, y - 10, 8, 20, 2);
  box(c, outer, x - 8, y - 8, 16, 16, 7);
  box(c, inner, x - 5, y - 7, 10, 14, 5);
  if (head) {
    disc(c, isP2 ? "#12423d" : "#581338", x - 3, y - 1, 1.5);
    disc(c, isP2 ? "#12423d" : "#581338", x + 3, y - 1, 1.5);
    box(c, isP2 ? "#1d635a" : "#9c2743", x - 2, y + 2, 4, 1.5);
  } else {
    for (const offset of [-4, 0, 4]) box(c, rib, x - 7, y + offset, 14, 1);
  }
}

export function emblem(c: Canvas, x: number, y: number) {
  lantern(c, x, y, false, "p1");
}

function scene(c: Canvas, t: number, chain1: Tile[], food: Tile, bell: boolean, chain2?: Tile[] | null) {
  box(c, "#ac5458", 0, 0, 320, 272);
  for (const tile of tiles) {
    const x = tile.x * 20;
    const y = tile.y * 20 + 6;
    box(c, (tile.x + tile.y) % 2 ? "#341f3e" : "#402442", x, y, 20, 20);
    if ((tile.x * 5 + tile.y * 3) % 17 === 0) {
      for (let i = 0; i < 5; i++) {
        disc(c, "#78405f", x + 10 + Math.sin(i * 1.26) * 4, y + 10 + Math.cos(i * 1.26) * 4, 2.3);
      }
    }
  }
  for (let i = 0; i < 16; i++) {
    box(c, "#ffcb86", i * 20 + 5, 1, 10, 4);
    box(c, "#ffcb86", i * 20 + 5, 267, 10, 4);
  }
  const x = food.x * 20 + 10;
  const y = food.y * 20 + 16;
  glow(c, bell ? "#ffbe28" : "#ffb4dd", x, y, 15 + 3 * Math.sin(t * 5));
  if (bell) {
    disc(c, "#ffe681", x, y - 1, 7);
    disc(c, "#ffcd3d", x, y + 6, 3);
    box(c, "#ffbc34", x - 9, y + 2, 18, 4, 2);
    box(c, "#fff7c6", x - 4, y - 5, 3, 6);
  } else {
    box(c, "#88c59c", x - 9, y + 1, 18, 6, 3);
    box(c, "#fff5e8", x - 8, y - 6, 16, 11, 5);
    disc(c, "#ff91aa", x, y - 4, 4);
  }
  for (let i = chain1.length - 1; i >= 0; i--) {
    lantern(c, chain1[i].x * 20 + 10, chain1[i].y * 20 + 16, i === 0, "p1");
  }
  if (chain2) {
    for (let i = chain2.length - 1; i >= 0; i--) {
      lantern(c, chain2[i].x * 20 + 10, chain2[i].y * 20 + 16, i === 0, "p2");
    }
  }
}

const path = tiles.filter(({ x, y }) => x >= 2 && x <= 13 && y >= 3 && y <= 9 &&
  (x === 2 || x === 13 || y === 3 || y === 9)
).sort((a, b) => Math.atan2(a.y - 6, a.x - 7.5) - Math.atan2(b.y - 6, b.x - 7.5));

export function attract(c: Canvas, t: number) {
  const start = Math.floor(t * 6);
  const half = Math.floor(path.length / 2);
  const chain1 = Array.from({ length: 10 }, (_, i) => path[(start + path.length - i) % path.length]);
  const chain2 = Array.from({ length: 10 }, (_, i) => path[(start + half + path.length - i) % path.length]);
  scene(c, t, chain1, { x: 8, y: 6 }, true, chain2);
}

interface LanternSnap {
  c1: number[];
  c2: number[] | null;
  f: [number, number];
  b: number;
}

function decodeChain(coords: number[] | undefined | null): Tile[] {
  if (!Array.isArray(coords)) return [];
  const out: Tile[] = [];
  for (let i = 0; i + 1 < coords.length && out.length < 208; i += 2) {
    const x = coords[i];
    const y = coords[i + 1];
    if (typeof x === "number" && Number.isFinite(x) && typeof y === "number" && Number.isFinite(y)) {
      out.push({ x: Math.max(0, Math.min(15, Math.floor(x))), y: Math.max(0, Math.min(12, Math.floor(y))) });
    }
  }
  return out;
}

export function drawSnapshot(c: Canvas, data: unknown, t: number) {
  if (!data || typeof data !== "object") return attract(c, t);
  const snap = data as Partial<LanternSnap>;
  const c1 = decodeChain(snap.c1);
  const c2 = snap.c2 ? decodeChain(snap.c2) : null;
  const fx = Array.isArray(snap.f) && typeof snap.f[0] === "number" && Number.isFinite(snap.f[0])
    ? Math.max(0, Math.min(15, Math.floor(snap.f[0]))) : 8;
  const fy = Array.isArray(snap.f) && typeof snap.f[1] === "number" && Number.isFinite(snap.f[1])
    ? Math.max(0, Math.min(12, Math.floor(snap.f[1]))) : 6;
  scene(c, t, c1, { x: fx, y: fy }, Boolean(snap.b), c2);
}

function queueTurn(queue: Direction[], heading: Direction, next: Direction) {
  const last = moves[queue.at(-1) ?? heading];
  if (queue.length < 2 && last.x !== moves[next].x && last.y !== moves[next].y) {
    queue.push(next);
  }
}

function outOfBounds(tile: Tile) {
  return tile.x < 0 || tile.x >= 16 || tile.y < 0 || tile.y >= 13;
}

export function createGame(options?: GameOptions): Round {
  const twoPlayer = options?.players === 2;
  const chain1 = twoPlayer
    ? [3, 2, 1].map(x => ({ x, y: 6 }))
    : [5, 4, 3, 2].map(x => ({ x, y: 6 }));
  const chain2 = twoPlayer ? [12, 13, 14].map(x => ({ x, y: 6 })) : [];
  let prev1 = chain1.slice();
  let prev2 = chain2.slice();
  const queue1: Direction[] = [];
  const queue2: Direction[] = [];
  let heading1: Direction = "right";
  let heading2: Direction = "left";
  let food = twoPlayer ? { x: 8, y: 3 } : { x: 9, y: 6 };
  let bell = false;
  let progress = 0;
  let ticks = 0;
  let score1 = 0;
  let score2 = 0;
  const flash = sparkle();

  return {
    score: 0,
    p1Score: 0,
    p2Score: 0,
    status: twoPlayer ? "P1 0 · P2 0" : "4 lights",
    finished: false,
    turn(next) {
      queueTurn(queue1, heading1, next);
    },
    turnP2(next) {
      if (twoPlayer) queueTurn(queue2, heading2, next);
    },
    step(dt) {
      flash.step(dt);
      const rate = twoPlayer
        ? Math.min(8, 4.4 + ticks * 0.03)
        : Math.min(9, 4.4 + (chain1.length - 4) * 0.16);
      progress += dt * rate;
      if (progress < 1) return;
      progress--;
      ticks++;

      if (!twoPlayer) {
        heading1 = queue1.shift() ?? heading1;
        const head = { x: chain1[0].x + moves[heading1].x, y: chain1[0].y + moves[heading1].y };
        const grow = same(head, food);
        const occupied = chain1.some((tile, i) => (grow || i < chain1.length - 1) && same(head, tile));
        if (outOfBounds(head) || occupied) {
          this.finished = true;
          progress = 1;
          return;
        }
        prev1 = chain1.slice();
        chain1.unshift(head);
        if (!grow) {
          chain1.pop();
          return;
        }
        this.score += bell ? 75 : 25;
        flash.start(head.x * 20 + 10, head.y * 20 + 16);
        this.status = chain1.length + " lights";
        bell = (chain1.length + 1) % 4 === 0;
        const free = tiles.filter(tile => !chain1.some(link => same(tile, link)));
        if (!free.length) {
          this.status = "Board full!";
          this.finished = true;
          progress = 1;
        } else food = free[Math.floor(Math.random() * free.length)];
        return;
      }

      // Two-player light-trail versus mode.
      heading1 = queue1.shift() ?? heading1;
      heading2 = queue2.shift() ?? heading2;
      const head1 = { x: chain1[0].x + moves[heading1].x, y: chain1[0].y + moves[heading1].y };
      const head2 = { x: chain2[0].x + moves[heading2].x, y: chain2[0].y + moves[heading2].y };
      const ate1 = same(head1, food);
      const ate2 = same(head2, food);
      const trailGrow = ticks % 5 === 0;
      const grow1 = ate1 || trailGrow;
      const grow2 = ate2 || trailGrow;

      const headOn = same(head1, head2) || (same(head1, chain2[0]) && same(head2, chain1[0]));
      const hit1 = headOn || outOfBounds(head1) ||
        chain1.some((tile, i) => (grow1 || i < chain1.length - 1) && same(head1, tile)) ||
        chain2.some((tile, i) => (grow2 || i < chain2.length - 1) && same(head1, tile));
      const hit2 = headOn || outOfBounds(head2) ||
        chain2.some((tile, i) => (grow2 || i < chain2.length - 1) && same(head2, tile)) ||
        chain1.some((tile, i) => (grow1 || i < chain1.length - 1) && same(head2, tile));

      if (hit1 || hit2) {
        this.finished = true;
        progress = 1;
        if (hit1 && hit2) {
          this.winner = "draw";
          this.status = "Draw!";
          this.score = Math.max(score1, score2);
        } else if (hit2) {
          score1 += 100;
          this.winner = "p1";
          this.status = "P1 wins!";
          this.score = score1;
          flash.start(head2.x * 20 + 10, head2.y * 20 + 16, "#7df7dd");
        } else {
          score2 += 100;
          this.winner = "p2";
          this.status = "P2 wins!";
          this.score = score2;
          flash.start(head1.x * 20 + 10, head1.y * 20 + 16, "#ffca38");
        }
        this.p1Score = score1;
        this.p2Score = score2;
        return;
      }

      prev1 = chain1.slice();
      prev2 = chain2.slice();
      chain1.unshift(head1);
      chain2.unshift(head2);
      if (!grow1) chain1.pop();
      if (!grow2) chain2.pop();

      if (ate1 || ate2) {
        const pts = bell ? 75 : 25;
        if (ate1) {
          score1 += pts;
          flash.start(head1.x * 20 + 10, head1.y * 20 + 16, "#ffca38");
        }
        if (ate2) {
          score2 += pts;
          flash.start(head2.x * 20 + 10, head2.y * 20 + 16, "#7df7dd");
        }
        bell = (chain1.length + chain2.length) % 4 === 0;
        const free = tiles.filter(tile =>
          !chain1.some(link => same(tile, link)) && !chain2.some(link => same(tile, link))
        );
        if (!free.length) {
          this.finished = true;
          this.winner = score1 > score2 ? "p1" : score2 > score1 ? "p2" : "draw";
          this.status = "Board full!";
        } else {
          food = free[Math.floor(Math.random() * free.length)];
        }
      }
      this.p1Score = score1;
      this.p2Score = score2;
      this.score = Math.max(score1, score2);
      this.status = `P1 ${score1} · P2 ${score2}`;
    },
    draw(c, t) {
      const blend = Math.min(1, progress * 2);
      const trail1 = chain1.map((tile, i) => {
        const from = prev1[i] ?? tile;
        return { x: from.x + (tile.x - from.x) * blend, y: from.y + (tile.y - from.y) * blend };
      });
      const trail2 = twoPlayer ? chain2.map((tile, i) => {
        const from = prev2[i] ?? tile;
        return { x: from.x + (tile.x - from.x) * blend, y: from.y + (tile.y - from.y) * blend };
      }) : null;
      scene(c, t, trail1, food, bell, trail2);
      flash.draw(c);
    },
    snapshot(): LanternSnap {
      return {
        c1: chain1.flatMap(tile => [tile.x, tile.y]),
        c2: twoPlayer ? chain2.flatMap(tile => [tile.x, tile.y]) : null,
        f: [food.x, food.y],
        b: bell ? 1 : 0,
      };
    },
  };
}

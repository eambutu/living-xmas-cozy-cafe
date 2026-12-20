import { box, disc, glow, sparkle, type Canvas } from "./art";
import type { Direction, Round } from "./play";

interface Tile { x: number; y: number }
const moves = {
  left: { x: -1, y: 0 }, right: { x: 1, y: 0 },
  up: { x: 0, y: -1 }, down: { x: 0, y: 1 },
};
const tiles = Array.from({ length: 16 * 13 }, (_, i) => ({ x: i % 16, y: Math.floor(i / 16) }));
const same = (a: Tile, b: Tile) => a.x === b.x && a.y === b.y;

function lantern(c: Canvas, x: number, y: number, head: boolean) {
  glow(c, head ? "#ffca38" : "#ff4569", x, y, head ? 21 : 15);
  box(c, "#281533", x - 4, y - 10, 8, 20, 2);
  box(c, head ? "#ffcc52" : "#ff6c71", x - 8, y - 8, 16, 16, 7);
  box(c, head ? "#fff3af" : "#ffb482", x - 5, y - 7, 10, 14, 5);
  if (head) {
    disc(c, "#581338", x - 3, y - 1, 1.5);
    disc(c, "#581338", x + 3, y - 1, 1.5);
    box(c, "#9c2743", x - 2, y + 2, 4, 1.5);
  } else {
    for (const offset of [-4, 0, 4]) box(c, "#ac354b", x - 7, y + offset, 14, 1);
  }
}

export function emblem(c: Canvas, x: number, y: number) {
  lantern(c, x, y, false);
}

function scene(c: Canvas, t: number, chain: Tile[], food: Tile, bell: boolean) {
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
  for (let i = chain.length - 1; i >= 0; i--) {
    lantern(c, chain[i].x * 20 + 10, chain[i].y * 20 + 16, i === 0);
  }
}

const path = tiles.filter(({ x, y }) => x >= 2 && x <= 13 && y >= 3 && y <= 9 &&
  (x === 2 || x === 13 || y === 3 || y === 9)
).sort((a, b) => Math.atan2(a.y - 6, a.x - 7.5) - Math.atan2(b.y - 6, b.x - 7.5));

export function attract(c: Canvas, t: number) {
  const start = Math.floor(t * 6);
  const chain = Array.from({ length: 15 }, (_, i) => path[(start + path.length - i) % path.length]);
  scene(c, t, chain, { x: 8, y: 6 }, true);
}

export function createGame(): Round {
  const chain = [5, 4, 3, 2].map(x => ({ x, y: 6 }));
  let previous = chain.slice();
  const queue: Direction[] = [];
  let heading: Direction = "right";
  let food = { x: 9, y: 6 };
  let bell = false;
  let progress = 0;
  const flash = sparkle();
  return {
    score: 0, status: "4 lights", finished: false,
    turn(next) {
      const last = moves[queue.at(-1) ?? heading];
      if (queue.length < 2 && last.x !== moves[next].x && last.y !== moves[next].y) queue.push(next);
    },
    step(dt) {
      flash.step(dt);
      progress += dt * Math.min(9, 4.4 + (chain.length - 4) * 0.16);
      if (progress < 1) return;
      progress--;
      heading = queue.shift() ?? heading;
      const head = { x: chain[0].x + moves[heading].x, y: chain[0].y + moves[heading].y };
      const grow = same(head, food);
      // The tail vacates its tile on the same tick as a normal move.
      const occupied = chain.some((tile, i) => (grow || i < chain.length - 1) && same(head, tile));
      if (head.x < 0 || head.x >= 16 || head.y < 0 || head.y >= 13 || occupied) {
        this.finished = true;
        progress = 1;
        return;
      }
      previous = chain.slice();
      chain.unshift(head);
      if (!grow) {
        chain.pop();
        return;
      }
      this.score += bell ? 75 : 25;
      flash.start(head.x * 20 + 10, head.y * 20 + 16);
      this.status = chain.length + " lights";
      bell = (chain.length + 1) % 4 === 0;
      const free = tiles.filter(tile => !chain.some(link => same(tile, link)));
      if (!free.length) {
        this.status = "Board full!";
        this.finished = true;
        progress = 1;
      } else food = free[Math.floor(Math.random() * free.length)];
    },
    draw(c, t) {
      const blend = Math.min(1, progress * 2);
      const trail = chain.map((tile, i) => {
        const from = previous[i] ?? tile;
        return { x: from.x + (tile.x - from.x) * blend, y: from.y + (tile.y - from.y) * blend };
      });
      scene(c, t, trail, food, bell);
      flash.draw(c);
    },
  };
}

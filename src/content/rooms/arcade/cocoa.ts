import { box, clamp, disc, glow, sky, sparkle, type Canvas } from "./art";
import type { GameOptions, Round } from "./play";

const treats = ["shot", "mallow", "pastry", "ice"] as const;
type Drop = { kind: typeof treats[number]; x: number; y: number };

export function emblem(c: Canvas, x: number, y: number) {
  disc(c, "#ffc074", x + 9, y + 1, 6);
  disc(c, "#763a2e", x + 9, y + 1, 3);
  box(c, "#ffc074", x - 10, y - 6, 20, 16, 6);
  box(c, "#ffecc4", x - 10, y - 7, 20, 13, 5);
  box(c, "#863f26", x - 8, y - 5, 16, 4, 2);
  box(c, "#ffd793", x - 5, y - 4, 5, 2);
  box(c, "#fff8d9", x - 3, y - 13, 2, 4);
  box(c, "#fff8d9", x + 2, y - 15, 2, 5);
}

function treat(c: Canvas, { kind, x, y }: Drop) {
  switch (kind) {
    case "shot":
      emblem(c, x, y);
      break;
    case "mallow":
      box(c, "#f7a5b0", x - 10, y - 10, 20, 21, 6);
      box(c, "#fff1e2", x - 10, y - 10, 19, 17, 6);
      for (const side of [-4, 4]) disc(c, "#682c36", x + side, y, 1.6);
      break;
    case "pastry":
      disc(c, "#d97337", x, y, 12);
      disc(c, "#ffa093", x, y - 2, 11);
      disc(c, "#6e3030", x, y - 2, 4);
      for (let i = 0; i < 6; i++) box(c, "#fff7b6", x + 8 * Math.sin(i), y + 8 * Math.cos(i) - 3, 3, 2);
      break;
    case "ice":
      c.save();
      c.translate(x, y);
      c.rotate(0.25);
      box(c, "#a2eeff", -11, -11, 22, 22, 4);
      box(c, "#4080d8", -8, -7, 17, 16, 3);
      box(c, "#ffffff", -8, -8, 6, 3);
      box(c, "#e0f5ff", 0, -5, 3, 8);
      box(c, "#e0f5ff", 0, 5, 3, 2);
      c.restore();
  }
}

function drawMug(c: Canvas, t: number, mug: number, variant: "p1" | "p2", tag?: string) {
  const isP2 = variant === "p2";
  const handleSide = isP2 ? -28 : 28;
  const handleColor = isP2 ? "#7dd4a0" : "#ffc177";
  const bodyShade = isP2 ? "#6dc490" : "#ffbc75";
  const bodyMain = isP2 ? "#dcf7e2" : "#fff3cd";
  const rim = isP2 ? "#a2ecc0" : "#ffdc92";
  const cocoa = isP2 ? "#355d47" : "#783426";
  const eye = isP2 ? "#1e4536" : "#502430";
  const cheek = isP2 ? "#ffa0ab" : "#ff968a";

  for (let i = 0; i < 3; i++) {
    const rise = (t * 18 + i * 7 + (isP2 ? 3 : 0)) % 20;
    disc(c, "#ffecd394", mug - 13 + 11 * i + 3 * Math.sin(rise * 0.4), 216 - rise, 2);
  }
  disc(c, handleColor, mug + handleSide, 231, 12);
  disc(c, "#632e2b", mug + handleSide, 231, 7);
  box(c, bodyShade, mug - 27, 217, 54, 30, 12);
  box(c, bodyMain, mug - 27, 217, 54, 26, 12);
  box(c, rim, mug - 30, 216, 60, 6, 3);
  box(c, cocoa, mug - 26, 217, 52, 3);
  for (const side of [-1, 1]) {
    disc(c, eye, mug + side * 12, 231, 2.5);
    disc(c, cheek, mug + side * 16, 235, 2.5);
  }
  box(c, "#8f4936", mug - 3, 234, 6, 2);
  if (tag) {
    box(c, isP2 ? "#215a44" : "#6c3624", mug - 11, 250, 22, 12, 4);
    c.fillStyle = "#fff6de";
    c.font = "bold 9px monospace";
    c.textAlign = "center";
    c.fillText(tag, mug, 259);
  }
}

function scene(c: Canvas, t: number, mug1: number, drops: Drop[], mug2?: number | null) {
  sky(c, "#391833", "#8a3932");
  for (let i = 0; i < 5; i++) {
    box(c, "#421e2c", 4 + i * 64, 60, 56, 172, 27);
    box(c, "#613042", 8 + i * 64, 66, 48, 162, 24);
    box(c, "#492338", 30 + i * 64, 65, 4, 162);
    box(c, "#492338", 5 + i * 64, 119, 54, 4);
    const x = 32 + i * 64;
    glow(c, "#d57545", x, 36, 39);
    disc(c, "#ffeaa0", x, 26, 4);
  }
  for (let i = 0; i < 16; i++) {
    const color = i % 2 ? "#af3840" : "#ffd48e";
    box(c, color, i * 20, 0, 20, 12);
    disc(c, color, 10 + i * 20, 12, 10);
  }
  box(c, "#54242a", 0, 247, 320, 25);
  box(c, "#d98246", 0, 247, 320, 5);
  box(c, "#f6b664", 0, 257, 320, 2);
  for (const item of drops) treat(c, item);
  const twoPlayer = typeof mug2 === "number";
  drawMug(c, t, mug1, "p1", twoPlayer ? "P1" : undefined);
  if (twoPlayer) drawMug(c, t, mug2, "p2", "P2");
}

export function attract(c: Canvas, t: number) {
  scene(
    c,
    t,
    108 + Math.cos(t * 2) * 58,
    treats.map((kind, i) => ({
      x: 53 + i * 72, y: (i * 63 + t * 95) % 242, kind,
    })),
    212 + Math.sin(t * 1.7) * 58,
  );
}

interface CocoaSnap {
  m1: number;
  m2: number | null;
  d: [number, number, number][];
}

export function drawSnapshot(c: Canvas, data: unknown, t: number) {
  if (!data || typeof data !== "object") return attract(c, t);
  const snap = data as Partial<CocoaSnap>;
  const drops: Drop[] = [];
  if (Array.isArray(snap.d)) {
    for (const item of snap.d) {
      if (!Array.isArray(item)) continue;
      const kindIdx = typeof item[0] === "number" ? Math.floor(item[0]) : 0;
      const x = typeof item[1] === "number" && Number.isFinite(item[1]) ? clamp(item[1], -20, 340) : 160;
      const y = typeof item[2] === "number" && Number.isFinite(item[2]) ? clamp(item[2], -30, 300) : 0;
      drops.push({ kind: treats[kindIdx] ?? "shot", x, y });
      if (drops.length >= 40) break;
    }
  }
  const m1 = typeof snap.m1 === "number" && Number.isFinite(snap.m1) ? clamp(snap.m1, 30, 286) : 160;
  const m2 = typeof snap.m2 === "number" && Number.isFinite(snap.m2) ? clamp(snap.m2, 30, 286) : null;
  scene(c, t, m1, drops, m2);
}

export function createGame(options?: GameOptions): Round {
  const twoPlayer = options?.players === 2;
  let mug1 = twoPlayer ? 105 : 160;
  let mug2 = 215;
  let time = 0;
  let streak = 0;
  let next = twoPlayer ? 0.8 : 0.95;
  let lastX = 160;
  const drops: Drop[] = [{ kind: "shot", x: 160, y: 47 }];
  const flash = sparkle();

  return {
    score: 0, lives: 3, status: twoPlayer ? "CO-OP ×1" : "×1", finished: false,
    step(dt, axis, axis2 = 0) {
      time += dt;
      flash.step(dt);
      mug1 = clamp(mug1 + axis * 305 * dt, 30, 286);
      if (twoPlayer) mug2 = clamp(mug2 + axis2 * 305 * dt, 30, 286);
      const pace = Math.min(1, time / 85);
      next -= dt;
      if (next <= 0) {
        const kind = treats[Math.floor(Math.random() * treats.length)];
        // Keep consecutive orders reachable even at the fastest tempo.
        const span = twoPlayer ? 270 : 235;
        lastX = clamp(lastX + (Math.random() - 0.5) * span, 23, 297);
        drops.push({ kind, x: lastX, y: -12 });
        next = twoPlayer ? 0.82 - pace * 0.38 : 0.98 - pace * 0.47;
      }
      for (const drop of drops) drop.y += (105 + pace * 135) * dt;
      const first = drops[0];
      if (!first || first.y < 209) return;
      drops.shift();
      const caught1 = Math.abs(first.x - mug1) <= 32;
      const caught2 = twoPlayer && Math.abs(first.x - mug2) <= 32;
      const caught = caught1 || caught2;
      if (caught === (first.kind === "ice")) {
        this.finished = --this.lives! === 0;
        streak = 0;
        flash.start(first.x, first.y, "#ff746b");
      } else if (caught) {
        const mult = 1 + Math.min(4, Math.floor(streak / 3));
        this.score += (first.kind === "pastry" ? 25 : 15) * mult;
        streak++;
        flash.start(caught1 ? mug1 : mug2, first.y, caught2 && !caught1 ? "#8cf5c0" : "#ffdf81");
      }
      const mult = 1 + Math.min(4, Math.floor(streak / 3));
      this.status = (twoPlayer ? "CO-OP ×" : "×") + mult;
    },
    draw(c, t) {
      scene(c, t, mug1, drops, twoPlayer ? mug2 : null);
      flash.draw(c);
    },
    snapshot(): CocoaSnap {
      return {
        m1: Math.round(mug1),
        m2: twoPlayer ? Math.round(mug2) : null,
        d: drops.map(item => [treats.indexOf(item.kind), Math.round(item.x), Math.round(item.y)]),
      };
    },
  };
}

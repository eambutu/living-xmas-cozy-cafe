import { box, clamp, disc, flakes, glow, type Canvas } from "../../rooms/arcade/art";
import { finish, gate, spacing, type Rider, type Run } from "./course";

const snow = "#fffcf2";
const pine = "#174953";
const gold = "#ffcc55";
const red = "#c22f40";
const width = 52;
const baseline = 221;

function triangle(c: Canvas, color: string, x: number, y: number, w: number, h: number) {
  c.fillStyle = color;
  c.beginPath();
  c.moveTo(x - w, y);
  c.lineTo(x, y - h);
  c.lineTo(x + w, y);
  c.fill();
}

function fir(c: Canvas) {
  box(c, "#794235", -4, -14, 8, 14);
  for (let i = 0; i < 3; i++) {
    const y = -6 - i * 10;
    triangle(c, i === 0 ? pine : "#246664", 0, y, 20 - i * 4, 20);
    triangle(c, snow, 0, y - 6, 15 - i * 3, 16);
  }
}

function valley(c: Canvas) {
  const dusk = c.createLinearGradient(0, 0, 0, 65);
  dusk.addColorStop(0, "#424780");
  dusk.addColorStop(0.6, "#e19599");
  dusk.addColorStop(1, "#ffdf99");
  c.fillStyle = dusk;
  c.fillRect(0, 0, 320, 65);
  glow(c, "#ffbe75", 208, 34, 40);
  disc(c, "#fff2ba", 208, 34, 14);
  for (let i = 0; i < 6; i++) {
    const x = i * 68;
    const h = i % 2 ? 41 : 55;
    triangle(c, "#766e99", x, 65, 62, h);
    triangle(c, "#ffd4c7", x, 65 - h * 0.72, 17, h * 0.28);
  }
  for (let x = 0; x < 330; x += 7) {
    triangle(c, "#405479", x, 65, 9, 14 + Math.sin(x) * 7);
  }
  for (const x of [95, 121, 236]) {
    box(c, "#67394a", x - 12, 50, 24, 13);
    triangle(c, "#67394a", x, 51, 17, 14);
    triangle(c, snow, x, 48, 16, 13);
    for (const dx of [-7, 4]) box(c, "#ffbe65", x + dx, 53, 5, 6);
    glow(c, "#ffac50", x, 57, 8);
  }
}

function obstacle(c: Canvas, tile: string) {
  box(c, "#688aba77", -18, -5, 39, 9, 5);
  switch (tile) {
    case "T":
      fir(c);
      break;
    case "R":
      box(c, "#485374", -17, -17, 35, 18, 7);
      box(c, "#757e99", -14, -23, 22, 21, 6);
      box(c, snow, -15, -24, 26, 8, 5);
      box(c, snow, 5, -19, 12, 6, 3);
      break;
    case "L":
      box(c, "#834332", -19, -16, 38, 17, 6);
      box(c, "#b76537", -19, -12, 28, 4, 2);
      disc(c, "#edb474", 13, -7, 8);
      disc(c, "#995635", 13, -7, 4);
      box(c, snow, -20, -18, 37, 6, 3);
      break;
    case "S":
      disc(c, "#7193ba", 0, -12, 14);
      disc(c, snow, 0, -13, 13);
      disc(c, snow, 0, -30, 10);
      box(c, pine, -8, -46, 16, 11, 2);
      box(c, pine, -12, -37, 24, 4, 2);
      box(c, red, -11, -24, 22, 5, 2);
      box(c, red, 5, -22, 5, 13, 2);
      for (const x of [-4, 4]) disc(c, pine, x, -30, 1.6);
      disc(c, "#ef8332", 0, -27, 2.4);
      disc(c, pine, 0, -12, 2);
      break;
    case "B":
      glow(c, "#fff5bc", 0, -16, 24);
      disc(c, "#a45323", 0, -7, 5);
      disc(c, "#a45323", 0, -28, 4);
      box(c, "#b6631f", -10, -27, 20, 19, 9);
      box(c, gold, -8, -26, 16, 17, 8);
      box(c, "#b6631f", -13, -14, 26, 7, 3);
      box(c, gold, -12, -14, 24, 4, 2);
      disc(c, snow, -3, -21, 2.5);
  }
}

// Separate overlapping jerseys without crossing the divider used for scoring.
export function displayLane(lane: number, other: number, second: boolean) {
  const halfGap = 16 / width;
  if (Math.abs(lane - other) >= 2 * halfGap) return lane;
  const centre = Math.round(lane);
  const margin = 0.5 - halfGap - 1 / width;
  const midpoint = (lane + other) / 2;
  const anchor = centre === Math.round(other)
    ? clamp(midpoint, centre - margin, centre + margin)
    : midpoint;
  return anchor + (lane < other || (lane === other && !second) ? -halfGap : halfGap);
}

function sled(c: Canvas, player: Rider, second: boolean, distance: number, other: Rider | null) {
  const color = second ? "#1767a2" : red;
  const trim = second ? "#77f6d9" : gold;
  const age = distance % spacing;
  const feedback = player.lastGain >= 0 && distance >= spacing && distance < finish && age < 9;
  const bump = feedback && !player.lastGain;
  c.save();
  const lane = other ? displayLane(player.lane, other.lane, second) : player.lane;
  c.translate(160 + (lane - 2) * width, baseline);
  box(c, "#627fa599", -17, -5, 34, 12, 6);
  c.save();
  c.rotate(player.lean * 0.23 + (bump ? Math.sin(age) * 0.35 : 0));
  for (const side of [-1, 1]) {
    box(c, "#673544", side * 13 - 2, -23, 4, 33, 2);
    box(c, "#cc8b57", side * 13 - 2, -25, 4, 30, 2);
    for (let j = 0; j < 5; j++) {
      const drift = (distance * 6 + j * 7) % 35;
      disc(c, snow, side * (13 + drift * 0.32), drift + 5, 3 - drift * 0.08);
      if (bump) disc(c, snow, side * (12 + drift * 0.5), -drift, 6);
    }
  }
  box(c, "#8a432b", -12, -21, 24, 29, 5);
  box(c, "#e69c50", -12, -21, 24, 25, 4);
  box(c, color, -11, -23, 22, 23, 8);
  for (const side of [-1, 1]) disc(c, pine, side * 11, -9, 5);
  box(c, trim, -12, -21, 24, 6, 3);
  box(c, trim, 4, -17, 6, 13, 2);
  disc(c, "#52303b", 0, -26, 11);
  disc(c, color, 0, -31, 12);
  box(c, trim, -13, -28, 26, 5, 2);
  disc(c, snow, 0, -43, 5);
  c.restore();
  c.textAlign = "center";
  c.font = "bold 11px sans-serif";
  if (other) {
    box(c, color, -12, 14, 24, 15, 6);
    c.fillStyle = snow;
    c.fillText(second ? "P2" : "P1", 0, 25);
  }
  if (feedback) {
    box(c, bump ? "#953844" : pine, -16, -65 - age, 32, 15, 6);
    c.fillStyle = snow;
    c.fillText(bump ? "Oof!" : "+" + player.lastGain, 0, -54 - age);
  }
  c.restore();
}

export function drawSlope(c: Canvas, run: Run) {
  const { route, distance, red: first, blue } = run;
  valley(c);
  const ice = c.createLinearGradient(0, 65, 0, 272);
  ice.addColorStop(0, "#a7c5e0");
  ice.addColorStop(1, "#f5fbff");
  c.fillStyle = ice;
  c.fillRect(0, 64, 320, 208);
  for (let i = -5; i <= 5; i += 2) {
    c.beginPath();
    c.moveTo(160 + i * 7, 64);
    c.lineTo(160 + i * 32, 272);
    c.strokeStyle = Math.abs(i) === 5 ? snow : "#f3ffff80";
    c.lineWidth = Math.abs(i) === 5 ? 4 : 1.5;
    c.stroke();
  }

  // The same projection places markers, obstacles and the finish line.
  for (let metre = Math.floor((distance + 50) / 10) * 10; metre >= distance - 30; metre -= 10) {
    const ahead = metre - distance;
    const scale = 1 - ahead * 0.0145;
    c.save();
    c.translate(160, baseline - ahead * 3.12);
    c.scale(scale, scale);
    for (const side of [-1, 1]) {
      c.save();
      c.translate(side * 140, 0);
      if (metre % spacing === 0) {
        box(c, pine, -2, -40, 4, 40);
        box(c, red, side < 0 ? -22 : 0, -40, 22, 14);
        box(c, snow, side < 0 ? -22 : 0, -36, 22, 4);
      } else {
        c.translate(25 * side, 0);
        c.scale(1.6, 1.6);
        fir(c);
      }
      c.restore();
    }
    if (metre === finish) {
      box(c, snow, -130, -6, 260, 12);
      for (let i = 0; i < 40; i++) box(c, pine, -130 + 6.5 * i, i % 2 ? -6 : 0, 6.5, 6);
    } else if (metre > 0 && metre < finish && metre % spacing === 0) {
      const row = gate(metre / spacing - 1, route);
      for (let lane = 0; lane < row.length; lane++) {
        if (row[lane] === "." || (ahead < 0 && row[lane] === "B")) continue;
        c.save();
        c.translate((lane - 2) * width, 0);
        obstacle(c, row[lane]);
        c.restore();
      }
    }
    c.restore();
  }
  flakes(c, distance * 3);
  sled(c, first, false, distance, blue);
  if (blue) sled(c, blue, true, distance, first);
  box(c, "#263650", 7, 7, 62, 18, 8);
  c.fillStyle = snow;
  c.font = "bold 12px monospace";
  c.textAlign = "center";
  c.fillText(Math.floor(distance) + " m", 38, 20);
}

export function attract(c: Canvas, t: number) {
  drawSlope(c, {
    route: 0, distance: 60 + t * 10 % 200,
    red: { lane: 1 + Math.sin(t) * 0.6, lean: Math.cos(t), points: 0, lastGain: -1 },
    blue: { lane: 3 + Math.cos(t) * 0.6, lean: -Math.sin(t), points: 0, lastGain: -1 },
  });
}

function readRider(data: Rider | undefined | null): Rider | null {
  if (!data || !Number.isFinite(data.lane) || !Number.isFinite(data.lean)) return null;
  return {
    lane: clamp(data.lane, 0, 4), lean: clamp(data.lean, -1, 1), points: 0,
    lastGain: data.lastGain === 30 || data.lastGain === 10 ? data.lastGain : 0,
  };
}

export function drawSnapshot(c: Canvas, data: unknown, t: number) {
  const run = data as Partial<Run> | null;
  const first = readRider(run?.red);
  if (!first || typeof run?.distance !== "number" || !Number.isFinite(run.distance)) {
    return attract(c, Number.isFinite(t) ? t : 0);
  }
  drawSlope(c, {
    distance: clamp(run.distance, 0, finish),
    route: typeof run.route === "number" ? run.route & 15 : 0,
    red: first, blue: readRider(run.blue),
  });
}

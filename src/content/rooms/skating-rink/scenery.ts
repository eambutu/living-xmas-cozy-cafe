import type { Model } from "@sdk";
import { winterLane } from "../town-square/scenery";
import {
  BENCH_DEPTH,
  BENCHES,
  BOARD_HEIGHT,
  BOARD_RUNS,
  BOARD_THICKNESS,
  CUSHION,
  DOOR,
  GATE_LANTERNS,
  HIRE,
  LAMPS,
  RINK,
  SIDE_GATE,
  SOUTH_GATE,
  SWITCH_POST,
} from "./layout";

const SNOW = "#e8f4ff";
const SNOW_SHADE = "#cfe0ee";
const ICE = "#a9d3e6";
const STONE = "#a39890";
const PINE = "#305944";
const PINE_DARK = "#24473a";
const WALNUT = "#633826";
const CHESTNUT = "#965334";
const PLASTER = "#f5c9b1";
const IRON = "#2a2f3f";
const BRASS = "#ddaa58";
const CRANBERRY = "#b13d35";
const LANTERN = "#ffdc91";
const ORNAMENTS = ["#ff8a7a", "#ffd27a", "#9fe0ff", "#ffb6e1", "#c8ff9a"];

function pine(m: Model, x: number, z: number, scale: number, tiers = 4) {
  m.group([x, 0, z], 0, () => {
    m.add("drum", WALNUT, [0, 0.3, 0], [0.12, 0.6, 0.12]);
    for (let tier = 0; tier < tiers; tier++) {
      const r = 0.95 - tier * 0.19;
      const y = 0.75 + tier * 0.52;
      m.add("bough", tier % 2 ? PINE : PINE_DARK, [0, y, 0], [r, 1.05, r]);
      m.add("bough", SNOW, [0, y + 0.22, 0], [r * 0.9, 0.85, r * 0.9]);
    }
  }, scale);
}

function ground(m: Model) {
  m.add("box", SNOW, [0, -0.05, 0], [80, 0.1, 80]);
  // Drifted rim along the sides, kept clear of the gate.
  for (let i = -12; i <= 12; i++) {
    if (Math.abs(i) < 2) continue;
    const wobble = Math.sin(i * 7.3);
    m.add("drift", SNOW_SHADE, [i * 0.85, 0.02, 8.7 + wobble * 0.2], [0.9, 0.28 + wobble * 0.08, 0.6]);
  }
  for (const side of [-1, 1]) {
    for (let i = -9; i <= 9; i++) {
      const wobble = Math.cos(i * 5.1 + side);
      m.add("drift", SNOW_SHADE, [side * (10.8 + wobble * 0.2), 0.04, i * 0.85], [0.6, 0.36 + wobble * 0.1, 0.95]);
    }
  }
  // Woven welcome mat just inside the gate.
  const matZ = DOOR[2] - 0.9;
  m.add("box", "#7a3b2e", [DOOR[0], 0.03, matZ], [2.04, 0.016, 0.92]);
  for (let i = 0; i < 5; i++) {
    m.add("box", i % 2 ? CRANBERRY : BRASS, [DOOR[0], 0.04, matZ - 0.34 + i * 0.17], [1.86, 0.008, 0.07]);
  }
  // Shovelled path from the gate to the rink, pale against the snow.
  for (let row = 0; row < 9; row++) {
    const z = DOOR[2] - 1.5 - row * 0.5;
    for (let col = -2; col <= 2; col++) {
      const dust = Math.sin(col * 19 + row * 11);
      if (dust < -0.75) continue;
      m.add("box", STONE, [col * 0.42 + (row % 2) * 0.21, 0.012, z], [0.36 + dust * 0.03, 0.024, 0.42], [0, dust * 0.08, 0]);
    }
  }
}

const ICE_GLAZE = "#d4ecf7";

/** Walks each board run in roughly 1.2 m bays so posts land evenly. */
function boardBays(run: readonly [number, number, number, number]) {
  const [x0, z0, x1, z1] = run;
  const length = Math.hypot(x1 - x0, z1 - z0);
  const bays = Math.max(1, Math.round(length / 1.2));
  return { x0, z0, x1, z1, length, bays, yaw: Math.atan2(x1 - x0, z1 - z0) };
}

function rink(m: Model) {
  const { x, z, w, d } = RINK;
  // Ice sheet over a darker bed so the edge reads against the snow.
  m.add("box", "#7fb3cf", [x, 0.01, z], [w + 0.1, 0.02, d + 0.1]);
  m.add("box", ICE, [x, 0.03, z], [w, 0.02, d]);
  // Pale glaze bands and frost swirls.
  for (let i = 0; i < 9; i++) {
    m.add("box", ICE_GLAZE, [x - w * 0.4 + i * w * 0.1, 0.041, z + Math.sin(i * 2.1) * d * 0.2],
      [w * 0.07, 0.002, d * 0.7], [0, 0.35 + i * 0.12, 0]);
  }
  for (let i = 0; i < 22; i++) {
    const a = i * 1.37;
    m.add("box", "#e6f5fb", [x + Math.cos(a) * w * 0.33, 0.043, z + Math.sin(a * 1.3) * d * 0.32],
      [0.7, 0.002, 0.03], [0, a, 0]);
  }
  // Painted centre circle and a cranberry centre line.
  m.add("ring", CRANBERRY, [x, 0.044, z], [1.1, 1.1, 0.06], [Math.PI / 2, 0, 0]);
  m.add("box", CRANBERRY, [x, 0.043, z], [0.06, 0.002, d - 0.3]);

  // Dasher boards: planks, a cranberry kick plate, a walnut top rail and snow on top.
  for (const run of BOARD_RUNS) {
    const { x0, z0, x1, z1, length, bays, yaw } = boardBays(run);
    const cx = (x0 + x1) / 2;
    const cz = (z0 + z1) / 2;
    m.group([cx, 0, cz], yaw, () => {
      m.add("box", CHESTNUT, [0, BOARD_HEIGHT / 2 + 0.02, 0], [BOARD_THICKNESS, BOARD_HEIGHT - 0.04, length]);
      m.add("box", CRANBERRY, [0, 0.09, 0], [BOARD_THICKNESS + 0.012, 0.1, length]);
      m.add("box", WALNUT, [0, BOARD_HEIGHT + 0.02, 0], [BOARD_THICKNESS + 0.06, 0.05, length + 0.06]);
      m.add("drift", SNOW, [0, BOARD_HEIGHT + 0.05, 0], [0.07, 0.035, length * 0.5]);
      for (let i = 0; i <= bays; i++) {
        const along = -length / 2 + (i / bays) * length;
        m.add("drum", WALNUT, [0, (BOARD_HEIGHT + 0.12) / 2, along], [0.06, BOARD_HEIGHT + 0.12, 0.06]);
        m.add("drift", SNOW, [0, BOARD_HEIGHT + 0.13, along], [0.07, 0.04, 0.07]);
      }
    });
    // Snowbanks shovelled against the outside of each run.
    const nx = Math.cos(yaw);
    const nz = -Math.sin(yaw);
    const outward = (cx - x) * nx + (cz - z) * nz > 0 ? 1 : -1;
    for (let i = 0; i < bays * 2; i++) {
      const t = (i + 0.5) / (bays * 2);
      const wobble = Math.sin(i * 4.3 + cx);
      m.add("drift", SNOW_SHADE,
        [x0 + (x1 - x0) * t + nx * outward * 0.22, 0.02, z0 + (z1 - z0) * t + nz * outward * 0.22],
        [0.32, 0.14 + wobble * 0.04, 0.3], [0, yaw, 0]);
    }
  }

  // Garland arches over both gates.
  const arch = (ax: number, az: number, yaw: number, span: number) => {
    m.group([ax, 0, az], yaw, () => {
      for (const side of [-1, 1]) {
        m.add("drum", WALNUT, [side * span / 2, 0.95, 0], [0.07, 1.9, 0.07]);
        m.add("ball", BRASS, [side * span / 2, 1.94, 0], [0.07, 0.07, 0.07]);
      }
      m.add("box", WALNUT, [0, 1.78, 0], [span + 0.14, 0.1, 0.08]);
      for (let i = 0; i < 9; i++) {
        const t = i / 8 - 0.5;
        m.add("drift", i % 2 ? PINE : PINE_DARK, [t * span, 1.7 - Math.cos(t * Math.PI) * 0.12, 0.02],
          [0.16, 0.11, 0.1]);
      }
      m.add("box", CRANBERRY, [0, 1.62, 0.06], [0.16, 0.14, 0.03]);
    });
  };
  arch(RINK.x - w / 2, SIDE_GATE.z, Math.PI / 2, SIDE_GATE.width);
  arch(RINK.x + w / 2, SIDE_GATE.z, Math.PI / 2, SIDE_GATE.width);
  arch(SOUTH_GATE.x, RINK.z + d / 2, 0, SOUTH_GATE.width);
}

function hireStall(m: Model) {
  m.group([HIRE.x, 0, HIRE.z], 0, () => {
    const { w, d } = HIRE;
    // Counter with a striped front, facing the ice.
    m.add("box", CHESTNUT, [0, 0.5, 0], [w, 1.0, d]);
    for (let i = 0; i < 5; i++) {
      m.add("box", i % 2 ? PLASTER : CRANBERRY, [-w / 2 + (i + 0.5) * (w / 5), 0.5, d / 2 + 0.006], [w / 5, 0.86, 0.01]);
    }
    m.add("box", WALNUT, [0, 1.03, 0.04], [w + 0.1, 0.06, d + 0.12]);
    // Back wall and corner posts holding the roof.
    m.add("box", PLASTER, [0, 1.35, -d / 2 + 0.04], [w, 0.7, 0.06]);
    for (const sx of [-1, 1]) {
      m.add("box", WALNUT, [sx * (w / 2 - 0.04), 1.1, d / 2 - 0.04], [0.07, 2.2, 0.07]);
      m.add("box", WALNUT, [sx * (w / 2 - 0.04), 1.1, -d / 2 + 0.04], [0.07, 2.2, 0.07]);
    }
    // Front beam for the skate rack, a hand-painted sign board and a snowy roof.
    m.add("box", WALNUT, [0, 1.92, d / 2 - 0.02], [w, 0.07, 0.07]);
    m.add("box", "#24473a", [0, 2.34, d / 2 + 0.04], [w * 0.8, 0.26, 0.04]);
    m.add("box", BRASS, [0, 2.34, d / 2 + 0.065], [w * 0.8 + 0.04, 0.03, 0.01]);
    for (let i = 0; i < 5; i++) {
      m.add("box", "#f2e9d8", [-w * 0.3 + i * w * 0.15, 2.34, d / 2 + 0.07], [0.09, 0.05, 0.01], [0, 0, i % 2 ? 0.5 : -0.5]);
    }
    m.add("box", CRANBERRY, [0, 2.24, 0.05], [w + 0.3, 0.06, d + 0.5], [-0.18, 0, 0]);
    m.add("drift", SNOW, [0, 2.31, 0.05], [w * 0.55, 0.07, d * 0.5]);
    m.shadow(0, 0.1, w + 0.4, d + 0.4);
  });
}

function bench(m: Model, x: number, z: number, yaw: number, length: number) {
  m.group([x, 0, z], yaw, () => {
    for (const side of [-1, 1]) {
      const legX = side * (length / 2 - 0.18);
      m.add("box", IRON, [legX, CUSHION / 2, 0], [0.07, CUSHION, BENCH_DEPTH - 0.08]);
      m.add("box", IRON, [legX, CUSHION + 0.3, -BENCH_DEPTH / 2 + 0.06], [0.07, 0.62, 0.07], [-0.14, 0, 0]);
    }
    for (let slat = 0; slat < 4; slat++) {
      m.add("box", CHESTNUT, [0, CUSHION - 0.03, -0.21 + slat * 0.14], [length, 0.05, 0.11]);
    }
    for (const y of [0.66, 0.86]) {
      m.add("box", CHESTNUT, [0, y, -BENCH_DEPTH / 2 + 0.03 - (y - 0.66) * 0.14], [length, 0.12, 0.05], [-0.14, 0, 0]);
    }
    m.add("drift", SNOW, [length * 0.28, CUSHION + 0.01, 0.05], [0.32, 0.05, 0.2]);
    m.shadow(0, 0, length + 0.4, BENCH_DEPTH + 0.4);
  });
}

function streetlampPosts(m: Model) {
  for (const [x, z] of LAMPS) {
    m.group([x, 0, z], 0, () => {
      m.add("drum", IRON, [0, 0.14, 0], [0.16, 0.28, 0.16]);
      m.add("drum", IRON, [0, 1.5, 0], [0.05, 3, 0.05]);
      m.add("ring", BRASS, [0, 0.6, 0], [0.07, 0.07, 0.07], [Math.PI / 2, 0, 0]);
      m.add("box", IRON, [0, 2.82, 0], [0.36, 0.05, 0.36]);
      m.add("cone", IRON, [0, 3.32, 0], [0.26, 0.2, 0.26]);
      m.add("drift", SNOW, [0, 3.44, 0], [0.18, 0.06, 0.18]);
      m.add("ring", PINE, [0, 2.2, 0], [0.12, 0.12, 0.3], [Math.PI / 2, 0, 0]);
    });
  }
}

function gateGrounds(m: Model) {
  const z = DOOR[2];
  m.add("box", "#8e7f76", [DOOR[0], 0.04, z - 0.1], [2.2, 0.08, 0.5]);
  for (const side of [-1, 1]) {
    // Low stone wall along the south edge on either side of the gate.
    m.add("box", STONE, [DOOR[0] + side * 4.2, 0.42, z + 0.25], [5.5, 0.84, 0.4]);
    m.add("drift", SNOW, [DOOR[0] + side * 4.2, 0.86, z + 0.25], [2.8, 0.12, 0.24]);
  }
  for (const [x, lz] of GATE_LANTERNS) {
    m.add("drum", IRON, [x, 0.65, lz], [0.05, 1.3, 0.05]);
    m.add("box", IRON, [x, 1.42, lz], [0.2, 0.26, 0.2]);
    m.add("ring", PINE, [x, 1.0, lz], [0.12, 0.12, 0.25], [Math.PI / 2, 0, 0]);
  }
  // Wooden post that carries the light switch.
  m.add("box", WALNUT, [SWITCH_POST.x, 0.75, SWITCH_POST.z], [0.16, 1.5, 0.16]);
  m.add("drift", SNOW, [SWITCH_POST.x, 1.52, SWITCH_POST.z], [0.11, 0.05, 0.11]);
}

export function squareLane(m: Model) {
  winterLane(m, DOOR[2], "square");
}

function backdrop(m: Model) {
  // Pines ringing the grounds, each kept outside the walkable bounds.
  for (const [x, z, s] of [
    [-11.4, -6.4, 1.4], [-11.6, -3.4, 1.6], [-11.2, -0.4, 1.2], [-11.5, 2.6, 1.5], [-11.1, 5.6, 1.1],
    [11.4, -6.2, 1.5], [11.3, -3.2, 1.25], [11.6, -0.2, 1.6], [11.3, 2.9, 1.3], [11.1, 5.8, 1.05],
    [-8.4, -9.0, 1.7], [-5.2, -9.4, 1.5], [-2.0, -9.1, 1.8], [1.4, -9.5, 1.6], [4.6, -9.0, 1.75], [8.0, -9.3, 1.55],
    [-14, -7.5, 2.1], [14, -7.8, 2.2], [-6.6, -12.4, 2.3], [0.4, -12.8, 2.5], [7.2, -12.2, 2.2],
  ] as const) {
    pine(m, x, z, s);
  }
  // Snowy hills behind the treeline.
  for (const [x, z, r, h] of [[-16, -20, 9, 4.5], [0, -24, 12, 6], [17, -21, 10, 5]] as const) {
    m.add("drift", SNOW_SHADE, [x, 0, z], [r, h, r * 0.6]);
  }
}

/** Static scenery. Lit by the outdoor day and night tint. */
export function skatingRink(m: Model) {
  ground(m);
  rink(m);
  hireStall(m);
  gateGrounds(m);
  streetlampPosts(m);
  for (const b of BENCHES) bench(m, b.x, b.z, Math.PI, b.length);
  backdrop(m);
}

/** Bulbs that follow the light switch through OverheadPower. */
export function skatingRinkLights(m: Model) {
  for (const [x, z] of LAMPS) {
    m.lamp([x, 3.05, z], 0.11, 1.4);
    m.add("haze", "#ffb354", [x, 0.03, z], [3.6, 3.6, 1], [-Math.PI / 2, 0, 0]);
  }
  // Warm bulbs strung along the rink's top rail.
  let bulb = 0;
  for (const [x0, z0, x1, z1] of BOARD_RUNS) {
    const length = Math.hypot(x1 - x0, z1 - z0);
    const count = Math.max(2, Math.round(length / 0.55));
    for (let i = 0; i <= count; i++) {
      const t = i / count;
      m.add("bulb", ORNAMENTS[bulb++ % ORNAMENTS.length], [x0 + (x1 - x0) * t, BOARD_HEIGHT + 0.09, z0 + (z1 - z0) * t],
        [0.045, 0.045, 0.045]);
    }
  }
}

/** Always-on accents that keep the paths readable with the lamps switched off. */
export function skatingRinkAccents(m: Model) {
  for (const [x, z] of GATE_LANTERNS) {
    m.add("glow", LANTERN, [x, 1.42, z], [0.14, 0.18, 0.14]);
    m.add("haze", "#ffb354", [x, 1.42, z - 0.05], [0.8, 0.8, 1]);
  }
  m.add("glow", LANTERN, [HIRE.x + HIRE.w / 2 - 0.12, 1.78, HIRE.z + HIRE.d / 2 + 0.06], [0.1, 0.14, 0.1]);
  m.add("haze", "#ffb354", [HIRE.x + HIRE.w / 2 - 0.12, 1.78, HIRE.z + HIRE.d / 2 + 0.1], [0.7, 0.7, 1]);
}

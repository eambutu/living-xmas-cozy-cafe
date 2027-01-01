import type { Model } from "@sdk";
import {
  BENCH_DEPTH,
  CUSHION,
  DOOR,
  GATE_LANTERNS,
  GUIDE,
  HALF_WIDTH,
  SHOPS_Z,
  LAMPS,
  PLOTS,
  POND,
  RINK_DOOR,
  SOUTH_BENCH,
  TENNIS_DOOR,
  TREE,
  WEST_BENCH,
} from "./layout";

const SNOW = "#e8f4ff";
const SNOW_SHADE = "#cfe0ee";
const ICE = "#a9d3e6";
const STONE = "#b3aaa4";
const PINE = "#305944";
const PINE_DARK = "#24473a";
const WALNUT = "#633826";
const CHESTNUT = "#965334";
const PLASTER = "#f5c9b1";
const IRON = "#2a2f3f";
const BRASS = "#ddaa58";
const CRANBERRY = "#b13d35";
const LANTERN = "#ffdc91";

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
  // Packed snow field with a soft drifted rim.
  m.add("box", SNOW, [0, -0.05, 0], [70, 0.1, 70]);
  const rim = Math.ceil(HALF_WIDTH / 0.85);
  for (let i = -rim; i <= rim; i++) {
    if (Math.abs(i) < 2) continue; // keep the Tavern's back door clear
    const wobble = Math.sin(i * 7.3);
    m.add("drift", SNOW_SHADE, [i * 0.85, 0.02, 7.7 + wobble * 0.2], [0.9, 0.28 + wobble * 0.08, 0.6]);
  }
  for (const side of [-1, 1]) {
    for (let i = -8; i <= 8; i++) {
      const wobble = Math.cos(i * 5.1 + side);
      m.add("drift", SNOW_SHADE, [side * (HALF_WIDTH + 0.8 + wobble * 0.2), 0.04, i * 0.85], [0.6, 0.36 + wobble * 0.1, 0.95]);
    }
  }

  // Woven welcome mat where guests arrive, 0.9 m inside the Tavern's back door.
  const matZ = DOOR[2] - 0.9;
  m.add("box", "#7a3b2e", [DOOR[0], 0.03, matZ], [2.04, 0.016, 0.92]);
  for (let i = 0; i < 5; i++) {
    m.add("box", i % 2 ? "#b13d35" : "#ddaa58", [DOOR[0], 0.04, matZ - 0.34 + i * 0.17], [1.86, 0.008, 0.07]);
  }

  // Cobbled lane from the Tavern's back door to the shops, dusted where boots haven't reached.
  for (let row = 0; row < 34; row++) {
    const z = SHOPS_Z + 0.55 + row * 0.42;
    for (let col = -3; col <= 3; col++) {
      const dust = Math.sin(col * 19 + row * 11);
      if (dust < -0.7) continue;
      const x = col * 0.34 + (row % 2) * 0.17;
      if (Math.abs(x) > 1.05) continue;
      m.add("box", STONE, [x, 0.012, z], [0.29 + dust * 0.03, 0.024, 0.36], [0, dust * 0.08, 0]);
    }
  }
}

// Bend north before the snowball pile: the sports walk passes behind the snowman.
function crossStreet(m: Model) {
  function pavers(x: number, z: number, vertical = false) {
    for (let col = -1; col <= 1; col++) {
      const dust = Math.sin(x * 11 + z * 7 + col * 5);
      if (dust < -0.85 && col !== 0) continue;
      const dx = vertical ? col * 0.44 : 0;
      const dz = vertical ? 0 : col * 0.44;
      m.add("box", STONE, [x + dx, 0.012, z + dz], [0.37, 0.024, 0.37], [0, 0.08 * dust, 0]);
    }
  }
  for (let x = -1.45; x > -14; x -= 0.44) {
    pavers(x, -1.3 * Math.min(1, Math.max(0, (10 + x) / 3)));
  }
  for (let x = 1.45; x < TENNIS_DOOR[0] - 0.8; x += 0.44) pavers(x, -1.3);
  for (let x = TENNIS_DOOR[0] + 0.88; x < RINK_DOOR[0] - 0.8; x += 0.44) pavers(x, -4.63);
  for (const [x, , doorZ] of [TENNIS_DOOR, RINK_DOOR]) {
    const end = x === TENNIS_DOOR[0] ? -0.8 : 0.65;
    for (let z = doorZ + 0.36; z < end; z += 0.44) pavers(x, z, true);
  }
  m.add("drum", WALNUT, [GUIDE.x, 1, GUIDE.z], [GUIDE.radius, 2, GUIDE.radius]);
  m.add("ball", BRASS, [GUIDE.x, 2.05, GUIDE.z], [0.13, 0.13, 0.13]);
  m.shadow(GUIDE.x, GUIDE.z, 0.6, 0.6);
}

function communityPlots(m: Model) {
  for (const { corners, notice } of PLOTS) {
    for (const { x, z, radius } of corners) {
      m.add("drum", CHESTNUT, [x, 0.23, z], [radius, 0.46, radius]);
      m.add("drum", CRANBERRY, [x, 0.34, z], [radius + 0.005, 0.09, radius + 0.005]);
      m.add("drift", SNOW, [x, 0.47, z], [0.12, 0.06, 0.12]);
      m.shadow(x, z, 0.5, 0.5);
    }
    const { x, z, width, depth } = notice;
    for (const dx of [-0.78, 0.78]) {
      m.add("box", CHESTNUT, [x + dx, 0.38, z], [0.12, 0.76, 0.12]);
    }
    m.add("box", WALNUT, [x, 1.03, z], [width, 0.76, depth]);
    m.add("drift", SNOW, [x, 1.42, z], [width / 2, 0.08, 0.13]);
    m.shadow(x, z, width, 0.52);
  }
}

function pond(m: Model) {
  m.add("drum", "#7fb3cf", [POND.x, 0.005, POND.z], [POND.rx + 0.12, 0.012, POND.rz + 0.12]);
  m.add("drum", ICE, [POND.x, 0.018, POND.z], [POND.rx, 0.02, POND.rz]);
  // Pale frost swirls across the ice.
  for (let i = 0; i < 7; i++) {
    const a = i * 0.9;
    m.add("box", "#d7eef7", [POND.x + Math.cos(a) * 0.8, 0.03, POND.z + Math.sin(a) * 0.55],
      [0.9, 0.004, 0.035], [0, a + 1.2, 0]);
  }
  // Snowbank ring with a few reeds poking through.
  const stones = 22;
  for (let i = 0; i < stones; i++) {
    const a = (i / stones) * Math.PI * 2;
    const swell = 0.18 + 0.05 * Math.sin(i * 3.7);
    m.add("drift", SNOW, [POND.x + Math.cos(a) * (POND.rx + 0.18), 0.03, POND.z + Math.sin(a) * (POND.rz + 0.18)],
      [0.34, swell, 0.3], [0, -a, 0]);
  }
  for (const [dx, dz] of [[-1.7, -0.6], [-1.85, -0.4], [1.6, 0.9]] as const) {
    m.add("drum", "#8a7a4c", [POND.x + dx, 0.25, POND.z + dz], [0.012, 0.5, 0.012]);
    m.add("drum", "#6b4a32", [POND.x + dx, 0.48, POND.z + dz], [0.025, 0.12, 0.025]);
  }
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
    m.add("drift", SNOW, [0, 0.93, -BENCH_DEPTH / 2 + 0.0], [length * 0.45, 0.04, 0.05]);
    m.shadow(0, 0, length + 0.4, BENCH_DEPTH + 0.4);
  });
}

function tree(m: Model) {
  m.group([TREE.x, 0, TREE.z], 0.3, () => {
    m.add("pot", CRANBERRY, [0, 0.22, 0], [0.55, 0.44, 0.55]);
    m.add("ring", BRASS, [0, 0.42, 0], [0.56, 0.56, 0.4], [Math.PI / 2, 0, 0]);
    m.add("drum", WALNUT, [0, 0.6, 0], [0.13, 0.5, 0.13]);
    for (let tier = 0; tier < 6; tier++) {
      const r = 1.2 - tier * 0.18;
      const y = 1.05 + tier * 0.55;
      m.add("bough", tier % 2 ? PINE : PINE_DARK, [0, y, 0], [r, 1.15, r]);
      m.add("bough", SNOW, [0, y + 0.3, 0], [r * 0.82, 0.8, r * 0.82]);
    }
    m.shadow(0, 0, 2.6, 2.6);
  });
}

function streetlampPosts(m: Model) {
  for (const [x, z] of LAMPS) {
    m.group([x, 0, z], 0, () => {
      m.add("drum", IRON, [0, 0.14, 0], [0.16, 0.28, 0.16]);
      m.add("drum", IRON, [0, 1.5, 0], [0.05, 3, 0.05]);
      m.add("ring", BRASS, [0, 0.6, 0], [0.07, 0.07, 0.07], [Math.PI / 2, 0, 0]);
      m.add("box", IRON, [0, 2.82, 0], [0.36, 0.05, 0.36]);
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
        m.add("box", IRON, [sx * 0.15, 3.05, sz * 0.15], [0.025, 0.42, 0.025]);
      }
      m.add("cone", IRON, [0, 3.34, 0], [0.3, 0.2, 0.3]);
      m.add("cone", SNOW, [0, 3.38, 0], [0.26, 0.2, 0.26]);
      m.add("ring", PINE, [0, 2.55, 0], [0.16, 0.16, 0.3], [Math.PI / 2, 0, 0]);
      m.add("box", CRANBERRY, [0, 2.55, 0.06], [0.1, 0.12, 0.04]);
      m.shadow(0, 0, 0.7, 0.7);
    });
  }
}

function shopfronts(m: Model) {
  const depth = 1.2;
  const z = SHOPS_Z - depth / 2;
  const height = 4.3;
  m.add("box", PLASTER, [0, height / 2, z], [22, height, depth]);
  // Stone plinth and timber framing.
  m.add("box", "#8e7f76", [0, 0.3, SHOPS_Z - 0.02], [22, 0.6, 0.08]);
  for (const x of [-10, -6.2, -2.6, 2.6, 6.2, 10]) {
    m.add("box", WALNUT, [x, height / 2, SHOPS_Z + 0.02], [0.24, height, 0.1]);
  }
  m.add("box", WALNUT, [0, 3.35, SHOPS_Z + 0.03], [22, 0.18, 0.1]);
  // Roof eave heavy with snow.
  m.add("box", WALNUT, [0, height + 0.1, SHOPS_Z - 0.2], [22.4, 0.22, 1.1], [-0.5, 0, 0]);
  m.add("box", SNOW, [0, height + 0.32, SHOPS_Z - 0.32], [22.5, 0.3, 1.15], [-0.5, 0, 0]);
  for (let i = -12; i <= 12; i++) {
    m.add("cone", "#dff1ff", [i * 0.9 + 0.3 * Math.sin(i), height - 0.05, SHOPS_Z + 0.22],
      [0.04, 0.18 + 0.1 * Math.abs(Math.sin(i * 2.3)), 0.04], [Math.PI, 0, 0]);
  }

  // Wide bakery window at the end of the lane.
  m.add("box", WALNUT, [DOOR[0], 1.8, SHOPS_Z + 0.02], [2.6, 1.7, 0.1]);
  m.add("glow", LANTERN, [DOOR[0], 1.8, SHOPS_Z + 0.06], [2.4, 1.5, 0.04]);
  for (const dx of [-0.6, 0, 0.6]) m.add("box", WALNUT, [DOOR[0] + dx, 1.8, SHOPS_Z + 0.09], [0.05, 1.5, 0.04]);
  m.add("box", WALNUT, [DOOR[0], 2.05, SHOPS_Z + 0.09], [2.4, 0.05, 0.04]);
  m.add("haze", "#ff9a3c", [DOOR[0], 1.8, SHOPS_Z + 0.2], [3.6, 2.6, 1]);
  m.add("box", CHESTNUT, [DOOR[0], 0.88, SHOPS_Z + 0.2], [2.5, 0.22, 0.34]);
  m.add("drift", SNOW, [DOOR[0], 1.01, SHOPS_Z + 0.2], [1.2, 0.07, 0.16]);

  // Wreath and swag above the bakery window.
  m.add("ring", PINE, [DOOR[0], 3.05, SHOPS_Z + 0.1], [0.42, 0.42, 1.6]);
  m.add("box", CRANBERRY, [DOOR[0], 2.72, SHOPS_Z + 0.14], [0.22, 0.16, 0.06]);
  for (let i = -6; i <= 6; i++) {
    const t = i / 6;
    m.add("drift", PINE, [DOOR[0] + t * 1.45, 2.92 - 0.25 * (1 - t * t), SHOPS_Z + 0.08], [0.16, 0.1, 0.08]);
  }

  // Hanging bakery sign on a brass bracket.
  m.rod(BRASS, [-1.45, 3.05, SHOPS_Z + 0.04], [-1.45, 3.05, SHOPS_Z + 0.85], 0.025);
  m.add("box", WALNUT, [-1.45, 2.62, SHOPS_Z + 0.72], [0.05, 0.62, 0.66]);
  m.add("drum", BRASS, [-1.45, 2.64, SHOPS_Z + 0.72], [0.17, 0.06, 0.17], [0, 0, Math.PI / 2]);

  // Mullioned windows and snowy flower boxes.
  for (const x of [-8.1, -4.4, 8.1]) {
    m.add("box", WALNUT, [x, 1.75, SHOPS_Z + 0.02], [1.6, 1.5, 0.1]);
    m.add("glow", LANTERN, [x, 1.75, SHOPS_Z + 0.06], [1.4, 1.3, 0.04]);
    m.add("box", WALNUT, [x, 1.75, SHOPS_Z + 0.09], [0.05, 1.3, 0.04]);
    m.add("box", WALNUT, [x, 1.85, SHOPS_Z + 0.09], [1.4, 0.05, 0.04]);
    m.add("haze", "#ff9a3c", [x, 1.75, SHOPS_Z + 0.2], [2.4, 2.2, 1]);
    m.add("box", CHESTNUT, [x, 0.92, SHOPS_Z + 0.18], [1.5, 0.22, 0.3]);
    m.add("drift", SNOW, [x, 1.05, SHOPS_Z + 0.18], [0.75, 0.07, 0.15]);
    for (let i = -2; i <= 2; i++) m.add("ball", PINE, [x + i * 0.28, 1.12, SHOPS_Z + 0.2], [0.11, 0.09, 0.09]);
  }
}

/**
 * The Tavern's back garden on the south edge. Everything stays under the
 * camera's sightline so guests arriving through the gate are never hidden.
 */
function tavernBack(m: Model) {
  const z = DOOR[2];
  m.add("box", "#8e7f76", [DOOR[0], 0.04, z - 0.1], [2.2, 0.08, 0.5]);
  for (const side of [-1, 1]) {
    // Low stone garden wall running from the door along the south edge.
    m.add("box", "#a39890", [DOOR[0] + side * 3.6, 0.42, z + 0.25], [4.3, 0.84, 0.4]);
    m.add("drift", SNOW, [DOOR[0] + side * 3.6, 0.86, z + 0.25], [2.2, 0.12, 0.24]);
  }
  // Wreathed lantern posts flanking the stoop (each has a collider in layout.ts).
  for (const [x, lz] of GATE_LANTERNS) {
    m.add("drum", IRON, [x, 0.65, lz], [0.05, 1.3, 0.05]);
    m.add("box", IRON, [x, 1.42, lz], [0.2, 0.26, 0.2]);
    m.add("ring", PINE, [x, 1.0, lz], [0.12, 0.12, 0.25], [Math.PI / 2, 0, 0]);
  }
}

// A glimpse of the cranberry boards and centre circle beyond the garden gate.
function rinkApproach(m: Model) {
  m.group(RINK_DOOR, 0, () => {
    for (const side of [-1, 1]) {
      const x = side * 1.08;
      m.add("box", WALNUT, [x, 2.7, 0], [0.15, 2.8, 0.15]);
      m.add("box", CHESTNUT, [side * 1.9, 0.4, 0], [1.3, 0.8, 0.18]);
      m.add("drift", SNOW, [side * 1.9, 0.82, 0], [0.7, 0.09, 0.14]);
      m.add("glow", LANTERN, [x, 2.44, 0.11], [0.16, 0.26, 0.14]);
    }
    m.add("box", WALNUT, [0, 4.16, 0], [3.15, 0.18, 0.36]);
    m.add("drift", SNOW, [0, 4.27, 0], [1.68, 0.14, 0.23]);
    m.add("box", ICE, [0, 0.015, -6], [9, 0.03, 6]);
    for (let i = 0; i < 15; i++) {
      m.add("box", "#d4ecf7", [3.6 * Math.sin(i * 2), 0.034, -6 + 2.5 * Math.cos(i * 1.2)],
        [0.72, 0.002, 0.035], [0, 0.7 + i * 0.1, 0]);
    }
    m.add("ring", CRANBERRY, [0, 0.04, -6], [0.85, 0.85, 0.06], [Math.PI / 2, 0, 0]);
    m.add("box", CRANBERRY, [0, 0.04, -6], [0.05, 0.01, 6]);
    for (const [x, z, width, depth] of [[0, -9, 9, 0.1], [-4.5, -6, 0.1, 6], [4.5, -6, 0.1, 6],
      [-2.85, -3, 3.3, 0.1], [2.85, -3, 3.3, 0.1]]) {
      m.add("box", CHESTNUT, [x, 0.24, z], [width, 0.48, depth]);
      m.add("box", CRANBERRY, [x, 0.5, z], [width + 0.03, 0.06, depth + 0.03]);
      m.add("drift", SNOW, [x, 0.54, z], [width / 2 + 0.03, 0.04, depth / 2 + 0.03]);
    }
    for (const x of [-5, -2, 1, 4]) pine(m, x, -11, 1.8 + 0.4 * Math.cos(x));
  });
}

function chalet(m: Model) {
  m.add("box", PLASTER, [0, 1.95, -2], [10, 3.9, 4]);
  m.add("box", WALNUT, [0, 0.48, 0.04], [10, 0.96, 0.12]);
  m.add("box", WALNUT, [0, 1.48, 0.08], [1.94, 2.96, 0.18]);
  m.add("box", PINE, [0, 1.34, 0.18], [1.66, 2.68, 0.12]);
  m.add("glow", LANTERN, [0, 1.96, 0.26], [1.21, 0.89, 0.04]);
  m.add("box", BRASS, [0.61, 1.1, 0.28], [0.14, 0.14, 0.09]);
  for (const side of [-1, 1]) {
    const x = side * 2.97;
    m.add("box", WALNUT, [side * 4.83, 1.95, 0.06], [0.26, 3.9, 0.24]);
    m.add("box", WALNUT, [x, 2, 0.06], [2.68, 2, 0.18]);
    m.add("glow", LANTERN, [x, 2, 0.16], [2.43, 1.76, 0.06]);
    for (const dx of [-0.42, 0.42]) m.add("box", WALNUT, [x + dx, 2, 0.22], [0.08, 1.8, 0.08]);
    m.add("box", WALNUT, [x, 2.35, 0.22], [2.46, 0.08, 0.08]);
    m.add("box", SNOW, [x, 1.03, 0.25], [2.81, 0.12, 0.47]);
    const slope = side * 0.43;
    m.add("box", CHESTNUT, [0, 4.19, -2 + side * 1.32], [10.8, 0.3, 3], [slope, 0, 0]);
    m.add("box", SNOW, [0, 4.42, -2 + side * 1.32], [10.9, 0.24, 3.05], [slope, 0, 0]);
  }
  m.add("box", CHESTNUT, [-3.3, 4.93, -1.7], [0.68, 2.15, 0.64]);
  m.add("box", SNOW, [-3.3, 6.05, -1.7], [0.82, 0.15, 0.8]);
}

// The two gates look down opposite ends of the same snowy lane.
export function winterLane(m: Model, gateZ: number, destination: "tavern" | "square") {
  const offset = destination === "tavern" ? HALF_WIDTH - 8.6 : 0;
  for (const side of [-1, 1]) {
    for (const [x, z, size] of [[8, 11, 1.55], [12, 13, 2], [16, 6, 1.8], [17, -3, 2.1]]) {
      pine(m, side * (x + offset), z + side * 0.6, size, 3);
    }
    for (const z of [-13, 0, 14]) {
      m.add("drift", SNOW_SHADE, [side * (24 + offset), 0, z], [9, 5 + side * Math.sin(z), 12]);
    }
    m.add("drift", SNOW_SHADE, [side * 10, 0, 28], [16, 6 + side, 9]);
    m.add("drift", SNOW, [side * 7, 0, gateZ + 2.6], [4.8, 0.74, 1.86]);
  }
  const end = destination === "tavern" ? 14 : 21;
  for (let z = gateZ + 0.5; z < end; z += 0.64) {
    m.add("box", STONE, [Math.sin(z) * 0.12, 0.005, z], [1.7, 0.02, 0.54], [0, Math.cos(z) * 0.06, 0]);
  }
  if (destination === "tavern") {
    m.group([0, 0, end], Math.PI, () => chalet(m));
  } else {
    for (const side of [-1, 1]) {
      m.group([side * 5.1, 0, end], Math.PI + side * 0.24, () => chalet(m), 0.93);
      pine(m, side * 3.6, 15 + side, 1.84);
    }
    pine(m, 0, 22, 2.35);
  }
}

export function tavernLane(m: Model) {
  winterLane(m, DOOR[2], "tavern");
}

function edgePines(m: Model) {
  for (const side of [-1, 1]) {
    m.add("drift", SNOW_SHADE, [side * 21, 0, -26], [13, 5, 9]);
    for (const [z, scale] of [[-6, 1.3], [-3.5, 1.6], [-0.6, 1.1], [2.4, 1.45], [5.3, 1]]) {
      pine(m, side * (HALF_WIDTH + scale + 0.4), z + side * 0.3, scale);
    }
    pine(m, side * (HALF_WIDTH + 3.7), 0.7, 1.9);
  }
  pine(m, -12.4, -9.2, 1.75);
  pine(m, -15.2, -9.6, 2.2);
}

/** Static scenery. Lit by the outdoor day and night tint. */
export function townSquare(m: Model) {
  ground(m);
  crossStreet(m);
  communityPlots(m);
  rinkApproach(m);
  pond(m);
  shopfronts(m);
  tavernBack(m);
  tree(m);
  streetlampPosts(m);
  bench(m, SOUTH_BENCH.x, SOUTH_BENCH.z, Math.PI, SOUTH_BENCH.length);
  bench(m, WEST_BENCH.x, WEST_BENCH.z, Math.PI / 2, WEST_BENCH.length);
  edgePines(m);
}

const ORNAMENTS = ["#ff8a7a", "#ffd27a", "#9fe0ff", "#ffb6e1", "#c8ff9a"];

/** Bulbs that follow the square's light switch through OverheadPower. */
export function townSquareLights(m: Model) {
  for (const [x, z] of LAMPS) {
    m.lamp([x, 3.05, z], 0.11, 1.4);
    m.add("haze", "#ffb354", [x, 0.03, z], [3.4, 3.4, 1], [-Math.PI / 2, 0, 0]);
  }
  // Tree lights spiral around the boughs.
  m.group([TREE.x, 0, TREE.z], 0.3, () => {
    for (let i = 0; i < 38; i++) {
      const t = i / 38;
      const y = 1.05 + t * 2.9;
      const r = 1.08 - t * 0.9;
      const a = i * 2.35;
      m.add("bulb", ORNAMENTS[i % ORNAMENTS.length], [Math.cos(a) * r, y, Math.sin(a) * r], [0.055, 0.055, 0.055]);
    }
    m.add("haze", "#ffcf6a", [0, 2.4, 0], [4.2, 4.6, 1], [-0.3, 0, 0]);
  });
}

/** Always-on accents that keep paths readable with the lamps switched off. */
export function townSquareAccents(m: Model) {
  for (const [x, z] of GATE_LANTERNS) {
    m.add("glow", LANTERN, [x, 1.42, z], [0.14, 0.18, 0.14]);
    m.add("haze", "#ffb354", [x, 1.42, z - 0.05], [0.8, 0.8, 1]);
  }
  m.group([TREE.x, 0, TREE.z], 0.3, () => {
    m.add("glow", "#ffe08a", [0, 4.42, 0], [0.2, 0.2, 0.06], [0, 0, Math.PI / 4]);
    m.add("glow", "#ffe08a", [0, 4.42, 0], [0.2, 0.2, 0.06]);
    m.add("haze", "#ffd36b", [0, 4.42, 0.05], [0.9, 0.9, 1]);
  });
}

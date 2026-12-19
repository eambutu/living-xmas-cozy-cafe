import type { Vec3 } from "@sdk";
import type { Model } from "./model";
import { brass, cream, honey, pine, plant, red, walnut } from "./props";

// A low lending library and a standing paper lamp by the reading nook.
export function library(m: Model) {
  m.shadow(0, 0, 2.7, 1.7);
  m.add("box", "#402329", [0, 0.88, -0.25], [1.72, 1.76, 0.13]);
  for (const x of [-0.84, 0.84]) m.add("box", walnut, [x, 0.88, 0], [0.09, 1.76, 0.67]);
  for (let row = 0; row < 4; row++) {
    const y = 0.1 + row * 0.55;
    m.add("box", "#a55732", [0, y, 0], [1.84, 0.095, 0.72]);
    if (row === 3) break;
    for (let i = 0; i < 10; i++) {
      const color = [red, honey, "#36515e", cream, pine, "#bc7151"][(i + row * 3) % 6];
      const x = (i - 4.5) * 0.15;
      const height = 0.32 + (i * 7 + row) % 5 * 0.032;
      m.add("box", color, [x, y + 0.05 + height / 2, 0.08], [0.14, height, 0.4]);
      m.add("box", brass, [x, y + 0.13, 0.285], [0.133, 0.024, 0.012]);
    }
  }
  plant(m, -0.43, 1.8, 0, 0.52, pine);
  m.group([0.39, 1.8, 0], 0, () => {
    m.add("glow", "#ffdb90", [0, 0.68, 0], [0.57, 1.17, 0.51]);
    for (const x of [-0.3, 0.3]) {
      for (const z of [-0.27, 0.27]) m.add("box", walnut, [x, 0.68, z], [0.046, 1.36, 0.046]);
    }
    for (const y of [0.093, 1.3]) m.add("box", walnut, [0, y, 0], [0.7, 0.07, 0.64]);
    for (let i = 1; i <= 5; i++) m.add("box", honey, [0, 0.1 + i * 0.2, 0], [0.6, 0.018, 0.54]);
    m.add("haze", "#ff9032", [0, 0.76, 0.37], [1.78, 2.51, 1], [-0.395, 0, 0]);
  });
}

export function ficus(m: Model) {
  m.shadow(0, 0, 2.7, 2.3);
  m.add("pot", cream, [0, 0.39, 0], [0.58, 0.78, 0.58]);
  m.add("drum", "#bf7e51", [0, 0.75, 0], [0.61, 0.126, 0.61]);
  m.add("drum", walnut, [0, 0.82, 0], [0.54, 0.025, 0.54]);
  m.rod(walnut, [0, 0.8, 0], [-0.12, 2, 0], 0.082);
  m.rod(walnut, [-0.12, 2, 0], [0.09, 3.15, 0], 0.063);
  const leaves = ["#548430", "#2c6742", "#83a636", "#346936", "#749f43"];
  for (let i = 0; i < 12; i++) {
    m.group([0, 1.13 + i * 0.172, 0], i * 2.4, () => {
      const width = 0.71 - i * 0.043;
      m.rod(walnut, [-0.04, 0, 0], [width, 0.56, 0], 0.035);
      for (let j = 0; j < 6; j++) {
        m.group([width, 0.45 + j * 0.041, 0], j * 2.4, () => {
          const tilt = j * 0.24 - 0.4;
          m.add("ball", leaves[(i + j) % 5], [0.24, tilt * 0.25, 0], [0.38, 0.072, 0.206], [0.45, 0, tilt]);
          m.rod("#b2c75c", [0, 0.065, 0], [0.5, 0.065 + tilt * 0.5, 0], 0.011);
        });
      }
    });
  }
}

export function bonsai(m: Model) {
  m.add("pot", "#426b68", [0, 0.09, 0], [0.49, 0.18, 0.31]);
  m.add("ball", "#7ba342", [0, 0.18, 0], [0.44, 0.084, 0.28]);
  m.rod(walnut, [-0.12, 0.19, 0], [0.14, 0.47, 0], 0.084);
  m.rod(walnut, [0.14, 0.47, 0], [-0.09, 0.89, 0], 0.058);
  for (const [x, y] of [[-0.32, 0.54], [0.38, 0.69], [-0.125, 0.95]]) {
    m.rod(walnut, [0.09, 0.45, 0], [x, y, 0], 0.033);
    for (let i = 0; i < 7; i++) {
      m.add("ball", ["#47824b", "#659b38", "#367044"][i % 3],
        [x + 0.21 * Math.cos(i), y + 0.022 * i, Math.sin(i) * 0.12], [0.19, 0.104, 0.161]);
    }
  }
}

export function sprig(m: Model, [x, y, z]: Vec3, angle: number) {
  for (const sign of [-1, 1]) {
    const a = angle + sign * 0.56;
    m.add("ball", sign > 0 ? "#24543a" : "#477548",
      [x + 0.082 * Math.cos(a), y + 0.082 * Math.sin(a), z], [0.226, 0.089, 0.119], [0, 0, a]);
  }
}

export function wreath(m: Model) {
  for (let i = 0; i < 30; i++) {
    const a = i * Math.PI / 15;
    const x = Math.sin(a) * 0.5;
    const y = Math.cos(a) * 0.5;
    sprig(m, [x, y, 0], -a);
    if (i % 3 === 1) m.lamp([x, y, 0.13], 0.04, 0.44);
    if (i % 3 === 0) m.add("ball", red, [x, y, 0.11], [0.084, 0.084, 0.084]);
  }
  for (const sign of [-1, 1]) {
    m.add("ball", "#c42332", [sign * 0.139, -0.47, 0.18], [0.179, 0.124, 0.072], [0, 0, sign * 0.33]);
    m.add("box", red, [sign * 0.11, -0.635, 0.155], [0.115, 0.354, 0.055], [0, 0, sign * 0.5]);
  }
  m.add("ball", brass, [0, -0.5, 0.24], [0.095, 0.092, 0.08]);
}

export function candle(m: Model, x: number, y: number, z: number, h: number) {
  m.add("drum", brass, [x, y + 0.02, z], [0.14, 0.04, 0.14]);
  m.add("drum", cream, [x, y + h / 2, z], [0.09, h, 0.09]);
  m.add("bulb", "#fffabf", [x, y + h + 0.08, z], [0.042, 0.094, 0.042]);
  m.add("haze", "#ff9934", [x, y + h + 0.1, z + 0.05], [0.94, 1.1, 1], [-0.395, 0, 0]);
}

export function fireplace(m: Model) {
  m.shadow(0, 0, 4.2, 2.4);
  m.add("box", "#662b25", [0, 1.22, -0.25], [2.53, 2.44, 0.86]);
  m.add("box", "#2f1621", [0, 1.17, 0.217], [1.73, 2, 0.15]);
  m.add("box", "#b96448", [0, 0.13, 0.37], [2.83, 0.26, 1.62]);
  m.add("box", "#853f32", [0, 3.9, -0.29], [1.79, 3.5, 0.81]);
  for (let row = 0; row < 20; row++) {
    const y = 0.38 + row * 0.256;
    const colors = ["#b65037", "#994132", "#aa4737", "#ca6546"];
    if (row < 7) {
      for (const sign of [-1, 1])
        m.add("box", colors[row % 4], [sign * 1.066, y, 0.36], [0.446, 0.237, 0.55]);
    } else {
      const w = row === 7 ? 2.58 : 1.82;
      const count = row % 2 ? 4 : 3;
      for (let j = 0; j < count; j++)
        m.add("box", colors[(row + j) % 4], [w * ((j + 0.5) / count - 0.5), y, row === 7 ? 0.36 : 0.03],
          [w / count - 0.018, 0.237, 0.55]);
    }
  }
  m.add("box", walnut, [0, 2.37, 0.12], [2.84, 0.18, 1.32]);
  m.add("box", honey, [0, 2.453, 0.12], [2.9, 0.061, 1.34]);
  m.group([0, 3.39, 0.44], 0, () => wreath(m));
  for (const sign of [-1, 1]) {
    candle(m, sign * 1.13, 2.49, 0.41, 0.45);
    candle(m, sign * 0.855, 2.49, 0.53, 0.29);
    m.rod(walnut, [sign * 0.68, 0.31, 0.82], [-sign * 0.51, 0.51, 0.47], 0.126);
  }
  // Coals keep radiating beneath the grate after the last flame recedes.
  for (let i = 0; i < 26; i++) {
    const color = ["#e83e15", "#ff9c24", "#ff5516", "#ad2413"][i % 4];
    m.add("bulb", color, [(i % 13 - 6) * 0.105, 0.34 + 0.038 * Math.sin(i * 4), i < 13 ? 0.99 : 0.77],
      [0.087, 0.063, 0.11]);
  }
  // Brass-bound rack on the right-hand hearthstone, cut ends facing out.
  for (const x of [0.77, 1.41]) {
    m.add("box", "#432527", [x, 0.47, 0.94], [0.06, 0.42, 0.49]);
    m.add("box", "#e4a353", [x, 0.68, 0.94], [0.075, 0.065, 0.51]);
  }
  for (let row = 0; row < 3; row++) {
    for (let i = 0; i < 3 - row; i++) {
      const x = 1.09 + (i - 1 + row / 2) * 0.201;
      const y = 0.37 + row * 0.178;
      const z = 1.22 + 0.038 * Math.sin(i + 4 * row);
      m.rod(walnut, [x, y, 0.66], [x, y, z], 0.101);
      m.rod("#ffcd83", [x, y, z], [x, y, z + 0.01], 0.084);
      m.rod(honey, [x, y, z + 0.01], [x, y, z + 0.02], 0.044);
    }
  }
}

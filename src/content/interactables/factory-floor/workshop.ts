import type { Model } from "@sdk";
import { spacing, span, stationX, stops, type Stop } from "./mail";

const brass = "#e9ab52";
const oak = "#b76c39";
const walnut = "#62362a";
const pine = "#21605a";
const red = "#c14135";
const cream = "#ffdf9f";
const steel = "#34465a";

// The runner, string lights and planked back wall are scenery, not hit targets.
export function workshop(m: Model) {
  const center = stationX(3);
  m.add("box", walnut, [center, 3.2, -2.64], [span, 6.4, 0.3]);
  for (let i = 0; i < 42; i++) {
    m.add("box", i % 3 ? "#53312b" : "#603831", [stationX(0) - 0.9 + i * 0.36, 3, -2.45], [0.348, 6, 0.12]);
  }
  for (const y of [0.2, 3.98, 5.74]) {
    m.add("box", oak, [center, y, -2.36], [span, 0.18, 0.25]);
    m.add("glow", brass, [center, y - 0.08, -2.22], [span, 0.028, 0.04]);
  }
  stops.forEach((_, i) => {
    const x = stationX(i);
    m.add("box", walnut, [x - spacing / 2, 3, -2.27], [0.16, 6, 0.32]);
    const height = (t: number) => 4.93 - 0.45 * Math.sin(t * Math.PI);
    for (let j = 0; j < 6; j++) {
      const left = x - spacing / 2 + j * spacing / 6;
      m.rod(pine, [left, height(j / 6), -1.96], [left + spacing / 6, height((j + 1) / 6), -1.96], 0.065);
      m.lamp([left, height(j / 6) - 0.1, -1.94], 0.076, 0.64);
    }
  });
  m.add("box", "#782c38", [center, 0.012, 3.4], [span, 0.022, 3.1]);
  for (const side of [-1, 1]) {
    for (const edge of [1.26, 1.4]) {
      m.add("box", brass, [center, 0.028, 3.4 + edge * side], [span, 0.01, 0.044]);
    }
    for (let i = 0; i < 5; i++) {
      const x = -0.8 + i * 0.85;
      m.add("glow", brass, [x, 0.025, 3.4 + side * 0.2], [0.13, 0.012, 0.58], [0, -side * 0.78, 0]);
    }
  }
  for (let i = 0; i < 14; i++) {
    const x = stationX(0) - 0.54 + i * spacing / 2;
    m.add("box", "#c17a48", [x, 0.03, 3.4], [0.46, 0.01, 0.46], [0, Math.PI / 4, 0]);
    m.add("box", "#872e38", [x, 0.04, 3.4], [0.25, 0.01, 0.25], [0, Math.PI / 4, 0]);
  }
}

export function signpost(m: Model) {
  m.shadow(0, 0, 2, 1);
  m.add("drum", walnut, [0, 0.09, 0], [0.46, 0.18, 0.46]);
  m.add("drum", brass, [0, 0.2, 0], [0.35, 0.12, 0.35]);
  m.add("drum", oak, [0, 1.15, 0], [0.13, 2, 0.13]);
  m.add("cushion", brass, [0, 1.76, 0], [2.46, 0.85, 0.3]);
  m.lamp([0, 2.32, 0], 0.16);
}

export function bench(m: Model, id: Stop) {
  m.shadow(0, 0.36, 4, 4.3);
  m.add("box", pine, [0, 0.56, 0], [spacing, 1.1, 2.5]);
  m.add("box", walnut, [0, 1.13, -0.52], [spacing, 0.28, 1.64]);
  m.add("box", oak, [0, 1.3, -0.52], [spacing, 0.1, 1.64]);
  // Rollers, rivets and a brass guide rail along the delivery belt.
  m.add("box", steel, [0, 0.96, 0.96], [spacing, 0.18, 1.08]);
  for (let i = 0; i < 9; i++) {
    m.rod("#85929c", [-0.96 + i * 0.24, 1.05, 0.43], [-0.96 + i * 0.24, 1.05, 1.45], 0.094);
  }
  m.add("box", walnut, [0, 0.85, 1.45], [spacing, 0.36, 0.13]);
  m.add("box", brass, [0, 1, 1.52], [spacing, 0.058, 0.065]);
  m.add("glow", "#ffc874", [0, 0.7, 1.52], [spacing, 0.032, 0.04]);
  for (const s of [-1, 1]) {
    m.add("ball", brass, [s * 0.94, 0.85, 1.52], [0.058, 0.058, 0.04]);
    m.add("drum", brass, [s * 0.87, 2.24, -1.04], [0.048, 1.96, 0.048]);
    m.lamp([s * 0.87, 3.56, -1.04], 0.074, 0.57);
  }
  m.add("cushion", brass, [0, 3.16, -1.04], [2.06, 0.68, 0.2]);
  m.group([0, 1.35, -0.4], 0, () => machines[id](m));
}

function gift(m: Model, x: number, y: number, color: string, size: number) {
  m.group([x, y, 0], -0.15, () => {
    m.add("cushion", color, [0, 0.42, 0], [1, 0.84, 0.86]);
    m.add("box", cream, [0, 0.43, 0], [0.16, 0.88, 0.88]);
    m.add("box", cream, [0, 0.43, 0], [1.02, 0.15, 0.88]);
    for (const s of [-1, 1]) {
      m.add("ring", brass, [s * 0.15, 0.95, 0], [0.17, 0.1, 0.24], [0, 0, s * 0.54]);
    }
  }, size);
}

const machines: Record<Stop, (m: Model) => void> = {
  intake(m) {
    m.add("cushion", red, [0, 0.58, 0], [1.25, 1.18, 0.94]);
    m.add("cushion", red, [0, 1.1, 0], [1.43, 0.28, 1.01]);
    m.add("box", brass, [0, 0.84, 0.48], [1, 0.23, 0.07]);
    m.add("box", walnut, [0, 0.84, 0.53], [0.86, 0.1, 0.05]);
    m.add("box", cream, [0, 0.42, 0.48], [0.68, 0.4, 0.04]);
    for (const s of [-1, 1]) m.rod(oak, [s * 0.34, 0.61, 0.51], [0, 0.38, 0.51], 0.02);
    m.add("ball", red, [0, 0.37, 0.53], [0.072, 0.072, 0.03]);
  },
  triage(m) {
    m.add("drum", pine, [0, 0.1, 0], [0.41, 0.2, 0.41]);
    m.rod(brass, [0, 0.18, 0], [0, 1.34, 0], 0.077);
    m.rod(brass, [-0.62, 1.12, 0], [0.62, 1.3, 0], 0.05);
    m.add("ball", red, [0, 1.31, 0], [0.13, 0.13, 0.13]);
    for (const s of [-1, 1]) {
      const x = s * 0.6, y = 0.46 + s * 0.09;
      m.add("pot", brass, [x, y, 0], [0.34, 0.14, 0.34]);
      for (const edge of [-1, 1]) m.rod(cream, [x, y + 0.75, 0], [x + edge * 0.3, y, 0], 0.014);
    }
  },
  ready(m) {
    m.add("box", walnut, [0, 0.62, -0.25], [1.54, 1.24, 0.18]);
    for (const x of [-0.74, 0, 0.74]) m.add("box", oak, [x, 0.62, 0], [0.08, 1.24, 0.74]);
    for (const y of [0, 0.41, 0.82, 1.23]) m.add("box", oak, [0, y, 0], [1.6, 0.078, 0.8]);
    for (let i = 0; i < 5; i++) {
      const x = i % 2 ? 0.37 : -0.37, y = Math.floor(i / 2) * 0.41 + 0.16;
      m.add("box", i % 2 ? "#f6c577" : cream, [x, y, 0.17], [0.55, 0.21, 0.53]);
      m.add("box", red, [x, y, 0.17], [0.06, 0.22, 0.54]);
    }
  },
  building(m) {
    m.add("cushion", steel, [0, 0.11, 0], [1.56, 0.22, 0.93]);
    for (const s of [-1, 1]) m.rod(brass, [s * 0.59, 0.2, 0], [s * 0.59, 1.16, 0], 0.087);
    m.add("cushion", red, [0, 1.12, 0], [1.55, 0.28, 0.76]);
    m.add("box", cream, [0, 0.25, 0], [0.79, 0.08, 0.71]);
    m.add("ring", brass, [0, 1.12, 0.4], [0.23, 0.23, 0.3]);
  },
  review(m) {
    m.add("box", oak, [0, 0.09, 0], [1.42, 0.18, 0.8]);
    m.add("box", cream, [0, 0.2, 0], [0.95, 0.06, 0.62]);
    m.rod(pine, [-0.64, 0.17, 0], [-0.14, 0.69, 0], 0.099);
    m.add("ring", brass, [0.16, 0.96, 0], [0.42, 0.42, 0.6]);
    m.add("ball", "#67b6c5", [0.16, 0.96, 0], [0.39, 0.39, 0.08]);
    m.rod(cream, [-0.08, 1.01, 0.08], [0.16, 1.25, 0.08], 0.038);
  },
  merged(m) {
    for (const side of [-1, 1]) {
      m.rod(brass, [-0.68, 0.09, side * 0.32], [0.79, 0.09, side * 0.32], 0.049);
      m.add("ring", brass, [0.8, 0.22, side * 0.32], [0.13, 0.13, 0.28]);
    }
    m.add("cushion", red, [0, 0.38, 0], [1.54, 0.45, 0.92]);
    m.add("cushion", red, [-0.65, 0.75, 0], [0.28, 0.78, 0.92]);
    gift(m, -0.17, 0.58, pine, 0.66);
    gift(m, 0.43, 0.58, "#457aa7", 0.46);
  },
  declined(m) {
    m.add("pot", oak, [0, 0.37, 0], [0.68, 0.74, 0.68]);
    for (const y of [0.15, 0.42, 0.71]) m.add("drum", walnut, [0, y, 0], [0.55 + y * 0.24, 0.069, 0.55 + y * 0.24]);
    for (const s of [-1, 0, 1]) {
      m.add("box", s ? cream : "#e5ac62", [s * 0.28, 0.84, s * 0.12], [0.56, 0.66, 0.08], [0, 0, -s * 0.4]);
    }
    m.rod(cream, [0.3, 0.46, 0.68], [-0.29, 0.46, 0.68], 0.035);
    for (const s of [-1, 1]) m.rod(cream, [-0.29, 0.46, 0.68], [-0.08, 0.46 + s * 0.18, 0.68], 0.035);
  },
};

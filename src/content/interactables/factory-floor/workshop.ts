import type { Model } from "@sdk";
import { spacing, span, stationX, stops, type Stop, type Ticket } from "./mail";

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
  for (const x of [-0.16, 0, 0.16]) {
    for (const s of [-1, 1]) {
      m.add("glow", brass, [x, 0.85 + s * 0.038, 1.52], [0.12, 0.032, 0.02], [0, 0, -s * 0.76]);
    }
  }
  for (const s of [-1, 1]) {
    m.add("ball", brass, [s * 0.94, 0.85, 1.52], [0.058, 0.058, 0.04]);
    m.lamp([s * 0.94, 3.98, -0.56], 0.074, 0.57);
  }
  // A roll-up door framed by lamp posts and striped bumpers.
  for (let row = 0; row < 10; row++) {
    m.add("box", row % 2 ? "#264145" : "#2c4b4d", [0, 1.44 + row * 0.19, -1.03], [1.82, 0.18, 0.12]);
  }
  for (const side of [-1, 1]) {
    const x = side * 0.94;
    m.add("box", pine, [x, 2.18, -0.7], [0.21, 2.26, 0.68]);
    m.add("box", steel, [x, 1.83, -0.33], [0.18, 0.98, 0.1]);
    for (let i = 0; i < 5; i++) {
      m.add("box", brass, [x, 1.43 + i * 0.19, -0.27], [0.19, 0.085, 0.05], [0, 0, side * 0.42]);
    }
    m.add("box", walnut, [x, 0.37, 1.34], [0.16, 0.72, 0.22]);
    m.add("box", brass, [x, 0.1, 1.36], [0.19, 0.1, 0.22]);
  }
  m.add("box", "#202833", [0, 0.38, 1.27], [1.74, 0.61, 0.05]);
  for (const y of [0.18, 0.32, 0.46, 0.6]) {
    m.add("box", steel, [0, y, 1.3], [1.74, 0.12, 0.02]);
  }
  m.add("box", oak, [0, 0.07, 1.36], [1.74, 0.08, 0.24]);
  m.add("cushion", brass, [0, 3.56, -0.56], [2.06, 0.68, 0.55]);
  m.group([-0.18, 1.35, -0.08], 0, () => {
    m.add("drum", steel, [0, 0.09, 0], [0.43, 0.18, 0.43]);
    m.add("cushion", enamel[id], [0, 0.4, 0], [0.83, 0.56, 0.62]);
    m.add("drum", brass, [0, 0.72, 0], [0.26, 0.18, 0.26]);
    m.add("box", cream, [0, 0.47, 0.32], [0.42, 0.19, 0.04]);
    for (const side of [-1, 1]) {
      m.add("ball", brass, [side * 0.45, 0.56, 0], [0.16, 0.16, 0.16]);
    }
    m.rod(steel, [-0.45, 0.56, 0], [-0.6, 0.42, 0.39], 0.1);
    m.add("cushion", cream, [-0.6, 0.42, 0.43], [0.27, 0.29, 0.24]);
  });
}

export function boxColor(ticket: Ticket) {
  return ticket.kind === "PR" ? "#39968a" : "#cd5039";
}

// Fit the whole waiting list under the conveyor in one instanced batch.
export function rack(m: Model, waiting: Ticket[]) {
  const columns = Math.max(4, Math.ceil(Math.sqrt(waiting.length * 2)));
  const rows = Math.ceil(waiting.length / columns);
  const width = Math.min(1.68 / columns, 0.82 / rows);
  waiting.forEach((ticket, i) => {
    const x = (i % columns - (columns - 1) / 2) * width;
    const y = 0.11 + (Math.floor(i / columns) + 0.5) * width * 0.63;
    m.group([x, y, 1.4], 0, () => {
      m.add("box", boxColor(ticket), [0, 0, 0], [0.92, 0.57, 0.51]);
      m.add("box", brass, [0, 0, 0], [0.14, 0.59, 0.52]);
      m.add("box", cream, [-0.24, 0.04, 0.26], [0.26, 0.21, 0.02]);
    }, width);
  });
}

const enamel: Record<Stop, string> = {
  intake: red, triage: "#71999f", ready: "#4da684", building: "#f29732",
  review: "#5288be", merged: "#c44954", declined: "#a47ba9",
};

export function robotHead(m: Model, id: Stop) {
  m.add("cushion", enamel[id], [0, 0, 0], [1.04, 0.73, 0.76]);
  m.add("cushion", cream, [0, -0.02, 0.31], [0.96, 0.56, 0.22]);
  m.add("cushion", "#182938", [0, -0.02, 0.37], [0.88, 0.49, 0.17]);
  for (const s of [-1, 1]) {
    m.rod(brass, [s * 0.5, 0, 0], [s * 0.6, 0, 0], 0.17);
    m.add("glow", "#8ffff2", [s * 0.2, 0.025, 0.46], [0.083, 0.17, 0.012]);
    m.add("glow", "#ff9375", [s * 0.31, -0.084, 0.46], [0.092, 0.043, 0.012]);
    m.add("glow", cream, [s * 0.04, -0.09, 0.46], [0.094, 0.029, 0.012], [0, 0, s * 0.38]);
  }
  m.rod(brass, [0, 0.32, 0], [0, 0.54, 0], 0.032);
  m.add("bulb", "#ffc863", [0, 0.55, 0], [0.083, 0.083, 0.083]);
}

// Shoulder pivot at the brass joint. The tool's local origin touches the lid
// when the arm swings down.
export function robotArm(m: Model, id: Stop) {
  m.rod(steel, [0, 0, 0], [0.44, 0.23, 0.22], 0.1);
  m.add("ball", enamel[id], [0.44, 0.23, 0.22], [0.16, 0.16, 0.16]);
  m.rod(brass, [0.44, 0.23, 0.22], [0.45, 0.36, 0.87], 0.078);
  m.add("cushion", cream, [0.45, 0.36, 0.87], [0.24, 0.24, 0.23]);
  m.rod(steel, [0.45, 0.36, 0.87], [0.2, 0.36, 0.87], 0.047);
  m.group([0.2, 0.21, 0.87], 0, () => tools[id](m));
}

const tools: Record<Stop, (m: Model) => void> = {
  intake(m) {
    m.add("box", cream, [0, 0.19, 0], [0.54, 0.38, 0.06]);
    for (const s of [-1, 1]) m.rod(oak, [s * 0.26, 0.37, 0.04], [0, 0.16, 0.04], 0.018);
    m.add("ball", red, [0, 0.16, 0.06], [0.06, 0.06, 0.03]);
  },
  triage(m) {
    m.rod(brass, [0, 0.08, 0], [0, 0.49, 0], 0.044);
    m.rod(brass, [-0.27, 0.41, 0], [0.27, 0.41, 0], 0.028);
    for (const s of [-1, 1]) {
      m.rod(cream, [s * 0.25, 0.41, 0], [s * 0.25, 0.07, 0], 0.018);
      m.add("pot", brass, [s * 0.25, 0.06, 0], [0.15, 0.12, 0.15]);
    }
  },
  ready(m) {
    m.add("cushion", pine, [0, 0.23, 0], [0.49, 0.46, 0.15]);
    m.add("glow", cream, [-0.092, 0.18, 0.08], [0.16, 0.062, 0.02], [0, 0, -0.8]);
    m.add("glow", cream, [0.056, 0.23, 0.08], [0.32, 0.062, 0.02], [0, 0, 0.87]);
  },
  building(m) {
    m.add("cushion", steel, [0, 0.105, 0], [0.55, 0.21, 0.35]);
    m.add("drum", red, [0, 0.32, 0], [0.097, 0.28, 0.097]);
    m.add("ball", brass, [0, 0.46, 0], [0.16, 0.12, 0.16]);
  },
  review(m) {
    m.rod(brass, [0.26, 0.01, 0], [0, 0.29, 0], 0.05);
    m.add("ring", brass, [0, 0.31, 0], [0.26, 0.26, 0.36]);
    m.add("ball", "#65bcd3", [0, 0.31, 0], [0.24, 0.24, 0.06]);
    m.rod(cream, [-0.13, 0.34, 0.06], [0, 0.47, 0.06], 0.028);
  },
  merged(m) {
    for (const s of [-1, 1]) {
      m.add("ring", brass, [s * 0.15, 0.27, 0], [0.17, 0.11, 0.41], [0, 0, s * 0.58]);
      m.add("box", red, [s * 0.07, 0.1, 0], [0.12, 0.24, 0.05], [0, 0, s * 0.6]);
    }
    m.add("ball", brass, [0, 0.2, 0], [0.1, 0.1, 0.1]);
  },
  declined(m) {
    m.add("cushion", red, [0, 0.2, 0], [0.56, 0.4, 0.14]);
    m.add("glow", cream, [0, 0.2, 0.08], [0.39, 0.06, 0.02]);
    for (const s of [-1, 1]) m.add("glow", cream, [-0.12, 0.2 + s * 0.056, 0.08], [0.19, 0.056, 0.02], [0, 0, s * 0.7]);
  },
};

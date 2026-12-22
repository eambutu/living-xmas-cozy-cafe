import type { Model } from "@sdk";
import { bays, padSize, type Stop, type Ticket } from "./mail";

const brass = "#e9ab52";
const oak = "#b76c39";
const walnut = "#62362a";
const pine = "#21605a";
const red = "#c14135";
const cream = "#ffdf9f";
const steel = "#34465a";

// Keep the aisle markings, wall and string lights in the room's shared batches.
export function workshop(m: Model) {
  const span = 15.12;
  m.add("box", walnut, [0, 3.2, -1.93], [span, 6.4, 0.3]);
  for (let i = 0; i < 42; i++) {
    m.add("box", i % 3 ? "#53312b" : "#603831", [-7.38 + i * 0.36, 3, -1.75], [0.348, 6, 0.12]);
  }
  for (const y of [0.2, 3.98, 5.74]) {
    m.add("box", oak, [0, y, -1.66], [span, 0.18, 0.25]);
    m.add("glow", brass, [0, y - 0.08, -1.52], [span, 0.028, 0.04]);
  }
  for (let i = 0; i < 5; i++) {
    const x = (i - 2.5) * span / 5;
    m.add("box", walnut, [x, 3, -1.56], [0.16, 6, 0.32]);
    const height = (j: number) => 4.98 - 0.53 * Math.sin(j * Math.PI / 8);
    for (let j = 0; j < 8; j++) {
      const left = x + j * span / 40;
      m.rod(pine, [left, height(j), -1.45], [left + span / 40, height(j + 1), -1.45], 0.067);
      m.lamp([left, height(j) - 0.1, -1.4], 0.076, 0.64);
    }
  }
  for (const { x, z, yaw, scale } of Object.values(bays)) {
    m.group([x, 0, z], yaw, () => {
      m.add("box", "#111729", [0, 0.012, 1.52], [2.72, 0.018, 0.32]);
      for (let j = -5; j <= 5; j++) {
        m.add("box", brass, [j * 0.24, 0.025, 1.52], [0.11, 0.01, 0.31], [0, 0.5, 0]);
      }
      for (const s of [-1, 1]) {
        m.add("box", brass, [s * 1.36, 0.014, 0.31], [0.055, 0.018, 2.72]);
        m.add("box", brass, [s * 1.12, 0.014, -1.06], [0.53, 0.018, 0.055]);
      }
    }, scale);
  }
  // Brass survey rose and illuminated aisle edges between the two wings.
  for (const side of [-1, 1]) {
    m.add("box", steel, [side * 2.92, 0.012, 6.28], [0.16, 0.018, 5.4]);
    m.add("glow", brass, [side * 2.92, 0.024, 6.28], [0.035, 0.01, 5.4]);
    for (let i = 0; i < 10; i++) {
      m.add("box", brass, [side * 2.74, 0.012, 3.78 + i * 0.54], [0.12, 0.012, 0.065]);
    }
  }
  for (let j = 0; j < 24; j++) {
    m.group([0, 0.018, 6.7], j * Math.PI / 12, () => {
      m.add("box", "#bd8047", [0, 0, 1.71], [0.424, 0.01, 0.036]);
      m.add("glow", "#69c7bd", [0, 0, 1.56], [0.038, 0.01, j % 3 ? 0.09 : 0.2]);
      if (j % 4) return;
      m.add("box", brass, [0, 0, 0.69], [0.057, 0.01, 1.1]);
      for (const s of [-1, 1]) {
        m.add("box", brass, [s * 0.17, 0, 0.86], [0.057, 0.01, 0.42], [0, s * 0.91, 0]);
      }
    });
  }
}

export function bench(m: Model, id: Stop) {
  const color = enamel[id];
  m.shadow(0, 0, 4.4, 4.4);
  m.add("cushion", "#152334", [0, 0.085, 0], [padSize, 0.17, padSize]);
  m.add("box", steel, [0, 0.18, 0], [2.46, 0.08, 2.46]);
  m.add("box", "#152334", [0, 0.47, 0.2], [1.88, 0.55, 1.91]);
  m.add("box", color, [0, 0.75, 0.2], [2, 0.18, 1.98]);
  m.add("box", walnut, [0, 0.92, 0.2], [1.94, 0.22, 1.92]);
  m.add("box", brass, [0, 1.03, 0.2], [1.98, 0.06, 1.96]);
  m.add("drum", steel, [0, 1.09, 0.42], [0.77, 0.09, 0.77]);
  m.add("drum", "#132338", [0, 1.14, 0.42], [0.65, 0.04, 0.65]);
  for (const side of [-1, 1]) {
    const x = side * 1.1;
    // Striped corner guards and work lights on each independent gantry.
    m.add("box", color, [x, 1.78, -0.89], [0.22, 3.16, 0.48]);
    m.add("box", steel, [x, 1.9, -0.63], [0.18, 2.43, 0.08]);
    m.add("glow", "#ffcc7d", [x, 2.37, -0.58], [0.039, 1.14, 0.03]);
    m.add("box", steel, [x, 0.58, 1.02], [0.23, 0.72, 0.28]);
    for (let i = 0; i < 4; i++) {
      m.add("box", brass, [x, 0.31 + i * 0.16, 1.17], [0.23, 0.078, 0.03], [0, 0, side * 0.48]);
    }
    m.lamp([x, 1, 1.02], 0.09, 0.46);
    m.add("box", brass, [x, 0.88, 0], [0.12, 0.1, 1.94]);
    m.add("box", steel, [x, 0.47, 0], [0.09, 0.09, 1.88]);
    m.add("box", brass, [x, 3.08, -0.45], [0.13, 0.12, 1.1]);
    m.lamp([x, 3.02, 0.08], 0.08, 0.58);
    if (id === "building" || id === "triage") {
      // Open lattice trusses on the heavy rigs.
      for (let i = 0; i < 6; i++) {
        m.add("box", color, [x, 1.16 + i * 0.31, -0.32], [0.084, 0.67, 0.09],
          [i % 2 ? 1.06 : -1.06, 0, 0]);
      }
      m.add("box", color, [x, 1.95, -0.03], [0.095, 2.22, 0.1]);
    } else if (id === "merged") {
      for (let i = 0; i < 6; i++) {
        m.add("box", cream, [x, 1.22 + i * 0.31, -0.59], [0.236, 0.12, 0.11], [0, 0, side * 0.55]);
      }
    } else if (id === "review" || id === "ready") {
      for (let i = 0; i < 8; i++) {
        m.add("glow", "#90efef", [x, 1.21 + i * 0.23, -0.55], [i % 2 ? 0.09 : 0.18, 0.028, 0.04]);
      }
    }
  }
  m.add("cushion", brass, [0, 3.34, -0.62], [2.52, 0.68, 0.56]);
  m.add("box", color, [0, 3.72, -0.63], [2.49, 0.11, 0.65]);
  m.add("glow", "#ffdc92", [0, 3, -0.49], [1.82, 0.035, 0.11]);
  if (id === "building") {
    for (let i = -4; i <= 4; i++) {
      m.add("box", steel, [i * 0.261, 3.72, -0.296], [0.125, 0.115, 0.018], [0, 0, 0.52]);
    }
  }
  if (id === "merged") {
    m.add("cushion", "#e9faff", [0, 3.8, -0.61], [2.54, 0.14, 0.68]);
    for (let i = -5; i <= 5; i++) m.lamp([i * 0.2, 3.71, -0.27], 0.04, 0.33);
  }

  // Robot pedestal and the tool carriage's vertical guide.
  m.add("drum", steel, [-0.54, 1.24, -0.5], [0.38, 0.36, 0.38]);
  m.add("cushion", color, [-0.54, 1.64, -0.5], [0.83, 0.56, 0.62]);
  m.add("drum", brass, [-0.54, 1.96, -0.5], [0.26, 0.18, 0.26]);
  m.add("box", cream, [-0.54, 1.66, -0.18], [0.42, 0.19, 0.04]);
  m.rod(steel, [-0.9, 1.7, -0.5], [-0.97, 1.36, 0.06], 0.09);
  m.add("cushion", cream, [-0.97, 1.36, 0.06], [0.23, 0.26, 0.24]);
  m.add("box", steel, [0.94, 1.91, 0.47], [0.12, 1.76, 0.16]);
  m.add("box", brass, [0.94, 2.76, -0.2], [0.18, 0.13, 1.5]);
  m.add("glow", "#76f8ff", [0.94, 1.91, 0.56], [0.032, 1.58, 0.02]);
}

export function boxColor(ticket: Ticket) {
  return ticket.kind === "PR" ? "#39968a" : "#cd5039";
}

// Fit the whole waiting list in the plinth in one instanced batch.
export function rack(m: Model, waiting: Ticket[]) {
  const columns = Math.max(4, Math.ceil(Math.sqrt(waiting.length * 2)));
  const rows = Math.ceil(waiting.length / columns);
  const width = Math.min(1.68 / columns, 0.62 / rows);
  waiting.forEach((ticket, i) => {
    const x = (i % columns - (columns - 1) / 2) * width;
    const y = 0.24 + (Math.floor(i / columns) + 0.5) * width * 0.63;
    m.group([x, y, 1.16], 0, () => {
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

export function scanner(m: Model) {
  m.add("box", steel, [0.94, 0, 0.47], [0.27, 0.28, 0.33]);
  m.add("box", brass, [0.94, 0, 0.47], [0.29, 0.11, 0.35]);
  m.add("glow", "#87fcff", [0.77, 0, 0.47], [0.067, 0.12, 0.26]);
  m.add("glow", "#87fcff", [0.69, 0, 0.7], [0.035, 0.024, 0.62]);
  m.add("glow", "#87fcff", [0, 0, 1], [1.41, 0.018, 0.032]);
  m.add("haze", "#38dfff", [0, 0, 1], [2, 0.21, 1]);
}

export function robotArm(m: Model, id: Stop) {
  m.rod(steel, [0, 0, 0], [0.64, 0.34, 0], 0.1);
  m.add("ball", enamel[id], [0.64, 0.34, 0], [0.16, 0.16, 0.16]);
  m.rod(brass, [0.64, 0.34, 0], [0.84, 0.87, 0.29], 0.078);
  m.add("cushion", cream, [0.84, 0.87, 0.29], [0.24, 0.24, 0.23]);
  m.rod(steel, [0.84, 0.87, 0.29], [0.46, 0.87, 0.29], 0.047);
  m.group([0.46, 0.68, 0.29], 0, () => tools[id](m));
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

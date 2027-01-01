import type { Model, Vec3 } from "@sdk";
import { bays, stops, type Stop, type Ticket } from "./mail";

const brass = "#e9ab52";
const oak = "#b76c39";
const walnut = "#62362a";
const pine = "#21605a";
const red = "#c14135";
const cream = "#ffdf9f";
const steel = "#34465a";

// Keep the aisle markings, wall and string lights in the room's shared batches.
export function workshop(m: Model) {
  const span = 31.5;
  const left = -13.2;
  m.add("box", walnut, [left + span / 2, 3.2, -2.2], [span, 6.4, 0.3]);
  for (let i = 0; i < 90; i++) {
    m.add("box", i % 3 ? "#53312b" : "#603831", [left + 0.17 + i * 0.35, 3, -2], [0.34, 6, 0.12]);
  }
  for (const y of [0.2, 4.32, 5.74]) {
    m.add("box", oak, [left + span / 2, y, -1.91], [span, 0.18, 0.25]);
    m.add("glow", brass, [left + span / 2, y - 0.08, -1.77], [span, 0.028, 0.04]);
  }
  for (let i = 0; i < 10; i++) {
    const x = left + i * span / 10;
    m.add("box", walnut, [x, 3, -1.86], [0.16, 6, 0.32]);
    const height = (j: number) => 5.38 - 0.53 * Math.sin(j * Math.PI / 8);
    for (let j = 0; j < 8; j++) {
      const start = x + j * span / 80;
      m.rod(pine, [start, height(j), -1.72], [start + span / 80, height(j + 1), -1.72], 0.067);
      m.lamp([start, height(j) - 0.1, -1.65], 0.076, 0.64);
    }
  }
  for (const { id } of stops) {
    const { x, z, yaw, scale, width } = bays[id];
    m.group([x, 0, z], yaw, () => {
      for (const s of [-1, 1]) {
        m.add("box", brass, [s * (width / 2 + 0.12), 0.014, 0.18], [0.055, 0.018, 3.12]);
        m.add("box", brass, [s * (width / 2 - 0.14), 0.014, -1.36], [0.53, 0.018, 0.055]);
      }
      m.add("box", "#111729", [0, 0.012, 1.72], [width + 0.26, 0.018, 0.32]);
      for (let j = 0.12; j < width; j += 0.24) {
        m.add("box", brass, [j - width / 2, 0.025, 1.72], [0.11, 0.01, 0.31], [0, 0.5, 0]);
      }
    }, scale);
  }
  // A continuous guide down the visitor aisle, with inlaid brass arrows.
  for (const z of [3.02, 4.78]) {
    m.add("box", steel, [2.4, 0.012, z], [31, 0.018, 0.17]);
    m.add("glow", "#73e4cf", [2.4, 0.024, z], [31, 0.01, 0.036]);
  }
  function arrow(x: number, color: string) {
    for (const s of [-1, 1]) {
      m.add("box", color, [x, 0.021, s * 0.15], [0.1, 0.014, 0.41], [0, -s * 0.67, 0]);
    }
  }
  m.group([0, 0, 3.9], 0, () => {
    for (let i = -12; i < bays.merged.x; i += 2) arrow(i, brass);
    m.group([bays.merged.x, 0, 0], -Math.PI / 2, () => arrow(0.35, brass));
    // A violet spur peels off the brass build route toward the return bot.
    const fork = (bays.intake.x + bays.declined.x) / 2;
    const violet = "#dec9ff";
    m.add("box", brass, [fork, 0.02, 0], [1.65, 0.014, 0.07]);
    m.group([fork, 0, 0], -Math.PI / 4, () => {
      m.add("box", violet, [0.72, 0.035, 0], [1.44, 0.014, 0.07]);
      arrow(1.35, violet);
    });
  });
  for (let j = 0; j < 24; j++) {
    m.group([0, 0.018, 7.06], j * Math.PI / 12, () => {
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

export const enamel: Record<Stop, string> = {
  intake: red, triage: "#278b88", ready: "#318965", building: "#f29732",
  review: "#5288be", merged: "#c44954", declined: "#a47ba9",
};

export function signPosition(id: Stop): [number, number, number] {
  // Mount the launch sign on the gantry, below the review tickets behind it.
  if (id === "merged") return [-1.03, 3.42, 0.45];
  return [0, bays[id].yaw ? 3.12 : 3.63, -1.04];
}

const ink = "#152334";
const ice = "#88ffff";

type Slot = { position: Vec3; scale: number };
const center: Slot = { position: [0, 1.22, 0.33], scale: 1 };
// Low front row and a raised back row, with a tool lane beside each pad.
const assemblySlots: Slot[] = [false, true].flatMap(back =>
  [-0.63, 0.63, -1.89, 1.89].map((x): Slot => ({
    position: [x + 0.05, back ? 2.4 : 1.32, back ? -0.62 : 0.84], scale: 0.62,
  })));
const sideTrays = [-1.02, 1.02].map((x): Slot => ({ position: [x, 1.31, 0.86], scale: 0.51 }));
export const inspectionSlots = [
  [-2.55, 2.1, -0.72], [-1.41, 2.1, -0.72], [1.41, 2.1, -0.72], [2.55, 2.1, -0.72],
  [-2.55, 1.29, 0.62], [-1.41, 1.29, 0.62], [2.55, 1.29, 0.62],
];
export const slots: Record<Stop, Slot[]> = {
  intake: [center, ...sideTrays],
  triage: [center, ...[-1.08, 1.08].map((x): Slot => ({ position: [x, 1.34, 0.53], scale: 0.72 }))],
  ready: [center],
  building: assemblySlots,
  review: [center, ...inspectionSlots.map(([x, y, z]): Slot => ({ position: [x, y, z], scale: 0.59 }))],
  merged: [],
  declined: [center, ...sideTrays],
};

// Swap just the featured ticket; other workstations keep their assignments.
export function assignSlots(id: Stop, mail: Ticket[], outbound: Ticket[], featured = 0) {
  if (id === "merged") return { occupied: [], waiting: mail.concat(outbound) };
  const stock = mail.slice();
  if (featured > 0) [stock[0], stock[featured]] = [stock[featured], stock[0]];
  const capacity = slots[id].length;
  return { occupied: stock.slice(0, capacity), waiting: stock.slice(capacity).concat(outbound) };
}

export function bench(m: Model, id: Stop) {
  const { width, depth } = bays[id];
  const color = enamel[id];
  m.shadow(0, 0, width + 1.8, depth + 1.6);
  m.add("cushion", ink, [0, 0.14, 0], [width, 0.28, depth]);
  m.add("box", color, [0, 0.55, 0], [width - 0.14, 0.62, depth - 0.12]);
  m.add("box", ink, [0, 0.51, 1.39], [width - 0.32, 0.61, 0.05]);
  for (let i = -2; i <= 2; i++) {
    m.add("box", steel, [0, 0.51 + i * 0.105, 1.42], [width - 0.54, 0.034, 0.018]);
  }
  m.add("box", walnut, [0, 0.93, 0], [width - 0.06, 0.2, depth - 0.04]);
  m.add("box", brass, [0, 1.04, 0], [width, 0.06, depth]);
  m.add("box", steel, [0, 1.08, 0], [width - 0.12, 0.06, depth - 0.12]);
  const [x, y, z] = signPosition(id);
  for (const s of [-1, 1]) {
    if (id !== "merged") m.add("box", brass, [x + s * 1.06, y / 2, z - 0.23], [0.09, y, 0.09]);
    m.add("box", brass, [s * (width / 2 - 0.2), 0.51, 1.42], [0.046, 0.58, 0.04]);
    m.lamp([s * (width / 2 - 0.19), 0.91, 1.41], 0.061, 0.47);
  }
  m.add("cushion", brass, [x, y, z - 0.16], [2.64, 0.92, 0.31]);
  m.add("box", color, [x, y + 0.44, z - 0.16], [2.52, 0.09, 0.34]);
  if (id === "intake" || id === "declined") {
    for (const { position: [x, y, z] } of sideTrays) {
      m.add("drum", ink, [x, y - 0.11, z], [0.41, 0.2, 0.41]);
      m.add("ring", brass, [x, y - 0.025, z], [0.38, 0.38, 0.15], [Math.PI / 2, 0, 0]);
    }
  }
  if (id === "intake") {
    // A postal chute with a flared bell, above a nest of copper coils.
    m.rod(red, [-1.06, 1.1, -0.15], [-1.06, 2.63, -0.15], 0.24);
    m.rod(red, [-1.06, 2.63, -0.15], [0, 2.63, 0.33], 0.24);
    for (let j = 0; j < 4; j++) m.add("drum", cream, [-1.06, 1.3 + j * 0.32, -0.15], [0.25, 0.1, 0.25]);
    for (const [x, z] of [[-1.06, -0.15], [0, 0.33]]) m.add("ball", red, [x, 2.63, z], [0.25, 0.25, 0.25]);
    m.add("pot", brass, [0, 2.44, 0.33], [0.36, 0.23, 0.36], [Math.PI, 0, 0]);
    for (let j = 0; j < 3; j++) {
      const r = 0.5 + j * 0.085;
      m.add("drum", j === 1 ? pine : brass, [0, 1.16 + j * 0.106, 0.33], [r, 0.11, r]);
    }
  } else if (id === "triage") {
    for (const { position: [x, y, z], scale } of slots.triage) {
      if (x) m.add("drum", ink, [x, 1.19, z], [0.42, 0.16, 0.42]);
      m.group([x, y - 0.11 * scale, z], 0, () => canister(m), scale);
    }
    for (const s of [-1, 1]) {
      m.add("box", color, [s * 0.73, 2.04, -0.68], [0.14, 1.88, 0.21]);
      m.add("glow", ice, [s * 0.73, 2.04, -0.56], [0.035, 1.68, 0.04]);
    }
    m.add("cushion", color, [0, 2.96, -0.6], [1.83, 0.21, 0.42]);
  } else if (id === "ready") {
    m.add("box", ink, [0, 1.19, 0.33], [3.92, 0.16, 1.56]);
    for (let i = -9; i <= 9; i++) m.rod(i % 2 ? steel : "#708298", [i * 0.2, 1.28, -0.4], [i * 0.2, 1.28, 1.06], 0.084);
    for (const s of [-1, 1]) {
      m.add("box", pine, [0, 1.94, 0.33 + s * 0.73], [1.18, 1.24, 0.16]);
      m.add("box", brass, [s * 0.56, 1.96, 1.17], [0.068, 1.32, 0.08]);
      m.add("glow", ice, [s * 0.62, 1.96, 1], [0.05, 1.17, 0.04]);
      m.add("glow", cream, [0, 1.98 + s * 0.1, 1.16], [0.37, 0.08, 0.04], [0, 0, -s * 0.64]);
    }
    m.add("cushion", color, [0, 2.66, 0.33], [1.46, 0.43, 1.9]);
    for (let j = -3; j <= 3; j++) m.add("box", ink, [j * 0.14, 2.88, 0.32], [0.06, 0.04, 0.68]);
  } else if (id === "building" || id === "review") {
    for (const { position: [px, py, pz], scale } of slots[id]) {
      m.add("drum", color, [px, (py + 1) / 2, pz], [0.18, py - 1, 0.18]);
      m.add("drum", ink, [px, py - 0.08, pz], [scale * 0.81, 0.14, scale * 0.81]);
      m.add("ring", brass, [px, py - 0.015, pz], [scale * 0.76, scale * 0.76, 0.18], [Math.PI / 2, 0, 0]);
      if (id === "building") {
        m.add("box", steel, [px - 0.44, py - 0.1, pz - 0.22], [0.47, 0.16, 0.39]);
      }
    }
  }
  if (id === "building") {
    for (const s of [-1, 1]) {
      const x = s * 2.53;
      m.add("box", color, [x, 2.05, -1.24], [0.34, 1.92, 0.26]);
      for (let i = 0; i < 6; i++) m.add("box", ink, [x, 1.36 + i * 0.28, -1.09], [0.36, 0.13, 0.045], [0, 0, s * 0.5]);
    }
    m.add("box", color, [0, 3.1, -1.24], [5.3, 0.2, 0.29]);
    m.add("glow", cream, [0, 2.99, -1.24], [4.6, 0.04, 0.3]);
  } else if (id === "review") {
    m.add("cushion", color, [0, 1.74, -0.72], [0.89, 1.28, 0.66]);
    for (const s of [-1, 1]) m.rod(cream, [s * 0.39, 2, -0.72], [s * 0.86, 1.7, 0.09], 0.11);
  } else if (id === "merged") {
    m.add("drum", ink, [1.04, 1.24, 0.1], [1.15, 0.29, 1.15]);
    m.add("ring", cream, [1.04, 1.39, 0.1], [1.02, 1.02, 0.48], [Math.PI / 2, 0, 0]);
    // Walnut card catalogue beside the pad, with a recessed enamel back.
    m.add("box", walnut, [-1.16, 2.04, -0.08], [2.32, 1.85, 0.85]);
    m.add("box", ink, [-1.16, 2.04, 0.36], [2.15, 1.63, 0.06]);
    for (const y of [1.18, 2.9]) m.add("box", brass, [-1.16, y, -0.04], [2.36, 0.09, 0.99]);
    for (const x of [-2.27, -0.05]) m.add("box", oak, [x, 2.04, 0.39], [0.1, 1.64, 0.13]);
    m.add("glow", cream, [-1.16, 2.82, 0.44], [2.06, 0.035, 0.04]);
  } else if (id === "declined") {
    m.add("cushion", color, [-0.54, 1.63, -0.55], [0.85, 1.04, 0.68]);
    for (let i = 0; i < 5; i++) {
      m.add("box", walnut, [0.93, 1.16 + i * 0.27, -0.55], [0.83, 0.24, 0.71]);
      m.add("box", cream, [0.93, 1.16 + i * 0.27, -0.18], [0.43, 0.11, 0.06]);
    }
  }
}

function canister(m: Model) {
  for (const y of [0.11, 1.23]) {
    m.add("drum", steel, [0, y, 0], [0.56, 0.2, 0.56]);
    m.add("drum", brass, [0, y, 0], [0.575, 0.066, 0.575]);
  }
  for (const s of [-1, 1]) m.add("box", cream, [s * 0.49, 0.67, 0], [0.066, 0.99, 0.09]);
}

export function blueprint(m: Model) {
  m.add("box", "#1355a5", [0, 0, 0], [1.13, 0.052, 1.02]);
  for (let j = -4; j <= 4; j++) {
    m.add("glow", "#51a5f7", [j * 0.11, 0.03, 0], [0.011, 0.01, 0.96]);
    m.add("glow", "#51a5f7", [0, 0.03, j * 0.11], [1.07, 0.01, 0.011]);
  }
  for (const s of [-1, 1]) {
    m.rod("#87c3ed", [s * 0.54, 0, -0.52], [s * 0.54, 0, 0.52], 0.083);
    m.add("glow", ice, [s * 0.31, 0.042, 0.13], [0.028, 0.01, 0.43]);
    m.add("glow", ice, [s * 0.16, 0.042, -0.21], [0.4, 0.01, 0.034], [0, s * 0.64, 0]);
  }
  m.add("glow", ice, [0, 0.042, 0.34], [0.62, 0.01, 0.032]);
}

export function boxColor(ticket: Ticket) {
  return ticket.kind === "PR" ? "#39968a" : "#cd5039";
}

// Keep the numbered drawer fronts and their instanced boxes on the same grid.
export function rackGrid(id: Stop, count: number) {
  const archive = id === "merged";
  const [cx, cy, z] = archive ? [-1.16, 2.04, 0.5] : [0, 0.51, 1.505];
  const span = archive ? 2.08 : bays[id].width - 0.5;
  const rise = archive ? 3.45 : 1.2;
  const rows = Math.max(1, Math.round(Math.sqrt(count * rise / span)));
  const columns = Math.max(1, Math.ceil(count / rows));
  const width = Math.min(archive ? 1.9 : 1.12, span / columns, rise / rows);
  const height = width * 0.43;
  function center(index: number): Vec3 {
    return [
      cx + (index % columns - (columns - 1) / 2) * width,
      cy + ((rows - 1) / 2 - Math.floor(index / columns)) * height,
      z,
    ];
  }
  function indexAt(x: number, y: number) {
    const column = Math.floor((x - cx) / width + columns / 2);
    const row = Math.floor((cy - y) / height + rows / 2);
    return column >= 0 && column < columns ? row * columns + column : -1;
  }
  return { columns, width, height, rows, center, indexAt, face: [cx, cy, z] as Vec3 };
}

export function rack(m: Model, id: Stop, waiting: Ticket[], reserved = -1) {
  const { center, width, height } = rackGrid(id, waiting.length);
  waiting.forEach((ticket, i) => {
    if (i === reserved) return;
    const [x, y, z] = center(i);
    m.add("box", boxColor(ticket), [x, y, z - 0.055], [width * 0.94, height * 0.9, 0.1]);
    m.add("box", brass, [x, y - height * 0.33, z + 0.005], [width * 0.42, height * 0.1, 0.04]);
  });
}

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

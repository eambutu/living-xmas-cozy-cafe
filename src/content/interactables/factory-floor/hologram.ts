import type { Model } from "@sdk";
import type { Stop } from "./mail";

const ice = "#93ffff";
const gold = "#ffcb72";

// A single gabled silhouette, from light sketch to a snow-covered miniature.
// Returns branch off as archived plans, not a step beyond shipping.
export function hologram(m: Model, id: Stop) {
  const ink = id === "declined" ? "#f3a5ff" : id === "merged" ? gold : ice;
  const timber = id === "building" || id === "review" || id === "merged";
  const roof = id === "review" || id === "merged";
  const finished = id === "merged";
  const line = finished ? "#ffdc9e" : ink;
  const glow = id === "declined" ? "#de66ff" : finished ? "#ff9e45" : "#27bbff";
  m.add("haze", glow, [0, 0.56, -0.12], [2.15, 1.98, 1]);
  m.add("haze", glow, [0, 0.04, 0], [2.1, 2.1, 1], [-Math.PI / 2, 0, 0]);
  for (let i = 0; i < 24; i++) {
    m.group([0, 0, 0], i * Math.PI / 12, () => {
      m.add("glow", ink, [0, 0, 0.71], [0.164, 0.025, 0.028]);
      if (i % 3 === 0) m.add("glow", ink, [0, 0.067, 0.65], [0.024, 0.099, 0.024]);
    });
  }
  for (let i = -3; i <= 3; i++) {
    m.add("glow", glow, [i * 0.14, 0.015, 0], [0.012, 0.01, 0.95]);
    m.add("glow", glow, [0, 0.015, i * 0.14], [0.95, 0.01, 0.012]);
  }

  // Front elevation, then a full depth survey with ridge and eaves.
  for (const z of [0.36, -0.36]) {
    for (const y of [0.15, 0.76]) m.add("glow", line, [0, y, z], [1.08, 0.03, 0.03]);
    for (const s of [-1, 1]) {
      m.add("glow", line, [s * 0.52, 0.46, z], [0.033, 0.62, 0.03]);
      m.add("glow", line, [s * 0.28, 0.93, z], [0.675, 0.041, 0.038], [0, 0, -s * 0.58]);
      m.add("glow", "#f1ffff", [s * 0.52, 0.15, z], [0.07, 0.07, 0.07]);
    }
    if (id === "intake") return;
  }
  for (const s of [-1, 1]) {
    for (const y of [0.15, 0.76]) m.add("glow", line, [s * 0.52, y, 0], [0.03, 0.03, 0.72]);
    m.add("glow", ink, [s * 0.52, 0.46, 0], [0.024, 0.62, 0.024]);
  }
  m.add("glow", line, [0, 1.11, 0], [0.036, 0.036, 0.75]);
  if (id === "triage" || id === "declined") return;

  // Projected siding, rafters and warm wood gradually replace the blueprint.
  for (let i = 0; i < 8; i++) {
    const y = 0.195 + i * 0.075;
    if (timber) {
      m.add("box", i % 2 ? "#a35135" : "#b86943", [0, y, 0], [1.024, 0.073, 0.694]);
    } else {
      m.add("glow", "#3ac4ea", [0, y, 0.35], [1, 0.018, 0.013]);
    }
  }
  for (const s of [-1, 1]) {
    const tilt = -s * 0.58;
    for (let i = -1; i <= 1; i++) {
      m.add(timber ? "box" : "glow", timber ? gold : ink, [s * 0.28, 0.93, i * 0.22],
        [0.69, 0.036, 0.04], [0, 0, tilt]);
    }
    if (roof) {
      m.add("box", finished ? "#be3038" : "#227c89", [s * 0.3, 0.94, 0], [0.73, 0.096, 0.95], [0, 0, tilt]);
      if (finished) m.add("box", "#ebfaff", [s * 0.3, 1.01, 0], [0.74, 0.07, 0.96], [0, 0, tilt]);
      for (let i = 0; i < 4; i++) {
        m.add("glow", i % 2 ? ink : "#fffadd", [s * (0.09 + i * 0.15), 1.015 - i * 0.098, 0.48], [0.053, 0.065, 0.055]);
      }
    }
    m.add("glow", ink, [s * 0.32, 0.49, 0.37], [0.23, 0.25, 0.022]);
    if (timber) {
      m.add("box", "#452b36", [s * 0.32, 0.49, 0.39], [0.025, 0.25, 0.02]);
      m.add("box", "#452b36", [s * 0.32, 0.49, 0.39], [0.23, 0.025, 0.02]);
      m.add("box", gold, [s * 0.32, 0.36, 0.4], [0.3, 0.035, 0.09]);
    }
  }
  m.add("glow", ink, [0, 0.37, 0.37], [0.27, 0.45, 0.024]);
  if (timber) {
    m.add("box", "#195052", [0, 0.36, 0.39], [0.22, 0.41, 0.024]);
    m.add("glow", gold, [0.067, 0.34, 0.41], [0.04, 0.04, 0.03]);
  }
  if (roof) {
    m.add("box", "#733b31", [0.34, 1.04, -0.17], [0.14, 0.45, 0.17]);
    m.add("box", "#ffc990", [0.34, 1.26, -0.17], [0.19, 0.06, 0.21]);
    for (let i = 0; i < 5; i++) {
      m.add("box", "#71412e", [0, 0.79 + i * 0.06, 0], [0.87 - i * 0.17, 0.06, 0.69]);
    }
  }
  if (finished) {
    for (const s of [-1, 1]) {
      m.add("haze", gold, [s * 0.32, 0.49, 0.43], [0.65, 0.63, 1]);
      for (let i = 0; i < 3; i++) {
        const r = 0.155 - i * 0.027;
        m.add("cone", i % 2 ? "#4d9971" : "#226157", [s * 0.53, 0.28 + i * 0.13, 0.43], [r, 0.32, r]);
      }
      m.add("glow", gold, [s * 0.53, 0.7, 0.43], [0.065, 0.065, 0.065], [0, 0, Math.PI / 4]);
    }
  }
}

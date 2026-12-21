"use client";

import { defineInteractable, Scenery, type Model } from "@sdk";
import { Notes } from "./Notes";

const bark = "#633826";
const brass = "#ddaa58";
const snow = "#e8f4ff";
const red = "#b13d35";

function lantern(m: Model, x: number, y: number, z: number) {
  m.rod(brass, [x, y, z], [x, y - 0.55, z], 0.012);
  m.add("bulb", "#ffcd70", [x, y - 0.31, z], [0.14, 0.18, 0.14]);
  m.add("haze", "#ffa13b", [x, y - 0.31, z + 0.1], [0.9, 0.9, 1]);
  for (const dy of [0.15, 0.47]) {
    m.add("drum", red, [x, y - dy, z], [0.093, 0.05, 0.093]);
  }
  m.add("pot", red, [x, y - 0.6, z], [0.042, 0.14, 0.042], [Math.PI, 0, 0]);
}

function wishTree(m: Model) {
  m.shadow(0, 0, 2.6, 2);
  m.add("pot", bark, [0, 0.25, 0], [0.62, 0.5, 0.62]);
  for (const y of [0.12, 0.42]) {
    const radius = 0.49 + 0.32 * y;
    m.add("drum", brass, [0, y, 0], [radius, 0.055, radius]);
  }
  m.add("drift", snow, [0, 0.51, 0], [0.64, 0.15, 0.64]);
  m.rod(bark, [0, 0.4, 0], [-0.11, 1.37, 0], 0.16);
  m.rod(bark, [-0.11, 1.28, 0], [0.1, 2.56, 0], 0.105);
  for (let i = 0; i < 4; i++) {
    m.add("drum", i === 1 ? brass : red, [-0.06, 0.85 + i * 0.06, 0], [0.18, 0.062, 0.18]);
  }

  // Fork each limb into a snowy twig and a perch for a paper lantern.
  for (let i = 0; i < 8; i++) {
    const y = 1.23 + 0.18 * i;
    const reach = 1.26 - 0.065 * i;
    m.group([0.16 * (y - 1.9), y, 0], i * 2.4 + 0.3, () => {
      m.rod(bark, [0, 0, 0], [reach * 0.55, 0.49, 0], 0.073);
      m.rod(bark, [reach * 0.5, 0.46, 0], [reach, 0.62, 0], 0.05);
      m.rod(bark, [reach * 0.55, 0.48, 0], [reach * 0.72, 0.91, -0.24], 0.036);
      m.add("drift", snow, [reach * 0.8, 0.62, 0], [reach * 0.31, 0.09, 0.12], [0, 0, 0.21]);
      m.add("drift", snow, [reach * 0.72, 0.91, -0.24], [0.18, 0.1, 0.15]);
      lantern(m, reach, 0.61, 0);
      m.rod(red, [reach * 0.6, 0.51, 0], [reach * 0.6, 0.28, 0], 0.013);
      m.group([reach * 0.6, 0.15, 0], -i * 2.4, () => {
        m.add("box", i % 2 ? "#fff3d7" : "#ffb89a", [0, 0, 0], [0.15, 0.32, 0.018]);
        m.add("ball", red, [0, 0.1, 0.01], [0.025, 0.025, 0.01]);
        for (const dy of [0, -0.05, -0.1]) {
          m.add("box", bark, [0, dy, 0.01], [0.09, 0.012, 0.004]);
        }
      });
    });
  }
}

export default defineInteractable({
  slug: "town-square-wish-tree",
  roomSlug: "town-square",
  title: "Wish Tree",
  promptLabel: "Hang a wish",
  hint: "Tie a winter wish to a branch or read the paper tags.",
  position: [6.9, 0, 2.45],
  colliders: [{ x: 0, z: 0, radius: 0.66 }],
  interactionRadius: 2.3,
  cue: { anchor: [0, 3.58, 0], radii: [1.04, 1.04] },
  Component: () => <Scenery build={wishTree} />,
  Overlay: Notes,
});

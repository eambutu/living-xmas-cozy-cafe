"use client";

import { defineInteractable, Scenery, type Model } from "@sdk";
import { Notes } from "../town-square-wish-tree/Notes";

const driftwood = "#deb385";
const walnut = "#633826";
const cream = "#fff3d7";
const coral = "#d05637";
const blue = "#245a65";

function bottle(m: Model, glass: string) {
  m.add("drum", glass, [0, 0.25, 0], [0.16, 0.48, 0.16]);
  m.add("ball", glass, [0, 0.48, 0], [0.16, 0.13, 0.16]);
  m.add("drum", glass, [0, 0.64, 0], [0.066, 0.22, 0.066]);
  m.add("drum", glass, [0, 0.75, 0], [0.086, 0.065, 0.086]);
  m.add("pot", driftwood, [0, 0.81, 0], [0.06, 0.09, 0.06]);
  m.add("drum", cream, [0, 0.26, 0], [0.163, 0.24, 0.163]);
  m.add("ball", coral, [0, 0.26, 0.16], [0.07, 0.07, 0.02]);
  m.add("box", "#bee9de", [-0.086, 0.45, 0.133], [0.022, 0.109, 0.012], [0, -0.6, 0]);
}

function stand(m: Model) {
  m.shadow(0, 0, 2.6, 1.6);
  for (const x of [-0.54, 0.54]) {
    m.add("drum", walnut, [x, 0.48, 0], [0.12, 0.96, 0.12]);
    for (const y of [0.18, 0.24, 0.3]) {
      m.add("drum", driftwood, [x, y, 0], [0.135, 0.05, 0.135]);
    }
  }
  for (const y of [0.46, 0.71]) {
    m.add("box", blue, [0, y, 0.14], [1.45, 0.24, 0.09]);
  }
  m.add("box", driftwood, [0, 0.94, 0], [1.56, 0.14, 0.76]);

  // An oversized sealed envelope marks the post from across the court.
  m.add("box", cream, [0, 0.58, 0.2], [0.66, 0.4, 0.04]);
  for (const side of [-1, 1]) {
    m.rod(walnut, [side * 0.32, 0.77, 0.22], [0, 0.55, 0.22], 0.012);
    m.rod(walnut, [side * 0.32, 0.39, 0.22], [side * 0.09, 0.6, 0.22], 0.01);
  }
  m.add("ball", coral, [0, 0.55, 0.23], [0.074, 0.074, 0.024]);
  m.group([0.04, 1.01, 0], 0, () => bottle(m, "#2e9589"), 1.18);
  m.group([0.46, 1.01, 0.08], -0.32, () => bottle(m, blue), 0.74);
  m.group([-0.34, 1.01, 0.13], 0.4, () => bottle(m, "#62acb7"), 0.6);

  m.rod(walnut, [-0.6, 1, -0.2], [-0.6, 2.26, -0.2], 0.036);
  m.add("ball", "#ddaa58", [-0.6, 2.28, -0.2], [0.07, 0.07, 0.07]);
  m.add("box", coral, [-0.36, 2.1, -0.2], [0.48, 0.25, 0.04]);
  m.add("box", cream, [-0.46, 2.1, -0.2], [0.09, 0.25, 0.05]);
}

export default defineInteractable({
  slug: "bottle-post",
  roomSlug: "beach",
  title: "Bottle Post",
  promptLabel: "Visit bottle post",
  hint: "Cork a note or draw a bottle from another guest.",
  position: [7.55, 0, 4.85],
  colliders: [{ x: 0, z: 0, width: 1.56, depth: 0.76 }],
  interactionRadius: 2.15,
  cue: { anchor: [0, 2.62, 0], radii: [1.15, 0.76] },
  Component: () => <Scenery build={stand} />,
  Overlay: Notes,
});

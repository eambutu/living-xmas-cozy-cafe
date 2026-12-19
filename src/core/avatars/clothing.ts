import type { AvatarId } from "./catalog";
import type { AccessoryId, HatId, TopId } from "./outfits";
import type { Shapes } from "./shapes";

const cream = "#fff1cf";
const snow = "#fffaf0";
const gold = "#ffbf40";
const berry = "#c93446";
const sides = [-1, 1];

// Build into the existing head and torso batches so clothing moves with the
// rig, including the spring at the tips of ears and pom-poms.
export function addHat(head: Shapes, id: AvatarId, hat: HatId, tint: string) {
  if (hat === "none") return;
  const frog = id === "kero-frog";
  const tallEars = id === "holly-reindeer" || id === "mochi-bunny";
  const pointed = tallEars || id === "snow-fox" || id === "yuzu-shiba" || id === "matcha-calico";
  // Sit behind the frog's raised eyes, between the antlers, and above the ears.
  const y = frog ? 0.39 : pointed ? 0.426 : 0.354;
  const z = frog ? -0.17 : 0;
  const radius = tallEars || frog ? 0.31 : pointed ? 0.37 : 0.45;
  if (hat === "bow") {
    const x = frog ? 0 : -0.282;
    const height = frog ? 0.421 : 0.429;
    for (const side of sides) {
      head.oval(berry, [x + side * 0.095, height, 0.23], [0.085, 0.103, 0.055], side * 0.34);
    }
    head.bead(gold, [x, height, 0.269], 0.056);
  } else if (hat === "yuzu") {
    const height = frog ? 0.531 : 0.651;
    head.oval("#ffa50f", [0, height, z], [0.211, 0.182, 0.208]);
    head.bead("#fee58c", [-0.091, height + 0.049, z + 0.177], 0.023);
    head.oval("#29705a", [0.097, height + 0.2, z], [0.119, 0.044, 0.068], 0.407);
    head.oval("#675528", [0, height + 0.174, z], [0.022, 0.056, 0.022], 0.16);
  } else if (hat === "earmuffs") {
    const color = id === "polar-bear" ? "#5489b6" : id === "mochi-penguin" ? "#eb5144" : tint;
    const x = frog || id === "cinnamon-red-panda" ? 0.664 : 0.608;
    head.curve(color, 0.045, [
      [-x, 0.02, 0], [-0.47, 0.35, z], [0, frog ? 0.47 : 0.59, z], [0.47, 0.35, z], [x, 0.02, 0],
    ]);
    for (const side of sides) {
      head.oval(color, [side * x, 0.02, 0.01], [0.145, 0.204, 0.204]);
      head.oval(cream, [side * (x + 0.116), 0.02, 0.01], [0.036, 0.115, 0.115]);
    }
  } else if (hat === "beret") {
    const color = id === "matcha-calico" ? "#29705a" : tint;
    head.oval(color, [-0.076, y + 0.074, z + 0.06], [radius + 0.054, 0.169, radius], 0.18);
    head.bead(color, [-0.109, y + 0.25, z + 0.06], 0.057);
    head.bead(gold, [0.107, y + 0.046, z + radius + 0.032], 0.046);
  } else if (hat === "santa") {
    head.oval(berry, [0.036, y + 0.115, z], [radius, 0.286, radius], -0.18);
    head.oval(berry, [0.186, y + 0.272, z + 0.067], [0.279, 0.15, 0.163], -0.32);
    head.ring(snow, [0, y, z], radius, 0.094, Math.PI / 2);
    head.bead(snow, [0.408, y + 0.157, z + 0.231], 0.13);
  } else {
    head.oval(tint, [0, y + 0.046, z], [radius + 0.036, 0.329, radius + 0.024]);
    head.ring(tint, [0, y, z], radius, 0.084, Math.PI / 2);
    for (let i = 0; i < 28; i++) {
      const angle = i * Math.PI / 14;
      const rim = radius + 0.061;
      head.oval(tint, [rim * Math.sin(angle), y, z + rim * Math.cos(angle)], [0.041, 0.076, 0.034], 0, angle);
    }
    head.bead(cream, [0, y + 0.454, z], 0.157);
    head.oval(cream, [0.14, y, z + radius + 0.071], [0.074, 0.057, 0.019], 0, 0.3);
  }
}

export function addTop(body: Shapes, top: TopId, tint: string, accessory: AccessoryId) {
  if (top === "cardigan") {
    body.curve(cream, 0.034, [[0, 0.382, 0.294], [0, 0.58, 0.324], [0, 0.697, 0.322]]);
    for (const side of sides) {
      body.curve(cream, 0.036, [[0, 0.697, 0.322], [side * 0.13, 0.787, 0.292], [side * 0.22, 0.9, 0.161]]);
      body.oval(cream, [side * 0.192, 0.513, 0.263], [0.076, 0.022, 0.02], side * 0.24, side * 0.53);
    }
    for (const y of [0.448, 0.562, 0.676]) body.bead("#783c25", [0, y, 0.349], 0.037);
  } else if (top === "apron") {
    const canvas = "#ffda9d";
    for (const side of sides) {
      body.curve("#8f4625", 0.037, [[side * 0.163, 0.7, 0.315], [side * 0.21, 0.835, 0.228], [side * 0.23, 0.91, 0]]);
      body.bead(gold, [side * 0.163, 0.701, 0.36], 0.031);
    }
    body.snout(canvas, [0, 0.588, 0.264], [0.232, 0.197, 0.104]);
    body.oval(canvas, [0, 0.453, 0], [0.352, 0.133, 0.341]);
    body.snout(tint, [0, 0.539, 0.366], [0.128, 0.089, 0.023]);
    for (const side of sides) {
      body.oval(cream, [side * 0.023, 0.541, 0.392], [0.032, 0.055, 0.014], -side * 0.59);
    }
  } else if (top === "capelet") {
    body.oval(tint, [0, 0.738, 0], [0.509, 0.275, 0.379]);
    for (let i = 0; i < 18; i++) {
      const angle = i * Math.PI / 9;
      body.bead(snow, [0.441 * Math.sin(angle), 0.622, 0.325 * Math.cos(angle)], 0.084);
    }
    if (accessory !== "bowtie" && accessory !== "bell") body.bead(gold, [0, 0.795, 0.383], 0.061);
  }
}

export function addNeckwear(body: Shapes, accessory: AccessoryId, tint: string, trim: string) {
  if (accessory === "bell") {
    body.ring(berry, [0, 0.855, 0], 0.348, 0.049, Math.PI / 2);
    body.bead(gold, [0, 0.777, 0.39], 0.082);
  } else if (accessory === "scarf") {
    body.oval(tint, [0, 0.911, 0], [0.431, 0.142, 0.415]);
    body.oval((_, y) => {
      const stripe = Math.abs(y + 0.64) < 0.09 || Math.abs(y + 0.36) < 0.09;
      return stripe ? trim : tint;
    }, [-0.192, 0.713, 0.349], [0.103, 0.243, 0.064], -0.32);
  } else if (accessory === "bowtie") {
    for (const side of sides) {
      body.snout("#9a1937", [side * 0.108, 0.805, 0.378], [0.103, 0.094, 0.057]);
      body.oval("#e44151", [side * 0.111, 0.837, 0.415], [0.089, 0.046, 0.033], side * 0.32);
    }
    body.bead(gold, [0, 0.805, 0.443], 0.061);
  }
}

// Attach to the head at the eye anchors, independent of the blink scale.
export function addGlasses(head: Shapes, spacing: number, depth: number, height: number) {
  const radius = Math.min(spacing - 0.035, 0.19);
  const yaw = height > 0.2 ? 0.12 : 0.33;
  const bridge = depth + 0.053 + Math.sin(yaw) * radius;
  for (const side of sides) {
    head.ring("#542c24", [side * spacing, height, depth + 0.045], radius, 0.026, 0, side * yaw);
    head.ring(gold, [side * spacing, height, depth + 0.064], radius, 0.011, 0, side * yaw);
  }
  head.oval("#542c24", [0, height + 0.027, bridge], [spacing - radius + 0.033, 0.024, 0.023]);
}

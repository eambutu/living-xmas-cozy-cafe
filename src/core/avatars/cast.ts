import { heart, Shapes, star } from "./shapes";
import type { Vec3 } from "@/sdk/types";
import type { AvatarId } from "./catalog";
import { eyeOffsets } from "./eyeLevel";
import { resolveOutfit, type Outfit } from "./outfits";
import { addGlasses, addHat, addNeckwear, addTop } from "./clothing";

const vanilla = "#fff1cf";
const snow = "#fffaf0";
const espresso = "#341d21";
const rose = "#ff9084";
const gold = "#ffbf40";
const berry = "#c93446";
const pine = "#29705a";
const sides = [-1, 1];

class Character {
  head = new Shapes();
  eyes = {
    idle: new Shapes(), smile: new Shapes(), wink: new Shapes(), sleepy: new Shapes(),
    squint: new Shapes(), sparkle: new Shapes(), heart: new Shapes(),
  };
  lips?: Shapes;
  mouthHeight = -0.19;
  mouthDepth = 0.603;
  body = new Shapes();
  feet = new Shapes();
  sleeve = new Shapes();
  paw = new Shapes();
  flippers = false;
  eyeHeight = 0;
  scarfColor = berry;
  scarfTrim = vanilla;

  constructor(readonly id: AvatarId, readonly outfit: Required<Outfit>, readonly tint: string) {}

  gaze(spacing = 0.25, size = 0.073, style: "round" | "relaxed" | "masked" = "round") {
    const { height, depth } = eyeOffsets[this.id];
    this.eyeHeight = height;
    if (this.outfit.accessory === "glasses") addGlasses(this.head, spacing, depth, height);
    const eyes = this.eyes;
    const lid = style === "masked" ? vanilla : espresso;
    for (const side of sides) {
      const x = side * spacing;
      const yaw = side * (height > 0.2 ? 0.12 : 0.33);
      // Draw in eye radii, following the tangent of the cheek or raised frog eye.
      const point = (u: number, v: number, z = 0.26): Vec3 =>
        [x + u * size, v * size, depth + size * (z - u * yaw)];
      const pupil = (target: Shapes) => {
        target.oval("#25191d", [x, 0, depth], [size, size * 1.23, size * 0.66], 0, yaw);
        target.bead(snow, point(-0.22, 0.4, 0.59), size * 0.27);
      };
      if (style === "relaxed") {
        eyes.idle.curve(espresso, 0.022, [[side * 0.225, 0, 0.502], [x, -0.015, depth], [side * 0.353, 0, 0.447]]);
      } else pupil(eyes.idle);

      const arc = [point(-1, 0), point(0, 0.66), point(1, 0)];
      eyes.smile.curve(lid, size * 0.25, arc);
      if (side < 0) eyes.wink.curve(lid, size * 0.28, arc);
      else pupil(eyes.wink);
      eyes.sleepy.curve(lid, size * 0.25, [
        point(-1, 0.1), point(-0.6, -0.38), point(0, -0.52), point(0.6, -0.38), point(1, 0.1),
      ]);
      for (const direction of sides) {
        eyes.squint.oval(lid, point(0, direction * 0.45), [size * 1.28, size * 0.26, size * 0.26],
          side * direction * 0.46, yaw);
      }
      eyes.heart.patch("#ea254f", heart(), point(0, 0.1, 0.36), size * 2.95, yaw);
      eyes.heart.oval("#ffb6bd", point(-0.65, 0.75, 0.4), [0.013, 0.022, 0.009], -0.7, yaw);
      eyes.sparkle.oval("#25191d", point(0, 0, 0), [size * 1.34, size * 1.55, size * 0.7], 0, yaw);
      eyes.sparkle.patch("#ffe27a", star(4, 0.19), point(0, 0.1, 0.74), size * 2.38, yaw);
      eyes.sparkle.bead(snow, point(0.66, -0.68, 0.57), size * 0.22);
    }
  }

  blush(x = 0.383, y = -0.105, z = 0.419) {
    for (const side of sides) {
      this.head.oval(rose, [side * x, y, z], [0.088, 0.046, 0.029], 0, side * 0.63);
      for (const eyes of [this.eyes.heart, this.eyes.squint]) {
        eyes.oval("#ff576f", [side * x, y - this.eyeHeight, z + 0.019], [0.105, 0.062, 0.03], 0, side * 0.63);
      }
    }
  }

  muzzle(nose = espresso, width = 0.205) {
    this.head.oval(vanilla, [0, -0.117, 0.501], [width, 0.151, 0.098]);
    this.head.oval(nose, [0, -0.064, 0.598], [0.074, 0.05, 0.043]);
    this.head.oval(espresso, [0, -0.123, 0.599], [0.01, 0.039, 0.01]);
    this.lips = new Shapes();
    for (const side of sides) {
      this.lips.curve(espresso, 0.011, [[0, -0.15, 0.6], [side * 0.045, -0.169, 0.593], [side * 0.083, -0.147, 0.586]]);
    }
  }

  roundEars(fur: string, inner: string) {
    for (const side of sides) {
      this.head.bead(fur, [side * 0.491, 0.33, 0], 0.208);
      this.head.oval(inner, [side * 0.511, 0.344, 0.149], [0.133, 0.133, 0.061]);
    }
  }

  sweater(signature: string, paw: string, boot = "#754033", flippers = false) {
    const color = this.outfit.top === "sweater" ? signature : this.tint;
    this.body.oval(color, [0, 0.65, 0], [0.365, 0.427, 0.324]);
    this.body.oval(color, [0, 0.408, 0], [0.34, 0.083, 0.303]);
    // Both arms share each shape, but move independently to cradle a cup.
    this.flippers = flippers;
    this.sleeve.oval(flippers ? paw : color, [0, 0, 0], [0.137, 1, 0.148]);
    this.paw.oval(paw, [0, 0, 0], [0.116, 0.132, 0.125]);
    for (const side of sides) {
      this.feet.oval(paw, [side * 0.16, 0.295, 0], [0.123, 0.159, 0.129]);
      this.feet.oval(boot, [side * 0.16, 0.137, 0.056], [0.147, 0.137, 0.198]);
    }
  }

  buttons() {
    if (this.outfit.top !== "sweater") return;
    for (const y of [0.51, 0.675]) this.body.bead(gold, [0, y, 0.321], 0.036);
  }
}

function honeyBear(c: Character, sweater: string, hat: string) {
  const fur = "#e4a460";
  c.sweater(sweater, fur);
  c.scarfColor = vanilla;
  c.scarfTrim = hat;
  c.buttons();
  c.body.bead(fur, [0, 0.47, -0.3], 0.135);
  c.head.oval(fur, [0, 0, 0], [0.627, 0.551, 0.539]);
  c.roundEars(fur, "#a95736");
  c.gaze();
  c.muzzle();
  c.blush();
}

function mochiBunny(c: Character) {
  c.sweater("#da7384", snow, "#983c56");
  c.body.bead(snow, [0, 0.445, -0.319], 0.167);
  if (c.outfit.top === "sweater") {
    c.body.ring(vanilla, [0, 0.86, 0], 0.32, 0.068, Math.PI / 2);
    for (const x of [-0.16, 0, 0.16]) {
      for (const y of [0.5, 0.601, 0.702]) {
        for (const side of sides) {
          c.body.oval("#ffc6bc", [x + side * 0.028, y, x ? 0.284 : 0.319], [0.024, 0.06, 0.017], -side * 0.52);
        }
      }
    }
  }
  c.head.oval(snow, [0, 0, 0], [0.604, 0.531, 0.539]);
  for (const side of sides) {
    const roll = side < 0 ? 0.17 : -0.43;
    c.head.oval(snow, [side * 0.308, 0.595, 0], [0.167, 0.465, 0.135], roll);
    c.head.oval("#ffb1ac", [side * 0.322, 0.638, 0.087], [0.094, 0.339, 0.057], roll);
  }
  c.head.oval(snow, [0.511, 0.813, 0.128], [0.16, 0.204, 0.131], 0.4);
  c.gaze(0.239);
  c.blush(0.368);
  c.muzzle("#b4565b", 0.158);
}

function yuzuShiba(c: Character) {
  const fur = "#ec903d";
  c.sweater("#386981", fur);
  c.scarfTrim = gold;
  c.buttons();
  c.body.curve(fur, 0.135, [[0.12, 0.43, -0.25], [0.5, 0.54, -0.41], [0.51, 0.81, -0.44], [0.29, 0.85, -0.47]]);
  c.body.bead(vanilla, [0.298, 0.765, -0.501], 0.128);
  c.head.oval((x, y) => y < -0.28 + x * x * 0.32 ? vanilla : fur, [0, 0, 0], [0.65, 0.544, 0.54]);
  for (const side of sides) {
    c.head.ear(fur, [side * 0.401, 0.431, 0], [0.197, 0.319, 0.161], -side * 0.261);
    c.head.ear("#ae5437", [side * 0.421, 0.48, 0.111], [0.116, 0.19, 0.065], -side * 0.261);
    c.head.oval(vanilla, [side * 0.243, 0.19, 0.464], [0.079, 0.043, 0.027], side * 0.26, side * 0.42);
    c.head.oval(vanilla, [side * 0.365, -0.181, 0.382], [0.218, 0.12, 0.067], side * 0.35, side * 0.65);
  }
  c.gaze(0.267);
  c.muzzle(espresso, 0.24);
  c.blush(0.408, -0.114, 0.438);
}

function matchaCalico(c: Character) {
  const soot = "#4d3940";
  const apricot = "#ea883c";
  c.sweater("#8da756", vanilla);
  c.body.curve(soot, 0.078, [[0.12, 0.413, -0.224], [0.6, 0.46, -0.299], [0.72, 0.75, -0.32], [0.586, 0.856, -0.3]]);
  c.body.bead(apricot, [0.563, 0.843, -0.3], 0.089);
  c.head.oval((x, y, z) => {
    if (x < -0.32 && y > 0.24 + 0.47 * x) return apricot;
    if ((x > 0.19 && y > 0.7 - 0.7 * x) || z < -0.72) return soot;
    return snow;
  }, [0, 0, 0], [0.634, 0.508, 0.54]);
  for (const side of sides) {
    c.head.ear(side < 0 ? apricot : soot, [side * 0.448, 0.363, 0], [0.181, 0.298, 0.147], -side * 0.467);
    c.head.ear(rose, [side * 0.46, 0.396, 0.104], [0.105, 0.176, 0.058], -side * 0.467);
    for (const slope of [-1, 1]) {
      c.head.oval(espresso, [side * 0.53, -0.153 + slope * 0.044, 0.339], [0.178, 0.012, 0.013], side * slope * 0.252);
    }
  }
  c.gaze();
  c.muzzle("#aa4b51", 0.159);
  c.blush();
}

function cinnamonPanda(c: Character) {
  const rust = "#c24a28";
  const coffee = "#552d29";
  c.sweater(coffee, coffee, coffee);
  c.scarfColor = "#399688";
  c.body.oval(rust, [0.215, 0.473, -0.299], [0.166, 0.159, 0.201]);
  c.body.oval((_, y) => Math.sin(y * 12) > 0 ? rust : "#f29554", [0.487, 0.633, -0.418], [0.222, 0.53, 0.212], -0.878);
  c.head.oval(rust, [0, 0, 0], [0.664, 0.527, 0.54]);
  for (const side of sides) {
    c.head.ear(coffee, [side * 0.476, 0.36, 0], [0.213, 0.263, 0.149], -side * 0.746);
    c.head.ear(vanilla, [side * 0.483, 0.385, 0.09], [0.182, 0.217, 0.102], -side * 0.746);
    c.head.bead(coffee, [side * 0.479, 0.352, 0.143], 0.109);
    c.head.oval(coffee, [side * 0.256, -0.031, 0.469], [0.12, 0.207, 0.058], side * 0.29, side * 0.41);
    c.head.oval(vanilla, [side * 0.246, 0.181, 0.466], [0.123, 0.063, 0.043], -side * 0.35, side * 0.39);
    c.head.oval(vanilla, [side * 0.452, -0.108, 0.366], [0.125, 0.244, 0.039], -side * 0.584, side * 0.77);
  }
  c.gaze(0.258, 0.073, "masked");
  c.muzzle();
  c.blush(0.45, -0.111, 0.401);
}

function snowFox(c: Character) {
  const silver = "#4d556d";
  const ice = "#b3cbd9";
  c.sweater("#657c9d", snow, silver);
  c.body.oval(ice, [0.227, 0.469, -0.292], [0.182, 0.152, 0.201]);
  c.body.oval((_, y) => y > 0.28 ? snow : ice, [0.51, 0.628, -0.424], [0.239, 0.562, 0.214], -0.804);
  c.head.oval(snow, [0, 0, 0], [0.592, 0.52, 0.535]);
  for (const side of sides) {
    c.head.ear((_, y) => y > 0.47 ? silver : snow, [side * 0.384, 0.494, 0], [0.17, 0.396, 0.151], -side * 0.338);
    c.head.ear("#eea4ac", [side * 0.394, 0.491, 0.112], [0.108, 0.213, 0.059], -side * 0.338);
    c.head.ear(snow, [side * 0.466, -0.103, 0.185], [0.144, 0.231, 0.164], -side * 1.149);
    c.head.oval(silver, [side * 0.319, 0.066, 0.445], [0.051, 0.016, 0.024], side * 0.623);
  }
  c.gaze(0.253);
  c.muzzle(silver, 0.17);
  c.blush(0.366, -0.09, 0.407);
}

function mochiPenguin(c: Character) {
  const ink = "#233354";
  const mango = "#ff9829";
  c.sweater(ink, ink, mango, true);
  if (c.outfit.top === "sweater") {
    c.body.oval(snow, [0, 0.572, 0.161], [0.301, 0.333, 0.212]);
    c.body.ring("#e7594e", [0, 0.9, 0], 0.339, 0.086, Math.PI / 2);
  }
  c.head.oval(ink, [0, 0, 0], [0.598, 0.568, 0.535]);
  c.head.oval(snow, [0, -0.06, 0.375], [0.46, 0.38, 0.2]);
  c.gaze(0.207);
  c.mouthHeight = -0.149;
  c.mouthDepth = 0.654;
  c.blush(0.345, -0.094, 0.514);
  c.head.oval(mango, [0, -0.106, 0.556], [0.122, 0.067, 0.102]);
  c.head.oval("#ed681b", [0, -0.149, 0.556], [0.086, 0.055, 0.069]);
}

function hootOwl(c: Character) {
  const chestnut = "#985336";
  c.sweater(chestnut, chestnut, gold);
  if (c.outfit.top === "sweater") {
    for (const y of [0.484, 0.607, 0.73]) {
      for (const x of [-0.142, 0, 0.142]) {
        c.body.oval(y === 0.607 ? "#edb468" : vanilla, [x, y, x ? 0.265 : 0.297], [0.087, 0.105, 0.047]);
      }
    }
  }
  c.scarfColor = pine;
  c.head.oval(chestnut, [0, 0, 0], [0.632, 0.543, 0.534]);
  for (const side of sides) {
    c.head.ear(chestnut, [side * 0.439, 0.354, 0], [0.144, 0.281, 0.109], -side * 0.781);
    c.head.oval(vanilla, [side * 0.238, -0.014, 0.36], [0.314, 0.342, 0.179], 0, side * 0.4);
  }
  c.head.ear(gold, [0, -0.149, 0.566], [0.079, 0.124, 0.078], Math.PI);
  c.gaze(0.246, 0.104);
  c.mouthHeight = -0.161;
  c.mouthDepth = 0.638;
  c.blush(0.347, -0.219, 0.444);
}

function hollyReindeer(c: Character) {
  const fawn = "#bb7447";
  const wood = "#764127";
  c.sweater(pine, wood, espresso);
  if (c.outfit.accessory === "scarf") c.body.bead(gold, [0, 0.787, 0.386], 0.083);
  c.body.bead(vanilla, [0, 0.448, -0.312], 0.107);
  c.head.oval(fawn, [0, 0, 0], [0.597, 0.546, 0.546]);
  for (const side of sides) {
    c.head.oval(fawn, [side * 0.566, 0.283, 0], [0.137, 0.23, 0.089], -side * 0.988);
    c.head.oval("#ffb789", [side * 0.589, 0.292, 0.061], [0.082, 0.13, 0.046], -side * 0.988);
    c.head.curve(wood, 0.062, [[side * 0.26, 0.422, 0], [side * 0.37, 0.64, 0], [side * 0.552, 0.739, 0], [side * 0.606, 0.897, 0]]);
    c.head.curve(wood, 0.054, [[side * 0.395, 0.663, 0], [side * 0.345, 0.791, 0], [side * 0.343, 0.915, 0]]);
    c.head.curve(wood, 0.045, [[side * 0.556, 0.743, 0], [side * 0.67, 0.737, 0], [side * 0.713, 0.777, 0]]);
    c.head.oval(vanilla, [side * 0.164, 0.226, 0.477], [0.036, 0.055, 0.019], side * 0.41);
  }
  c.head.oval(vanilla, [0, 0.291, 0.458], [0.038, 0.06, 0.02]);
  c.gaze(0.243);
  c.muzzle("#e32634");
  c.head.bead("#ec2134", [0, -0.047, 0.613], 0.102);
  c.head.bead("#ffc4a2", [-0.034, -0.009, 0.699], 0.021);
  c.blush(0.374);
}

function yuzuCapybara(c: Character) {
  const toast = "#cb8650";
  const coffee = "#704031";
  c.sweater("#4a8a82", coffee);
  if (c.outfit.top === "sweater") {
    c.body.ring(vanilla, [0, 0.872, 0], 0.325, 0.079, Math.PI / 2);
    c.buttons();
  }
  c.head.oval(toast, [0, 0, 0], [0.646, 0.51, 0.529]);
  for (const side of sides) {
    c.head.bead(coffee, [side * 0.443, 0.347, 0.017], 0.123);
    c.head.bead("#a1603c", [side * 0.441, 0.357, 0.089], 0.073);
  }
  c.gaze(0.296, 0.073, "relaxed");
  c.head.snout(coffee, [0, -0.136, 0.486], [0.222, 0.18, 0.143]);
  for (const side of sides) {
    c.head.oval(espresso, [side * 0.073, -0.063, 0.62], [0.022, 0.044, 0.015], -side * 0.67);
  }
  c.mouthHeight = -0.211;
  c.mouthDepth = 0.627;
  c.lips = new Shapes();
  c.lips.oval(espresso, [0, -0.211, 0.624], [0.078, 0.011, 0.014]);
  c.blush(0.401, -0.072);
}

function keroFrog(c: Character) {
  const pond = "#83be59";
  c.sweater("#ffb620", pond, "#b4681d");
  if (c.outfit.top === "sweater") {
    c.body.ring("#ffca38", [0, 0.839, 0], 0.378, 0.111, Math.PI / 2);
    c.body.oval("#df731e", [0, 0.562, 0.32], [0.021, 0.19, 0.019]);
    c.body.bead(espresso, [0, 0.656, 0.349], 0.037);
  }
  c.head.oval(pond, [0, -0.043, 0], [0.671, 0.464, 0.53]);
  c.head.oval("#fff4be", [0, -0.259, 0.254], [0.49, 0.224, 0.199]);
  for (const side of sides) {
    c.head.bead(pond, [side * 0.342, 0.289, 0.179], 0.248);
    c.head.bead(snow, [side * 0.342, 0.306, 0.288], 0.172);
    c.head.bead("#406134", [side * 0.059, 0.052, 0.517], 0.019);
  }
  c.gaze(0.331, 0.097);
  c.blush(0.421, -0.038, 0.415);
  c.mouthHeight = -0.153;
  c.mouthDepth = 0.524;
  c.lips = new Shapes();
  c.lips.curve("#452b23", 0.017, [[-0.256, -0.067, 0.492], [-0.141, -0.14, 0.512], [0, -0.157, 0.52], [0.141, -0.14, 0.512], [0.256, -0.067, 0.492]]);
}

function polarBear(c: Character) {
  const ocean = "#24517e";
  c.sweater(ocean, snow, "#503740");
  c.body.bead(snow, [0, 0.47, -0.3], 0.134);
  if (c.outfit.top === "sweater") {
    for (const y of [0.821, 0.903]) {
      c.body.ring("#4682ab", [0, y, 0], 0.316, 0.075, Math.PI / 2);
    }
    for (let i = -6; i < 6; i++) {
      const angle = i * Math.PI / 6;
      c.body.oval(i % 2 ? berry : snow, [0.359 * Math.sin(angle), 0.591, 0.318 * Math.cos(angle)], [0.051, 0.089, 0.015], 0, angle);
      for (const y of [0.48, 0.702]) {
        c.body.bead(snow, [0.343 * Math.sin(angle), y, 0.308 * Math.cos(angle)], 0.025);
      }
    }
  }
  c.head.oval(snow, [0, 0, 0], [0.636, 0.56, 0.543]);
  c.roundEars(snow, "#eaaea0");
  c.gaze(0.235);
  c.muzzle(espresso, 0.234);
  c.blush();
}

const sculptors = {
  "honey-bear": honeyBear,
  "mochi-bunny": mochiBunny,
  "yuzu-shiba": yuzuShiba,
  "matcha-calico": matchaCalico,
  "cinnamon-red-panda": cinnamonPanda,
  "snow-fox": snowFox,
  "mochi-penguin": mochiPenguin,
  "hoot-owl": hootOwl,
  "holly-reindeer": hollyReindeer,
  "yuzu-capybara": yuzuCapybara,
  "kero-frog": keroFrog,
  "polar-bear": polarBear,
} satisfies Record<AvatarId, (character: Character, sweater: string, hat: string) => void>;

export function createCharacter(id: AvatarId, sweater: string, hat: string, options?: Outfit) {
  const outfit = resolveOutfit(id, options);
  const character = new Character(id, outfit, sweater);
  sculptors[id](character, sweater, hat);
  addHat(character.head, id, outfit.hat, hat);
  const tint = id === "snow-fox" && outfit.top === "capelet" ? "#7169a0" : sweater;
  addTop(character.body, outfit.top, tint, outfit.accessory);
  addNeckwear(character.body, outfit.accessory, character.scarfColor, character.scarfTrim);
  const mouth = new Shapes();
  mouth.oval("#411b29", [0, 0, 0], [0.102, 0.076, 0.025]);
  mouth.oval("#ff7382", [0, -0.034, 0.018], [0.061, 0.029, 0.011]);
  const { idle, smile, wink, sleepy, squint, sparkle, heart } = character.eyes;
  return {
    body: character.body.build(),
    head: character.head.build(),
    eyes: {
      idle: idle.build(), smile: smile.build(), wink: wink.build(), sleepy: sleepy.build(),
      squint: squint.build(), sparkle: sparkle.build(), heart: heart.build(),
    },
    lips: character.lips?.build(),
    mouth: mouth.build(),
    mouthHeight: character.mouthHeight,
    mouthDepth: character.mouthDepth,
    sleeve: character.sleeve.build(),
    paw: character.paw.build(),
    flippers: character.flippers,
    feet: character.feet.build(),
    eyeHeight: character.eyeHeight,
  };
}

export function disposeCharacter(model: ReturnType<typeof createCharacter>) {
  for (const geometry of Object.values(model.eyes)) geometry.dispose();
  model.lips?.dispose();
  model.mouth.dispose();
  model.body.dispose();
  model.head.dispose();
  model.sleeve.dispose();
  model.paw.dispose();
  model.feet.dispose();
}

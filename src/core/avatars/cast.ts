import { Shapes } from "./shapes";
import type { AvatarId } from "./catalog";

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
  eyes = new Shapes();
  smile = new Shapes();
  body = new Shapes();
  feet = new Shapes();
  sleeve = new Shapes();
  paw = new Shapes();
  flippers = false;
  eyeHeight = 0;

  gaze(spacing = 0.25, depth = 0.5, height = 0.02, size = 0.073) {
    this.eyeHeight = height;
    for (const side of sides) {
      const x = side * spacing;
      this.eyes.oval("#25191d", [x, 0, depth], [size, size * 1.23, size * 0.66], 0, side * 0.33);
      this.eyes.bead("white", [x - size * 0.22, size * 0.4, depth + size * 0.55], size * 0.27);
      this.smile.curve(espresso, size * 0.21, [
        [x - size, 0, depth + 0.018 + side * size * 0.36],
        [x, size * 0.6, depth + 0.02],
        [x + size, 0, depth + 0.018 - side * size * 0.36],
      ]);
    }
  }

  blush(x = 0.383, y = -0.105, z = 0.419) {
    for (const side of sides) {
      this.head.oval(rose, [side * x, y, z], [0.088, 0.046, 0.029], 0, side * 0.63);
    }
  }

  muzzle(nose = espresso, width = 0.205) {
    this.head.oval(vanilla, [0, -0.117, 0.501], [width, 0.151, 0.098]);
    this.head.oval(nose, [0, -0.064, 0.598], [0.074, 0.05, 0.043]);
    this.head.oval(espresso, [0, -0.123, 0.599], [0.01, 0.039, 0.01]);
    for (const side of sides) {
      this.head.curve(espresso, 0.011, [[0, -0.15, 0.6], [side * 0.045, -0.169, 0.593], [side * 0.083, -0.147, 0.586]]);
    }
  }

  roundEars(fur: string, inner: string) {
    for (const side of sides) {
      this.head.bead(fur, [side * 0.491, 0.33, 0], 0.208);
      this.head.oval(inner, [side * 0.511, 0.344, 0.149], [0.133, 0.133, 0.061]);
    }
  }

  muffs(color: string) {
    this.head.ring(color, [0, 0.022, -0.028], 0.585, 0.046);
    for (const side of sides) {
      this.head.oval(color, [side * 0.608, 0.02, 0.01], [0.145, 0.204, 0.204]);
      this.head.oval(vanilla, [side * 0.727, 0.02, 0.01], [0.036, 0.115, 0.115]);
    }
  }

  sweater(color: string, paw: string, boot = "#754033", flippers = false) {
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

  scarf(color: string, trim = vanilla) {
    this.body.oval(color, [0, 0.911, 0], [0.431, 0.142, 0.415]);
    this.body.oval((_, y) => {
      const stripe = Math.abs(y + 0.64) < 0.09 || Math.abs(y + 0.36) < 0.09;
      return stripe ? trim : color;
    }, [-0.192, 0.713, 0.298], [0.103, 0.243, 0.064], -0.32);
  }

  buttons() {
    for (const y of [0.51, 0.675]) this.body.bead(gold, [0, y, 0.321], 0.036);
  }
}

function honeyBear(c: Character, sweater: string, hat: string) {
  const fur = "#e4a460";
  c.sweater(sweater, fur);
  c.scarf(vanilla, hat);
  c.buttons();
  c.body.bead(fur, [0, 0.47, -0.3], 0.135);
  c.head.oval(fur, [0, 0, 0], [0.627, 0.551, 0.539]);
  c.roundEars(fur, "#a95736");
  c.gaze();
  c.muzzle();
  c.blush();
  c.head.oval(hat, [0, 0.373, 0], [0.505, 0.351, 0.491]);
  c.head.ring(hat, [0, 0.324, 0], 0.471, 0.09, Math.PI / 2);
  for (let i = 0; i < 32; i++) {
    const angle = i * Math.PI / 16;
    c.head.oval(hat, [0.53 * Math.sin(angle), 0.324, 0.53 * Math.cos(angle)], [0.042, 0.076, 0.034], 0, angle);
  }
  c.head.bead(vanilla, [0, 0.788, 0], 0.157);
  c.head.oval(vanilla, [0.172, 0.328, 0.539], [0.074, 0.057, 0.019], 0, 0.3);
}

function mochiBunny(c: Character) {
  c.sweater("#da7384", snow, "#983c56");
  c.body.bead(snow, [0, 0.445, -0.319], 0.167);
  c.body.ring(vanilla, [0, 0.86, 0], 0.32, 0.068, Math.PI / 2);
  for (const x of [-0.16, 0, 0.16]) {
    for (const y of [0.5, 0.601, 0.702]) {
      for (const side of sides) {
        c.body.oval("#ffc6bc", [x + side * 0.028, y, x ? 0.284 : 0.319], [0.024, 0.06, 0.017], -side * 0.52);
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
  for (const side of sides) {
    c.head.oval(berry, [-0.282 + side * 0.095, 0.429, 0.23], [0.085, 0.103, 0.055], side * 0.34);
  }
  c.head.bead(gold, [-0.282, 0.429, 0.269], 0.056);
  c.gaze(0.239);
  c.blush(0.368);
  c.muzzle("#b4565b", 0.158);
}

function yuzuShiba(c: Character) {
  const fur = "#ec903d";
  c.sweater("#386981", fur);
  c.scarf(berry, gold);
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
  c.body.ring(berry, [0, 0.855, 0], 0.314, 0.049, Math.PI / 2);
  c.body.bead(gold, [0, 0.777, 0.35], 0.082);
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
  c.head.oval(pine, [-0.077, 0.45, 0.103], [0.392, 0.147, 0.346], 0.18);
  c.head.bead(pine, [-0.108, 0.596, 0.099], 0.057);
  c.head.bead(gold, [0.107, 0.449, 0.395], 0.047);
  c.gaze();
  c.muzzle("#aa4b51", 0.159);
  c.blush();
}

function cinnamonPanda(c: Character) {
  const rust = "#c24a28";
  const coffee = "#552d29";
  c.sweater(coffee, coffee, coffee);
  c.scarf("#399688");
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
  c.gaze(0.258, 0.524);
  c.muzzle();
  c.blush(0.45, -0.111, 0.401);
}

function snowFox(c: Character) {
  const silver = "#4d556d";
  const ice = "#b3cbd9";
  c.sweater("#657c9d", snow, silver);
  c.body.oval(ice, [0.227, 0.469, -0.292], [0.182, 0.152, 0.201]);
  c.body.oval((_, y) => y > 0.28 ? snow : ice, [0.51, 0.628, -0.424], [0.239, 0.562, 0.214], -0.804);
  c.body.oval("#7169a0", [0, 0.738, 0], [0.509, 0.275, 0.379]);
  for (let i = 0; i < 18; i++) {
    const angle = i * Math.PI / 9;
    c.body.bead(snow, [0.441 * Math.sin(angle), 0.622, 0.325 * Math.cos(angle)], 0.084);
  }
  c.body.bead(gold, [0, 0.795, 0.383], 0.061);
  c.head.oval(snow, [0, 0, 0], [0.592, 0.52, 0.535]);
  for (const side of sides) {
    c.head.ear((_, y) => y > 0.47 ? silver : snow, [side * 0.384, 0.494, 0], [0.17, 0.396, 0.151], -side * 0.338);
    c.head.ear("#eea4ac", [side * 0.394, 0.491, 0.112], [0.108, 0.213, 0.059], -side * 0.338);
    c.head.ear(snow, [side * 0.466, -0.103, 0.185], [0.144, 0.231, 0.164], -side * 1.149);
    c.head.oval(silver, [side * 0.319, 0.066, 0.445], [0.051, 0.016, 0.024], side * 0.623);
  }
  c.gaze(0.253, 0.486);
  c.muzzle(silver, 0.17);
  c.blush(0.366, -0.09, 0.407);
}

function mochiPenguin(c: Character) {
  const ink = "#233354";
  const mango = "#ff9829";
  c.sweater(ink, ink, mango, true);
  c.body.oval(snow, [0, 0.572, 0.161], [0.301, 0.333, 0.212]);
  c.body.ring("#e7594e", [0, 0.9, 0], 0.339, 0.086, Math.PI / 2);
  c.head.oval(ink, [0, 0, 0], [0.598, 0.568, 0.535]);
  for (const side of sides) {
    c.head.oval(snow, [side * 0.191, -0.091, 0.373], [0.297, 0.379, 0.181], -side * 0.22, side * 0.28);
  }
  c.muffs("#eb5144");
  c.gaze(0.207, 0.545);
  c.blush(0.345, -0.094, 0.514);
  c.head.oval(mango, [0, -0.106, 0.556], [0.122, 0.067, 0.102]);
  c.head.oval("#ed681b", [0, -0.149, 0.556], [0.086, 0.055, 0.069]);
}

function hootOwl(c: Character) {
  const chestnut = "#985336";
  c.sweater(chestnut, chestnut, gold);
  for (const y of [0.484, 0.607, 0.73]) {
    for (const x of [-0.142, 0, 0.142]) {
      c.body.oval(y === 0.607 ? "#edb468" : vanilla, [x, y, x ? 0.265 : 0.297], [0.087, 0.105, 0.047]);
    }
  }
  c.scarf(pine, gold);
  c.head.oval(chestnut, [0, 0, 0], [0.632, 0.543, 0.534]);
  for (const side of sides) {
    c.head.ear(chestnut, [side * 0.439, 0.354, 0], [0.144, 0.281, 0.109], -side * 0.781);
    c.head.oval(vanilla, [side * 0.238, -0.014, 0.36], [0.314, 0.342, 0.179], 0, side * 0.4);
    c.head.ring("#673422", [side * 0.24, 0.016, 0.549], 0.212, 0.028, 0, side * 0.369);
    c.head.ring(gold, [side * 0.24, 0.016, 0.571], 0.213, 0.012, 0, side * 0.369);
  }
  c.head.oval("#673422", [0, 0.02, 0.627], [0.054, 0.021, 0.023]);
  c.head.ear(gold, [0, -0.149, 0.566], [0.079, 0.124, 0.078], Math.PI);
  c.gaze(0.246, 0.533, 0.012, 0.104);
  c.blush(0.347, -0.219, 0.444);
}

function hollyReindeer(c: Character) {
  const fawn = "#bb7447";
  const wood = "#764127";
  c.sweater(pine, wood, espresso);
  c.scarf(berry);
  c.body.bead(gold, [0, 0.787, 0.386], 0.083);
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
  c.body.ring(vanilla, [0, 0.872, 0], 0.325, 0.079, Math.PI / 2);
  c.buttons();
  c.head.oval(toast, [0, 0, 0], [0.646, 0.51, 0.529]);
  for (const side of sides) {
    c.head.bead(coffee, [side * 0.443, 0.347, 0.017], 0.123);
    c.head.bead("#a1603c", [side * 0.441, 0.357, 0.089], 0.073);
    c.eyes.curve(espresso, 0.022, [[side * 0.225, 0, 0.502], [side * 0.296, -0.015, 0.48], [side * 0.353, 0, 0.447]]);
    c.smile.curve(espresso, 0.022, [[side * 0.225, 0, 0.502], [side * 0.296, 0.04, 0.48], [side * 0.353, 0, 0.447]]);
  }
  c.eyeHeight = 0.046;
  c.head.snout(coffee, [0, -0.136, 0.486], [0.222, 0.18, 0.143]);
  for (const side of sides) {
    c.head.oval(espresso, [side * 0.073, -0.063, 0.62], [0.022, 0.044, 0.015], -side * 0.67);
  }
  c.head.oval(espresso, [0, -0.211, 0.624], [0.078, 0.011, 0.014]);
  c.blush(0.401, -0.072);
  c.head.oval("#ffa50f", [0, 0.651, 0], [0.211, 0.182, 0.208]);
  c.head.bead("#fee58c", [-0.091, 0.7, 0.177], 0.023);
  c.head.oval(pine, [0.097, 0.851, 0], [0.119, 0.044, 0.068], 0.407);
  c.head.oval("#675528", [0, 0.825, 0], [0.022, 0.056, 0.022], 0.16);
}

function keroFrog(c: Character) {
  const pond = "#83be59";
  c.sweater("#ffb620", pond, "#b4681d");
  c.body.ring("#ffca38", [0, 0.839, 0], 0.378, 0.111, Math.PI / 2);
  c.body.oval("#df731e", [0, 0.562, 0.32], [0.021, 0.19, 0.019]);
  c.body.bead(espresso, [0, 0.656, 0.349], 0.037);
  c.head.oval(pond, [0, -0.043, 0], [0.671, 0.464, 0.53]);
  c.head.oval("#fff4be", [0, -0.259, 0.254], [0.49, 0.224, 0.199]);
  for (const side of sides) {
    c.head.bead(pond, [side * 0.342, 0.289, 0.179], 0.248);
    c.head.bead(snow, [side * 0.342, 0.306, 0.288], 0.172);
    c.head.bead("#406134", [side * 0.059, 0.052, 0.517], 0.019);
  }
  c.gaze(0.331, 0.452, 0.298, 0.097);
  c.blush(0.421, -0.038, 0.415);
  c.head.curve("#452b23", 0.017, [[-0.256, -0.067, 0.492], [-0.141, -0.14, 0.512], [0, -0.157, 0.52], [0.141, -0.14, 0.512], [0.256, -0.067, 0.492]]);
}

function polarBear(c: Character) {
  const ocean = "#24517e";
  c.sweater(ocean, snow, "#503740");
  c.body.bead(snow, [0, 0.47, -0.3], 0.134);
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
  c.head.oval(snow, [0, 0, 0], [0.636, 0.56, 0.543]);
  c.roundEars(snow, "#eaaea0");
  c.muffs("#5489b6");
  c.gaze(0.235, 0.51);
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

export function createCharacter(id: AvatarId, sweater: string, hat: string) {
  const character = new Character();
  sculptors[id](character, sweater, hat);
  return {
    body: character.body.build(),
    head: character.head.build(),
    eyes: character.eyes.build(),
    smile: character.smile.build(),
    sleeve: character.sleeve.build(),
    paw: character.paw.build(),
    flippers: character.flippers,
    feet: character.feet.build(),
    eyeHeight: character.eyeHeight,
  };
}

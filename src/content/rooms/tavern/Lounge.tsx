import { Scenery, usePainting, type Model } from "./model";
import { kilim } from "./textiles";
import { bonsai, ficus, fireplace, library } from "./decor";
import { book, brass, cream, honey, pine, plant, red, walnut } from "./props";
import {
  alcove, bookcase, coffeeTable as lowTable, communal, cornerPlant, hearthTable, ledge, origin, plants,
  sofas, tables, teaTable, tree as fir,
} from "./layout";

function sofa(m: Model, layout: (typeof sofas)[number]) {
  const fabric = {
    evening: ["#496243", "#81934d", "#708747"],
    morning: ["#91a586", "#f2dfb9", "#c3d3ac"],
    holiday: ["#702733", "#bf4240", "#a72938"],
  }[m.style];
  const { width, cushions, cushionWidth } = layout;
  const edge = width / 2;
  m.shadow(0, 0, width + 1.45, 2.55, 0.034);
  for (const side of [-1, 1]) {
    for (const end of [-1, 1]) m.add("drum", walnut, [side * (edge - 0.32), 0.16, end * 0.52], [0.085, 0.32, 0.085]);
    m.add("cushion", fabric[0], [side * (edge - 0.16), 0.65, 0], [0.32, 0.9, 1.48]);
  }
  m.add("box", walnut, [0, 0.272, 0], [width - 0.22, 0.142, 1.3]);
  m.add("cushion", fabric[0], [0, 0.9, -0.537], [width - 0.17, 1.29, 0.385], [-0.12, 0, 0]);
  for (const x of cushions) {
    m.add("cushion", fabric[1], [x, 0.492, 0.133], [cushionWidth, 0.331, 1.218]);
    m.add("cushion", fabric[2], [x, 1.081, -0.383], [cushionWidth, 1.057, 0.419], [-0.155, 0, 0]);
    m.add("ball", "#556832", [x, 1.16, -0.18], [0.043, 0.043, 0.027]);
  }
  for (const sign of [-1, 1]) {
    m.group([(edge - 0.54) * sign, 0.95, -0.038], -sign * 0.62, () => {
      m.add(
        "cushion",
        sign > 0 ? (m.style === "holiday" ? pine : "#cc623c") : "#e8b664",
        [0, 0, 0],
        [0.644, 0.649, 0.247],
        [-0.18, 0, sign * -0.185],
      );
      for (const x of [-0.11, 0, 0.11])
        m.add("box", cream, [x, 0, 0.122], [0.035, 0.45, 0.019], [-0.18, 0, sign * -0.185]);
    });
  }
}

function coffeeTable(m: Model, quilt = false) {
  m.shadow(0, 0, 3.5, 1.8, 0.035);
  for (const x of [-1.03, 1.03]) {
    for (const z of [-0.39, 0.39]) m.rod(walnut, [x, 0, z], [x * 0.89, 0.576, z], 0.062);
  }
  m.add("box", walnut, [0, 0.258, 0], [2.151, 0.08, 0.87]);
  if (quilt) {
    // A quilt tucked under the walnut top, with a stitched double border.
    const wool = m.style === "holiday" ? "#a63332" : "#46635b";
    m.add("cushion", wool, [0, 0.32, 0], [2.49, 0.55, 1.06]);
    for (const y of [0.14, 0.2]) m.add("box", "#ebbd80", [0, y, 0], [2.49, 0.018, 1.07]);
  }
  m.add("cushion", "#995534", [0, 0.62, 0], [2.56, 0.154, 1.08]);
  m.add("cushion", m.style === "morning" ? "#efc990" : "#c3834c", [0, 0.7, 0], [2.53, 0.054, 1.056]);
  if (quilt) {
    plant(m, 0, 0.73, 0.29, 0.41, cream);
    return;
  }
  m.group([0, 0.73, 0], 0.26, () => {
    book(m, -0.16, 0, 0, red);
    book(m, -0.12, 0.15, 0, pine);
  });
}

function bistro(m: Model) {
  m.shadow(0, 0, 2.64, 2.64);
  m.add("drum", walnut, [0, 0.055, 0], [0.5, 0.094, 0.5]);
  m.add("drum", walnut, [0, 0.5, 0], [0.126, 0.95, 0.126]);
  m.add("drum", walnut, [0, 0.92, 0], [1, 0.135, 1]);
  m.add("drum", m.style === "morning" ? "#edc993" : "#d18e57", [0, 1, 0], [1.016, 0.095, 1.016]);
}

function tree(m: Model) {
  m.shadow(0, 0, 3.6, 3.2);
  m.add("drum", walnut, [0, 0.34, 0], [0.18, 0.68, 0.18]);
  for (let row = 0; row < 5; row++) {
    const y = 0.46 + row * 0.485;
    const r = 1.06 - row * 0.16;
    const needles = ["#214736", "#28533c", "#3c6041", "#376448", "#517a48"][row];
    m.add("cone", needles, [0, y + 0.53, 0], [r, 1.24, r]);
    for (let i = 0; i < 18; i++) {
      const angle = (i * Math.PI) / 9 + row * 0.4;
      m.group([0, 0, 0], angle, () => {
        m.add("ball", needles, [0, y + 0.164, r * 0.771], [r * 0.207, 0.441, r * 0.111], [-0.58, 0, 0]);
        const size = 0.106 - row * 0.007;
        if (i % 3 === 0)
          m.add("ball", [red, brass, "#ffe19b"][(i / 3 + row) % 3], [0, y + 0.04, r], [size, size, size]);
        m.lamp([0, y + 0.17 + 0.11 * Math.sin(angle * 3), r * 0.955], 0.033, 0.368);
      });
    }
  }
  for (let i = 0; i < 5; i++) {
    const a = (2 * Math.PI * i) / 5;
    m.add(
      "bulb",
      "#ffdd75",
      [Math.sin(a) * 0.126, 3.595 + Math.cos(a) * 0.126, 0],
      [0.082, 0.175, 0.07],
      [0, 0, -a],
    );
  }
  m.lamp([0, 3.59, 0.1], 0.12, 1.32);
  for (let i = 0; i < 4; i++) {
    m.group([(i - 1.5) * 0.58, 0, 0.945 - (i % 2) * 0.43], i * 0.25, () => {
      const h = i % 2 === 0 ? 0.36 : 0.505;
      m.add("box", [red, honey, cream, red][i], [0, h / 2, 0], [0.49, h, 0.48]);
      for (const yaw of [0, Math.PI / 2])
        m.add("box", i === 2 ? red : cream, [0, h / 2, 0], [0.086, h + 0.014, 0.5], [0, yaw, 0]);
      for (const sign of [-1, 1])
        m.add("ring", brass, [sign * 0.056, h + 0.049, 0], [0.066, 0.036, 0.112], [0, 0, sign * 0.55]);
    });
  }
}

function oakTable(m: Model) {
  const { width, depth } = communal;
  m.shadow(0, 0, width + 1.2, depth + 1.2);
  m.add("box", walnut, [0, 0.29, 0], [4.84, 0.14, 0.12]);
  for (const side of [-1, 1]) {
    const x = side * 2.34;
    m.add("box", walnut, [x, 0.11, 0], [0.26, 0.19, 1.35]);
    for (const z of [-0.53, 0.53]) {
      m.add("box", "#925336", [x, 0.52, z], [0.21, 0.84, 0.2], [z * -0.44, 0, 0]);
      m.add("box", brass, [x, 0.203, z * 1.12], [0.22, 0.042, 0.21]);
    }
  }
  m.add("box", walnut, [0, 0.888, 0], [width - 0.09, 0.091, depth - 0.09]);
  // Four sawn boards and short streaks of grain along the length.
  for (let i = 0; i < 4; i++) {
    const z = (i - 1.5) * depth / 4;
    const oak = ["#da9c5c", "#e9b573", "#dfa665", "#ebba78"][i];
    m.add("box", oak, [0, 0.978, z], [width, 0.144, depth / 4 - 0.008]);
    for (let j = 0; j < 9; j++) {
      const x = 2.31 * Math.cos(i * 5 + j * 11);
      m.add("box", j % 2 ? "#cc8f59" : "#f6cb8b", [x, 1.051, z + (j - 4) * 0.04],
        [1.05 + 0.48 * Math.sin(x * 4), 0.002, 0.009]);
    }
  }
  for (const x of [-2.91, 2.91]) {
    plant(m, x, 1.05, 0, 0.48, pine);
  }
}

function windowCounter(m: Model) {
  const { width, depth } = ledge;
  m.add("box", walnut, [0, 0.53, -0.23], [width - 0.16, 1.06, 0.31]);
  m.add("box", walnut, [0, 1.085, 0], [width, 0.14, depth]);
  m.add("box", "#9c603d", [0, 1.157, 0], [width, 0.046, depth]);
  m.add("box", brass, [0, 1.11, depth / 2], [width, 0.016, 0.012]);
  m.rod(brass, [-4.32, 0.26, 0.39], [4.32, 0.26, 0.39], 0.043);
  for (const x of [-4.32, -1.8, 1.8, 4.32]) {
    m.add("box", walnut, [x, 0.52, 0], [0.124, 1.04, 0.8]);
  }
  m.group([0.29 - width / 2, 1.18, -0.09], 0, () => bonsai(m), 0.62);
  plant(m, width / 2 - 0.24, 1.18, 0, 0.51, "#bf6844");
}

// A pair of framed records above the slatted listening corner.
function listeningWall(m: Model) {
  m.add("box", "#452920", [0, 2.84, 0], [7.2, 3.28, 0.11]);
  for (let i = -19; i <= 19; i++) {
    m.add("box", i % 3 ? "#a3603c" : "#bc7849", [i * 0.182, 2.84, 0.11], [0.115, 3.27, 0.13]);
  }
  for (const side of [-1, 1]) {
    m.group([side * 0.98, 2.94, 0.21], 0, () => {
      m.add("box", walnut, [0, 0, 0], [1.5, 1.58, 0.08]);
      m.add("box", cream, [0, 0, 0.044], [1.39, 1.47, 0.018]);
      m.add("drum", "#352934", [0, 0, 0.061], [0.56, 0.023, 0.56], [Math.PI / 2, 0, 0]);
      m.add("drum", side > 0 ? red : pine, [0, 0, 0.079], [0.2, 0.022, 0.2], [Math.PI / 2, 0, 0]);
      m.add("ball", brass, [0, 0, 0.092], [0.039, 0.039, 0.012]);
    });
  }
}

const rugs = [
  { x: -12.94, z: -1.04, width: 6.26, depth: 5.62 },
  { x: -11.52, z: 8.63, width: 7.68, depth: 5.29 },
  { x: 4, z: 8.97, width: 5.68, depth: 4.29 },
];

function lounge(m: Model) {
  for (const layout of sofas) {
    m.group(origin(layout), layout.rotationY, () => sofa(m, layout));
  }
  m.group(origin(communal), 0, () => oakTable(m));
  m.group(origin(bookcase), bookcase.rotationY, () => library(m));
  m.group([-16.21, 0, 8.9], Math.PI / 2, () => listeningWall(m));
  for (const table of [hearthTable, teaTable]) {
    m.group(origin(table), table.rotationY, () => coffeeTable(m, true));
  }
  m.group(origin(lowTable), lowTable.rotationY, () => coffeeTable(m));
  m.group(origin(alcove), alcove.rotationY, () => {
    const oak = m.style === "morning";
    m.add("box", walnut, [0, 0.09, 0], [alcove.width, 0.18, alcove.depth]);
    m.add("box", oak ? cream : honey, [0, 0.2, 0], [alcove.width, 0.04, alcove.depth]);
    if (m.style === "holiday") {
      m.group([0, 0.22, -0.21], 0, () => fireplace(m), 0.85);
    } else if (oak) {
      m.group([0, 0.22, -0.1], 0, () => ficus(m));
      plant(m, 0.78, 0.22, 0.32, 0.59, "#a76547");
    } else {
      m.group([0, 0.22, 0.06], 0, () => library(m), 1.18);
    }
  });
  if (m.style === "holiday") m.group(origin(fir), 0, () => tree(m), 0.8);
  else plant(m, fir.x, 0, fir.z, 1.66, "#ad5b39");
  if (m.style === "morning") m.group(origin(cornerPlant), 0, () => ficus(m), 0.85);
  else plant(m, cornerPlant.x, 0, cornerPlant.z, 1.15, "#a76547");
  for (const table of tables) m.group(origin(table), table.rotationY, () => bistro(m));
  for (const pot of plants) plant(m, pot.x, 0, pot.z, pot.scale, pot.color);
  m.group(origin(ledge), 0, () => windowCounter(m));
  for (const rug of rugs) {
    for (let dx = -rug.width / 2 + 0.08; dx < rug.width / 2; dx += 0.094) {
      for (const sign of [-1, 1]) {
        m.add("box", "#e7c69a", [rug.x + dx, 0.02, rug.z + sign * rug.depth / 2], [0.05, 0.013, 0.166]);
      }
    }
  }
}

export function Lounge() {
  const rug = usePainting(kilim);
  return (
    <>
      {rugs.map(({ x, z, width, depth }) => (
        <mesh key={x} position={[x, 0.019, z]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
          <planeGeometry args={[width, depth]} />
          <meshStandardMaterial map={rug} />
        </mesh>
      ))}
      <Scenery build={lounge} />
    </>
  );
}

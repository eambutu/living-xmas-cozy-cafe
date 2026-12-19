import { Scenery, usePainting, type Model } from "./model";
import { kilim } from "./textiles";
import { bonsai, candle, ficus, fireplace, library } from "./decor";
import { book, brass, cream, cup, honey, pine, plant, red, stool, walnut } from "./props";
import {
  alcove, chairOffset, coffeeTable as lowTable, cornerPlant, ledge, origin, plants,
  sofas, tables, tree as fir, windowStools,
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

function coffeeTable(m: Model) {
  m.shadow(0, 0, 3.5, 1.8, 0.035);
  for (const x of [-1.03, 1.03]) {
    for (const z of [-0.39, 0.39]) m.rod(walnut, [x, 0, z], [x * 0.89, 0.576, z], 0.062);
  }
  m.add("box", walnut, [0, 0.258, 0], [2.151, 0.08, 0.87]);
  m.add("cushion", "#995534", [0, 0.62, 0], [2.56, 0.154, 1.08]);
  m.add("cushion", m.style === "morning" ? "#efc990" : "#c3834c", [0, 0.7, 0], [2.53, 0.054, 1.056]);
  cup(m, -0.8, 0.728, 0.12, pine);
  cup(m, 0.86, 0.728, -0.11);
  m.group([0, 0.73, 0], 0.26, () => {
    book(m, -0.16, 0, 0, red);
    book(m, -0.12, 0.15, 0, pine);
    if (m.style === "holiday") candle(m, 0.35, 0, -0.123, 0.34);
    else plant(m, 0.35, 0, -0.123, 0.35);
  });
}

function bistro(m: Model) {
  m.shadow(0, 0, 2.64, 2.64);
  m.add("drum", walnut, [0, 0.055, 0], [0.5, 0.094, 0.5]);
  m.add("drum", walnut, [0, 0.5, 0], [0.126, 0.95, 0.126]);
  m.add("drum", walnut, [0, 0.92, 0], [1, 0.135, 1]);
  m.add("drum", m.style === "morning" ? "#edc993" : "#d18e57", [0, 1, 0], [1.016, 0.095, 1.016]);
  cup(m, 0.49, 1.05, 0.162);
  cup(m, -0.52, 1.05, -0.131, red);
  if (m.style === "holiday") candle(m, 0, 1.05, -0.425, 0.48);
  else plant(m, 0, 1.05, -0.425, 0.37, pine);
  m.add("drum", cream, [0, 1.074, 0.328], [0.259, 0.034, 0.259]);
  for (let i = 0; i < 3; i++)
    m.add(
      "ball",
      i === 1 ? "#804129" : "#d68d45",
      [(i - 1) * 0.12, 1.14, 0.32],
      [0.111, 0.064, 0.13],
      [0, 0, -0.27],
    );
  for (const sign of [-1, 1]) {
    m.group([sign * chairOffset, 0, 0], -sign * 1.47, () => {
      stool(m, 0, 0, m.style === "morning" ? "#739568" : red);
      for (let i = -2; i <= 2; i++)
        m.rod(walnut, [i * 0.132, 0.64, -0.224], [i * 0.14, 1.403, -0.369], 0.037);
      m.add("cushion", "#895033", [0, 1.416, -0.37], [0.78, 0.226, 0.101]);
    });
  }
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

function lounge(m: Model) {
  for (const layout of sofas) {
    m.group(origin(layout), layout.rotationY, () => sofa(m, layout));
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
  m.add("box", walnut, [ledge.x, 0.539, ledge.z], [ledge.width - 0.2, 1.081, 0.753]);
  m.add("box", m.style === "morning" ? "#edc993" : honey, [ledge.x, 1.11, ledge.z], [ledge.width, 0.125, ledge.depth]);
  if (m.style === "morning") m.group([-6.67, 1.18, -5.75], 0, () => bonsai(m));
  if (m.style === "evening") plant(m, -6.834, 1.18, -5.75, 0.89);
  plant(m, -5.21, 1.18, -5.76, 0.418, "#bf6844");
  for (const { x, z } of windowStools) {
    cup(m, x, 1.18, -5.79);
    stool(m, x, z, "#875331");
  }
  for (let x = -6.65; x < -1.8; x += 0.094) {
    for (const z of [-1.965, 1.865]) m.add("box", "#e7c69a", [x, 0.02, z], [0.05, 0.013, 0.166]);
  }
}

export function Lounge() {
  const rug = usePainting(kilim);
  return (
    <>
      <mesh position={[-4.25, 0.019, -0.05]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[5, 3.75]} />
        <meshStandardMaterial map={rug} />
      </mesh>
      <Scenery build={lounge} />
    </>
  );
}

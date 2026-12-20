import { Scenery, type Model } from "../tavern/model";

function stairs(m: Model, up: boolean) {
  const wood = up ? "#243550" : "#683b29";
  const trim = up ? "#ffc879" : "#72fff1";
  m.add("cushion", wood, [0, 1.5, 0], [2.05, 3.12, 0.32]);
  m.add("cushion", "#be8953", [0, 1.43, 0.12], [1.85, 2.87, 0.16]);
  m.add("cushion", "#101934", [0, 1.38, 0.18], [1.66, 2.8, 0.1]);
  for (const s of [-1, 1]) {
    m.add("glow", trim, [s * 0.89, 1.42, 0.19], [0.04, 2.17, 0.05]);
    for (let i = 0; i < 2; i++) {
      const y = 1.84 + i * 0.34;
      m.add("glow", trim, [s * 0.21, y, 0.245], [0.49, 0.091, 0.03], [0, 0, s * (up ? -0.52 : 0.52)]);
    }
  }
  for (let i = 0; i < 6; i++) {
    const width = 1.54 - i * 0.16;
    m.add("box", wood, [0, 0.11 + 0.18 * i, 0.32 - 0.015 * i], [width, 0.18, 0.06]);
    m.add("glow", trim, [0, 0.18 + 0.18 * i, 0.35 - 0.015 * i], [width, 0.024, 0.03]);
  }
  m.add("box", wood, [0, 0.016, 0.57], [1.83, 0.03, 0.94]);
  for (const side of [-1, 1]) m.add("glow", trim, [side * 0.85, 0.036, 0.57], [0.025, 0.01, 0.83]);
  m.add("haze", trim, [0, 1.99, 0.32], [1.5, 1, 1]);
}

const down = (m: Model) => stairs(m, false);
const up = (m: Model) => stairs(m, true);
export function Hatch() {
  return <Scenery build={down} />;
}
export function Upstairs() {
  return <Scenery build={up} />;
}

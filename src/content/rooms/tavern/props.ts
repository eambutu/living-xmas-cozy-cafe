import type { Model } from "./model";

export const walnut = "#633827",
  honey = "#cb8b51",
  cream = "#fff3d7",
  brass = "#ddaa58",
  pine = "#305944",
  red = "#b13d35";

export function cup(m: Model, x: number, y: number, z: number, color = cream) {
  m.add("drum", cream, [x, y + 0.021, z], [0.218, 0.038, 0.218]);
  m.add("pot", color, [x, y + 0.132, z], [0.131, 0.2, 0.131]);
  m.add("ring", color, [x + 0.127, y + 0.15, z], [0.066, 0.064, 0.12]);
  m.add("drum", m.style === "morning" ? "#bb7643" : "#502816", [x, y + 0.234, z], [0.112, 0.009, 0.112]);
  m.add("ring", "#e7c795", [x, y + 0.239, z], [0.056, 0.056, 0.067], [Math.PI / 2, 0, 0]);
  for (let i = 0; i < 3; i++) {
    m.add("steam", "#fff9ec", [x, y + 0.25, z], [0.153, 0.31, 1], [-0.395, 0, 0]);
  }
  m.shadow(x, z, 0.69, 0.63, y + 0.004);
}

export function book(m: Model, x: number, y: number, z: number, color: string) {
  m.add("box", color, [x, y + 0.077, z], [0.47, 0.15, 0.34]);
  m.add("box", "#f5d9af", [x + 0.008, y + 0.077, z + 0.012], [0.43, 0.1, 0.33]);
}

export function plant(m: Model, x: number, y: number, z: number, scale: number, color = cream) {
  m.group(
    [x, y, z],
    0,
    () => {
      m.add("pot", color, [0, 0.32, 0], [0.41, 0.64, 0.41]);
      m.add("drum", color, [0, 0.58, 0], [0.444, 0.1, 0.444]);
      m.add("drum", "#583524", [0, 0.645, 0], [0.366, 0.018, 0.366]);
      m.add("drum", brass, [0, 0.16, 0], [0.34, 0.032, 0.34]);
      for (let i = 0; i < 15; i++) {
        const height = 0.94 + i * 0.072;
        const r = 0.46 - i * 0.021;
        m.group([0, 0, 0], i * 2.4, () => {
          m.rod(pine, [0, 0.56, 0], [r, height, 0], 0.017);
          m.add(
            "ball",
            ["#618040", "#8aa44f", "#38653b", "#4a7839"][i % 4],
            [r, height, 0],
            [0.36, 0.066, 0.185],
            [i % 2 ? 0.48 : -0.38, 0, i * 0.109 - 0.56],
          );
        });
      }
      m.shadow(0, 0, 1.3, 1.3);
    },
    scale,
  );
}

export function stool(m: Model, x: number, z: number, color: string) {
  m.group([x, 0, z], 0, () => {
    m.shadow(0, 0, 1.22, 1.12);
    m.add("drum", walnut, [0, 0.64, 0], [0.334, 0.09, 0.334]);
    m.add("drum", color, [0, 0.71, 0], [0.35, 0.11, 0.35]);
    m.add("ball", color, [0, 0.755, 0], [0.345, 0.07, 0.345]);
    m.add("ring", brass, [0, 0.27, 0], [0.305, 0.305, 0.19], [Math.PI / 2, 0, 0]);
    for (const side of [-1, 1]) {
      for (const end of [-1, 1]) {
        m.shadow(side * 0.24, end * 0.24, 0.33, 0.33);
        m.rod(walnut, [side * 0.24, 0, end * 0.24], [side * 0.161, 0.64, end * 0.161], 0.046);
      }
    }
  });
}

export function reader(m: Model) {
  // A rabbit nestled in the cushions with an open book.
  m.add("ball", "#b04038", [0, 0.86, 0], [0.362, 0.474, 0.316]);
  m.add("ball", cream, [0, 1.38, 0], [0.534, 0.46, 0.473]);
  for (const sign of [-1, 1]) {
    const ear = sign * 0.21;
    m.add("ball", cream, [ear, 1.93, 0], [0.14, 0.428, 0.162], [0, 0, -ear]);
    m.add("ball", "#f9ad97", [ear, 1.96, 0.09], [0.078, 0.293, 0.089], [0, 0, -ear]);
    m.add("ball", "#342021", [sign * 0.198, 1.4, 0.441], [0.052, 0.081, 0.031]);
    m.add("bulb", cream, [sign * 0.198, 1.43, 0.471], [0.014, 0.014, 0.01]);
    m.add("ball", "#f49986", [sign * 0.312, 1.295, 0.376], [0.079, 0.04, 0.032], [0, sign * 0.64, 0]);
    m.add("box", pine, [sign * 0.173, 0.94, 0.46], [0.364, 0.422, 0.055], [-0.53, sign * 0.3, 0]);
    m.add("box", cream, [sign * 0.16, 0.948, 0.413], [0.34, 0.401, 0.065], [-0.53, sign * 0.3, 0]);
    m.add("ball", cream, [sign * 0.324, 0.882, 0.418], [0.107, 0.105, 0.109]);
  }
  m.add("ball", "#753a36", [0, 1.327, 0.468], [0.042, 0.031, 0.02]);
}

import { Model, paint, Scenery, usePainting } from "../../rooms/tavern/model";
import { brass, cream, cup, honey, pine, plant, red, stool, walnut } from "../../rooms/tavern/props";
import { candle, sprig, wreath } from "../../rooms/tavern/decor";

const enamel = "#d4e1c8",
  steel = "#433935";
function espresso(m: Model) {
  m.add("cushion", enamel, [0, 0.52, 0], [1.624, 1.009, 0.732]);
  m.add("box", steel, [0, 0.474, 0.291], [1.418, 0.79, 0.251]);
  m.add("cushion", enamel, [0, 0.912, 0.27], [1.68, 0.422, 0.68]);
  m.add("box", brass, [0, 0.747, 0.613], [1.52, 0.038, 0.038]);
  m.add("box", steel, [0, 0.122, 0.353], [1.556, 0.119, 0.599]);
  for (const x of [-0.405, 0.405]) {
    m.add("drum", brass, [x, 0.666, 0.527], [0.136, 0.124, 0.136]);
    m.rod(steel, [x, 0.632, 0.527], [x - 0.224, 0.617, 0.791], 0.042);
    cup(m, x, 0.187, 0.552);
    m.add("drum", steel, [x, 0.938, 0.621], [0.118, 0.036, 0.118], [Math.PI / 2, 0, 0]);
    m.add("drum", cream, [x, 0.938, 0.642], [0.089, 0.017, 0.089], [Math.PI / 2, 0, 0]);
    m.rod(steel, [x, 0.938, 0.663], [x + 0.04, 0.992, 0.663], 0.01);
    for (let i = 1; i <= 3; i++)
      m.add("bulb", "#f8af4c", [x * 1.44, 0.793 + i * 0.079, 0.615], [0.022, 0.022, 0.026]);
  }
  for (let i = -1; i <= 1; i++) cup(m, i * 0.46, 1.129, 0.14, i === 0 ? pine : cream);
}

function pastryCase(m: Model) {
  for (const y of [0.33, 0.84])
    m.add("haze", "#ff923b", [0, y, 0.45], [3.45, 1.1, 1], [-0.395, 0, 0]);
  m.add("box", steel, [0, 0.56, -0.332], [2.23, 1.082, 0.093]);
  for (const y of [0.074, 0.556, 1.049]) {
    m.add("box", walnut, [0, y, 0], [2.306, 0.082, 0.878]);
    m.add("box", brass, [0, y, 0.439], [2.306, 0.026, 0.012]);
    m.add("bulb", "#ffebb2", [0, y - 0.058, 0.338], [1.092, 0.018, 0.036]);
  }
  for (const x of [-1.117, 1.117]) m.add("box", brass, [x, 0.551, 0.382], [0.055, 1.048, 0.06]);
  for (let i = 0; i < 5; i++) {
    const x = (i - 2) * 0.42;
    m.add("drum", cream, [x, 0.14, 0.123], [0.198, 0.04, 0.198]);
    for (let j = -2; j <= 2; j++) {
      m.add(
        "ball",
        j % 2 ? "#c56b26" : "#ec9b38",
        [x + j * 0.061, 0.249 - Math.abs(j) * 0.024, 0.141 + 0.021 * j * j],
        [0.071, 0.101, 0.156 - Math.abs(j) * 0.031],
        [0, -j * 0.39, 0],
      );
    }
    m.add("drum", cream, [x, 0.642, 0.124], [0.169, 0.084, 0.169]);
    m.add("drum", i % 2 ? "#ecb357" : "#96462a", [x, 0.712, 0.124], [0.173, 0.062, 0.173]);
    m.add("drum", cream, [x, 0.781, 0.124], [0.176, 0.081, 0.176]);
    m.add("ball", "#e93631", [x, 0.886, 0.12], [0.086, 0.091, 0.086]);
    m.add("ball", pine, [x + 0.052, 0.955, 0.12], [0.067, 0.021, 0.049], [0, 0, 0.5]);
  }
}

function barista(m: Model) {
  const ginger = "#f3aa54";
  m.add("ball", pine, [0, 1.272, 0], [0.37, 0.557, 0.317]);
  m.add("ball", ginger, [0, 1.985, 0], [0.541, 0.491, 0.486]);
  m.add("ball", cream, [0, 1.848, 0.227], [0.469, 0.331, 0.308]);
  m.add("ball", "#613630", [0, 1.891, 0.537], [0.048, 0.036, 0.026]);
  for (const sign of [-1, 1]) {
    m.add("cone", ginger, [sign * 0.36, 2.382, 0], [0.183, 0.491, 0.19], [0, 0, -sign * 0.19]);
    m.add("cone", "#ea8d72", [sign * 0.36, 2.391, 0.063], [0.123, 0.312, 0.126], [0, 0, -sign * 0.19]);
    m.add("ball", "#3b241b", [sign * 0.209, 1.999, 0.45], [0.056, 0.08, 0.046]);
    m.add("bulb", cream, [sign * 0.209 - 0.013, 2.027, 0.488], [0.018, 0.018, 0.015]);
    m.add("ball", "#ff9281", [sign * 0.321, 1.88, 0.449], [0.072, 0.04, 0.029], [0, sign * 0.68, 0]);
    m.add("ball", cream, [sign * 0.304, 1.237, 0.459], [0.105, 0.112, 0.197]);
    m.add("ball", red, [sign * 0.101, 1.501, 0.347], [0.118, 0.077, 0.041], [0, 0, sign * 0.37]);
  }
  for (let i = -1; i <= 1; i++)
    m.add("ball", "#c67436", [i * 0.106, 2.297, 0.35], [0.036, 0.121, 0.051], [-0.71, 0, 0]);

  if (m.style === "holiday") {
    m.add("cone", "#c82c34", [0.025, 2.67, 0], [0.389, 0.56, 0.36], [0, 0, -0.19]);
    m.add("ball", cream, [0.078, 2.963, 0], [0.113, 0.112, 0.112]);
    m.add("ring", cream, [0, 2.418, 0], [0.347, 0.337, 0.63], [Math.PI / 2, 0, 0]);
  } else if (m.style === "morning") {
    m.rod(pine, [0, 2.42, 0], [0, 2.62, 0], 0.023);
    for (const side of [-1, 1])
      m.add("ball", side > 0 ? "#90bd37" : "#508d40", [side * 0.114, 2.649, 0], [0.153, 0.069, 0.095], [0, 0, side * 0.47]);
  }
}

function shelving(m: Model) {
  m.add("box", walnut, [0, 0.548, -2.599], [6.08, 1.095, 0.917]);
  m.add("box", honey, [0, 1.14, -2.537], [6.213, 0.112, 1.12]);
  for (const sign of [-1, 1]) {
    const x = sign * 2.087;
    for (const y of [2.64, 3.49]) {
      m.add("box", walnut, [x, y, -2.899], [2.104, 0.102, 0.522]);
      m.add("box", honey, [x, y + 0.057, -2.899], [2.111, 0.035, 0.54]);
      for (let j = -2; j <= 2; j++) {
        const px = x + j * 0.389;
        const color = [red, cream, "#984e27", pine, cream][j + 2];
        const height = 0.405 + (j % 2) * 0.103;
        m.add("drum", color, [px, y + height / 2 + 0.074, -2.827], [0.157, height, 0.157]);
        m.add("drum", brass, [px, y + height + 0.09, -2.827], [0.164, 0.055, 0.164]);
        m.add(
          "box",
          color === cream ? pine : cream,
          [px, y + height / 2 + 0.084, -2.668],
          [0.159, 0.145, 0.021],
        );
      }
    }
  }
  m.add("box", walnut, [0, 3.206, -2.923], [2.229, 1.679, 0.136]);
  m.group([-2.082, 1.205, -2.63], 0.13, () => espresso(m));
  for (let i = 0; i < 3; i++) {
    const x = 1.129 + i * 0.462;
    m.add("pot", steel, [x, 1.481, -2.359], [0.181, 0.6, 0.176]);
    m.add("drum", brass, [x, 1.646, -2.359], [0.175, 0.064, 0.175]);
    m.add("cone", cream, [x, 1.89, -2.359], [0.225, 0.336, 0.225], [Math.PI, 0, 0]);
  }
  plant(m, 2.662, 1.194, -2.427, 0.925);
}

function counter(m: Model) {
  const oak = m.style === "morning";
  const panel = {
    evening: ["#bb7848", "#c68250"],
    morning: ["#edce97", "#dfb984"],
    holiday: ["#2d5747", "#43674b"],
  }[m.style];
  m.shadow(0, 0, 8.33, 2.673);
  for (let x = -2.5; x <= 2.5; x += 1) m.shadow(x, 0.484, 2.4, 1.07);
  m.add("box", walnut, [0, 0.574, 0], [5.642, 1.13, 1.035]);
  for (let i = -19; i <= 19; i++)
    m.add("box", panel[i % 3 ? 0 : 1], [i * 0.142, 0.591, 0.542], [0.122, 0.883, 0.106]);
  m.add("box", "#70402c", [0, 1.098, 0], [5.887, 0.179, 1.248]);
  m.add("box", oak ? cream : honey, [0, 1.184, 0], [5.942, 0.071, 1.262]);
  if (!oak) {
    m.add("glow", "#ffdb8b", [0, 1.001, 0.62], [5.69, 0.028, 0.04]);
    m.add("haze", "#ff9537", [0, 0.94, 0.68], [8.3, 0.65, 1], [-0.395, 0, 0]);
    m.add("haze", "#ffb646", [-2, 1.67, -1.73], [2.13, 1.26, 1], [-0.395, 0, 0]);
  }
  if (m.style === "holiday") {
    m.group([0.25, 0.61, 0.73], 0, () => wreath(m), 0.58);
    for (let i = -7; i <= 7; i++) {
      const x = 1.52 + i * 0.14;
      sprig(m, [x, 2.35, 0.29], 0);
      if (i % 2 === 0) m.lamp([x, 2.37, 0.44], 0.036);
    }
    for (const x of [0.81, 2.15]) candle(m, x, 2.315, -0.057, 0.36);
  }
  m.add("box", brass, [0, 0.982, 0.61], [5.68, 0.03, 0.07]);
  m.rod(brass, [-2.628, 0.221, 0.738], [2.628, 0.221, 0.738], 0.036);
  for (const x of [-2.613, 0, 2.613]) m.rod(brass, [x, 0.221, 0.738], [x, 0.221, 0.531], 0.035);
  m.group([1.516, 1.22, 0], 0, () => pastryCase(m));
  m.group([-0.511, 0, -0.931], -0.22, () => barista(m));
  plant(m, -2.58, 1.221, -0.048, 0.493, "#ac573c");
  cup(m, -1.821, 1.221, 0.123);
  cup(m, -0.682, 1.221, 0.163, pine);
  stool(m, -1.969, 1.284, oak ? "#769969" : red);
  stool(m, -0.608, 1.284, oak ? "#769969" : red);
  shelving(m);
}

function chalkboard() {
  return paint(768, 560, (c) => {
    c.fillStyle = "#243c35";
    c.fillRect(0, 0, 768, 560);
    c.strokeStyle = "#ecc982";
    c.lineWidth = 4;
    c.strokeRect(19, 19, 730, 522);
    c.textAlign = "center";
    c.fillStyle = "#ffdda0";
    c.font = "italic bold 84px Georgia, serif";
    c.fillText("Winter Menu", 384, 126);
    c.fillRect(100, 166, 568, 3);
    c.font = "44px Georgia, serif";
    c.fillStyle = "#fff8dc";
    ["Hot Cocoa", "Spiced Eggnog", "Mulled Wine", "Gingerbread"].forEach((item, i) =>
      c.fillText(item, 384, 244 + i * 76),
    );
    for (const x of [89, 679]) {
      for (const y of [276, 402]) {
        c.save();
        c.translate(x, y);
        for (let i = 0; i < 6; i++) {
          c.fillRect(-2, 0, 4, 32);
          c.rotate(Math.PI / 3);
        }
        c.restore();
      }
    }
  });
}

export function CoffeeBar() {
  const menu = usePainting(chalkboard);
  return (
    <>
      <Scenery build={counter} />
      <mesh position={[0, 3.206, -2.846]}>
        <planeGeometry args={[2.09, 1.534]} />
        <meshBasicMaterial map={menu} />
      </mesh>
      {[0.59, 0.66, 2.25].map((x) => (
        <mesh key={x} position={[x, 1.775, 0.461]} rotation={[0, 0, -0.31]}>
          <planeGeometry args={[x === 0.59 ? 0.029 : 0.067, 0.945]} />
          <meshBasicMaterial transparent opacity={0.23} depthWrite={false} color="#fffadb" />
        </mesh>
      ))}
      <mesh position={[1.516, 1.775, 0.44]}>
        <planeGeometry args={[2.202, 0.975]} />
        <meshBasicMaterial transparent opacity={0.105} depthWrite={false} color="#fffadb" />
      </mesh>
    </>
  );
}

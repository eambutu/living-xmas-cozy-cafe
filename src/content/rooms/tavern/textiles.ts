import { paint } from "./model";

// Seed the paint strokes so wall, textile and timber details stay in place on reload.
function brush(seed: number) {
  return () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
}

export function parquet() {
  return paint(2048, 2048, (c) => {
    const rand = brush(72);
    c.fillStyle = "#b18767";
    c.fillRect(0, 0, 2048, 2048);
    c.save();
    c.translate(1024, 1024);
    c.rotate(Math.PI / 4);
    const unit = 31;
    const length = unit * 6;
    for (let y = -56; y <= 56; y++) {
      for (let x = -56; x <= 56; x++) {
        const phase = (((x + y) % 12) + 12) % 12;
        if (phase !== 0 && phase !== 6) continue;
        c.save();
        c.translate(x * unit, y * unit);
        if (phase === 6) {
          c.translate(unit, 0);
          c.rotate(Math.PI / 2);
        }
        c.fillStyle = ["#e5c299", "#f2d4af", "#efcfa6", "#dfbb93", "#ebcaa7", "#f6dab4"][
          Math.floor(rand() * 6)
        ];
        c.fillRect(0, 0, length - 1, unit - 1);
        c.fillStyle = "#ffcd9455";
        c.fillRect(0, 0, length - 1, 1);
        for (let i = 0; i < 36; i++) {
          const start = rand() * length;
          const offset = 1 + rand() * (unit - 3);
          c.beginPath();
          c.moveTo(start, offset);
          c.quadraticCurveTo(start * 0.6, offset + rand() * 5 - 2.5, rand() * start, offset);
          c.strokeStyle = i % 2 ? "#67362724" : "#ffe5a625";
          c.lineWidth = rand() * 1.7;
          c.stroke();
        }
        c.restore();
      }
    }
    c.restore();
    // Falloff at the skirting and a soft pool of warm light along the aisle.
    const light = c.createRadialGradient(1024, 679, 91, 1024, 679, 997);
    light.addColorStop(0, "#ffce8c0c");
    light.addColorStop(0.6, "#48141623");
    light.addColorStop(1, "#3c192074");
    c.fillStyle = light;
    c.fillRect(0, 0, 2048, 2048);
    const shade = c.createLinearGradient(0, 0, 0, 322);
    shade.addColorStop(0, "#210e16ad");
    shade.addColorStop(1, "#25101400");
    c.fillStyle = shade;
    c.fillRect(0, 0, 2048, 322);
  });
}

export function bricks() {
  return paint(1536, 768, (c) => {
    const rand = brush(28);
    c.fillStyle = "#d1b9a2";
    c.fillRect(0, 0, 1536, 768);
    for (let row = 0; row < 32; row++) {
      for (let x = -(row % 2) * 32; x < 1536; x += 64) {
        const y = row * 24;
        c.fillStyle = ["#faf3dc", "#efdfc9", "#fff9ed", "#f6e9d8"][Math.floor(rand() * 4)];
        c.beginPath();
        c.roundRect(x, y, 62, 22, 3);
        c.fill();
        c.fillStyle = "#fff0d750";
        c.fillRect(x + 2, y, 58, 2);
      }
    }
    for (let i = 0; i < 60000; i++) {
      c.fillStyle = i % 2 ? "#fffde522" : "#7c514414";
      c.fillRect(rand() * 1536, rand() * 768, rand() * 7, rand() * 3);
    }
  });
}

export function kilim() {
  return paint(1024, 768, (c) => {
    const sand = "#f7deb4",
      berry = "#ac5038",
      sage = "#61745a";
    for (const [inset, color] of [
      [0, sand],
      [12, berry],
      [24, sand],
      [29, sage],
      [38, sand],
      [94, berry],
      [103, sand],
      [115, berry],
      [122, "#ecd0a2"],
    ] as const) {
      c.fillStyle = color;
      c.fillRect(inset, inset, 1024 - 2 * inset, 768 - 2 * inset);
    }
    function diamond(x: number, y: number, r: number, color: string) {
      c.fillStyle = color;
      c.save();
      c.translate(x, y);
      c.rotate(Math.PI / 4);
      c.fillRect(-r, -r, 2 * r, 2 * r);
      c.restore();
    }
    for (let y = 64; y <= 704; y += 64) {
      for (let x = 64; x <= 960; x += 64) {
        if (x !== 64 && x !== 960 && y !== 64 && y !== 704) continue;
        diamond(x, y, 19, (x + y) % 128 ? berry : sage);
        diamond(x, y, 8, sand);
      }
    }
    for (let x = 232; x <= 800; x += 280) {
      for (const [r, color] of [
        [101, sand],
        [93, berry],
        [78, sand],
        [62, sage],
        [47, sand],
        [27, berry],
      ] as const) {
        diamond(x, 384, r, color);
      }
      for (const y of [194, 574]) {
        diamond(x, y, 34, berry);
        diamond(x, y, 20, sand);
        diamond(x, y, 9, sage);
      }
    }
    for (let i = 0; i < 1024; i += 4) {
      c.fillStyle = "#fff5ce46";
      c.fillRect(i, 0, 2, 768);
      c.fillStyle = "#572f322b";
      c.fillRect(0, i, 1024, 1);
    }
  });
}

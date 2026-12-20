export type Canvas = CanvasRenderingContext2D;

export function clamp(x: number, min: number, max: number) {
  return Math.max(min, Math.min(max, x));
}

export function box(c: Canvas, color: string, x: number, y: number, w: number, h: number, radius = 0) {
  c.fillStyle = color;
  if (!radius) return c.fillRect(x, y, w, h);
  c.beginPath();
  c.roundRect(x, y, w, h, radius);
  c.fill();
}

export function disc(c: Canvas, color: string, x: number, y: number, r: number) {
  c.fillStyle = color;
  c.beginPath();
  c.arc(x, y, r, 0, Math.PI * 2);
  c.fill();
}

export function glow(c: Canvas, color: string, x: number, y: number, radius: number) {
  const halo = c.createRadialGradient(x, y, 0, x, y, radius);
  halo.addColorStop(0, color);
  halo.addColorStop(1, color + "00");
  c.fillStyle = halo;
  c.fillRect(x - radius, y - radius, radius * 2, radius * 2);
}

export function sky(c: Canvas, top: string, bottom: string) {
  const gradient = c.createLinearGradient(0, 0, 0, 272);
  gradient.addColorStop(0, top);
  gradient.addColorStop(1, bottom);
  c.fillStyle = gradient;
  c.fillRect(0, 0, 320, 272);
}

export function flakes(c: Canvas, distance: number) {
  for (let i = 0; i < 56; i++) {
    const y = (i * 47 + distance * (0.5 + (i % 5) / 8)) % 272;
    const x = (i * 131) % 320;
    box(c, "#fff6dd9e", x, y, 2, 2);
    if (i % 8 === 0) {
      box(c, "#ffefc6", x - 2, y, 6, 2);
      box(c, "#ffefc6", x, y - 2, 2, 6);
    }
  }
}

export function pine(c: Canvas, x: number, y: number, scale: number) {
  c.save();
  c.translate(x, y);
  c.scale(scale, scale);
  box(c, "#653a38", -3, 6, 6, 12);
  for (let i = 0; i < 3; i++) {
    const w = 16 - i * 3;
    const base = 12 - i * 8;
    for (let j = 0; j < 5; j++) {
      const half = w * (5 - j) / 5;
      box(c, j > 2 ? "#dafcfc" : "#17605f", -half, base - j * 4, half * 2, 4);
    }
  }
  c.restore();
}

// One short burst at the last contact, shared by the four boards.
export function sparkle() {
  let age = 1;
  let x = 0;
  let y = 0;
  let color = "";
  return {
    start(atX: number, atY: number, tint = "#ffdf81") {
      x = atX;
      y = atY;
      color = tint;
      age = 0;
    },
    step(dt: number) { age += dt; },
    draw(c: Canvas) {
      if (age >= 0.32) return;
      for (let i = 0; i < 8; i++) {
        const angle = i * Math.PI / 4;
        disc(c, color, x + Math.sin(angle) * age * 95, y + Math.cos(angle) * age * 95, 2.6 - age * 8);
      }
    },
  };
}

import * as THREE from "three";

function createPrng(seed: number) {
  let state = seed;
  return () => {
    state = (state * 16807) % 2147483647;
    return state / 2147483647;
  };
}

function paintCanvas(
  width: number,
  height: number,
  draw: (ctx: CanvasRenderingContext2D) => void,
): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    draw(ctx);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

export function createArcadeFloorTexture(): THREE.CanvasTexture {
  return paintCanvas(1024, 1024, (c) => {
    const rand = createPrng(109);
    c.fillStyle = "#6e3c2b";
    c.fillRect(0, 0, 1024, 1024);

    c.save();
    c.translate(512, 512);
    c.rotate(Math.PI / 4);
    const unit = 20;
    const length = unit * 6;
    const tones = [
      "#a8694b",
      "#b77855",
      "#ae6e4e",
      "#9d5e43",
      "#b27352",
      "#bc7e5a",
    ];
    for (let y = -44; y <= 44; y++) {
      for (let x = -44; x <= 44; x++) {
        const phase = (((x + y) % 12) + 12) % 12;
        if (phase !== 0 && phase !== 6) continue;
        c.save();
        c.translate(x * unit, y * unit);
        if (phase === 6) {
          c.translate(unit, 0);
          c.rotate(Math.PI / 2);
        }
        c.fillStyle = tones[Math.floor(rand() * tones.length)];
        c.fillRect(0, 0, length - 1, unit - 1);
        c.fillStyle = "#ffce9444";
        c.fillRect(0, 0, length - 1, 1);
        for (let i = 0; i < 16; i++) {
          const start = rand() * length;
          const offset = 1 + rand() * (unit - 3);
          c.beginPath();
          c.moveTo(start, offset);
          c.quadraticCurveTo(
            start * 0.6,
            offset + rand() * 4 - 2,
            rand() * start,
            offset,
          );
          c.strokeStyle = i % 2 ? "#5e2f2122" : "#ffe4a822";
          c.lineWidth = rand() * 1.4;
          c.stroke();
        }
        c.restore();
      }
    }
    c.restore();

    const pool = c.createRadialGradient(512, 390, 50, 512, 390, 540);
    pool.addColorStop(0, "#ffd08a14");
    pool.addColorStop(0.62, "#46151832");
    pool.addColorStop(1, "#36161d94");
    c.fillStyle = pool;
    c.fillRect(0, 0, 1024, 1024);

    const wallShade = c.createLinearGradient(0, 0, 0, 190);
    wallShade.addColorStop(0, "#210e16aa");
    wallShade.addColorStop(1, "#210e1600");
    c.fillStyle = wallShade;
    c.fillRect(0, 0, 1024, 190);
  });
}

export function createWarmPlasterBrickTexture(): THREE.CanvasTexture {
  return paintCanvas(1024, 512, (c) => {
    const rand = createPrng(47);
    c.fillStyle = "#b8896a";
    c.fillRect(0, 0, 1024, 512);

    const tones = ["#e3bd98", "#d7a886", "#ebc6a0", "#dfb28e"];
    for (let row = 0; row < 24; row++) {
      for (let x = -(row % 2) * 24; x < 1024; x += 48) {
        const y = row * 22;
        c.fillStyle = tones[Math.floor(rand() * tones.length)];
        c.beginPath();
        c.roundRect(x, y, 46, 20, 3);
        c.fill();
        c.fillStyle = "#fff1d848";
        c.fillRect(x + 2, y, 42, 2);
      }
    }

    for (let i = 0; i < 18000; i++) {
      c.fillStyle = i % 2 ? "#fffbe220" : "#744b3e14";
      c.fillRect(rand() * 1024, rand() * 512, rand() * 6, rand() * 3);
    }
  });
}

export function createRunnerTexture(): THREE.CanvasTexture {
  return paintCanvas(1024, 192, c => {
    c.fillStyle = "#294250";
    c.fillRect(0, 0, 1024, 192);
    for (const inset of [6, 18]) {
      c.strokeStyle = inset === 6 ? "#d6a060" : "#73958c";
      c.lineWidth = 4;
      c.strokeRect(inset, inset, 1024 - 2 * inset, 192 - 2 * inset);
    }
    for (let i = 0; i < 31; i++) {
      c.save();
      c.translate(32 + 32 * i, 96);
      c.rotate(Math.PI / 4);
      c.fillStyle = i % 2 ? "#daa05a" : "#627e80";
      c.fillRect(-4, -4, 8, 8);
      if (i % 4 === 3) {
        c.strokeStyle = "#86afa0";
        c.strokeRect(-14, -14, 28, 28);
      }
      c.restore();
    }
  });
}

export function createArcadeRugTexture(): THREE.CanvasTexture {
  return paintCanvas(512, 384, (c) => {
    const sand = "#f7deb4";
    const indigo = "#324752";
    const berry = "#ac5038";
    const sage = "#61745a";

    const borders: [number, string][] = [
      [0, sand],
      [8, indigo],
      [16, sand],
      [22, berry],
      [30, sand],
      [54, indigo],
      [62, sand],
      [70, "#ecd0a2"],
    ];
    for (const [inset, color] of borders) {
      c.fillStyle = color;
      c.fillRect(inset, inset, 512 - inset * 2, 384 - inset * 2);
    }

    const drawDiamond = (cx: number, cy: number, r: number, color: string) => {
      c.fillStyle = color;
      c.beginPath();
      c.moveTo(cx, cy - r);
      c.lineTo(cx + r * 1.25, cy);
      c.lineTo(cx, cy + r);
      c.lineTo(cx - r * 1.25, cy);
      c.closePath();
      c.fill();
    };

    for (let i = 0; i < 3; i++) {
      const cx = 148 + i * 108;
      drawDiamond(cx, 192, 46, berry);
      drawDiamond(cx, 192, 30, sand);
      drawDiamond(cx, 192, 18, i === 1 ? indigo : sage);
      drawDiamond(cx, 192, 7, "#ffd88a");
    }

    const rand = createPrng(91);
    for (let i = 0; i < 6000; i++) {
      c.fillStyle = i % 2 ? "#fff6dc18" : "#42201812";
      c.fillRect(rand() * 512, rand() * 384, 3, 1);
    }
  });
}

export function createWinterAlleyTexture(): THREE.CanvasTexture {
  return paintCanvas(512, 384, (c) => {
    // Distant snowy roofline & cozy timber eaves
    c.fillStyle = "#2b364d";
    c.fillRect(0, 220, 512, 164);
    c.fillStyle = "#dbeafe";
    c.beginPath();
    c.moveTo(0, 230);
    c.lineTo(180, 195);
    c.lineTo(360, 215);
    c.lineTo(512, 190);
    c.lineTo(512, 235);
    c.lineTo(0, 250);
    c.closePath();
    c.fill();

    // Warm distant lantern glow in the snowy alley
    for (const [lx, ly, r] of [
      [130, 255, 68],
      [385, 240, 74],
    ] as const) {
      const glow = c.createRadialGradient(lx, ly, 4, lx, ly, r);
      glow.addColorStop(0, "#fff4c6ee");
      glow.addColorStop(0.35, "#ffb85caa");
      glow.addColorStop(1, "#ffb85c00");
      c.fillStyle = glow;
      c.fillRect(lx - r, ly - r, r * 2, r * 2);
    }

    // Gentle snow specks
    const rand = createPrng(33);
    c.fillStyle = "#f0f9ffbb";
    for (let i = 0; i < 140; i++) {
      c.beginPath();
      c.arc(rand() * 512, rand() * 340, 1 + rand() * 2.2, 0, Math.PI * 2);
      c.fill();
    }
  });
}

export function createGlowHaloTexture(): THREE.CanvasTexture {
  return paintCanvas(128, 128, (c) => {
    const grad = c.createRadialGradient(64, 64, 0, 64, 64, 64);
    grad.addColorStop(0, "#ffffff");
    grad.addColorStop(0.35, "#ffffff80");
    grad.addColorStop(1, "#ffffff00");
    c.fillStyle = grad;
    c.fillRect(0, 0, 128, 128);
  });
}

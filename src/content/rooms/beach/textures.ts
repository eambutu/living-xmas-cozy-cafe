import * as THREE from "three";
import type { CafeStyle } from "@sdk";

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

export function createSandTexture(): THREE.CanvasTexture {
  const tex = paintCanvas(512, 512, (c) => {
    const rand = createPrng(314);
    c.fillStyle = "#e8cba0";
    c.fillRect(0, 0, 512, 512);

    // Subtle wind-swept sand ripples
    for (let y = 0; y < 512; y += 16) {
      c.beginPath();
      c.moveTo(0, y);
      for (let x = 0; x <= 512; x += 32) {
        c.lineTo(x, y + Math.sin((x / 512) * Math.PI * 2 + y * 0.05) * 4.5);
      }
      c.strokeStyle = y % 32 === 0 ? "#d7b38244" : "#fff2d640";
      c.lineWidth = 4;
      c.stroke();
    }

    // Warm matte grain speckles & tiny seashells
    for (let i = 0; i < 4200; i++) {
      const x = rand() * 512;
      const y = rand() * 512;
      const r = 0.8 + rand() * 1.9;
      c.fillStyle =
        i % 3 === 0
          ? "#fff5de48"
          : i % 3 === 1
            ? "#c89f6d42"
            : "#b88a5832";
      c.fillRect(x, y, r, r);
    }

    for (let i = 0; i < 18; i++) {
      const x = rand() * 512;
      const y = rand() * 512;
      c.fillStyle = i % 2 === 0 ? "#f7e8d0aa" : "#d99d7a88";
      c.beginPath();
      c.arc(x, y, 2 + rand() * 2.2, 0, Math.PI * 2);
      c.fill();
    }
  });
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(5, 4);
  return tex;
}

export function createBoardwalkTexture(): THREE.CanvasTexture {
  const tex = paintCanvas(512, 512, (c) => {
    const rand = createPrng(77);
    c.fillStyle = "#5c3926";
    c.fillRect(0, 0, 512, 512);

    const planks = 12;
    const plankH = 512 / planks;
    const tones = ["#a8734d", "#9d6844", "#b57f57", "#8f5e3e", "#aa754e"];

    for (let i = 0; i < planks; i++) {
      const y = i * plankH;
      c.fillStyle = tones[Math.floor(rand() * tones.length)];
      c.fillRect(0, y + 2, 512, plankH - 4);
      c.fillStyle = "#ffe5be26";
      c.fillRect(0, y + 2, 512, 2);

      // Soft wood grain streaks
      for (let g = 0; g < 18; g++) {
        const gy = y + 5 + rand() * (plankH - 10);
        c.strokeStyle = g % 2 === 0 ? "#5a321e28" : "#ffe7c222";
        c.lineWidth = 1 + rand() * 1.3;
        c.beginPath();
        c.moveTo(0, gy);
        c.quadraticCurveTo(256, gy + (rand() - 0.5) * 4, 512, gy);
        c.stroke();
      }

      // Plank joints & brass nails
      const joint = 90 + rand() * 320;
      c.fillStyle = "#452718";
      c.fillRect(joint, y + 2, 3, plankH - 4);
      for (const nx of [joint - 10, joint + 12]) {
        c.fillStyle = "#4a2c1c";
        c.beginPath();
        c.arc(nx, y + 12, 2.5, 0, Math.PI * 2);
        c.arc(nx, y + plankH - 12, 2.5, 0, Math.PI * 2);
        c.fill();
      }
    }
  });
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 4);
  return tex;
}

export function createNetMeshTexture(): THREE.CanvasTexture {
  const tex = paintCanvas(256, 128, (c) => {
    c.clearRect(0, 0, 256, 128);
    c.strokeStyle = "#f5ebd6cc";
    c.lineWidth = 3;

    const step = 16;
    for (let x = 0; x <= 256; x += step) {
      c.beginPath();
      c.moveTo(x, 0);
      c.lineTo(x, 128);
      c.stroke();
    }
    for (let y = 0; y <= 128; y += step) {
      c.beginPath();
      c.moveTo(0, y);
      c.lineTo(256, y);
      c.stroke();
    }
  });
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(5, 1);
  return tex;
}

export function createVolleyballTexture(): THREE.CanvasTexture {
  return paintCanvas(512, 256, (c) => {
    // Warm cream base with cozy terracotta & sea-sage panels
    c.fillStyle = "#fff4dc";
    c.fillRect(0, 0, 512, 256);

    const bands = ["#cc623c", "#fff4dc", "#4f7c6b", "#fff4dc", "#e8b664", "#fff4dc"];
    const w = 512 / bands.length;
    bands.forEach((color, idx) => {
      c.fillStyle = color;
      c.fillRect(idx * w, 0, w, 256);
    });

    // Subtle stitched seams
    c.strokeStyle = "#63382666";
    c.lineWidth = 4;
    for (let i = 0; i <= bands.length; i++) {
      c.beginPath();
      c.moveTo(i * w, 0);
      c.lineTo(i * w, 256);
      c.stroke();
    }
    c.beginPath();
    c.moveTo(0, 128);
    c.lineTo(512, 128);
    c.stroke();
  });
}

export function createSpikeTexture() {
  return paintCanvas(512, 128, c => {
    c.translate(0, 64);
    c.shadowColor = "#ff943e";
    c.shadowBlur = 10;
    // The left edge hugs the ball. Nest smaller tongues inside the amber outline.
    for (const color of ["#ec6336", "#ffb135", "#fff2a5"]) {
      c.fillStyle = color;
      c.beginPath();
      c.moveTo(0, -30);
      c.bezierCurveTo(60, -72, 145, -16, 276, -52);
      c.quadraticCurveTo(249, -28, 190, -22);
      c.bezierCurveTo(306, -26, 332, 23, 500, -8);
      c.quadraticCurveTo(391, 35, 262, 22);
      c.quadraticCurveTo(291, 41, 349, 44);
      c.bezierCurveTo(216, 68, 125, 23, 0, 37);
      c.fill();
      c.scale(0.74, 0.65);
    }
    c.resetTransform();
    for (const [x, y, r] of [[134, 10, 4], [231, 117, 5], [332, 28, 6], [397, 96, 4], [454, 40, 3]]) {
      c.beginPath();
      c.ellipse(x, y, r * 2, r, -0.15, 0, Math.PI * 2);
      c.fill();
    }
  });
}

export function createCrowdTexture() {
  return paintCanvas(384, 224, c => {
    const ink = "#572f24";
    c.lineJoin = "round";
    c.lineCap = "round";
    c.textAlign = "center";
    c.font = "bold italic 88px Georgia, serif";
    c.lineWidth = 16;
    c.strokeStyle = ink;
    c.strokeText("Yay!", 192, 78);
    c.fillStyle = "#fff1ac";
    c.fillText("Yay!", 192, 78);

    function bear(x: number, y: number, tilt: number, fur: string) {
      c.save();
      c.translate(x, y);
      c.rotate(tilt);
      c.lineWidth = 6;
      function circle(cx: number, cy: number, radius: number, color: string) {
        c.fillStyle = color;
        c.beginPath();
        c.arc(cx, cy, radius, 0, Math.PI * 2);
        c.fill();
        c.stroke();
      }
      for (const side of [-1, 1]) circle(34 * side, -32, 16, fur);
      circle(0, 0, 46, fur);
      for (const side of [-1, 1]) {
        circle(53 * side, 5, 13, fur);
        c.beginPath();
        c.arc(19 * side, 0, 7, Math.PI, 2 * Math.PI);
        c.stroke();
      }
      circle(0, 15, 9, "#ea7963");
      c.restore();
    }
    bear(72, 165, -0.24, "#f6bf76");
    bear(312, 165, 0.24, "#e69a6a");
    bear(192, 153, 0, "#fff0ce");
  });
}

export function createSkyTexture(style: CafeStyle): THREE.CanvasTexture {
  return paintCanvas(512, 256, (c) => {
    const grad = c.createLinearGradient(0, 0, 0, 256);
    if (style === "morning") {
      grad.addColorStop(0.0, "#5ba4d6");
      grad.addColorStop(0.38, "#94ccf0");
      grad.addColorStop(0.62, "#f8e9cf");
      grad.addColorStop(0.75, "#fce2bd");
      grad.addColorStop(1.0, "#63a3b8");
    } else if (style === "evening") {
      grad.addColorStop(0.0, "#2f3d61");
      grad.addColorStop(0.32, "#6c5b7b");
      grad.addColorStop(0.55, "#c97a63");
      grad.addColorStop(0.68, "#f3b574");
      grad.addColorStop(0.78, "#d98f64");
      grad.addColorStop(1.0, "#2b4257");
    } else {
      // holiday / twilight
      grad.addColorStop(0.0, "#172038");
      grad.addColorStop(0.34, "#283659");
      grad.addColorStop(0.56, "#5c4d6e");
      grad.addColorStop(0.68, "#b87458");
      grad.addColorStop(0.78, "#58485e");
      grad.addColorStop(1.0, "#1b2c3d");
    }
    c.fillStyle = grad;
    c.fillRect(0, 0, 512, 256);

    // Soft clouds or twilight stars
    const rand = createPrng(style === "morning" ? 11 : style === "evening" ? 22 : 33);
    if (style === "holiday") {
      for (let i = 0; i < 90; i++) {
        const x = rand() * 512;
        const y = rand() * 115;
        const r = 0.7 + rand() * 1.4;
        c.fillStyle = i % 3 === 0 ? "#ffecc2cc" : "#ffffff99";
        c.beginPath();
        c.arc(x, y, r, 0, Math.PI * 2);
        c.fill();
      }
    } else {
      c.fillStyle = style === "morning" ? "#fff9ed66" : "#ffdfba44";
      for (let i = 0; i < 14; i++) {
        const cx = rand() * 512;
        const cy = 50 + rand() * 85;
        const rx = 28 + rand() * 44;
        const ry = 7 + rand() * 10;
        c.beginPath();
        c.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
        c.fill();
      }
    }
  });
}

export function createGlowHaloTexture(): THREE.CanvasTexture {
  return paintCanvas(128, 128, (c) => {
    const grad = c.createRadialGradient(64, 64, 4, 64, 64, 62);
    grad.addColorStop(0, "rgba(255, 240, 195, 0.95)");
    grad.addColorStop(0.35, "rgba(255, 190, 105, 0.5)");
    grad.addColorStop(1, "rgba(255, 165, 70, 0)");
    c.fillStyle = grad;
    c.fillRect(0, 0, 128, 128);
  });
}

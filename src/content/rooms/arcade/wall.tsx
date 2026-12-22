"use client";

import { useRef } from "react";
import { useFrame } from "@react-three/fiber";
import type { MeshBasicMaterial } from "three";
import { FirstPersonOnly, OverheadPower, Scenery, paint, usePainting, useRoomLighting, type Model, type Vec3 } from "@sdk";
import { enclose } from "../tavern/ceiling";
import { box, pine, type Canvas } from "./art";

const walnut = "#612f25";
const honey = "#dc9850";
const ivory = "#fff0c6";
const heart = ["0110110", "1111111", "1111111", "0111110", "0011100", "0001000"];

function pixels(c: Canvas, pattern: string[], x: number, y: number, size: number, color: string) {
  pattern.forEach((row, j) => {
    for (let i = 0; i < row.length; i++) {
      if (row[i] === "1") box(c, color, x + i * size, y + j * size, size, size);
    }
  });
}

function neon() {
  return paint(768, 192, c => {
    box(c, "#322033", 0, 0, 768, 192);
    c.shadowColor = "#ff7037";
    c.shadowBlur = 20;
    c.strokeStyle = "#ffb957";
    c.lineWidth = 6;
    c.beginPath();
    c.roundRect(12, 12, 744, 168, 33);
    c.stroke();
    c.font = "900 121px sans-serif";
    c.textAlign = "center";
    c.strokeStyle = "#ff6b41";
    c.lineWidth = 10;
    c.strokeText("ARCADE", 384, 140, 480);
    c.fillStyle = "#fff1b1";
    c.fillText("ARCADE", 384, 140, 480);
    c.shadowColor = "#ff466d";
    for (const x of [42, 642]) pixels(c, heart, x, 62, 12, "#ff7784");
  });
}

function winterPrint() {
  return paint(160, 192, c => {
    box(c, "#264050", 0, 0, 160, 192);
    pixels(c, ["0011100", "0111110", "1111111", "1111111", "1111111", "0111110", "0011100"],
      62, 16, 11, "#ffc875");
    for (let i = 0; i < 28; i++) box(c, ivory, (i * 41) % 160, (i * 23) % 150, 4, 4);
    box(c, "#c5ded7", 0, 154, 160, 38);
    pine(c, 117, 138, 1.7);
    pine(c, 40, 127, 2.8);
  });
}

function cocoaPrint() {
  return paint(160, 192, c => {
    box(c, "#ad3940", 0, 0, 160, 192);
    for (const x of [45, 75, 105]) pixels(c, ["01", "10", "10", "01"], x, 22, 8, "#ffd295");
    pixels(c, ["111111111100", "111111111111", "111111111101", "111111111101",
      "111111111111", "111111111100", "011111111000", "001111110000"], 24, 68, 10, ivory);
    pixels(c, heart, 53, 86, 6, "#ec4857");
    box(c, "#ffbb6c", 12, 154, 136, 10);
  });
}

function prizeBear(m: Model, fur: string, scarf: string) {
  m.add("ball", fur, [0, 0.19, 0], [0.22, 0.22, 0.17]);
  m.add("ball", ivory, [0, 0.17, 0.094], [0.15, 0.15, 0.1]);
  m.add("ball", fur, [0, 0.52, 0], [0.29, 0.245, 0.22]);
  for (const s of [-1, 1]) {
    m.add("ball", fur, [s * 0.22, 0.68, 0], [0.097, 0.1, 0.077]);
    m.add("ball", "#e59478", [s * 0.22, 0.68, 0.051], [0.058, 0.06, 0.037]);
    m.add("ball", fur, [s * 0.2, 0.23, 0.08], [0.087, 0.115, 0.08], [0, 0, s * 0.5]);
    m.add("ball", fur, [s * 0.135, 0.09, 0.14], [0.1, 0.097, 0.11]);
    m.add("ball", "#321d25", [s * 0.105, 0.54, 0.21], [0.028, 0.033, 0.022]);
  }
  m.add("ball", ivory, [0, 0.456, 0.205], [0.108, 0.074, 0.047]);
  m.add("ball", "#422022", [0, 0.484, 0.248], [0.043, 0.027, 0.017]);
  m.add("cushion", scarf, [0, 0.32, 0], [0.46, 0.088, 0.37]);
  m.add("cushion", scarf, [0.119, 0.253, 0.195], [0.084, 0.2, 0.047], [0, 0, 0.27]);
}

export function pixelWall(m: Model) {
  const front = 7;
  enclose(m, { x: 0, width: 16, back: -7, front, height: 5.96,
    wall: "#aa694e", ceiling: "#93553e", beam: walnut });
  m.group([0, 0, front], Math.PI, () => {
    m.add("box", "#965334", [0, 0.56, 0.06], [16, 1.12, 0.14]);
    for (const y of [0.12, 1.12, 5.25]) {
      m.add("box", walnut, [0, y, 0.14], [16, 0.19, 0.26]);
      m.add("glow", honey, [0, y + 0.08, 0.28], [16, 0.03, 0.02]);
    }
    // Backlit pixel-art panorama, framed like the cabinet marquees.
    for (const x of [-7.84, -4, 4, 7.84]) m.add("box", walnut, [x, 3, 0.12], [0.24, 6, 0.35]);
    for (const x of [-5.92, 0, 5.92]) {
      const w = x ? 3.26 : 7.42;
      m.add("box", walnut, [x, 3.07, 0.09], [w + 0.24, 3.2, 0.2]);
      m.add("glow", "#292443", [x, 3.07, 0.2], [w, 2.94, 0.04]);
      for (let i = 0; i < 16; i++) {
        const h = 0.18 * (1 + Math.round(4 * Math.abs(Math.sin(0.46 * i + x))));
        const px = x + (i - 7.5) * w / 16;
        m.add("glow", "#496483", [px, 1.6 + h / 2, 0.23], [w / 16, h, 0.04]);
        m.add("glow", "#9adce0", [px, 1.66 + h, 0.23], [w / 16, 0.12, 0.04]);
        if (i % 3 === 1) m.add("glow", ivory, [px, 4.12 + 0.19 * Math.cos(i), 0.23], [0.07, 0.07, 0.04]);
      }
      const ink = x < 0 ? "#55dfd3" : x > 0 ? "#ffc761" : "#ff5575";
      heart.forEach((row, j) => {
        for (let i = 0; i < row.length; i++) {
          if (row[i] === "1") m.add("glow", ink, [x + (i - 3) * 0.18, 3.76 - j * 0.18, 0.28], [0.175, 0.175, 0.1]);
        }
      });
    }
  });
}

function wallDecor(m: Model) {
  m.add("cushion", walnut, [-0.3, 3.5, -6.64], [4.42, 1.25, 0.26]);
  for (const x of [-6.15, -4.42]) {
    m.add("box", walnut, [x, 3.46, -6.74], [1.41, 1.67, 0.14]);
    m.add("box", honey, [x, 3.46, -6.66], [1.29, 1.55, 0.04]);
  }
  m.group([5.23, 3.02, -6.56], 0, () => {
    m.add("cushion", walnut, [0, 0, 0], [4.05, 0.18, 0.79]);
    m.add("box", honey, [0, 0, 0.4], [3.99, 0.07, 0.02]);
    for (const s of [-1, 1]) {
      m.add("box", walnut, [s * 1.6, -0.26, -0.05], [0.15, 0.13, 0.76], [-0.59, 0, 0]);
    }
    const bears = [[honey, "#d93441"], [ivory, "#258677"], ["#de8064", ivory],
      ["#84503f", "#4cb8ba"], [ivory, "#c3374f"]];
    bears.forEach(([fur, scarf], i) => {
      m.group([(i - 2) * 0.76, 0.09, 0], (2 - i) * 0.14, () => prizeBear(m, fur, scarf), i === 2 ? 1.23 : 1);
    });
  });
}

function stringLights(m: Model) {
  for (const [left, right] of [[-7.8, -2.9], [-2.9, 2.3], [2.3, 7.8]]) {
    let previous: Vec3 = [left, 4.94, -6.35];
    for (let i = 1; i <= 12; i++) {
      const t = i / 12;
      const x = left + (right - left) * t;
      const y = 4.94 - 0.48 * Math.sin(t * Math.PI);
      const at: Vec3 = [x, y, -6.35];
      m.rod("#532c26", previous, at, 0.018);
      previous = at;
      m.add("drum", walnut, [x, y - 0.045, -6.35], [0.038, 0.09, 0.038]);
      m.lamp([x, y - 0.14, -6.35], 0.065, 0.72);
    }
  }
}

export function ArcadeWall() {
  const sign = usePainting(neon);
  const winter = usePainting(winterPrint);
  const cocoa = usePainting(cocoaPrint);
  const { power } = useRoomLighting();
  const tube = useRef<MeshBasicMaterial>(null!);
  useFrame(() => tube.current.color.setScalar(0.42 + 0.58 * power.current));
  return (
    <>
      <Scenery build={wallDecor} />
      <FirstPersonOnly>
        <Scenery build={pixelWall} shadows={false} />
      </FirstPersonOnly>
      <OverheadPower.Provider value={power}>
        <Scenery build={stringLights} overhead shadows={false} />
      </OverheadPower.Provider>
      <mesh position={[-0.3, 3.5, -6.5]}>
        <planeGeometry args={[4.14, 1.035]} />
        <meshBasicMaterial ref={tube} map={sign} toneMapped={false} />
      </mesh>
      {[winter, cocoa].map((map, i) => (
        <mesh key={i} position={[i === 0 ? -6.15 : -4.42, 3.46, -6.635]}>
          <planeGeometry args={[1.17, 1.41]} />
          <meshLambertMaterial map={map} />
        </mesh>
      ))}
    </>
  );
}

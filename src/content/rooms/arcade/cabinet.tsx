"use client";

import { useCallback, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { LinearFilter } from "three";
import { type Model, paint, Scenery, usePainting } from "@sdk";
import type { Painter } from "./play";

const brass = "#eab763";
const ink = "#241a28";
export const sides = [-1, 1];

export function button(m: Model, x: number, color: string) {
  m.add("drum", brass, [x, 1.09, 0.43], [0.083, 0.05, 0.083]);
  m.add("bulb", color, [x, 1.12, 0.43], [0.067, 0.035, 0.067]);
}

// Keep the footprint, coin door and sloped tube consistent across the row.
// Scenery batches the trim and custom details with the shell by primitive.
export function shell(m: Model, enamel: string, trim: string, light: string) {
  m.shadow(0, 0, 1.85, 1.7);
  m.add("box", ink, [0, 0.07, 0], [1.06, 0.14, 0.96]);
  m.add("box", enamel, [0, 0.55, 0], [1, 0.94, 0.91]);
  m.add("box", trim, [0, 0.17, 0], [1.04, 0.05, 0.95]);
  m.add("box", ink, [0, 0.58, 0.46], [0.36, 0.42, 0.045]);
  m.add("box", brass, [0, 0.68, 0.49], [0.22, 0.13, 0.035]);
  m.add("box", ink, [0, 0.69, 0.515], [0.13, 0.027, 0.02]);
  m.add("glow", light, [0, 0.5, 0.49], [0.13, 0.065, 0.02]);
  m.add("box", enamel, [0, 1.52, -0.14], [1.01, 1.09, 0.68]);
  m.add("box", ink, [0, 1.59, 0.265], [0.95, 0.91, 0.14], [-0.18, 0, 0]);
  m.add("box", trim, [0, 1.02, 0.33], [1.06, 0.135, 0.53], [0.12, 0, 0]);
  m.add("glow", light, [0, 1.0, 0.603], [1.02, 0.035, 0.025]);
  m.add("box", enamel, [0, 2.15, -0.015], [1.08, 0.32, 0.92]);
  m.add("box", trim, [0, 2.32, 0], [1.12, 0.055, 0.96]);
  for (const side of sides) {
    m.add("box", trim, [side * 0.49, 1.57, 0.22], [0.082, 0.98, 0.32], [-0.18, 0, 0]);
    m.add("glow", light, [side * 0.483, 1.54, 0.39], [0.022, 0.84, 0.014], [-0.18, 0, 0]);
    m.add("box", trim, [side * 0.47, 0.55, 0.45], [0.055, 0.81, 0.045]);
    for (let i = 0; i < 3; i++) {
      m.add("box", ink, [side * 0.33, 0.36 + i * 0.068, 0.46], [0.14, 0.03, 0.02]);
    }
  }
}

interface CabinetProps {
  build: (model: Model) => void;
  title: string;
  color: string;
  attract: Painter;
  emblem: (ctx: CanvasRenderingContext2D, x: number, y: number) => void;
}

export function Cabinet({ build, title, color, attract, emblem }: CabinetProps) {
  const sign = usePainting(useCallback(() => paint(512, 128, c => {
    c.fillStyle = color;
    c.fillRect(0, 0, 512, 128);
    c.strokeStyle = "#ffda8d";
    c.lineWidth = 6;
    c.strokeRect(6, 6, 500, 116);
    c.font = "900 64px sans-serif";
    c.textAlign = "center";
    c.fillStyle = "#fff4ce";
    c.fillText(title.toUpperCase(), 256, 86, 352);
    for (const x of [46, 466]) {
      c.save();
      c.translate(x, 64);
      c.scale(2, 2);
      emblem(c, 0, 0);
      c.restore();
    }
  }), [title, color, emblem]));
  const screen = usePainting(useCallback(() => {
    const texture = paint(320, 272, c => attract(c, 0));
    texture.generateMipmaps = false;
    texture.minFilter = LinearFilter;
    return texture;
  }, [attract]));
  const lastFrame = useRef(-1);
  useFrame(({ clock }) => {
    // The tiny attract screens only need twelve redraws a second.
    if (clock.elapsedTime - lastFrame.current < 1 / 12) return;
    lastFrame.current = clock.elapsedTime;
    attract(screen.image.getContext("2d"), clock.elapsedTime);
    screen.needsUpdate = true;
  });

  return (
    <>
      <Scenery build={build} />
      <mesh position={[0, 2.15, 0.45]}>
        <planeGeometry args={[1.04, 0.27]} />
        <meshBasicMaterial map={sign} toneMapped={false} />
      </mesh>
      <mesh position={[0, 1.59, 0.342]} rotation-x={-0.18}>
        <planeGeometry args={[0.855, 0.73]} />
        <meshBasicMaterial map={screen} toneMapped={false} />
      </mesh>
    </>
  );
}

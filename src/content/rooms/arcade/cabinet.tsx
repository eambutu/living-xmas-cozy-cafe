"use client";

import { useCallback, useRef } from "react";
import { Html, RoundedBox } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import { LinearFilter, type MeshBasicMaterial } from "three";
import {
  type InteractableComponentProps, type Model, paint, Scenery, usePainting, useRoomEvent,
} from "@sdk";
import { shortName, useCabinetPresence, type GameSnapshot } from "./lobby";
import type { Painter } from "./play";

const brass = "#eab763";
const ink = "#241a28";
export const sides = [-1, 1];

function chestnut() {
  return paint(128, 128, c => {
    c.fillStyle = "#a75e36";
    c.fillRect(0, 0, 128, 128);
    for (let x = -4; x < 136; x += 3) {
      c.strokeStyle = x % 2 ? "#ffc47766" : "#58261766";
      c.lineWidth = x % 2 ? 1 : 2;
      c.beginPath();
      c.moveTo(x, 0);
      c.bezierCurveTo(x - 10, 42, x + 14 * Math.cos(x / 9), 89, x, 128);
      c.stroke();
    }
  });
}

export function button(m: Model, x: number, color: string) {
  m.add("drum", ink, [x, 1.09, 0.43], [0.092, 0.05, 0.092]);
  m.add("drum", brass, [x, 1.117, 0.43], [0.083, 0.016, 0.083]);
  m.add("bulb", color, [x, 1.13, 0.43], [0.067, 0.035, 0.067]);
  m.add("bulb", "#fff5cd", [x - 0.025, 1.16, 0.425], [0.018, 0.005, 0.011]);
}

export function joystick(m: Model, x: number, color: string) {
  m.add("drum", ink, [x, 1.115, 0.43], [0.105, 0.053, 0.105]);
  m.add("drum", brass, [x, 1.2, 0.43], [0.025, 0.18, 0.025]);
  m.add("ball", color, [x, 1.31, 0.43], [0.093, 0.093, 0.093]);
  m.add("bulb", "#fff4c4", [x - 0.035, 1.363, 0.495], [0.022, 0.017, 0.015]);
}

// Keep the footprint, coin door and sloped tube consistent across the row.
// Scenery batches the trim and custom details with the shell by primitive.
export function shell(m: Model, enamel: string, trim: string, light: string) {
  m.shadow(0, 0, 1.85, 1.7, 0.022);
  m.add("box", ink, [0, 0.07, 0], [1.06, 0.14, 0.96]);
  m.add("glow", "#ffbb61", [0, 0.082, 0.485], [0.97, 0.045, 0.015]);
  m.add("haze", "#ff8d37", [0, 0.024, 0.51], [1.87, 1.32, 1], [-Math.PI / 2, 0, 0]);
  m.add("cushion", enamel, [0, 0.55, 0], [0.9, 0.94, 0.91]);
  m.add("box", brass, [0, 0.17, 0], [1.04, 0.05, 0.95]);
  m.add("cushion", ink, [0, 0.58, 0.46], [0.39, 0.47, 0.045]);
  m.add("box", brass, [0, 0.68, 0.49], [0.22, 0.13, 0.035]);
  m.add("box", ink, [0, 0.69, 0.515], [0.13, 0.027, 0.02]);
  m.add("glow", light, [0, 0.54, 0.49], [0.13, 0.065, 0.02]);
  m.add("box", brass, [0, 0.414, 0.5], [0.23, 0.088, 0.05]);
  m.add("box", ink, [0, 0.424, 0.528], [0.18, 0.047, 0.016]);
  m.add("box", enamel, [0, 1.52, -0.14], [1.01, 1.09, 0.68]);
  m.add("box", ink, [0, 1.59, 0.265], [0.95, 0.91, 0.14], [-0.18, 0, 0]);
  m.add("cushion", trim, [0, 1.02, 0.33], [1.06, 0.135, 0.53], [0.12, 0, 0]);
  m.add("glow", light, [0, 1.0, 0.603], [1.02, 0.035, 0.025]);
  m.add("box", enamel, [0, 2.15, -0.015], [1.08, 0.32, 0.92]);
  m.add("box", trim, [0, 2.32, 0], [1.12, 0.055, 0.96]);
  for (const side of sides) {
    // A raised, slanted bezel leaves the whole live game texture visible.
    m.add("cushion", ink, [side * 0.446, 1.59, 0.36], [0.04, 0.8, 0.056], [-0.18, 0, 0]);
    m.add("cushion", ink, [0, 1.59 + side * 0.385, 0.36 - side * 0.07],
      [0.89, 0.045, 0.056], [-0.18, 0, 0]);
    m.add("glow", brass, [0, 2.15 + side * 0.143, 0.457], [1.08, 0.016, 0.023]);
    m.add("box", trim, [side * 0.49, 1.57, 0.22], [0.082, 0.98, 0.32], [-0.18, 0, 0]);
    m.add("glow", light, [side * 0.483, 1.54, 0.39], [0.022, 0.84, 0.014], [-0.18, 0, 0]);
    m.add("box", brass, [side * 0.4, 0.55, 0.456], [0.023, 0.78, 0.012]);
    for (let i = 0; i < 3; i++) {
      m.add("box", ink, [side * 0.33, 0.36 + i * 0.068, 0.46], [0.14, 0.03, 0.02]);
    }
  }
}

interface CabinetProps extends Pick<InteractableComponentProps, "slug" | "isNear" | "isOpen" | "openOverlay"> {
  build: (model: Model) => void;
  title: string;
  color: string;
  maxPlayers?: 1 | 2;
  attract: Painter;
  drawSnapshot: (ctx: CanvasRenderingContext2D, data: unknown, time: number) => void;
  emblem: (ctx: CanvasRenderingContext2D, x: number, y: number) => void;
}

export function Cabinet({
  slug, isNear, isOpen, openOverlay, build, title, color, maxPlayers = 1, attract, drawSnapshot, emblem,
}: CabinetProps) {
  const lobby = useCabinetPresence(slug);
  const lobbyRef = useRef(lobby);
  lobbyRef.current = lobby;

  const liveSnapRef = useRef<{ snap: GameSnapshot; at: number } | null>(null);
  const marqueeGlowRef = useRef<MeshBasicMaterial>(null);

  useRoomEvent<GameSnapshot>(slug, "snap", (snap, meta) => {
    if (!snap || typeof snap !== "object") return;
    const p1Id = lobbyRef.current.p1?.id;
    if (!p1Id || meta.senderId !== p1Id) return;
    liveSnapRef.current = { snap, at: performance.now() };
  });

  const wood = usePainting(chestnut);
  const sign = usePainting(useCallback(() => paint(512, 128, c => {
    c.fillStyle = color;
    c.fillRect(0, 0, 512, 128);
    c.strokeStyle = "#ffda8d";
    c.lineWidth = 6;
    c.strokeRect(6, 6, 500, 116);
    c.font = "900 64px sans-serif";
    c.textAlign = "center";
    c.fillStyle = "#fff4ce";
    c.shadowColor = "#ff9944";
    c.shadowBlur = 9;
    c.fillText(title.toUpperCase(), 256, 86, 352);
    c.shadowBlur = 0;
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
    const active = lobbyRef.current;
    const hasPlayer = Boolean(active.p1);
    if (marqueeGlowRef.current) {
      marqueeGlowRef.current.opacity = hasPlayer
        ? 0.28 + Math.sin(clock.elapsedTime * 3.2) * 0.14
        : 0;
    }

    // The tiny attract screens only need twelve redraws a second.
    if (clock.elapsedTime - lastFrame.current < 1 / 12) return;
    lastFrame.current = clock.elapsedTime;

    const ctx = screen.image.getContext("2d") as CanvasRenderingContext2D;
    const live = liveSnapRef.current;
    const isActiveRound = active.phase === "playing" || active.phase === "paused";
    const showLive = hasPlayer && isActiveRound && live && performance.now() - live.at < 3000;

    if (showLive) {
      drawSnapshot(ctx, live.snap.data, live.snap.t);
    } else {
      attract(ctx, clock.elapsedTime);
    }

    if (active.p1) {
      const p1Short = shortName(active.p1.name, 10).toUpperCase();
      const statusTag = showLive ? "LIVE" : "READY";
      const label = maxPlayers === 2
        ? (active.p2
          ? `2/2 · ${statusTag} · WATCH`
          : isActiveRound
            ? `1/2 · ${statusTag} · WATCH`
            : `1/2 · JOIN ${p1Short}`)
        : `${statusTag} · ${p1Short}`;
      const ribbonY = showLive ? 0 : 238;
      const ribbonH = showLive ? 22 : 34;
      ctx.fillStyle = showLive ? "rgba(32, 23, 39, 0.78)" : "rgba(32, 23, 39, 0.88)";
      ctx.fillRect(0, ribbonY, 320, ribbonH);
      ctx.fillStyle = "#ffda8d";
      ctx.fillRect(0, showLive ? ribbonH - 1.5 : ribbonY, 320, showLive ? 1.5 : 2);
      ctx.font = showLive ? "bold 12px monospace" : "bold 15px monospace";
      ctx.textAlign = "center";
      ctx.fillStyle = "#fff4ce";
      ctx.fillText(label, 160, showLive ? 15 : 260, 304);
    }

    screen.needsUpdate = true;
  });

  const activeP1 = lobby.p1;
  const openJoinSlot = maxPlayers === 2 && Boolean(activeP1) && !lobby.p2 &&
    lobby.phase !== "playing" && lobby.phase !== "paused";
  const nearbyPrompt = activeP1
    ? (openJoinSlot ? `1/2 · Join ${shortName(activeP1.name, 12)}` : `Watch ${shortName(activeP1.name, 12)}`)
    : null;

  return (
    <>
      <Scenery build={build} />
      {sides.map(side => (
        <RoundedBox key={side} args={[0.94, 0.86, 0.12]} radius={0.034}
          smoothness={1} bevelSegments={1} rotation-y={side * Math.PI / 2}
          position={[side * 0.47, 0.55, 0]}>
          <meshLambertMaterial map={wood} />
        </RoundedBox>
      ))}
      <mesh position={[0, 2.15, 0.45]}>
        <planeGeometry args={[1.04, 0.27]} />
        <meshBasicMaterial map={sign} toneMapped={false} />
      </mesh>
      <mesh position={[0, 2.15, 0.454]}>
        <planeGeometry args={[1.1, 0.33]} />
        <meshBasicMaterial
          ref={marqueeGlowRef}
          color="#ffda8d"
          transparent
          opacity={0}
          depthWrite={false}
          toneMapped={false}
        />
      </mesh>
      <mesh position={[0, 1.59, 0.342]} rotation-x={-0.18}>
        <planeGeometry args={[0.855, 0.73]} />
        <meshBasicMaterial map={screen} toneMapped={false} />
      </mesh>
      {isNear && !isOpen && nearbyPrompt && (
        <Html position={[0, 2.74, 0.35]} center zIndexRange={[5, 4]}>
          <button
            type="button"
            onClick={event => {
              event.stopPropagation();
              openOverlay();
            }}
            className="whitespace-nowrap rounded-full border border-[#ffda8d] bg-[#362019]/95 px-3 py-1 text-xs font-semibold text-[#fff5df] shadow-md transition-transform hover:scale-105 motion-reduce:transition-none"
          >
            {nearbyPrompt}
          </button>
        </Html>
      )}
    </>
  );
}

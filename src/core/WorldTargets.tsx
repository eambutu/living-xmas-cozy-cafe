"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Html } from "@react-three/drei";
import { useThree } from "@react-three/fiber";
import type { Vec3 } from "@/sdk/types";
import { paint, usePainting } from "@/content/rooms/tavern/model";
import { useWorldContext } from "./WorldProvider";
import type { Target } from "./interactions";

// One shared, unlit decal. A narrow brass rim sits inside a soft falloff.
function paintHalo() {
  return paint(256, 256, (ctx) => {
    const glow = ctx.createRadialGradient(128, 128, 0, 128, 128, 128);
    glow.addColorStop(0, "#ffb34c25");
    glow.addColorStop(0.59, "#ffb34c40");
    glow.addColorStop(0.74, "#ffb34c99");
    glow.addColorStop(0.76, "#fff0b6");
    glow.addColorStop(0.81, "#ffdb80");
    glow.addColorStop(0.83, "#ffad3c80");
    glow.addColorStop(1, "#ffad3c00");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, 256, 256);
  });
}

function placement(target: Target): { anchor: Vec3; radii: [number, number]; height?: number } {
  switch (target.kind) {
    case "light-switch":
      return { anchor: [0, 0.79, 0.14], radii: [0.36, 0.47] };
    case "firewood":
      return { anchor: [1.63, 1.52, 0.68], radii: [1.52, 1.08] };
    case "candle":
      return { anchor: [0, target.height + (target.burning ? 0.68 : 1.37), 0], radii: [0.24, 0.24] };
    case "lighter":
      return { anchor: [0, target.available ? 1.46 : 0.6, 0], radii: [0.3, 0.3] };
    case "object":
      return target.item.cue ?? { anchor: [0, 1.5, 0], radii: [0.8, 0.8] };
    case "seat": {
      const { height } = target.seat;
      const radius = height < 0.75 ? 0.53 : 0.4;
      return { anchor: [0, height + 0.78, 0], radii: [radius, radius], height: height + 0.05 };
    }
    case "portal":
      return { anchor: [0, 2.84, 0.25], radii: [1.27, 0.92] };
    case "station":
      return target.section === "machine"
        ? { anchor: [0, 1.59, 0], radii: [1.04, 0.85], height: 0.02 }
        : { anchor: [0, 1.65, 0], radii: [1.36, 0.73], height: 0.02 };
    case "serving":
      return { anchor: [0, 0.94, 0], radii: [0.39, 0.39], height: 0.014 };
  }
}

export function WorldTargets({ children }: { children: (target: Target) => ReactNode }) {
  const { targets, primary, hint: nearestHint, interact, activeInteractableSlug, activePortalPrompt, autoWalk } = useWorldContext();
  const canvas = useThree((state) => state.gl.domElement);
  const halo = usePainting(paintHalo);
  const [hover, setHover] = useState<string | null>(null);
  const timer = useRef<number>(undefined);
  const paused = !!(activeInteractableSlug || activePortalPrompt);
  const hovering = !paused && !!hover && targets.some(
    (target) => target.id === hover && (target.kind !== "seat" || !target.occupied) &&
      (target.kind !== "serving" || target.action) && (target.kind !== "portal" || !target.blocked),
  );

  function promote(id: string) {
    window.clearTimeout(timer.current);
    setHover(id);
  }
  function leave(id: string) {
    // Bridge the gap between a mesh and its projected DOM button.
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setHover((prev) => prev === id ? null : prev), 220);
  }
  useEffect(() => () => window.clearTimeout(timer.current), []);
  useEffect(() => {
    if (!hovering) setHover(null);
    canvas.style.cursor = hovering ? "pointer" : "";
    return () => { canvas.style.cursor = ""; };
  }, [canvas, hovering]);

  return targets.map((target) => {
    const { id, position, kind } = target;
    const rotation = kind === "portal" ? target.portal.rotationY ?? 0 : 0;
    if ((kind === "serving" && !target.action) || (kind === "portal" && target.blocked)) {
      return <group key={id} position={position} rotation={[0, rotation, 0]}>{children(target)}</group>;
    }
    if (target.kind === "seat" && target.occupied) {
      return target.seat.Component ? <group key={id} position={position}>{children(target)}</group> : null;
    }
    const { anchor, radii, height = 0.05 } = placement(target);
    const promoted = hover === id;
    const hint = (kind === "candle" || kind === "lighter") && !target.action;
    const ownsKey = target === primary;
    const lit = !paused && (target.nearby || promoted);
    const bright = promoted || ownsKey || target === nearestHint;
    return (
      <group
        key={id}
        position={position}
        rotation={[0, rotation, 0]}
        onPointerMove={(e) => {
          if (paused || e.pointerType !== "mouse" || e.nativeEvent.target !== canvas) return;
          e.stopPropagation();
          promote(id);
        }}
        onPointerOut={() => leave(id)}
        onClick={(e) => {
          e.stopPropagation();
          if (paused || e.nativeEvent.target !== canvas || e.delta > 5) return;
          if (hint) {
            autoWalk.current = null;
            promote(id);
            timer.current = window.setTimeout(() => setHover(null), 2200);
          } else interact(target);
        }}
      >
        {children(target)}
        {lit && (
          <mesh
            name={"halo:" + id}
            position={kind === "light-switch" ? [0, 0, 0.08] : [0, height, 0]}
            rotation={[kind === "light-switch" ? 0 : -Math.PI / 2, 0, 0]}
            scale={[radii[0] * 2.54, radii[1] * 2.54, 1]}
            raycast={() => null}
          >
            <planeGeometry />
            <meshBasicMaterial map={halo} transparent opacity={bright ? 1 : 0.42} depthWrite={false} toneMapped={false} />
          </mesh>
        )}
        {lit && bright && (
          <Html position={anchor} center zIndexRange={[5, 4]} style={{ pointerEvents: "none" }}>
            <button
              type="button"
              data-target={id}
              disabled={hint}
              aria-keyshortcuts={ownsKey ? "E" : undefined}
              onPointerEnter={(e) => { if (e.pointerType === "mouse") promote(id); }}
              onPointerLeave={() => leave(id)}
              onPointerMove={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                interact(target);
              }}
              className="pointer-events-auto flex min-h-9 max-w-[85vw] cursor-pointer disabled:pointer-events-none items-center gap-2 rounded-full border border-[#ffda92] bg-[#fff6e4]/95 px-3 text-[13px] font-semibold whitespace-nowrap text-[#452d21] shadow-[0_3px_12px_#39180559] backdrop-blur-sm transition-colors select-none hover:bg-[#ffedc3] pointer-coarse:min-h-11 motion-reduce:transition-none"
            >
              {ownsKey && (
                <kbd aria-hidden="true" className="-ml-1 grid size-5 shrink-0 place-items-center rounded-md bg-[#395944] font-sans text-xs text-[#fff6e4] pointer-coarse:hidden">E</kbd>
              )}
              <span className="truncate">{target.label}</span>
            </button>
          </Html>
        )}
      </group>
    );
  });
}

"use client";

import { hudParchment } from "./hudStyles";
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { Html } from "@react-three/drei";
import { useFrame, useThree } from "@react-three/fiber";
import { MathUtils, Matrix4, PlaneGeometry, type Mesh, type MeshBasicMaterial, type Texture } from "three";
import type { Vec3 } from "@/sdk/types";
import { paint, usePainting } from "@/sdk/painting";
import { useWorldContext } from "./WorldContext";
import { useActivities } from "./features/activities/ActivitiesProvider";
import { useMovement } from "./features/movement/MovementProvider";
import { hasSnowballs } from "../../party/protocol";
import { snowballOwnsInteractKey, type propActionKeys, type RoomProp, type Target } from "./interactions";
import { propPresses } from "./features/presence/useLookAround";
import styles from "./WorldTargets.module.css";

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

const sharedHaloGeometry = new PlaneGeometry();

function Halo({ id, texture, radii, height, vertical, intensity, reducedMotion }: {
  id: string;
  texture: Texture;
  radii: [number, number];
  height: number;
  vertical: boolean;
  intensity: number;
  reducedMotion: MediaQueryList;
}) {
  const ref = useRef<Mesh<PlaneGeometry, MeshBasicMaterial>>(null);
  useFrame((_, delta) => {
    const mesh = ref.current;
    if (!mesh || mesh.material.opacity === intensity) return;
    // Converge in ~210 ms, including when the target changes mid-fade.
    const next = MathUtils.damp(mesh.material.opacity, intensity, 22, delta);
    const level = reducedMotion.matches || Math.abs(next - intensity) < 0.01 ? intensity : next;
    mesh.visible = level > 0;
    mesh.material.opacity = level;
    mesh.material.color.setScalar(0.8 + 0.2 * level);
    const scale = 2.54 * (0.88 + 0.12 * level);
    mesh.scale.set(radii[0] * scale, radii[1] * scale, 1);
  });

  return (
    <mesh
      ref={ref}
      name={"halo:" + id}
      visible={false}
      geometry={sharedHaloGeometry}
      position={vertical ? [0, 0, 0.08] : [0, height, 0]}
      rotation={[vertical ? 0 : -Math.PI / 2, 0, 0]}
      raycast={() => null}
    >
      <meshBasicMaterial map={texture} transparent opacity={0} depthWrite={false} toneMapped={false} />
    </mesh>
  );
}

interface Cue {
  anchor: Vec3;
  radii: [number, number];
  height?: number;
  vertical?: boolean;
}

export interface RoomPropAction {
  label: string;
  shortcut: typeof propActionKeys[number];
  onInteract: RoomProp["onInteract"];
}

/** First row owns E, hover Q and direct model clicks. Extra rows are nearby only. */
type PropActions = readonly [Omit<RoomPropAction, "shortcut">, RoomPropAction, ...RoomPropAction[]];

export type RoomPropTargetProps = Omit<RoomProp, "onInteract"> & {
  children: ReactNode;
  rotationY?: number;
  /** Local tooltip anchor and halo size. Set vertical for wall plates. */
  cue?: Cue;
} & (
  | { onInteract: RoomProp["onInteract"]; actions?: never }
  | { actions: PropActions; onInteract?: never }
);

const RenderTarget = createContext<((target: Target, model: ReactNode, cue?: Cue, rotationY?: number, actions?: PropActions) => ReactNode) | null>(null);

/** Place at the room root. Children keep their room context and use local coordinates. */
export function RoomPropTarget({
  id, position: [x, y, z], label, interactionRadius, onInteract, actions, rotationY, cue, children,
}: RoomPropTargetProps) {
  const { registerRoomProp, targets } = useWorldContext();
  const render = useContext(RenderTarget);
  // Inline handlers and position tuples are common. Only re-register when
  // ranking data changes, while always invoking the latest committed callback.
  const primary = actions ? actions[0].onInteract : onInteract;
  const action = useRef(primary);
  useLayoutEffect(() => { action.current = primary; }, [primary]);
  useLayoutEffect(() => registerRoomProp({
    id, position: [x, y, z], label, interactionRadius, onInteract: () => action.current(),
  }), [registerRoomProp, id, x, y, z, label, interactionRadius]);
  const target = targets.find((item) => item.kind === "prop" && item.id === id);
  // Throw before commit so a plugin cannot register against the room's IDs.
  if (!render) throw new Error("RoomPropTarget requires a room component");
  return target ? render(target, children, cue, rotationY, actions) : null;
}

function placement(target: Target, firstPerson: boolean): Cue {
  switch (target.kind) {
    case "prop":
      return { anchor: [0, 1.5, 0], radii: [0.6, 0.6] };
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
      return { anchor: firstPerson ? [0, 1.5, 0.15] : [0, 2.84, 0.25], radii: [1.27, 0.92] };
    case "station":
      return target.station.cue ?? { anchor: [0, 1.5, 0], radii: [0.6, 0.6] };
    case "serving":
      return { anchor: [0, 0.94, 0], radii: [0.39, 0.39], height: 0.014 };
  }
}

function available(target: Target) {
  if (target.kind === "object") return !target.inactive;
  if (target.kind === "portal") return !target.blocked;
  return (target.kind !== "seat" || !target.occupied) && (target.kind !== "serving" || !!target.action);
}

function isHint(target: Target) {
  return (target.kind === "candle" || target.kind === "lighter") && !target.action;
}

function useSettled(walking: boolean) {
  const [settled, setSettled] = useState(!walking);
  useEffect(() => {
    if (walking) {
      setSettled(false);
    } else if (!settled) {
      const timer = window.setTimeout(() => setSettled(true), 180);
      return () => window.clearTimeout(timer);
    }
  }, [walking, settled]);
  return !walking && settled;
}

function PromptButton({ autoFade, deferFade, firstPerson, seatId, label, children, ...props }: ComponentProps<"button"> & {
  autoFade: boolean;
  deferFade: boolean;
  firstPerson: boolean;
  seatId?: string | null;
  label: string;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  const [idle, setIdle] = useState(false);
  useEffect(() => {
    setIdle(false);
  }, [autoFade, firstPerson, seatId, label]);
  useEffect(() => {
    const button = ref.current;
    if (!button || !autoFade) return;
    // SceneLabels hides offscreen prompts and also translates visible ones.
    // Only a change in visibility should restart the idle countdown.
    let timer: number | undefined;
    const update = () => {
      if (button.style.visibility === "hidden") {
        window.clearTimeout(timer);
        timer = undefined;
        setIdle(false);
      } else if (!deferFade) {
        timer ??= window.setTimeout(() => setIdle(true), 7000);
      }
    };
    const observer = new MutationObserver(update);
    observer.observe(button, { attributeFilter: ["style"] });
    update();
    return () => {
      observer.disconnect();
      window.clearTimeout(timer);
    };
  }, [autoFade, deferFade, firstPerson, seatId, label]);

  return (
    <button {...props} ref={ref} data-idle={(autoFade && idle) || undefined}>
      {children}
      <span className="truncate">{label}</span>
    </button>
  );
}

function PropMenu({ target, actions, quiet, interact, primaryShortcut }: {
  primaryShortcut?: "E" | "Q";
  target: Extract<Target, { kind: "prop" }>;
  actions: PropActions;
  quiet: boolean;
  interact: (target: Target) => void;
}) {
  const [first, ...rest] = actions;
  return (
    <div
      role="group"
      aria-label={target.label}
      aria-hidden={quiet || undefined}
      inert={quiet}
      data-target={target.id}
      onPointerMove={(event) => event.stopPropagation()}
      className={`${styles.prompt} pointer-events-auto w-40 max-w-[85vw] overflow-hidden rounded-2xl border-2 border-[#e5bd79] bg-[#204438] text-[#fff4d9] shadow-[0_3px_0_#432619,0_6px_16px_#24130855] select-none`}
    >
      <div className="flex items-center justify-center gap-2 px-3 py-1.5 font-serif text-base font-semibold">
        <span aria-hidden="true" className="size-1.5 shrink-0 rotate-45 bg-[#e5bd79]" />
        <span className="truncate">{target.label}</span>
        <span aria-hidden="true" className="size-1.5 shrink-0 rotate-45 bg-[#e5bd79]" />
      </div>
      <div
        onWheel={(event) => event.stopPropagation()}
        className="max-h-[45dvh] divide-y divide-[#e5bd79]/60 overflow-y-auto overscroll-contain bg-[#fff6e4] text-[#452d21]"
      >
        {[{ ...first, shortcut: primaryShortcut }, ...rest].map(({ label, shortcut, onInteract }, index) => (
          <button
            key={index === 0 ? "primary" : shortcut}
            type="button"
            aria-keyshortcuts={shortcut}
            onClick={(event) => {
              event.stopPropagation();
              interact(index === 0 ? target : { ...target, secondary: true, onInteract });
            }}
            className="flex min-h-10 w-full cursor-pointer items-center gap-2.5 px-3 text-sm font-semibold hover:bg-[#ffedc3] focus-visible:bg-[#ffedc3] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#912f27] active:bg-[#f4dfb6] pointer-coarse:min-h-11"
          >
            {shortcut && <kbd aria-hidden="true" className="grid size-6 shrink-0 place-items-center rounded-md bg-[#395944] text-xs text-[#fff6e4] pointer-coarse:hidden">
              {shortcut}
            </kbd>}
            <span className="truncate">{label}</span>
            <svg aria-hidden="true" className="ml-auto shrink-0 text-[#966531]" width="14" height="14" viewBox="0 0 16 16">
              <path d="m6 3 5 5-5 5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        ))}
      </div>
    </div>
  );
}

export function WorldTargets({ children, model }: { children: ReactNode; model: (target: Target) => ReactNode }) {
  const {
    roomSlug, connected, targets, primary, hint: nearestHint, interact, activeInteractableSlug, activePortalPrompt, selfPlayer, autoWalk,
  } = useWorldContext();
  const { hasSnowballTarget } = useActivities();
  const { firstPerson } = useMovement();
  const snowball = !!(connected && hasSnowballs(roomSlug) && !selfPlayer.snowballsOff && !selfPlayer.away && selfPlayer.snowball);
  const snowOwnsKey = snowballOwnsInteractKey(snowball, hasSnowballTarget, primary);
  const canvas = useThree((state) => state.gl.domElement);
  const halo = usePainting(paintHalo);
  const reducedMotion = useMemo(() => window.matchMedia("(prefers-reduced-motion: reduce)"), []);
  // The controller sends undefined during a walk and null on its final step.
  const settled = useSettled(selfPlayer.seatId === undefined);
  const [hover, setHover] = useState<{ id: string; hintOnly: boolean } | null>(null);
  const hoverRef = useRef(hover);
  hoverRef.current = hover;
  const hoverButton = useRef<string | null>(null);
  const timer = useRef<number>(undefined);
  const paused = !selfPlayer.name || !!(activeInteractableSlug || activePortalPrompt);
  const hovering = !paused && !!hover && targets.some((target) =>
    target.id === hover.id && available(target) && (!hover.hintOnly || isHint(target))
  );

  // Re-entering the canvas after closing a dialog can happen without a move.
  // Give Fiber the new coordinates before replaying hits as the camera moves.
  const movePointer = useThree((state) => state.events.handlers?.onPointerMove);
  useEffect(() => {
    if (!movePointer) return;
    canvas.addEventListener("pointerenter", movePointer);
    return () => canvas.removeEventListener("pointerenter", movePointer);
  }, [canvas, movePointer]);

  const lastView = useMemo(() => new Matrix4(), []);
  const lastProjection = useMemo(() => new Matrix4(), []);
  const cameraMovingRef = useRef(false);
  const replaying = useRef(false);
  const replayHit = useRef(false);
  const lastPointer = useRef<PointerEvent | null>(null);
  useEffect(() => {
    const track = (e: PointerEvent) => {
      if (e.pointerType === "mouse") lastPointer.current = e;
    };
    const clear = () => { lastPointer.current = null; };
    window.addEventListener("pointermove", track, { passive: true, capture: true });
    window.addEventListener("pointerenter", track, { passive: true, capture: true });
    document.documentElement.addEventListener("pointerleave", clear);
    window.addEventListener("blur", clear);
    return () => {
      window.removeEventListener("pointermove", track, true);
      window.removeEventListener("pointerenter", track, true);
      document.documentElement.removeEventListener("pointerleave", clear);
      window.removeEventListener("blur", clear);
    };
  }, []);
  const [cameraMoving, setCameraMoving] = useState(false);
  useFrame(({ camera, events }) => {
    if (paused) return;
    camera.updateMatrixWorld();
    const unchanged = lastView.equals(camera.matrixWorld) && lastProjection.equals(camera.projectionMatrix);
    const moving = !unchanged;
    if (moving !== cameraMovingRef.current) {
      cameraMovingRef.current = moving;
      setCameraMoving(moving);
    }
    if (unchanged) return;
    lastView.copy(camera.matrixWorld);
    lastProjection.copy(camera.projectionMatrix);
    const pointer = lastPointer.current;
    const underPointer = pointer ? document.elementFromPoint(pointer.clientX, pointer.clientY) : null;
    const overHoverButton = !!(
      hoverButton.current &&
      underPointer?.closest?.("[data-target]")?.getAttribute("data-target") === hoverButton.current
    );
    if (overHoverButton) return;
    if (hoverButton.current) {
      const id = hoverButton.current;
      hoverButton.current = null;
      leave(id);
    }
    const overCanvas = pointer ? underPointer === canvas : canvas.matches(":hover");
    if (overCanvas) {
      replaying.current = true;
      replayHit.current = false;
      try {
        if (pointer && movePointer) movePointer(pointer);
        else events.update?.();
      } finally {
        replaying.current = false;
      }
      if (hoverRef.current && !replayHit.current && timer.current === undefined) {
        leave(hoverRef.current.id);
      }
    } else if (hoverRef.current && timer.current === undefined) {
      leave(hoverRef.current.id);
    }
  });

  function promote(id: string, hintOnly = false, fromButton = false) {
    window.clearTimeout(timer.current);
    timer.current = undefined;
    if (replaying.current) replayHit.current = true;
    hoverButton.current = fromButton ? id : null;
    setHover(prev => prev?.id === id && prev.hintOnly === hintOnly ? prev : { id, hintOnly });
  }
  function leave(id: string) {
    if (hoverButton.current === id) hoverButton.current = null;
    // Bridge the gap between a mesh and its projected DOM button.
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      timer.current = undefined;
      setHover((prev) => prev?.id === id ? null : prev);
    }, 220);
  }
  useEffect(() => () => window.clearTimeout(timer.current), []);
  useEffect(() => {
    if (!hovering) setHover(null);
    canvas.style.cursor = hovering ? "pointer" : "";
    return () => { canvas.style.cursor = ""; };
  }, [canvas, hovering]);

  function renderTarget(target: Target, content: ReactNode, cue = placement(target, firstPerson), rotationY = 0, actions?: PropActions) {
    const { id, position, kind } = target;
    if (kind === "object" && target.inactive) {
      return <group key={id} position={position}>{content}</group>;
    }
    const { anchor, radii, height = 0.05, vertical = false } = cue;
    const promoted = hovering && hover.id === id;
    const hint = isHint(target);
    const ownsKey = target === primary && !snowOwnsKey;
    const shortcut = ownsKey ? "E" : promoted && !hint ? "Q" : undefined;
    const lit = !paused && (target.nearby || promoted);
    const bright = promoted || target === primary || target === nearestHint;
    const quiet = !settled && !promoted;
    const highlight = (
      <Halo
        id={id} texture={halo} radii={radii} height={height}
        vertical={vertical}
        intensity={lit ? (bright ? 1 : 0.42) : 0}
        reducedMotion={reducedMotion}
      />
    );
    const rotation = kind === "portal" ? target.portal.rotationY ?? 0 : rotationY;
    if (!available(target)) {
      const showModel = target.kind === "seat" ? target.seat.Component :
        target.kind === "portal" || (target.kind === "serving" && target.recipe);
      return (
        <group
          key={id}
          position={position}
          rotation={[0, rotation, 0]}
          onPointerDown={(e) => propPresses.add(e.nativeEvent)}
        >
          {showModel && content}
          {highlight}
        </group>
      );
    }
    return (
      <group
        key={id}
        position={position}
        rotation={[0, rotation, 0]}
        onPointerDown={(e) => propPresses.add(e.nativeEvent)}
        onPointerMove={(e) => {
          if (paused || (e.nativeEvent.target !== canvas && !replaying.current)) return;
          // Fiber also replays wheel events, which have no pointerType.
          if (e.pointerType !== "mouse" && !(e.nativeEvent instanceof WheelEvent)) return;
          e.stopPropagation();
          promote(id);
        }}
        onPointerOut={() => leave(id)}
        onClick={(e) => {
          e.stopPropagation();
          if (paused || e.nativeEvent.target !== canvas) return;
          if (hint) {
            autoWalk.current = null;
            if (promoted && !hover.hintOnly) return;
            // A tap can reveal a hint but cannot grant Q when the action changes.
            promote(id, true);
            timer.current = window.setTimeout(() => setHover(null), 2200);
          } else interact(target);
        }}
      >
        {content}
        {highlight}
        {lit && target === primary && actions && target.kind === "prop" ? (
          <Html position={anchor} zIndexRange={[5, 4]} style={{ pointerEvents: "none", transform: "translate(-50%, calc(-100% - 8px))" }}>
            <PropMenu target={target} actions={actions} quiet={quiet} interact={interact} primaryShortcut={shortcut} />
          </Html>
        ) : lit && bright && (
          <Html position={anchor} center zIndexRange={[5, 4]} style={{ pointerEvents: "none" }}>
            <PromptButton
              autoFade={settled && !promoted}
              deferFade={cameraMoving}
              firstPerson={kind === "portal" && firstPerson}
              seatId={selfPlayer.seatId}
              label={actions?.[0].label ?? target.label}
              type="button"
              data-target={id}
              disabled={hint}
              aria-keyshortcuts={shortcut}
              aria-hidden={quiet || undefined}
              tabIndex={quiet ? -1 : undefined}
              onPointerEnter={(e) => { if (e.pointerType === "mouse" && !cameraMovingRef.current) promote(id, false, true); }}
              onPointerLeave={() => leave(id)}
              onPointerMove={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                if (e.detail > 0 && roomSlug === "beach" && (id === "beach-practice" || id === "beach-volleyball")) {
                  e.currentTarget.blur();
                }
                interact(target);
              }}
              className={`${styles.prompt} pointer-events-auto flex min-h-9 max-w-[85vw] cursor-pointer disabled:pointer-events-none items-center gap-2 rounded-full ${hudParchment} px-3 text-[13px] font-semibold whitespace-nowrap shadow-[0_3px_12px_#39180559] backdrop-blur-sm select-none hover:bg-[#ffedc3] pointer-coarse:min-h-11`}
            >
              {shortcut && (
                <kbd
                  aria-hidden="true"
                  className={`-ml-1 grid size-5 shrink-0 place-items-center rounded-md text-xs font-medium pointer-coarse:hidden ${
                    ownsKey ? "bg-[#395944] text-[#fff6e4]" : "bg-[#ddaa58] text-[#38251e]"
                  }`}
                >
                  {shortcut}
                </kbd>
              )}
            </PromptButton>
          </Html>
        )}
      </group>
    );
  }

  return (
    <>
      <RenderTarget.Provider value={renderTarget}>{children}</RenderTarget.Provider>
      {targets.map((target) => target.kind === "prop" ? null : renderTarget(target, model(target)))}
    </>
  );
}

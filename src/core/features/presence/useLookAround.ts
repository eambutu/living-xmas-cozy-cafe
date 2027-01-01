import { useCallback, useEffect, useMemo, useRef } from "react";
import { useThree } from "@react-three/fiber";
import { MathUtils, Vector2 } from "three";
import type { Vec3 } from "@/sdk/types";

// Magnify the current shot without moving the camera through scenery.
const MIN_ZOOM = 0.6;
const MAX_ZOOM = 1.4;
const ZOOM_STEP = 1.12;

// First-person arrow-key look speeds in pan units per second:
// pan.x * PI = yaw (~126 deg/s), pan.y * 1.15 = pitch (~66 deg/s).
const ARROW_YAW_SPEED = 0.7;
const ARROW_PITCH_SPEED = 1.0;
// Minimum impulse when an arrow key is tapped and released before the next frame.
const ARROW_TAP_SECONDS = 0.08;
const LOOK_ARROW_KEYS = new Set(["arrowleft", "arrowright", "arrowup", "arrowdown"]);
const TEXT_CONTROL_SELECTOR = 'input, textarea, select, [contenteditable], [role=textbox], [role=log], [role="group"][aria-label="Choose a reaction"], [role="group"][tabindex], [data-chat-bubble][aria-expanded="true"]';
const MODAL_OR_MENU_SELECTOR = '[aria-expanded="true"]:not([data-chat-bubble]), [role="dialog"], [role="menu"], [role="listbox"]';

function separation(a: PointerEvent, b: PointerEvent) {
  return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
}

// The canvas receives pointerdown before Fiber bubbles it through the scene.
// Remember mesh hits so touch pans and double clicks start on empty scenery.
export const propPresses = new WeakSet<PointerEvent>();

export function useLookAround(
  disabled: boolean,
  canZoom: boolean,
  firstPerson: boolean,
  handlers: {
    seatId: string | undefined;
    floorSpot: (event: PointerEvent) => Vec3 | undefined;
    onHint?: (spot: Vec3 | null) => void;
    onWalk: (spot: Vec3, gesture: "tap" | "double-click") => boolean;
    onRecenter: () => void;
  },
) {
  const canvas = useThree((state) => state.gl.domElement);
  const surface = useThree((state) => state.events.connected);
  const pan = useMemo(() => new Vector2(), []);
  const zoom = useRef(1);
  const start = useRef<Vector2 | null>(null);
  const heldArrows = useMemo(() => new Map<string, number>(), []);
  const pendingArrowTap = useMemo(() => new Vector2(), []);
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;

  const clearKeyboardLook = useCallback(() => {
    heldArrows.clear();
    pendingArrowTap.set(0, 0);
  }, [heldArrows, pendingArrowTap]);

  function resetLook() {
    pan.set(0, 0);
    // Keep consuming a held drag's click, but discard its starting offset
    // so neither movement nor release can restore it after walking.
    start.current = null;
    clearKeyboardLook();
  }

  useEffect(() => {
    if (disabled || !firstPerson) {
      clearKeyboardLook();
      return;
    }
    const modalOrMenuOpen = () => document.querySelector(MODAL_OR_MENU_SELECTOR) !== null;
    function keydown(event: KeyboardEvent) {
      const key = event.key.toLowerCase();
      if (!LOOK_ARROW_KEYS.has(key)) return;
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.isComposing || modalOrMenuOpen()) return;
      if (event.target instanceof Element && event.target.closest(TEXT_CONTROL_SELECTOR)) return;
      event.preventDefault();
      if (event.repeat) return;
      heldArrows.set(key, 0);
    }
    function keyup(event: KeyboardEvent) {
      const key = event.key.toLowerCase();
      const stepped = heldArrows.get(key);
      if (stepped === undefined) return;
      heldArrows.delete(key);
      const remaining = ARROW_TAP_SECONDS - stepped;
      if (remaining <= 0) return;
      if (key === "arrowleft") pendingArrowTap.x -= ARROW_YAW_SPEED * remaining;
      else if (key === "arrowright") pendingArrowTap.x += ARROW_YAW_SPEED * remaining;
      else if (key === "arrowup") pendingArrowTap.y -= ARROW_PITCH_SPEED * remaining;
      else if (key === "arrowdown") pendingArrowTap.y += ARROW_PITCH_SPEED * remaining;
    }
    function onFocusIn(event: FocusEvent) {
      if (event.target instanceof Element && event.target.closest(TEXT_CONTROL_SELECTOR)) {
        clearKeyboardLook();
      }
    }
    function onVisibilityChange() {
      if (document.hidden) clearKeyboardLook();
    }
    window.addEventListener("keydown", keydown);
    window.addEventListener("keyup", keyup);
    window.addEventListener("focusin", onFocusIn);
    window.addEventListener("blur", clearKeyboardLook);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      clearKeyboardLook();
      window.removeEventListener("keydown", keydown);
      window.removeEventListener("keyup", keyup);
      window.removeEventListener("focusin", onFocusIn);
      window.removeEventListener("blur", clearKeyboardLook);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [disabled, firstPerson, heldArrows, pendingArrowTap, clearKeyboardLook]);

  useEffect(() => {
    if (!canZoom) zoom.current = 1;
    if (disabled || !(surface instanceof HTMLElement)) return;
    let press: { origin: PointerEvent; current: PointerEvent } | undefined;
    let pinch: { first: PointerEvent; second: PointerEvent; distance: number; zoom: number } | undefined;
    let consumeClick = false;
    let emptyTap: { mouseSpot?: Vec3; paired: boolean } | undefined;
    let tapTimer: number | undefined;
    function clearTapTimer() {
      if (tapTimer !== undefined) {
        window.clearTimeout(tapTimer);
        tapTimer = undefined;
      }
    }
    // Orb previews and other interactive overlays take pointer ownership from the canvas.
    function leaveCanvas() {
      clearTapTimer();
      handlersRef.current.onHint?.(null);
    }
    const menuOpen = () => document.querySelector('[aria-expanded="true"]:not([data-chat-bubble])') !== null;
    const sceneTarget = (target: EventTarget | null) => target === canvas ||
      (target instanceof Element && !!target.closest("[data-target]"));
    function setZoom(value: number) {
      zoom.current = MathUtils.clamp(value, MIN_ZOOM, MAX_ZOOM);
    }
    function wheel(event: WheelEvent) {
      if (!event.deltaY || !sceneTarget(event.target) || menuOpen()) return;
      event.preventDefault();
      // Trackpad pinches arrive as small ctrl-wheel deltas in CSS pixels.
      const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 :
        event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? canvas.clientHeight : 1;
      const steps = -event.deltaY * unit / (event.ctrlKey ? 12 : 100);
      setZoom(zoom.current * ZOOM_STEP ** steps);
    }
    // Desktop Safari reports a cumulative gesture scale instead of ctrl-wheel.
    // Touchscreen pinches already have a pair of canvas pointers.
    let gestureZoom: number | undefined;
    function gesture(event: Event) {
      if (!sceneTarget(event.target)) return;
      if (event.type === "gesturestart") gestureZoom = pinch || menuOpen() ? undefined : zoom.current;
      if (gestureZoom === undefined || pinch || menuOpen()) return;
      event.preventDefault();
      if ("scale" in event && typeof event.scale === "number") setZoom(gestureZoom * event.scale);
    }
    function keydown(event: KeyboardEvent) {
      clearTapTimer();
      if (!canZoom) return;
      if (event.key !== "=" && event.key !== "+" && event.key !== "-") return;
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.isComposing || menuOpen()) return;
      if (event.target instanceof Element && event.target.closest("input, textarea, select, [contenteditable], [role=log]")) return;
      event.preventDefault();
      const factor = event.key === "-" ? 1 / ZOOM_STEP : ZOOM_STEP;
      setZoom(zoom.current * factor);
    }
    function cancel() {
      clearTapTimer();
      emptyTap = undefined;
      if (press && canvas.hasPointerCapture(press.origin.pointerId)) canvas.releasePointerCapture(press.origin.pointerId);
      press = undefined;
      pinch = undefined;
      gestureZoom = undefined;
    }
    function lost(event: PointerEvent) {
      if (event.pointerId === press?.origin.pointerId || event.pointerId === pinch?.first.pointerId ||
        event.pointerId === pinch?.second.pointerId) cancel();
    }
    function down(event: PointerEvent) {
      clearTapTimer();
      if (!event.isPrimary) {
        emptyTap = undefined;
        // Only pair two touches that began on the world. A finger steering
        // the walk stick or scrolling a panel never joins a pinch.
        if (canZoom && event.pointerType === "touch" && sceneTarget(event.target) &&
          press?.origin.pointerType === "touch" && !menuOpen()) {
          const first = press.current;
          pinch = { first, second: event, distance: Math.max(1, separation(first, event)), zoom: zoom.current };
          press = undefined;
          consumeClick = true;
        } else if (press) {
          cancel();
          consumeClick = true;
        }
        return;
      }
      if (event.target !== canvas || event.button !== 0) emptyTap = undefined;
      if (!sceneTarget(event.target) || (event.button !== 0 && event.button !== 2)) return;
      // The menu dismisses on pointerdown, before Fiber sees the click.
      // Give that whole gesture to the menu, even if it ends back on a prop.
      consumeClick = event.pointerType === "touch"
        ? document.querySelector('[aria-expanded="true"]') !== null
        : menuOpen();
      if (consumeClick) {
        emptyTap = undefined;
        return;
      }
      press = { origin: event, current: event };
      // Prop labels share drag suppression with their meshes, but keep
      // native button clicks, focus and pointer targeting.
      start.current = event.target === canvas ? pan.clone() : null;
      if (event.target === canvas) canvas.setPointerCapture(event.pointerId);
    }
    function move(event: PointerEvent) {
      if (pinch) {
        if (event.pointerId === pinch.first.pointerId) pinch.first = event;
        else if (event.pointerId === pinch.second.pointerId) pinch.second = event;
        else return;
        if (menuOpen()) return cancel();
        const scale = separation(pinch.first, pinch.second) / pinch.distance;
        setZoom(pinch.zoom * scale);
        return;
      }
      if (!press || event.pointerId !== press.origin.pointerId) return;
      // A second finger starts a pinch from here, even after a long pan.
      press.current = event;
      const { origin } = press;
      const dx = event.clientX - origin.clientX;
      const dy = event.clientY - origin.clientY;
      if (!consumeClick && Math.hypot(dx, dy) < 6) return;
      consumeClick = true;
      if (!start.current || (origin.pointerType === "touch" && propPresses.has(origin))) return;
      if (menuOpen()) return cancel();
      // Drag the scenery under the pointer. Scale travel with the viewport.
      pan.set(start.current.x - dx / (canvas.clientWidth * 0.52), start.current.y - dy / (canvas.clientHeight * 0.55));
      if (firstPerson) pan.y = MathUtils.clamp(pan.y, -1, 1);
      else pan.clampScalar(-1, 1);
    }
    function up(event: PointerEvent) {
      // Lifting either finger ends the gesture. The other cannot become a drag.
      if (pinch) return lost(event);
      if (!press || event.pointerId !== press.origin.pointerId) return;
      move(event);
      const { origin } = press;
      press = undefined;
      if (origin.target !== canvas || propPresses.has(origin) || consumeClick || origin.button !== 0 || menuOpen()) {
        emptyTap = undefined;
        return;
      }
      // Pick against the view at release, before the camera can move.
      const spot = handlersRef.current.floorSpot(event);
      // A native double-click can include a first click consumed by the menu.
      emptyTap = { mouseSpot: origin.pointerType === "mouse" ? spot : undefined, paired: !!emptyTap?.mouseSpot };
      if (!spot) return;
      if (emptyTap.mouseSpot) {
        if (!handlersRef.current.onHint) return;
        // Delay only the hint. Let the browser recognize double-clicks.
        tapTimer = window.setTimeout(() => {
          tapTimer = undefined;
          if (!menuOpen()) handlersRef.current.onHint?.(spot);
        }, 260);
      } else {
        handlersRef.current.onWalk(spot, "tap");
      }
    }
    function click(event: MouseEvent) {
      // A drag can end back on the original prop, with zero final delta.
      if (consumeClick && event.detail > 0 && sceneTarget(event.target)) event.stopPropagation();
    }
    function doubleClick(event: MouseEvent) {
      clearTapTimer();
      if (!emptyTap || consumeClick || menuOpen()) return;
      event.preventDefault();
      if (emptyTap.mouseSpot && (!emptyTap.paired || handlersRef.current.onWalk(emptyTap.mouseSpot, "double-click"))) return;
      pan.set(0, 0);
      zoom.current = 1;
      handlersRef.current.onRecenter();
    }
    function context(event: MouseEvent) {
      if (!menuOpen()) event.preventDefault();
    }
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("pointermove", move, true);
    window.addEventListener("pointerup", up, true);
    window.addEventListener("pointercancel", lost, true);
    canvas.addEventListener("lostpointercapture", lost);
    canvas.addEventListener("pointerleave", leaveCanvas);
    const touchAction = surface.style.touchAction;
    window.addEventListener("keydown", keydown);
    if (canZoom) {
      surface.style.touchAction = "none";
      // Drei portals the scene's prop buttons beside the WebGL canvas.
      // Their common Fiber surface excludes the HUD and its scroll panels.
      surface.addEventListener("wheel", wheel, { passive: false });
      surface.addEventListener("gesturestart", gesture, { passive: false });
      surface.addEventListener("gesturechange", gesture, { passive: false });
    }
    window.addEventListener("click", click, true);
    canvas.addEventListener("dblclick", doubleClick);
    canvas.addEventListener("contextmenu", context);
    window.addEventListener("blur", cancel);
    return () => {
      cancel();
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("pointermove", move, true);
      window.removeEventListener("pointerup", up, true);
      window.removeEventListener("pointercancel", lost, true);
      canvas.removeEventListener("lostpointercapture", lost);
      canvas.removeEventListener("pointerleave", leaveCanvas);
      window.removeEventListener("keydown", keydown);
      if (canZoom) surface.style.touchAction = touchAction;
      surface.removeEventListener("wheel", wheel);
      surface.removeEventListener("gesturestart", gesture);
      surface.removeEventListener("gesturechange", gesture);
      window.removeEventListener("click", click, true);
      canvas.removeEventListener("dblclick", doubleClick);
      canvas.removeEventListener("contextmenu", context);
      window.removeEventListener("blur", cancel);
    };
  }, [canvas, surface, disabled, pan, canZoom, firstPerson, handlers.seatId]);

  function steerLook(dx: number, dy: number) {
    if (!dx && !dy) return;
    const nextX = pan.x + dx;
    const nextY = MathUtils.clamp(pan.y + dy, -1, 1);
    const appliedY = nextY - pan.y;
    pan.set(nextX, nextY);
    // The next drag sample rebuilds pan from its starting point.
    if (start.current) {
      start.current.x += dx;
      start.current.y += appliedY;
    }
  }

  function turnHead(steps: number) {
    steerLook(steps / 6, 0);
  }

  function stepKeyboardLook(dt: number) {
    if (!firstPerson || disabled) {
      clearKeyboardLook();
      return;
    }
    if (!heldArrows.size && !pendingArrowTap.x && !pendingArrowTap.y) return;
    if (document.querySelector(MODAL_OR_MENU_SELECTOR) !== null) {
      clearKeyboardLook();
      return;
    }
    let dx = pendingArrowTap.x;
    let dy = pendingArrowTap.y;
    pendingArrowTap.set(0, 0);
    if (dt > 0 && heldArrows.size > 0) {
      const horiz = (heldArrows.has("arrowright") ? 1 : 0) - (heldArrows.has("arrowleft") ? 1 : 0);
      const vert = (heldArrows.has("arrowdown") ? 1 : 0) - (heldArrows.has("arrowup") ? 1 : 0);
      dx += horiz * ARROW_YAW_SPEED * dt;
      dy += vert * ARROW_PITCH_SPEED * dt;
      for (const [key, stepped] of heldArrows) heldArrows.set(key, stepped + dt);
    }
    steerLook(dx, dy);
  }

  return { pan, zoom, resetLook, turnHead, stepKeyboardLook };
}

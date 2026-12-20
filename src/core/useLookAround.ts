import { useEffect, useMemo, useRef } from "react";
import { useThree } from "@react-three/fiber";
import { Vector2 } from "three";

// The canvas receives pointerdown before Fiber bubbles it through the scene.
// Remember mesh hits so touch pans and double clicks start on empty scenery.
export const propPresses = new WeakSet<PointerEvent>();

export function useLookAround(disabled: boolean) {
  const canvas = useThree((state) => state.gl.domElement);
  const pan = useMemo(() => new Vector2(), []);
  const start = useRef<Vector2 | null>(null);

  function resetLook() {
    pan.set(0, 0);
    // Keep consuming a held drag's click, but discard its starting offset
    // so neither movement nor release can restore it after walking.
    start.current = null;
  }

  useEffect(() => {
    if (disabled) return;
    let press: PointerEvent | undefined;
    let consumeClick = false;
    let empty = false;
    const menuOpen = () => document.querySelector('[aria-expanded="true"]') !== null;
    function cancel() {
      if (press && canvas.hasPointerCapture(press.pointerId)) canvas.releasePointerCapture(press.pointerId);
      press = undefined;
    }
    function down(event: PointerEvent) {
      if (!event.isPrimary) {
        cancel();
        return;
      }
      if (event.target !== canvas || (event.button !== 0 && event.button !== 2)) return;
      empty = false;
      // The menu dismisses on pointerdown, before Fiber sees the click.
      // Give that whole gesture to the menu, even if it ends back on a prop.
      consumeClick = menuOpen();
      if (consumeClick) return;
      press = event;
      start.current = pan.clone();
      canvas.setPointerCapture(event.pointerId);
    }
    function move(event: PointerEvent) {
      if (!press || event.pointerId !== press.pointerId) return;
      const dx = event.clientX - press.clientX;
      const dy = event.clientY - press.clientY;
      if (!consumeClick && Math.hypot(dx, dy) < 6) return;
      consumeClick = true;
      if (!start.current || (press.pointerType === "touch" && propPresses.has(press))) return;
      if (menuOpen()) return cancel();
      // Drag the scenery under the pointer. Scale travel with the viewport.
      pan.set(start.current.x - dx / (canvas.clientWidth * 0.52), start.current.y - dy / (canvas.clientHeight * 0.55))
        .clampScalar(-1, 1);
    }
    function up(event: PointerEvent) {
      if (!press || event.pointerId !== press.pointerId) return;
      move(event);
      empty = !!press && !propPresses.has(press);
      press = undefined;
    }
    function click(event: MouseEvent) {
      // A drag can end back on the original prop, with zero final delta.
      if (consumeClick) event.stopPropagation();
    }
    function recenter(event: MouseEvent) {
      if (empty && !consumeClick && !menuOpen()) {
        pan.set(0, 0);
        event.preventDefault();
      }
    }
    function context(event: MouseEvent) {
      if (!menuOpen()) event.preventDefault();
    }
    window.addEventListener("pointerdown", down, true);
    canvas.addEventListener("pointermove", move);
    canvas.addEventListener("pointerup", up);
    canvas.addEventListener("lostpointercapture", cancel);
    canvas.addEventListener("click", click, true);
    canvas.addEventListener("dblclick", recenter);
    canvas.addEventListener("contextmenu", context);
    window.addEventListener("blur", cancel);
    return () => {
      cancel();
      window.removeEventListener("pointerdown", down, true);
      canvas.removeEventListener("pointermove", move);
      canvas.removeEventListener("pointerup", up);
      canvas.removeEventListener("lostpointercapture", cancel);
      canvas.removeEventListener("click", click, true);
      canvas.removeEventListener("dblclick", recenter);
      canvas.removeEventListener("contextmenu", context);
      window.removeEventListener("blur", cancel);
    };
  }, [canvas, disabled, pan]);

  return { pan, resetLook };
}

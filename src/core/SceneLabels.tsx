"use client";

import { useEffect, type RefObject } from "react";
import { useThree } from "@react-three/fiber";
import { Vector3, type Group } from "three";

// Nudge the projected action away from the guest and HUD. Always measure
// the unshifted Drei wrapper so the correction cannot feed back into itself.
export function SceneLabels({ pose }: { pose: RefObject<Group | null> }) {
  const container = useThree((state) => state.events.connected);
  const camera = useThree((state) => state.camera);
  useEffect(() => {
    if (!(container instanceof HTMLElement)) return;
    const controls = Array.from(document.querySelectorAll("[data-hud-controls]"));
    const face = new Vector3();
    const update = () => {
      if (!pose.current) return;
      const actions = Array.from(container.querySelectorAll<HTMLElement>("[data-target]"));
      if (!actions.length) return;
      const view = container.getBoundingClientRect();
      const hudPad = controls[0]?.parentElement ? getComputedStyle(controls[0].parentElement) : null;
      const minLeft = Math.max(8, parseFloat(hudPad?.paddingLeft ?? "") || 0);
      const minRight = Math.max(8, parseFloat(hudPad?.paddingRight ?? "") || 0);
      const minTop = Math.max(70, (parseFloat(hudPad?.paddingTop ?? "") || 0) + 56);
      const minBottom = Math.max(8, parseFloat(hudPad?.paddingBottom ?? "") || 0);
      const blocked = controls.flatMap((bar) => Array.from(bar.children, (el) => el.getBoundingClientRect()));
      // Project a head-sized square using the current seat height and zoom.
      if (pose.current.parent?.visible) {
        pose.current.getWorldPosition(face);
        face.y += 1.4;
        face.applyMatrix4(camera.matrixWorldInverse);
        const radius = 0.68 * camera.projectionMatrix.elements[5] * view.height / (-2 * face.z);
        face.applyMatrix4(camera.projectionMatrix);
        const x = view.left + (1 + face.x) * view.width / 2;
        const y = view.top + (1 - face.y) * view.height / 2;
        blocked.push(new DOMRect(x - radius, y - radius, radius * 2, radius * 2));
      }

      for (const name of container.querySelectorAll("[data-avatar-id]")) {
        blocked.push(name.getBoundingClientRect());
      }

      // Place the primary action first so hovering a neighbor doesn't shift it.
      const priority = (button: HTMLElement) => {
        const key = button.getAttribute("aria-keyshortcuts") ?? button.querySelector("button")?.getAttribute("aria-keyshortcuts");
        return key === "E" ? 2 : key === "Q" ? 1 : 0;
      };
      actions.sort((a, b) => priority(b) - priority(a));
      for (const button of actions) {
        const anchor = button.parentElement!.getBoundingClientRect();
        // Keep the unshifted wrapper measurable so the cue can reappear
        // when the camera pans back to the target.
        const offscreen = anchor.right < view.left || anchor.left > view.right ||
          anchor.bottom < view.top || anchor.top > view.bottom;
        const visibility = offscreen ? "hidden" : "";
        if (button.style.visibility !== visibility) button.style.visibility = visibility;
        if (offscreen) continue;
        const { width, height } = anchor;
        const left = Math.max(minLeft, Math.min(anchor.left, view.width - width - minRight));
        const top = Math.max(minTop, Math.min(anchor.top, view.height - height - minBottom));
        const positions = [new DOMRect(left, top, width, height)];
        for (const area of blocked) {
          positions.push(
            new DOMRect(area.left - width - 8, top, width, height),
            new DOMRect(area.right + 8, top, width, height),
            new DOMRect(left, area.top - height - 8, width, height),
            new DOMRect(left, area.bottom + 8, width, height),
          );
        }
        let best = positions[0];
        let distance = Infinity;
        for (const rect of positions) {
          if (rect.left < minLeft - 2 || rect.right > view.width - (minRight - 2) ||
            rect.top < minTop - 2 || rect.bottom > view.height - (minBottom - 2)) continue;
          if (blocked.some((area) => rect.right > area.left && rect.left < area.right &&
            rect.bottom > area.top && rect.top < area.bottom)) continue;
          // Every anchor is above its mesh. Prefer moving sideways or up so
          // the button doesn't take over the object's tap area on phones.
          const overMesh = rect.top > anchor.top + 1 && rect.left < anchor.right && rect.right > anchor.left;
          const shift = Math.hypot(rect.left - anchor.left, rect.top - anchor.top) + (overMesh ? view.height : 0);
          if (shift < distance) {
            best = rect;
            distance = shift;
          }
        }
        const offset = Math.round(best.left - anchor.left) + "px " + Math.round(best.top - anchor.top) + "px";
        if (button.dataset.offset !== offset) {
          button.dataset.offset = offset;
          button.style.translate = offset;
        }
        // Keep neighbors clear until the idle prompt stops accepting clicks.
        const faded = button.matches("[data-idle]:not(:focus-visible)") &&
          getComputedStyle(button).pointerEvents === "none";
        if (button.ariaHidden !== "true" && !faded) blocked.push(best);
      }
    };

    // Coalesce rapid DOM/style mutations from Drei Html projections into one
    // layout pass per animation frame to avoid synchronous reflow thrashing.
    let frame = 0;
    const scheduleUpdate = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        update();
      });
    };

    // Recheck after Drei moves or mounts a label, and when the chat expands.
    const labels = new MutationObserver(scheduleUpdate);
    labels.observe(container, {
      childList: true, subtree: true, attributes: true,
      attributeFilter: ["style", "hidden", "aria-hidden", "aria-keyshortcuts", "data-idle"],
    });
    const onFade = (event: TransitionEvent) => {
      if (event.propertyName === "pointer-events" && event.target instanceof HTMLButtonElement &&
        event.target.hasAttribute("data-idle")) scheduleUpdate();
    };
    container.addEventListener("transitionend", onFade);
    container.addEventListener("transitioncancel", onFade);
    // Keyboard focus reveals an idle prompt without changing its attributes.
    container.addEventListener("focusin", scheduleUpdate);
    container.addEventListener("focusout", scheduleUpdate);
    const layout = new ResizeObserver(scheduleUpdate);
    layout.observe(container);
    controls.forEach((bar) => layout.observe(bar));
    update();
    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      container.removeEventListener("transitionend", onFade);
      container.removeEventListener("transitioncancel", onFade);
      container.removeEventListener("focusin", scheduleUpdate);
      container.removeEventListener("focusout", scheduleUpdate);
      labels.disconnect();
      layout.disconnect();
    };
  }, [camera, container, pose]);
  return null;
}

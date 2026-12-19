"use client";

import { useEffect, type RefObject } from "react";
import { useThree } from "@react-three/fiber";
import { Vector3, type Group } from "three";

// Drei projects each plugin's buttons into the canvas DOM. Keep them anchored
// to the prop, hiding a label when it would cover the local guest or controls.
export function SceneLabels({ pose }: { pose: RefObject<Group | null> }) {
  const container = useThree((state) => state.events.connected);
  const camera = useThree((state) => state.camera);
  useEffect(() => {
    if (!(container instanceof HTMLElement)) return;
    const controls = Array.from(document.querySelectorAll("[data-hud-controls]"));
    const face = new Vector3();
    const update = () => {
      if (!pose.current) return;
      const view = container.getBoundingClientRect();
      const blocked = controls.flatMap((bar) => Array.from(bar.children, (el) => el.getBoundingClientRect()));
      // Project a head-sized square using the current seat height and zoom.
      pose.current.getWorldPosition(face);
      face.y += 1.4;
      face.applyMatrix4(camera.matrixWorldInverse);
      const radius = 0.68 * camera.projectionMatrix.elements[5] * view.height / (-2 * face.z);
      face.applyMatrix4(camera.projectionMatrix);
      const x = view.left + (1 + face.x) * view.width / 2;
      const y = view.top + (1 - face.y) * view.height / 2;
      blocked.push(new DOMRect(x - radius, y - radius, radius * 2, radius * 2));

      for (const button of container.querySelectorAll("button")) {
        const rect = button.getBoundingClientRect();
        const clipped = rect.left < view.left || rect.right > view.right ||
          rect.top < view.top || rect.bottom > view.bottom;
        const overlaps = blocked.some((area) => rect.right > area.left && rect.left < area.right &&
          rect.bottom > area.top && rect.top < area.bottom);
        button.toggleAttribute("data-clipped", clipped || overlaps);
      }
    };

    // Recheck after Drei moves or mounts a label, and when the chat expands.
    const labels = new MutationObserver(update);
    labels.observe(container, { childList: true, subtree: true, attributes: true, attributeFilter: ["style", "hidden"] });
    const layout = new ResizeObserver(update);
    layout.observe(container);
    controls.forEach((bar) => layout.observe(bar));
    update();
    return () => {
      labels.disconnect();
      layout.disconnect();
    };
  }, [camera, container, pose]);
  return null;
}

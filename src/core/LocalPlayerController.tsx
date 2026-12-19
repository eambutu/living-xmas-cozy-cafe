"use client";

import { useEffect, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { useWorldContext } from "./WorldProvider";
import type { Vec3 } from "@/sdk/types";

const MOVE_SPEED = 4.6;

export function LocalPlayerController() {
  const {
    activeRoom,
    selfPlayer,
    spawnPose,
    moveLocalPlayer,
    nearestInteractable,
    activeInteractableSlug,
    setActiveInteractableSlug,
  } = useWorldContext();

  const { camera, size } = useThree();
  const keysRef = useRef<Set<string>>(new Set());
  const posRef = useRef<Vec3>([...selfPlayer.position]);
  const rotRef = useRef<number>(selfPlayer.rotationY);

  // Sync position when switching rooms or restoring a reload-in-place snapshot
  useEffect(() => {
    posRef.current = [...spawnPose.position];
    rotRef.current = spawnPose.rotationY;
  }, [spawnPose]);

  useEffect(() => {
    const isTypingTarget = (el: EventTarget | null) => {
      if (!(el instanceof HTMLElement)) return false;
      const tag = el.tagName;
      return tag === "INPUT" || tag === "TEXTAREA" || el.isContentEditable;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      // The range owns arrow keys, but WASD and bar shortcuts still work.
      if (e.target instanceof HTMLInputElement && e.target.type === "range") {
        if (e.key.startsWith("Arrow")) return;
      } else if (isTypingTarget(e.target)) return;
      const key = e.key.toLowerCase();

      if (key === "e" && nearestInteractable && !activeInteractableSlug) {
        e.preventDefault();
        setActiveInteractableSlug(nearestInteractable.slug);
        return;
      }
      if (key === "escape" && activeInteractableSlug) {
        setActiveInteractableSlug(null);
        return;
      }

      keysRef.current.add(key);
    };

    const onKeyUp = (e: KeyboardEvent) => {
      keysRef.current.delete(e.key.toLowerCase());
    };

    const onBlur = () => keysRef.current.clear();

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, [nearestInteractable, activeInteractableSlug, setActiveInteractableSlug]);

  const camTarget = useRef(new THREE.Vector3());

  useFrame((_, delta) => {
    const keys = keysRef.current;
    let dx = 0;
    let dz = 0;
    if (keys.has("w") || keys.has("arrowup")) dz -= 1;
    if (keys.has("s") || keys.has("arrowdown")) dz += 1;
    if (keys.has("a") || keys.has("arrowleft")) dx -= 1;
    if (keys.has("d") || keys.has("arrowright")) dx += 1;

    if (dx !== 0 || dz !== 0) {
      const len = Math.hypot(dx, dz);
      const step = MOVE_SPEED * Math.min(delta, 0.05);
      const nx = (dx / len) * step;
      const nz = (dz / len) * step;

      const { bounds } = activeRoom;
      const nextX = Math.max(
        bounds.minX,
        Math.min(bounds.maxX, posRef.current[0] + nx),
      );
      const nextZ = Math.max(
        bounds.minZ,
        Math.min(bounds.maxZ, posRef.current[2] + nz),
      );
      const nextRot = Math.atan2(dx, dz);

      posRef.current = [nextX, posRef.current[1], nextZ];
      rotRef.current = nextRot;
      moveLocalPlayer(posRef.current, nextRot);
    }

    // Track the floor with a fixed pitch so the horizon stays steady when walking.
    const [px, py, pz] = posRef.current;
    const aspect = size.width / size.height;
    const depth = THREE.MathUtils.clamp(1.78 / aspect, 0.94, 1.2);
    // Leave some room in front of the player at the sides of wide rooms.
    const centerX = (activeRoom.bounds.minX + activeRoom.bounds.maxX) / 2;
    const offset = THREE.MathUtils.clamp((px - centerX) * 0.35, -aspect, aspect);
    camTarget.current.set(px - offset, py + 8.4 * depth, pz + 14.65 * depth);
    camera.position.lerp(camTarget.current, 1 - Math.exp(-delta * 6));
    camera.rotation.set(activeRoom.slug === "tavern" && aspect > 1 ? -0.368 : -0.395, 0, 0);
  });

  return null;
}

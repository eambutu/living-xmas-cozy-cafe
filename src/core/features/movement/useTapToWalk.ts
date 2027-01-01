"use client";

import { useEffect, useMemo, useState, type RefObject } from "react";
import { useThree } from "@react-three/fiber";
import * as THREE from "three";
import type { PlayerState } from "../../../../party/protocol";
import type { RoomDefinition, Vec3 } from "@/sdk/types";
import { canStand, type Floor } from "../../floor";
import type { AutoWalk } from "./MovementProvider";

const walkHintKey = "cozy-cafe:double-click-walk:v1";
// The player controller remounts on room changes, even when storage is blocked.
let walkedThisVisit = false;

function hasWalkedByMouse() {
  if (walkedThisVisit) return true;
  try {
    return localStorage.getItem(walkHintKey) === "true";
  } catch {
    return false;
  }
}

export function isSolidHit(object: THREE.Object3D): boolean {
  if (!(object as THREE.Mesh).isMesh) return false;
  for (let current: THREE.Object3D | null = object; current; current = current.parent) {
    if (!current.visible) return false;
  }
  const material = (object as THREE.Mesh).material;
  const solid = (item: THREE.Material) => item.visible && item.depthWrite && (!item.transparent || item.opacity > 0.25);
  return Array.isArray(material) ? material.some(solid) : !!material && solid(material);
}

interface UseTapToWalkOptions {
  activeRoom: RoomDefinition;
  floor: Floor;
  localPlayer: RefObject<PlayerState>;
  autoWalk: RefObject<AutoWalk | null>;
  walkToFloor: (spot: Vec3) => boolean;
}

export function useTapToWalk({
  activeRoom,
  floor,
  localPlayer,
  autoWalk,
  walkToFloor,
}: UseTapToWalkOptions) {
  const { camera, gl, scene } = useThree();
  const raycaster = useMemo(() => new THREE.Raycaster(), []);
  const pointerNdc = useMemo(() => new THREE.Vector2(), []);
  const [walkHint, setWalkHint] = useState<Vec3 | null>(null);

  useEffect(() => {
    if (!walkHint) return;
    const dismiss = () => setWalkHint(null);
    const timeout = window.setTimeout(dismiss, 2200);
    window.addEventListener("pointerdown", dismiss, true);
    window.addEventListener("keydown", dismiss, true);
    return () => {
      window.clearTimeout(timeout);
      window.removeEventListener("pointerdown", dismiss, true);
      window.removeEventListener("keydown", dismiss, true);
    };
  }, [walkHint]);

  const floorSpot = (event: PointerEvent): Vec3 | undefined => {
    if (localPlayer.current.seatId) return;
    const rect = gl.domElement.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    pointerNdc.set(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1,
    );
    raycaster.setFromCamera(pointerNdc, camera);
    const floorY = activeRoom.spawnPosition[1];
    const hit = raycaster.intersectObjects(scene.children, true).find((item) => isSolidHit(item.object));
    if (!hit || Math.abs(hit.point.y - floorY) > 0.12) return;
    const spot: Vec3 = [hit.point.x, floorY, hit.point.z];
    if (canStand(spot, floor)) return spot;
  };

  const onHint = (spot: Vec3 | null) => {
    if (!spot || !hasWalkedByMouse()) setWalkHint(spot);
  };

  const onWalk = (spot: Vec3, gesture: "tap" | "double-click") => {
    if (!walkToFloor(spot)) return false;
    if (gesture === "double-click" && !hasWalkedByMouse()) {
      setWalkHint(null);
      walkedThisVisit = true;
      try {
        localStorage.setItem(walkHintKey, "true");
      } catch {
        // Keep the hint dismissed for this visit without browser storage.
      }
    }
    return true;
  };

  const onRecenter = () => {
    if (autoWalk.current && "destination" in autoWalk.current) autoWalk.current = null;
  };

  return {
    walkHint,
    floorSpot,
    onHint,
    onWalk,
    onRecenter,
  };
}

"use client";

import { useEffect, useMemo, useRef, type RefObject } from "react";
import * as THREE from "three";
import type { PlayerState } from "../../../../party/protocol";
import type { Vec3 } from "@/sdk/types";
import { MAX_STEP, type Floor } from "../../floor";
import { advanceStride } from "../../stride";
import type { AutoWalk, MovementContextValue } from "./MovementProvider";

export const ARROW_KEYS = new Set([
  "arrowup",
  "arrowdown",
  "arrowleft",
  "arrowright",
]);

export const DIRECTION_KEYS = new Set([
  "w",
  "a",
  "s",
  "d",
  ...ARROW_KEYS,
]);

export interface WalkDirection {
  x: number;
  z: number;
}

export function readWalkDirection(
  keys: ReadonlyMap<string, number>,
  stick: WalkDirection,
  out: WalkDirection,
  before = Infinity,
  yaw?: number,
): WalkDirection {
  let x = stick.x;
  let z = stick.z;
  if ((keys.get("w") ?? Infinity) < before || (keys.get("arrowup") ?? Infinity) < before) z -= 1;
  if ((keys.get("s") ?? Infinity) < before || (keys.get("arrowdown") ?? Infinity) < before) z += 1;
  if ((keys.get("a") ?? Infinity) < before || (keys.get("arrowleft") ?? Infinity) < before) x -= 1;
  if ((keys.get("d") ?? Infinity) < before || (keys.get("arrowright") ?? Infinity) < before) x += 1;
  if (yaw !== undefined) {
    const sin = Math.sin(yaw);
    const cos = Math.cos(yaw);
    out.x = x * cos + z * sin;
    out.z = z * cos - x * sin;
  } else {
    out.x = x;
    out.z = z;
  }
  return out;
}

interface UseKeyboardWalkOptions {
  paused: boolean;
  pauseGuestTravel: boolean;
  seated: boolean;
  touchSprint?: boolean;
  firstPerson?: boolean;
  localPlayer: RefObject<PlayerState>;
  walkInput: MovementContextValue["walkInput"];
  autoWalk: RefObject<AutoWalk | null>;
  stand: () => void;
  cancelTransition: (arrivalOnly?: boolean) => void;
  stopFollowing: () => void;
  onCancelFollow: () => void;
  onStopSprint?: () => void;
}

export function useKeyboardWalk({
  paused,
  pauseGuestTravel,
  seated,
  touchSprint = false,
  firstPerson = false,
  localPlayer,
  walkInput,
  autoWalk,
  stand,
  cancelTransition,
  stopFollowing,
  onCancelFollow,
  onStopSprint,
}: UseKeyboardWalkOptions) {
  const keys = useMemo(() => new Map<string, number>(), []);
  const shiftCodes = useMemo(() => new Set<string>(), []);
  const pendingStride = useRef(0);
  const skipMovement = useRef(false);
  const velocity = useMemo(() => new THREE.Vector2(), []);
  const inputScratch = useMemo<WalkDirection>(() => ({ x: 0, z: 0 }), []);
  const legScratch = useMemo<WalkDirection>(() => ({ x: 0, z: 0 }), []);
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  const touchSprintRef = useRef(touchSprint);
  touchSprintRef.current = touchSprint;
  const firstPersonRef = useRef(firstPerson);
  firstPersonRef.current = firstPerson;
  const cancelFollowRef = useRef(onCancelFollow);
  cancelFollowRef.current = onCancelFollow;
  const stopSprintRef = useRef(onStopSprint);
  stopSprintRef.current = onStopSprint;

  useEffect(() => {
    if (!firstPerson) return;
    let cleared = false;
    for (const key of ARROW_KEYS) {
      if (keys.delete(key)) cleared = true;
    }
    if (cleared) pendingStride.current = 0;
  }, [firstPerson, keys]);

  useEffect(() => {
    if (!paused && !seated) return;
    if (seated || pauseGuestTravel || !autoWalk.current || !("playerId" in autoWalk.current)) {
      autoWalk.current = null;
    }
    keys.clear();
    if (paused) shiftCodes.clear();
    pendingStride.current = 0;
    velocity.set(0, 0);
    walkInput.current.x = 0;
    walkInput.current.z = 0;
  }, [paused, pauseGuestTravel, seated, autoWalk, keys, shiftCodes, velocity, walkInput]);

  useEffect(() => {
    const stop = () => {
      autoWalk.current = null;
      keys.clear();
      shiftCodes.clear();
      pendingStride.current = 0;
      velocity.set(0, 0);
      walkInput.current.x = 0;
      walkInput.current.z = 0;
      if (localPlayer.current.sprinting) stopSprintRef.current?.();
    };

    const onVisibilityChange = () => {
      skipMovement.current = true;
      if (document.hidden) stop();
    };

    const onEscape = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        autoWalk.current = null;
        cancelFollowRef.current();
        stopFollowing();
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (pausedRef.current || e.repeat || e.altKey || e.metaKey || e.ctrlKey) return;
      // Arrow keys belong to a focused style slider or dialog. WASD still walks.
      if (e.target instanceof HTMLInputElement && e.target.type === "range") {
        if (e.key.startsWith("Arrow")) return;
      } else if (e.target instanceof HTMLElement && e.target.closest('[role="dialog"]') && e.key.startsWith("Arrow")) {
        return;
      } else if (e.target instanceof HTMLElement && e.target.closest("input, textarea, select, [contenteditable]")) {
        return;
      }
      if (e.key === "Shift") {
        shiftCodes.add(e.code || "Shift");
        return;
      }
      const key = e.key.toLowerCase();
      if (!DIRECTION_KEYS.has(key)) return;
      if (firstPersonRef.current && ARROW_KEYS.has(key)) return;
      if (e.shiftKey) shiftCodes.add("Shift");
      else if (shiftCodes.size) shiftCodes.clear();
      e.preventDefault();
      cancelTransition(true);
      autoWalk.current = null;
      cancelFollowRef.current();
      stopFollowing();
      if (localPlayer.current.seatId) stand();
      pendingStride.current = 0;
      keys.set(key, performance.now());
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === "Shift") {
        shiftCodes.delete(e.code || "Shift");
        if (!e.shiftKey) shiftCodes.clear();
        return;
      }
      if (!e.shiftKey && shiftCodes.size) shiftCodes.clear();
      if (keys.delete(e.key.toLowerCase())) pendingStride.current = 0;
    };

    const onFocus = (e: FocusEvent) => {
      if (e.target instanceof HTMLElement && e.target.closest("input, textarea, select, [contenteditable]")) stop();
    };

    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("keydown", onEscape, true);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", stop);
    window.addEventListener("focusin", onFocus);
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("keydown", onEscape, true);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", stop);
      window.removeEventListener("focusin", onFocus);
    };
  }, [keys, shiftCodes, localPlayer, stand, walkInput, velocity, autoWalk, cancelTransition, stopFollowing]);

  const isSprinting = () => shiftCodes.size > 0 || !!touchSprintRef.current;

  const readInput = (yaw?: number): WalkDirection =>
    readWalkDirection(keys, walkInput.current, inputScratch, Infinity, yaw);

  const stepManualWalk = (
    dt: number,
    now: number,
    player: PlayerState,
    floor: Floor,
    input: WalkDirection,
    yaw?: number,
  ): Vec3 => {
    // Only credit time after the thumb left the dead zone or a key went down.
    const stick = walkInput.current;
    const usingStick = !!(stick.x || stick.z);
    const keyboardOnly = keys.size && !usingStick;
    let startedAt: number | undefined;
    if (usingStick) {
      startedAt = stick.startedAt;
    } else if (keys.size) {
      startedAt = Infinity;
      for (const pressedAt of keys.values()) {
        if (pressedAt < startedAt) startedAt = pressedAt;
      }
    }
    const elapsed = startedAt === undefined ? dt : (now - startedAt) / 1000;
    // Start with one short stride so a tap off a mat stays controllable.
    // dt is already capped. The deferred time belongs to the previous frame.
    const budget = Math.min(dt + pendingStride.current, elapsed);
    const duration = keyboardOnly && !velocity.lengthSq() ? Math.min(MAX_STEP, budget) : budget;
    pendingStride.current = budget - duration;

    const sprinting = isSprinting();
    let nextPosition = player.position;
    if (usingStick && stick.legs?.length) {
      // A turn ends the previous deflection; don't apply it retroactively.
      let cursor = now - duration * 1000;
      for (const leg of stick.legs) {
        if (leg.until <= cursor) continue;
        const legDir = readWalkDirection(keys, leg, legScratch, leg.until, yaw);
        nextPosition = advanceStride(nextPosition, velocity, legDir, (leg.until - cursor) / 1000, player.gait, floor, sprinting);
        cursor = leg.until;
      }
      stick.legs.length = 0;
      nextPosition = advanceStride(nextPosition, velocity, input, (now - cursor) / 1000, player.gait, floor, sprinting);
    } else if (keyboardOnly && keys.size > 1) {
      // Held keys are in press order. Integrate each leg up to (not through)
      // the next press, including any time deferred by the short first step.
      let cursor = now - budget * 1000;
      const end = cursor + duration * 1000;
      for (const pressedAt of keys.values()) {
        if (pressedAt <= cursor || pressedAt >= end) continue;
        const legDir = readWalkDirection(keys, walkInput.current, legScratch, pressedAt, yaw);
        nextPosition = advanceStride(nextPosition, velocity, legDir, (pressedAt - cursor) / 1000, player.gait, floor, sprinting);
        cursor = pressedAt;
      }
      const endDir = readWalkDirection(keys, walkInput.current, legScratch, end, yaw);
      nextPosition = advanceStride(nextPosition, velocity, endDir, (end - cursor) / 1000, player.gait, floor, sprinting);
    } else {
      nextPosition = advanceStride(nextPosition, velocity, input, duration, player.gait, floor, sprinting);
    }

    return nextPosition;
  };

  return {
    keys,
    pendingStride,
    skipMovement,
    velocity,
    isSprinting,
    readInput,
    stepManualWalk,
  };
}

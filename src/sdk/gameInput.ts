"use client";

import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";

export type GameDirection = "left" | "right" | "up" | "down";
export type GameDirectionMode = "horizontal" | "four-way" | "none";

export interface GameInputState {
  readonly left: boolean;
  readonly right: boolean;
  readonly up: boolean;
  readonly down: boolean;
  /** Horizontal axis in {-1, 0, 1}. Most recently pressed opposing direction wins. */
  readonly x: -1 | 0 | 1;
  /** Vertical axis in {-1, 0, 1} (-1 = up, +1 = down). Most recently pressed opposing direction wins. */
  readonly y: -1 | 0 | 1;
  /** Currently held action IDs (e.g. `{ primary: true }`). */
  readonly actions: Readonly<Record<string, boolean>>;
}

export interface GameInput {
  /** Current unified keyboard + touch state. Read inside `requestAnimationFrame` / `useFrame` with zero React re-renders. */
  readonly current: Readonly<GameInputState>;
  pressDirection: (sourceId: string, direction: GameDirection) => void;
  releaseDirection: (sourceId: string) => void;
  pressAction: (sourceId: string, actionId: string) => void;
  releaseAction: (sourceId: string) => void;
  triggerAction: (actionId: string) => void;
  clear: () => void;
  subscribe: (listener: () => void) => () => void;
  getSnapshot: () => Readonly<GameInputState>;
}

export interface GameInputControllerOptions {
  directions?: GameDirectionMode;
  enabled?: boolean;
  onDirection?: (direction: GameDirection) => void;
  onAction?: (actionId: string) => void;
}

export interface UseGameInputOptions extends GameInputControllerOptions {
  /** Scope keyboard capture to this element (or its closest `.menu-sheet`) plus `document.body`. */
  scopeRef?: RefObject<HTMLElement | null>;
  /** Actions available outside scopeRef, still excluding text entry and modified shortcuts. */
  globalActions?: readonly string[];
  /** Lowercase `event.key` to action ID map. Default `{ " ": "primary" }`. Pass `{}` to disable action keys. */
  actionKeys?: Readonly<Record<string, string>>;
  /** Called when the window loses focus, after held inputs are cleared. */
  onBlur?: () => void;
}

export const DEFAULT_ACTION_KEYS: Readonly<Record<string, string>> = Object.freeze({
  " ": "primary",
});

const DIRECTION_KEY_MAP = new Map<string, GameDirection>([
  ["a", "left"],
  ["arrowleft", "left"],
  ["d", "right"],
  ["arrowright", "right"],
  ["w", "up"],
  ["arrowup", "up"],
  ["s", "down"],
  ["arrowdown", "down"],
]);

const EMPTY_ACTIONS: Readonly<Record<string, boolean>> = Object.freeze(
  Object.create(null) as Record<string, boolean>,
);
const INITIAL_STATE: Readonly<GameInputState> = Object.freeze({
  left: false,
  right: false,
  up: false,
  down: false,
  x: 0,
  y: 0,
  actions: EMPTY_ACTIONS,
});

function directionAllowed(mode: GameDirectionMode, direction: GameDirection): boolean {
  if (mode === "none") return false;
  if (mode === "horizontal") return direction === "left" || direction === "right";
  return true;
}

function sameActions(
  a: Readonly<Record<string, boolean>>,
  b: Readonly<Record<string, boolean>>,
): boolean {
  const aKeys = Object.keys(a);
  const bKeys = Object.keys(b);
  if (aKeys.length !== bKeys.length) return false;
  for (const key of aKeys) {
    if (a[key] !== b[key]) return false;
  }
  return true;
}

function sameState(a: GameInputState, b: GameInputState): boolean {
  return (
    a.left === b.left &&
    a.right === b.right &&
    a.up === b.up &&
    a.down === b.down &&
    a.x === b.x &&
    a.y === b.y &&
    sameActions(a.actions, b.actions)
  );
}

/**
 * Pure keyboard + touch input state controller.
 * Tracks individual input sources (keyboard keys, multi-touch pointer IDs) so
 * simultaneous holds and opposing-direction rollovers resolve cleanly.
 */
export function createGameInputController(
  getOptions: () => GameInputControllerOptions = () => ({}),
): GameInput {
  const heldDirections = new Map<string, GameDirection>();
  const heldActions = new Map<string, string>();
  const listeners = new Set<() => void>();
  let snapshot: Readonly<GameInputState> = INITIAL_STATE;

  function recompute() {
    let left = false;
    let right = false;
    let up = false;
    let down = false;
    let x: -1 | 0 | 1 = 0;
    let y: -1 | 0 | 1 = 0;

    for (const dir of heldDirections.values()) {
      if (dir === "left") {
        left = true;
        x = -1;
      } else if (dir === "right") {
        right = true;
        x = 1;
      } else if (dir === "up") {
        up = true;
        y = -1;
      } else if (dir === "down") {
        down = true;
        y = 1;
      }
    }

    let actions: Readonly<Record<string, boolean>> = EMPTY_ACTIONS;
    if (heldActions.size > 0) {
      const nextActions: Record<string, boolean> = Object.create(null);
      for (const actionId of heldActions.values()) {
        nextActions[actionId] = true;
      }
      actions = Object.freeze(nextActions);
    }

    const next: Readonly<GameInputState> =
      !left && !right && !up && !down && actions === EMPTY_ACTIONS
        ? INITIAL_STATE
        : Object.freeze({ left, right, up, down, x, y, actions });

    if (!sameState(snapshot, next)) {
      snapshot = next;
      for (const listener of listeners) listener();
    }
  }

  return {
    get current() {
      return snapshot;
    },
    pressDirection(sourceId, direction) {
      const opts = getOptions();
      if (opts.enabled === false) return;
      const mode = opts.directions ?? "four-way";
      if (!directionAllowed(mode, direction)) return;
      // Re-insert so this source becomes the most recent directional press.
      heldDirections.delete(sourceId);
      heldDirections.set(sourceId, direction);
      recompute();
      opts.onDirection?.(direction);
    },
    releaseDirection(sourceId) {
      if (heldDirections.delete(sourceId)) recompute();
    },
    pressAction(sourceId, actionId) {
      const opts = getOptions();
      if (opts.enabled === false) return;
      heldActions.delete(sourceId);
      heldActions.set(sourceId, actionId);
      recompute();
      opts.onAction?.(actionId);
    },
    releaseAction(sourceId) {
      if (heldActions.delete(sourceId)) recompute();
    },
    triggerAction(actionId) {
      const opts = getOptions();
      if (opts.enabled === false) return;
      opts.onAction?.(actionId);
    },
    clear() {
      if (heldDirections.size === 0 && heldActions.size === 0) return;
      heldDirections.clear();
      heldActions.clear();
      recompute();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot() {
      return snapshot;
    },
  };
}

/**
 * Unifies keyboard (WASD / Arrow keys + configurable action keys) and `<TouchPad>`
 * pointer input into a single multi-touch-safe input controller.
 */
export function useGameInput(options: UseGameInputOptions = {}): GameInput {
  const {
    scopeRef,
    globalActions,
    enabled = true,
    directions = "four-way",
    actionKeys = DEFAULT_ACTION_KEYS,
    onDirection,
    onAction,
    onBlur,
  } = options;

  const optsBox = useRef({
    scopeRef,
    globalActions,
    enabled,
    directions,
    actionKeys,
    onDirection,
    onAction,
    onBlur,
  });
  useLayoutEffect(() => {
    optsBox.current = { scopeRef, globalActions, enabled, directions, actionKeys, onDirection, onAction, onBlur };
  });

  const [controller] = useState(() =>
    createGameInputController(() => ({
      directions: optsBox.current.directions,
      enabled: optsBox.current.enabled,
      onDirection: optsBox.current.onDirection,
      onAction: optsBox.current.onAction,
    })),
  );

  useEffect(() => {
    if (!enabled) controller.clear();
  }, [enabled, controller]);

  useEffect(() => {
    controller.clear();
  }, [directions, controller]);

  useEffect(() => {
    function handleKey(event: KeyboardEvent) {
      const opts = optsBox.current;
      const name = event.key.toLowerCase();
      const sourceId = "key:" + (event.code || name);
      // Release by physical key code before matching event.key so Shift/layout
      // changes or focus moves never strand a held direction or action.
      if (event.type === "keyup") {
        controller.releaseDirection(sourceId);
        controller.releaseAction(sourceId);
      }

      const rawDirection = DIRECTION_KEY_MAP.get(name);
      const blocksDirectionKey = Boolean(rawDirection && opts.directions !== "none");
      const direction =
        rawDirection && directionAllowed(opts.directions, rawDirection)
          ? rawDirection
          : undefined;
      const actionId = Object.prototype.hasOwnProperty.call(opts.actionKeys, name)
        ? opts.actionKeys[name]
        : undefined;

      if (!blocksDirectionKey && !actionId) return;

      if (!opts.enabled) return;

      const target = event.target;
      if (!(target instanceof HTMLElement)) return;
      if (opts.scopeRef && !(actionId && opts.globalActions?.includes(actionId))) {
        const scope = opts.scopeRef.current?.closest(".menu-sheet") ?? opts.scopeRef.current;
        if (target !== document.body && !scope?.contains(target)) return;
      }
      if (
        (name === " " || name === "enter") &&
        target.closest('button, a[href], summary, [role="button"], [role="menuitem"], [role="option"], [role="switch"]')
      ) {
        return;
      }
      if (
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        target.closest("input,textarea,select,[contenteditable]")
      ) {
        return;
      }

      event.preventDefault();
      event.stopPropagation();
      if (event.type === "keyup" || event.repeat) return;

      if (actionId) controller.pressAction(sourceId, actionId);
      else if (direction) controller.pressDirection(sourceId, direction);
    }

    function handleBlur() {
      controller.clear();
      optsBox.current.onBlur?.();
    }

    window.addEventListener("keydown", handleKey, true);
    window.addEventListener("keyup", handleKey, true);
    window.addEventListener("blur", handleBlur);
    return () => {
      window.removeEventListener("keydown", handleKey, true);
      window.removeEventListener("keyup", handleKey, true);
      window.removeEventListener("blur", handleBlur);
      controller.clear();
    };
  }, [controller, optsBox]);

  return controller;
}

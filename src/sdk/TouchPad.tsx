"use client";

import { useEffect, useRef, useSyncExternalStore, type PointerEvent, type RefObject } from "react";
import type { GameDirection, GameDirectionMode, GameInput } from "./gameInput";
import "./menu.css";
import "./touch-pad.css";

export interface TouchPadAction {
  /** Action ID matching `useGameInput` (e.g. `"primary"`, `"jump"`, `"toggle"`). */
  id: string;
  /** Visible button label (e.g. `"Start"`, `"Pause"`, `"Jump"`). */
  label: string | React.ReactElement;
  /** Optional accessible label if different from `label`. */
  ariaLabel?: string;
  /** Visual prominence: `"primary"` uses Kissaten pine `.menu-action`; `"secondary"` uses enamel `.menu-key`. */
  tone?: "primary" | "secondary";
  /** Disable the action button. */
  disabled?: boolean;
  /**
   * `"hold"` (default) binds pointer down + pointer capture to `input.pressAction`/`releaseAction`.
   * `"tap"` triggers `input.triggerAction(id)` on click (best for Start/Pause/Restart toggles).
   */
  mode?: "hold" | "tap";
}

export interface TouchPadProps {
  /** Controller returned by `useGameInput()`. */
  input: GameInput;
  /** D-pad layout: `"horizontal"` (left/right), `"four-way"` (up/left/down/right), or `"none"`. Default `"four-way"`. */
  layout?: GameDirectionMode;
  /** Action buttons rendered beside the D-pad. */
  actions?: readonly TouchPadAction[];
  /** Disable directional keys (e.g. while spectating) without disabling action buttons. */
  directionsDisabled?: boolean;
  /** Optional element (e.g. game `<canvas>`) to focus when a control is pressed. */
  focusTargetRef?: RefObject<HTMLElement | null>;
  /** Accessible group label. Default `"Game controls"`. */
  label?: string;
  /** Optional extra CSS class on the root container. */
  className?: string;
}

const DIRECTION_LABELS: Record<GameDirection, string> = {
  up: "Up",
  left: "Left",
  down: "Down",
  right: "Right",
};

const DIRECTION_PATHS: Record<GameDirection, string> = {
  up: "M4 11l5-5 5 5",
  down: "M4 7l5 5 5-5",
  left: "M11 4L6 9l5 5",
  right: "M7 4l5 5-5 5",
};

function DirectionIcon({ direction }: { direction: GameDirection }) {
  return (
    <svg
      aria-hidden="true"
      width="18"
      height="18"
      viewBox="0 0 18 18"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.4"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={DIRECTION_PATHS[direction]} />
    </svg>
  );
}

function capturePointer(event: PointerEvent<HTMLButtonElement>) {
  try {
    event.currentTarget.setPointerCapture(event.pointerId);
  } catch {
    // Synthetic pointer events in tests or unsupported browsers may throw NotFoundError.
  }
}

export function TouchPad({
  input,
  layout = "four-way",
  actions = [],
  directionsDisabled = false,
  focusTargetRef,
  label = "Game controls",
  className = "",
}: TouchPadProps) {
  const snapshot = useSyncExternalStore(
    input.subscribe,
    input.getSnapshot,
    input.getSnapshot,
  );

  const activePointersRef = useRef<Set<string>>(new Set());

  function releasePointer(sourceId: string) {
    activePointersRef.current.delete(sourceId);
    input.releaseDirection(sourceId);
    input.releaseAction(sourceId);
  }

  // Fallback release when pointer capture is unavailable and the pointer lifts outside the button,
  // plus cleanup of any held pointer sources if TouchPad unmounts mid-hold.
  useEffect(() => {
    const activePointers = activePointersRef.current;
    const release = (event: globalThis.PointerEvent) => {
      const sourceId = "ptr:" + event.pointerId;
      activePointers.delete(sourceId);
      input.releaseDirection(sourceId);
      input.releaseAction(sourceId);
    };
    window.addEventListener("pointerup", release, true);
    window.addEventListener("pointercancel", release, true);
    return () => {
      window.removeEventListener("pointerup", release, true);
      window.removeEventListener("pointercancel", release, true);
      for (const sourceId of activePointers) {
        input.releaseDirection(sourceId);
        input.releaseAction(sourceId);
      }
      activePointers.clear();
    };
  }, [input]);

  const directions: readonly GameDirection[] =
    layout === "four-way"
      ? ["up", "left", "down", "right"]
      : layout === "horizontal"
        ? ["left", "right"]
        : [];

  return (
    <div
      role="group"
      aria-label={label}
      data-layout={layout}
      className={`touch-pad ${className}`.trim()}
      onContextMenu={(event) => event.preventDefault()}
    >
      {directions.length > 0 && (
        <div className="touch-pad-dpad" data-layout={layout}>
          {directions.map((direction) => {
            const pressed = snapshot[direction];
            return (
              <button
                key={direction}
                type="button"
                disabled={directionsDisabled}
                className="menu-key touch-pad-key"
                aria-label={DIRECTION_LABELS[direction]}
                data-direction={direction}
                data-pressed={pressed ? "true" : undefined}
                onPointerDown={(event) => {
                  if (directionsDisabled) return;
                  event.preventDefault();
                  focusTargetRef?.current?.focus({ preventScroll: true });
                  capturePointer(event);
                  const sourceId = "ptr:" + event.pointerId;
                  activePointersRef.current.add(sourceId);
                  input.pressDirection(sourceId, direction);
                }}
                onPointerUp={(event) => releasePointer("ptr:" + event.pointerId)}
                onPointerCancel={(event) => releasePointer("ptr:" + event.pointerId)}
                onLostPointerCapture={(event) => releasePointer("ptr:" + event.pointerId)}
                onClick={(event) => {
                  if (event.detail === 0 && !directionsDisabled) {
                    input.pressDirection("click:" + direction, direction);
                    input.releaseDirection("click:" + direction);
                  }
                }}
              >
                <DirectionIcon direction={direction} />
              </button>
            );
          })}
        </div>
      )}

      {actions.length > 0 && (
        <div className="touch-pad-actions">
          {actions.map((action, index) => {
            const tone = action.tone ?? (index === 0 ? "primary" : "secondary");
            const mode = action.mode ?? "hold";
            const pressed = Boolean(snapshot.actions[action.id]);
            const toneClass = tone === "primary" ? "menu-action" : "menu-key";

            if (mode === "tap") {
              return (
                <button
                  key={action.id}
                  type="button"
                  disabled={action.disabled}
                  aria-label={action.ariaLabel}
                  data-action={action.id}
                  data-mode="tap"
                  data-pressed={pressed ? "true" : undefined}
                  className={`${toneClass} touch-pad-action`}
                  onClick={(event) => {
                    if (event.detail > 0) focusTargetRef?.current?.focus({ preventScroll: true });
                    input.triggerAction(action.id);
                  }}
                >
                  {action.label}
                </button>
              );
            }

            return (
              <button
                key={action.id}
                type="button"
                disabled={action.disabled}
                aria-label={action.ariaLabel}
                data-action={action.id}
                data-mode="hold"
                data-pressed={pressed ? "true" : undefined}
                className={`${toneClass} touch-pad-action`}
                onPointerDown={(event) => {
                  if (action.disabled) return;
                  event.preventDefault();
                  focusTargetRef?.current?.focus({ preventScroll: true });
                  capturePointer(event);
                  const sourceId = "ptr:" + event.pointerId;
                  activePointersRef.current.add(sourceId);
                  input.pressAction(sourceId, action.id);
                }}
                onPointerUp={(event) => releasePointer("ptr:" + event.pointerId)}
                onPointerCancel={(event) => releasePointer("ptr:" + event.pointerId)}
                onLostPointerCapture={(event) => releasePointer("ptr:" + event.pointerId)}
                onClick={(event) => {
                  if (event.detail === 0 && !action.disabled) {
                    input.triggerAction(action.id);
                  }
                }}
              >
                {action.label}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

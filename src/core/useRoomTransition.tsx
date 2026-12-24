import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import type { PortalDefinition, RoomDefinition, Vec3 } from "@/sdk/types";
import { atThreshold, doorwayApproach, walk, type Floor } from "./floor";

const FADE_MS = 230;
const APPROACH_MS = 330;
const STEP_MS = 300;

interface Stride {
  dx: number;
  dz: number;
  rotationY: number;
  progress: number;
}

export interface Passage {
  throughDoor: boolean;
  from: RoomDefinition;
  to: RoomDefinition;
  delay: number;
}

type Pose = { position: Vec3; rotationY: number };
type Move = (position: Vec3, rotationY: number, seatId?: null) => void;

// Use the same collision slide and networked movement as walking by hand.
function advance(stride: Stride, fraction: number, position: Vec3, floor: Floor, move: Move) {
  const t = Math.min(1, Math.max(0, fraction));
  const progress = t * t * (3 - 2 * t);
  const delta = progress - stride.progress;
  if (delta > 0) {
    const next = walk(position, stride.dx * delta, stride.dz * delta, floor);
    move(next, stride.rotationY, t === 1 ? null : undefined);
    stride.progress = progress;
  }
  return t === 1;
}

export function useRoomTransition(
  room: RoomDefinition,
  player: RefObject<Pose>,
  floor: Floor,
  commit: (passage: Passage) => Pose | null | false,
  move: Move,
) {
  const [passage, setPassage] = useState<Passage | null>(null);
  const approach = useRef<(Stride & { start: number; threshold: Vec3 }) | null>(null);
  const step = useRef<(Stride & { elapsed: number | null }) | null>(null);
  const committed = useRef(false);

  const start = useCallback((to: RoomDefinition, seatExit?: Vec3, portal?: PortalDefinition) => {
    if (portal && document.hidden) return false;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const standMs = seatExit && !reduced ? 120 : 0;
    approach.current = null;
    if (portal) {
      const path = doorwayApproach(seatExit ?? player.current.position, portal, floor);
      if (!path) return false;
      if (!reduced) approach.current = { ...path, start: performance.now() + standMs, progress: 0 };
    }
    step.current = null;
    committed.current = false;
    const approaching = approach.current && !atThreshold(player.current.position, approach.current.threshold);
    setPassage({ from: room, to, throughDoor: !!portal, delay: standMs + (approaching ? 250 : 0) });
    return true;
  }, [room, floor, player]);

  const cross = useCallback(() => {
    if (!passage || committed.current) return;
    committed.current = true;
    if (approach.current && document.hidden) {
      setPassage(null);
      return;
    }
    // The compositor can finish the fade between two slow WebGL frames.
    // Send the remaining stride before detaching the departing socket.
    if (approach.current && passage.from === room) {
      advance(approach.current, (performance.now() - approach.current.start) / APPROACH_MS, player.current.position, floor, move);
      if (!atThreshold(player.current.position, approach.current.threshold)) {
        setPassage(null);
        return;
      }
    }
    const arrival = commit(passage);
    if (arrival === false) setPassage(null);
    if (arrival && approach.current) {
      const { rotationY } = arrival;
      step.current = {
        dx: Math.sin(rotationY) * 0.96, dz: Math.cos(rotationY) * 0.96,
        rotationY, elapsed: null, progress: 0,
      };
    }
  }, [commit, passage, room, player, floor, move]);

  const cancel = useCallback((arrivalOnly = false) => {
    step.current = null;
    if (!arrivalOnly && !committed.current) setPassage(null);
  }, []);

  useEffect(() => {
    // Menus consume Escape during bubbling. Cancel travel before they
    // dismiss themselves, including when opened mid-approach.
    function onEscape(event: KeyboardEvent) {
      if (event.key === "Escape") cancel();
    }
    // The fade and watchdog use wall time. Cancel unfinished approaches
    // before either can finish the walk while the tab is hidden.
    function onVisibilityChange() {
      if (document.hidden && approach.current && !committed.current) {
        committed.current = true;
        setPassage(null);
      }
    }
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("keydown", onEscape, true);
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("keydown", onEscape, true);
    };
  }, [cancel]);

  useEffect(() => {
    if (!passage) return;
    // Recover if a hidden tab, disabled CSS transitions or a lost WebGL
    // context prevents transitionend or the destination's first frame.
    const timer = window.setTimeout(() => {
      if (room === passage.from) cross();
      else {
        // A slow first paint may finish after the watchdog expires.
        // Only drop the step if the scene never started it.
        if (step.current?.elapsed === null) step.current = null;
        setPassage(null);
      }
    }, room === passage.from ? passage.delay + FADE_MS + 150 : 1500);
    return () => window.clearTimeout(timer);
  }, [passage, cross, room]);

  const drive = useCallback((steering: boolean, dt: number) => {
    const { position } = player.current;
    if (passage && room === passage.from) {
      if (dt > 0 && !committed.current && approach.current) advance(approach.current, (performance.now() - approach.current.start) / APPROACH_MS, position, floor, move);
      return true;
    }
    if (steering) step.current = null;
    if (passage) {
      // The frame controller runs before WebGL renders. Keep the veil
      // opaque through that paint, even if React flushes synchronously.
      requestAnimationFrame(() => {
        setPassage((current) => current === passage ? null : current);
      });
      if (step.current) step.current.elapsed = 0;
      return false;
    }
    if (!step.current) return false;
    // Arrival uses visible movement time, not time spent in a hidden tab.
    step.current.elapsed = (step.current.elapsed ?? 0) + dt * 1000;
    if (advance(step.current, step.current.elapsed / STEP_MS, position, floor, move)) step.current = null;
    return true;
  }, [passage, room, move, floor, player]);

  const covered = passage && room !== passage.from;
  const veil = (
    <div
      aria-hidden="true"
      data-testid="room-veil"
      className="pointer-events-none fixed inset-0 z-[60] transition-opacity ease-in-out"
      style={{
        background: "radial-gradient(ellipse at 50% 55%, #b97643, #633826 60%, #321b18)",
        // Cancel a still-running fade if the fallback timer beat the compositor.
        transitionProperty: covered ? "none" : "opacity",
        transitionDuration: FADE_MS + "ms",
        transitionDelay: (passage?.delay ?? 0) + "ms",
        opacity: passage ? 1 : 0,
      }}
      onTransitionEnd={cross}
    />
  );
  return { start, drive, cancel, veil, departing: !!passage && room === passage.from };
}

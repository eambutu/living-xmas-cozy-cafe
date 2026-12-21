"use client";

import { Canvas } from "@react-three/fiber";
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  defineInteractable, MenuSheet, TouchPad, useCozySfx, useEmitRoomEvent, useGameInput,
  usePersistentState, useRoomEvent, useWorld, type InteractableOverlayProps,
} from "@sdk";
import { angle, Cabinet, PrizeBay } from "./Cabinet";
import { collect, Crane, crane, emptyShelf, expired, isPrize, names, shelfOf, type Prize, type Win } from "./game";
import styles from "./play.module.css";

const slug = "arcade-claw";
const phases = {
  lower: "Lowering…",
  grab: "Closing the claw…",
  lift: "Lifting…",
  carry: "Heading to the chute…",
  release: "Special delivery…",
};

function status() {
  if (crane.phase !== "aim") return phases[crane.phase];
  if (crane.result === "miss") return "Just missed! Try another notch.";
  if (crane.result) return "You won " + names[crane.result] + "!";
  return crane.target ? "On target · " + names[crane.target.prize] : "Between toys · Keep steering";
}

const visit = { ...emptyShelf };

// A save can finish after the player closes the sheet.
let retries: Win[] = [];
const listeners = new Set<() => void>();
function subscribe(notify: () => void) {
  listeners.add(notify);
  return () => { listeners.delete(notify); };
}
function setRetries(next: Win[]) {
  retries = next;
  listeners.forEach(notify => notify());
}

function Play({ onClose }: InteractableOverlayProps) {
  const scope = useRef<HTMLDivElement>(null);
  const [message, setMessage] = useState(status);
  const [phase, setPhase] = useState(crane.phase);
  const [showCamera, setShowCamera] = useState(false);
  const [ready, setReady] = useState(false);
  const [showCollection, setShowCollection] = useState(false);
  const { playCoinBeep, playWoodTap } = useCozySfx();
  const { selfId } = useWorld();
  const emit = useEmitRoomEvent(slug);
  const shelf = usePersistentState(slug, "collection", emptyShelf);
  const counts = shelfOf(shelf.value);
  const unsaved = useSyncExternalStore(subscribe, () => retries);
  const retryable = unsaved.filter(delivery => !expired(counts, delivery));
  const busy = !ready || phase !== "aim";

  useRoomEvent(slug, "collected", (prize, { senderId }) => {
    if (senderId !== selfId && isPrize(prize)) void shelf.refresh();
  });

  async function saveOne(delivery: Win) {
    // A failed initial read never calls the updater or attempts a write.
    let before = delivery.before;
    let changed = false;
    const saved = await shelf.save(value => {
      const current = shelfOf(value);
      before = delivery.before ?? current;
      const next = collect(value, delivery);
      changed = next[delivery.prize] !== current[delivery.prize];
      return next;
    });
    if (!saved) {
      setRetries([...retries, { ...delivery, before }]);
      return;
    }
    return changed ? delivery.prize : undefined;
  }

  async function save(deliveries: Win[]) {
    const results = await Promise.all(deliveries.map(saveOne));
    const changed = results.find(isPrize);
    if (changed && win.current) emit("collected", changed);
    if (retries.length && win.current) void shelf.refresh();
  }

  const input = useGameInput({
    scopeRef: scope,
    enabled: !busy,
    onDirection: direction => {
      const dx = direction === "left" ? -1 : direction === "right" ? 1 : 0;
      const dz = direction === "up" ? -1 : direction === "down" ? 1 : 0;
      crane.steer(dx, dz);
      setMessage(status());
    },
    onAction: () => {
      if (!crane.drop()) return;
      playCoinBeep();
      setPhase(crane.phase);
      setMessage(status());
    },
  });

  const win = useRef<((prize: Prize) => void) | null>(null);
  useLayoutEffect(() => {
    win.current = prize => {
      visit[prize]++;
      void save([{ prize, id: crypto.getRandomValues(new Uint32Array(2)).join("-") }]);
      emit("win", prize);
    };
    return () => { win.current = null; };
  });

  useEffect(() => {
    // Let the main world paint before allocating a second WebGL context on deep links.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => setShowCamera(true));
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    scope.current?.focus({ preventScroll: true });
    let last = performance.now();
    let frame: number;
    function tick(now: number) {
      const before = crane.phase;
      const prize = crane.advance(Math.max(0, Math.min(200, now - last)));
      last = now;
      if (prize) win.current?.(prize);
      if (before !== crane.phase) {
        if (crane.phase === "grab") playWoodTap();
        setPhase(crane.phase);
        setMessage(status());
      }
      frame = requestAnimationFrame(tick);
    }
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      Object.assign(crane, new Crane());
    };
  }, [playWoodTap]);

  return (
    <MenuSheet title="Plush Post" eyebrow="Arcade · Claw machine" onClose={onClose} className={styles.sheet}>
      <div ref={scope} tabIndex={-1} className={styles.viewport} aria-label="Live claw camera">
        {showCamera && <Canvas flat dpr={1} camera={{ position: [0, 2.76, 2.48], fov: 33 }}
          onCreated={({ camera }) => {
            camera.lookAt(0, 1.47, 0);
            setReady(true);
          }}>
          <hemisphereLight intensity={2.05} color="#fff6ed" groundColor="#ffdece" />
          <directionalLight position={[-2, 3, 3]} intensity={1.6} />
          <PrizeBay playing />
        </Canvas>}
      </div>
      <p role="status" className={styles.status}>{ready ? message : "Warming up the crane…"}</p>
      <TouchPad input={input} focusTargetRef={scope} directionsDisabled={busy}
        actions={[{ id: "primary", mode: "tap", label: "Drop", disabled: busy }]} />
      <p className="menu-note text-center">Tap WASD or arrows to steer · Space to drop</p>
      <div className={styles.shelf}>
        <button type="button" aria-expanded={showCollection} onClick={() => {
          if (!showCollection) void shelf.refresh();
          setShowCollection(!showCollection);
        }}>Collection · {shelf.loading ? "…" : Object.values(counts).filter(Boolean).length} / 4</button>
        <div hidden={!showCollection}>
          <table>
            <thead><tr><th>Plushie</th><th>This visit</th><th>Arcade</th></tr></thead>
            <tbody>
              {(Object.keys(names) as Prize[]).map(prize => (
                <tr key={prize}>
                  <td>{names[prize]}</td><td>{visit[prize]}</td>
                  <td>{shelf.loading ? "…" : counts[prize]}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="menu-note">The arcade saves everyone’s wins together.</p>
        </div>
      </div>
      {shelf.saving && <p className="menu-note">Saving to the arcade…</p>}
      {retryable.length < unsaved.length && <p className="menu-note">An older win could not be confirmed safely.</p>}
      {retryable.length > 0 ? (
        <button type="button" className="menu-key" disabled={shelf.saving} onClick={() => {
          setRetries([]);
          void save(retryable);
        }}>Retry {retryable.length} unconfirmed {retryable.length === 1 ? "win" : "wins"}</button>
      ) : shelf.error && <p className="menu-note">Arcade collection unavailable. Reopen it to retry.</p>}
    </MenuSheet>
  );
}

export default defineInteractable({
  slug,
  roomSlug: "arcade",
  title: "Plush Post",
  promptLabel: "Play plushie claw",
  position: [6.1, 0, -5],
  colliders: [{ x: 0, z: 0, width: 1.62, depth: 1.32, rotationY: angle }],
  interactionRadius: 2,
  cue: { anchor: [0, 2.93, 0], radii: [1.02, .96] },
  Component: Cabinet,
  Overlay: Play,
});

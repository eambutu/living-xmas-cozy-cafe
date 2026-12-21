"use client";

import React, { useEffect, useRef, useState } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import {
  defineInteractable,
  MenuAction,
  MenuRule,
  MenuSheet,
  MenuTabs,
  useCozySfx,
  useEmitRoomEvent,
  usePersistentState,
  useRoomEvent,
  useWorld,
  type InteractableOverlayProps,
} from "@sdk";

const NAMESPACE = "bottle-post";
const STATE_KEY = "bottles";
const MAX_BOTTLES = 30;
const MAX_NOTE_LENGTH = 140;

type GlassTint = "seafoam" | "amber" | "cobalt";

interface BottleNote {
  id: string;
  author: string;
  text: string;
  tint: GlassTint;
  createdAt: number;
}

interface BottlePostState {
  bottles: BottleNote[];
}

const INITIAL_STATE: BottlePostState = {
  bottles: [
    {
      id: "tide-1",
      author: "Lighthouse Keeper",
      text: "The tide brought in three smooth sea-glass pebbles today. Leave a note before the evening breeze picks up.",
      tint: "seafoam",
      createdAt: 1734739200000,
    },
    {
      id: "tide-2",
      author: "Boardwalk Pelican",
      text: "Best view in the café is right here listening to the surf after a match.",
      tint: "amber",
      createdAt: 1734742800000,
    },
    {
      id: "tide-3",
      author: "Drifting Sailor",
      text: "If you find this bottle, take a deep breath and enjoy the salt air.",
      tint: "cobalt",
      createdAt: 1734746400000,
    },
  ],
};

const TINT_OPTIONS: { id: GlassTint; label: string; color: string }[] = [
  { id: "seafoam", label: "Seafoam", color: "#7bc4b5" },
  { id: "amber", label: "Amber", color: "#d99b4e" },
  { id: "cobalt", label: "Cobalt", color: "#5d8bb0" },
];

function sanitizeBottleState(raw: unknown): BottlePostState {
  if (!raw || typeof raw !== "object") return INITIAL_STATE;
  const candidate = raw as { bottles?: unknown };
  if (!Array.isArray(candidate.bottles)) return INITIAL_STATE;
  const bottles: BottleNote[] = [];
  for (const item of candidate.bottles) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const text = typeof rec.text === "string" ? rec.text.trim().slice(0, MAX_NOTE_LENGTH) : "";
    if (!text) continue;
    const author =
      typeof rec.author === "string" && rec.author.trim()
        ? rec.author.trim().slice(0, 32)
        : "Coastal Guest";
    const tint: GlassTint =
      rec.tint === "seafoam" || rec.tint === "amber" || rec.tint === "cobalt"
        ? rec.tint
        : "seafoam";
    const id = typeof rec.id === "string" && rec.id ? rec.id : `b-${bottles.length}`;
    const createdAt = typeof rec.createdAt === "number" ? rec.createdAt : 0;
    bottles.push({ id, author, text, tint, createdAt });
    if (bottles.length >= MAX_BOTTLES) break;
  }
  return bottles.length > 0 ? { bottles } : INITIAL_STATE;
}

function formatDate(timestamp: number): string {
  if (!timestamp) return "";
  try {
    return new Date(timestamp).toLocaleDateString(undefined, {
      month: "short",
      day: "numeric",
    });
  } catch {
    return "";
  }
}

function CorkedBottle({
  position,
  rotation = [0, 0, 0],
  color,
}: {
  position: [number, number, number];
  rotation?: [number, number, number];
  color: string;
}) {
  return (
    <group position={position} rotation={rotation}>
      {/* Glass body */}
      <mesh castShadow>
        <cylinderGeometry args={[0.055, 0.06, 0.22, 10]} />
        <meshStandardMaterial color={color} transparent opacity={0.78} roughness={0.22} />
      </mesh>
      {/* Bottle neck */}
      <mesh position-y={0.145} castShadow>
        <cylinderGeometry args={[0.024, 0.042, 0.08, 10]} />
        <meshStandardMaterial color={color} transparent opacity={0.82} roughness={0.22} />
      </mesh>
      {/* Rolled parchment inside */}
      <mesh position-y={-0.01}>
        <cylinderGeometry args={[0.026, 0.026, 0.14, 8]} />
        <meshLambertMaterial color="#fff3d7" />
      </mesh>
      {/* Cork stopper */}
      <mesh position-y={0.195}>
        <cylinderGeometry args={[0.021, 0.018, 0.04, 8]} />
        <meshStandardMaterial color="#a87c52" roughness={0.9} />
      </mesh>
    </group>
  );
}

function BottlePostMesh() {
  const hangingBottleRef = useRef<THREE.Group>(null);
  const excitedUntil = useRef(-10);
  const elapsedRef = useRef(0);

  useRoomEvent(NAMESPACE, "bottle-corked", () => {
    excitedUntil.current = elapsedRef.current + 2.2;
  });

  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    elapsedRef.current = t;
    if (!hangingBottleRef.current) return;
    const excited = t < excitedUntil.current;
    hangingBottleRef.current.rotation.z = Math.sin(t * (excited ? 4.8 : 1.7)) * (excited ? 0.18 : 0.07);
    hangingBottleRef.current.rotation.y = Math.cos(t * 0.9) * 0.15;
  });

  return (
    <group rotation-y={-0.45}>
      {/* Grounded shadow */}
      <mesh rotation-x={-Math.PI / 2} position-y={0.012}>
        <circleGeometry args={[0.66, 20]} />
        <meshBasicMaterial color="#301311" transparent opacity={0.2} depthWrite={false} />
      </mesh>

      {/* Small sand mound around post */}
      <mesh position-y={0.05} receiveShadow>
        <cylinderGeometry args={[0.42, 0.56, 0.1, 14]} />
        <meshLambertMaterial color="#d8b88a" />
      </mesh>

      {/* Weathered driftwood upright post */}
      <mesh position={[-0.12, 0.78, 0]} rotation-z={-0.04} castShadow receiveShadow>
        <cylinderGeometry args={[0.075, 0.095, 1.56, 8]} />
        <meshStandardMaterial color="#b58d67" roughness={0.92} />
      </mesh>

      {/* Crossbeam arm */}
      <mesh position={[0.14, 1.38, 0]} rotation-z={0.04} castShadow>
        <boxGeometry args={[0.72, 0.09, 0.1]} />
        <meshStandardMaterial color="#c69c72" roughness={0.9} />
      </mesh>
      {/* Painted coastal sign plaque */}
      <mesh position={[0.14, 1.38, 0.055]}>
        <boxGeometry args={[0.56, 0.14, 0.025]} />
        <meshLambertMaterial color="#28756f" />
      </mesh>
      <mesh position={[0.14, 1.38, 0.07]}>
        <boxGeometry args={[0.44, 0.045, 0.01]} />
        <meshLambertMaterial color="#fff3d7" />
      </mesh>

      {/* Hanging featured seafoam bottle */}
      <group ref={hangingBottleRef} position={[0.4, 1.32, 0]}>
        <mesh position-y={-0.08}>
          <cylinderGeometry args={[0.008, 0.008, 0.16, 6]} />
          <meshLambertMaterial color="#ddaa58" />
        </mesh>
        <CorkedBottle position={[0, -0.28, 0]} color="#7bc4b5" />
      </group>

      {/* Driftwood crate at base holding washed-ashore bottles */}
      <group position={[0.2, 0.2, 0.08]}>
        <mesh castShadow receiveShadow>
          <boxGeometry args={[0.52, 0.26, 0.36]} />
          <meshStandardMaterial color="#966d4a" roughness={0.88} />
        </mesh>
        <mesh position-y={0.14} castShadow>
          <boxGeometry args={[0.54, 0.03, 0.38]} />
          <meshStandardMaterial color="#c69c72" roughness={0.85} />
        </mesh>
        <CorkedBottle position={[-0.14, 0.26, -0.04]} rotation={[0.08, 0.2, 0.06]} color="#7bc4b5" />
        <CorkedBottle position={[0.01, 0.26, 0.05]} rotation={[-0.06, -0.4, -0.05]} color="#d99b4e" />
        <CorkedBottle position={[0.15, 0.25, -0.03]} rotation={[0.04, 0.6, -0.08]} color="#5d8bb0" />
      </group>
    </group>
  );
}

function BottlePostOverlay({ onClose }: InteractableOverlayProps) {
  const { selfPlayer } = useWorld();
  const { playSoftChime, playWoodTap } = useCozySfx();
  const emit = useEmitRoomEvent(NAMESPACE);
  const { value, saving, error, save, refresh } = usePersistentState<BottlePostState>(
    NAMESPACE,
    STATE_KEY,
    INITIAL_STATE,
  );
  const [tab, setTab] = useState<"read" | "write">("read");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [draft, setDraft] = useState("");
  const [tint, setTint] = useState<GlassTint>("seafoam");
  const [notice, setNotice] = useState<string | null>(null);

  useRoomEvent(NAMESPACE, "bottle-corked", () => {
    void refresh();
  });

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 3200);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const state = sanitizeBottleState(value);
  const activeBottle = state.bottles[selectedIndex % state.bottles.length] ?? state.bottles[0];
  const authorName = selfPlayer?.name?.trim() || "Coastal Guest";

  function handlePullAnother() {
    if (state.bottles.length <= 1) return;
    let next = Math.floor(Math.random() * state.bottles.length);
    if (next === selectedIndex % state.bottles.length) {
      next = (next + 1) % state.bottles.length;
    }
    setSelectedIndex(next);
    playWoodTap();
  }

  async function handleCast(event: React.FormEvent) {
    event.preventDefault();
    const cleaned = draft.trim().slice(0, MAX_NOTE_LENGTH);
    if (!cleaned || saving) return;

    const note: BottleNote = {
      id: `${Date.now()}-${Math.floor(Math.random() * 10000)}`,
      author: authorName.slice(0, 32),
      text: cleaned,
      tint,
      createdAt: Date.now(),
    };

    const ok = await save((current) => {
      const safe = sanitizeBottleState(current);
      return { bottles: [note, ...safe.bottles].slice(0, MAX_BOTTLES) };
    });

    if (ok) {
      setDraft("");
      setSelectedIndex(0);
      setTab("read");
      setNotice("Corked your note and set it on the driftwood rack.");
      playSoftChime();
      emit("bottle-corked", { author: note.author });
    }
  }

  const activeTintInfo =
    TINT_OPTIONS.find((opt) => opt.id === activeBottle?.tint) ?? TINT_OPTIONS[0];

  return (
    <MenuSheet title="Seaside Bottle Post" eyebrow="Driftwood Stand" onClose={onClose}>
      <p className="menu-aside">
        Uncork a washed-ashore note from another visitor, or seal your own message in sea glass.
      </p>

      <MenuTabs label="Bottle post mode">
        <button type="button" aria-pressed={tab === "read"} onClick={() => setTab("read")}>
          Read a Bottle ({state.bottles.length})
        </button>
        <button type="button" aria-pressed={tab === "write"} onClick={() => setTab("write")}>
          Cork a Note
        </button>
      </MenuTabs>

      {notice && <p className="menu-note">{notice}</p>}
      {error && <p className="menu-note">{error}</p>}

      {tab === "read" && activeBottle ? (
        <>
          <MenuRule>Washed ashore</MenuRule>
          <div className="menu-row">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span
                  aria-hidden="true"
                  style={{
                    display: "inline-block",
                    width: 10,
                    height: 10,
                    borderRadius: "9999px",
                    backgroundColor: activeTintInfo.color,
                    border: "1px solid #633826",
                    flexShrink: 0,
                  }}
                />
                <strong>{activeBottle.author}</strong>
                <span className="menu-note">
                  {activeTintInfo.label} glass
                  {activeBottle.createdAt > 0 ? ` · ${formatDate(activeBottle.createdAt)}` : ""}
                </span>
              </div>
              <p className="menu-note">{activeBottle.text}</p>
            </div>
          </div>
          <div className="menu-row">
            <div className="min-w-0 flex-1">
              <span className="menu-note">
                Bottle {(selectedIndex % state.bottles.length) + 1} of {state.bottles.length}
              </span>
            </div>
            <MenuAction disabled={state.bottles.length <= 1} onClick={handlePullAnother}>
              Pull another bottle
            </MenuAction>
          </div>
        </>
      ) : (
        <>
          <MenuRule>Choose your sea-glass bottle</MenuRule>
          <MenuTabs label="Sea-glass tint">
            {TINT_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                aria-pressed={tint === opt.id}
                onClick={() => setTint(opt.id)}
              >
                {opt.label}
              </button>
            ))}
          </MenuTabs>

          <form className="menu-bar" onSubmit={handleCast}>
            <label className="sr-only" htmlFor="bottle-post-input">
              Write a message in a bottle
            </label>
            <input
              id="bottle-post-input"
              type="text"
              value={draft}
              maxLength={MAX_NOTE_LENGTH}
              placeholder="Write a short note for the next tide..."
              onChange={(e) => setDraft(e.target.value)}
            />
            <MenuAction type="submit" disabled={saving || !draft.trim()}>
              {saving ? "Corking..." : "Cast to sea"}
            </MenuAction>
          </form>
        </>
      )}
    </MenuSheet>
  );
}

export default defineInteractable({
  slug: NAMESPACE,
  roomSlug: "beach",
  title: "Seaside Bottle Post",
  promptLabel: "Check bottle post",
  hint: "Read a washed-ashore note or cork your own message in a bottle",
  position: [-7.2, 0, 0.4],
  interactionRadius: 2.2,
  cue: { anchor: [0, 1.9, 0], radii: [0.7, 0.7] },
  colliders: [{ x: 0, z: 0, radius: 0.55 }],
  Component: BottlePostMesh,
  Overlay: BottlePostOverlay,
});

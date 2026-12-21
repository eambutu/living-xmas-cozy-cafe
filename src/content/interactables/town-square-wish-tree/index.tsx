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

const NAMESPACE = "town-square-wish-tree";
const STATE_KEY = "wishes";
const MAX_WISHES = 30;
const MAX_WISH_LENGTH = 120;

type RibbonTone = "cream" | "cranberry" | "gold";

interface WishEntry {
  id: string;
  author: string;
  text: string;
  tone: RibbonTone;
  createdAt: number;
}

interface WishTreeState {
  wishes: WishEntry[];
}

const INITIAL_STATE: WishTreeState = {
  wishes: [
    {
      id: "seed-1",
      author: "Hearth Keeper",
      text: "Warm mugs, soft snow, and unhurried evenings for every traveler who steps into the square.",
      tone: "gold",
      createdAt: 1734739200000,
    },
    {
      id: "seed-2",
      author: "Mochi",
      text: "May the pond stay glassy for lantern reflections and the cinnamon rolls never run out.",
      tone: "cranberry",
      createdAt: 1734742800000,
    },
    {
      id: "seed-3",
      author: "Winter Stroller",
      text: "Wishing everyone a peaceful season and good company by the fire.",
      tone: "cream",
      createdAt: 1734746400000,
    },
  ],
};

const RIBBON_OPTIONS: { id: RibbonTone; label: string; swatch: string }[] = [
  { id: "cream", label: "Parchment", swatch: "#fff6e4" },
  { id: "cranberry", label: "Cranberry", swatch: "#b13d35" },
  { id: "gold", label: "Brass Gold", swatch: "#ddaa58" },
];

const TAG_SLOTS: readonly [number, number, number, number, string][] = [
  [0.54, 1.05, 0.34, 0.35, "#fff6e4"],
  [-0.5, 1.15, 0.38, -0.42, "#f5c9b1"],
  [0.18, 1.48, 0.45, 0.15, "#ffdc91"],
  [-0.36, 1.62, -0.26, -0.8, "#fff6e4"],
  [0.44, 1.52, -0.24, 0.9, "#f5c9b1"],
  [-0.12, 1.92, 0.28, -0.2, "#ffdc91"],
];

const LANTERN_SLOTS: readonly [number, number, number][] = [
  [0.62, 0.92, -0.18],
  [-0.58, 1.28, 0.12],
  [0.34, 1.72, 0.32],
  [-0.24, 1.82, -0.3],
];

function sanitizeWishState(raw: unknown): WishTreeState {
  if (!raw || typeof raw !== "object") return INITIAL_STATE;
  const candidate = raw as { wishes?: unknown };
  if (!Array.isArray(candidate.wishes)) return INITIAL_STATE;
  const wishes: WishEntry[] = [];
  for (const item of candidate.wishes) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const text = typeof rec.text === "string" ? rec.text.trim().slice(0, MAX_WISH_LENGTH) : "";
    if (!text) continue;
    const author =
      typeof rec.author === "string" && rec.author.trim()
        ? rec.author.trim().slice(0, 32)
        : "Guest";
    const tone: RibbonTone =
      rec.tone === "cranberry" || rec.tone === "gold" || rec.tone === "cream"
        ? rec.tone
        : "cream";
    const id = typeof rec.id === "string" && rec.id ? rec.id : `w-${wishes.length}`;
    const createdAt = typeof rec.createdAt === "number" ? rec.createdAt : 0;
    wishes.push({ id, author, text, tone, createdAt });
    if (wishes.length >= MAX_WISHES) break;
  }
  return wishes.length > 0 ? { wishes } : INITIAL_STATE;
}

function formatShortDate(timestamp: number): string {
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

function WishTreeMesh() {
  const tagsRef = useRef<THREE.Group>(null);
  const starRef = useRef<THREE.Mesh>(null);
  const shimmerUntil = useRef(-10);
  const elapsedRef = useRef(0);

  useRoomEvent(NAMESPACE, "wish-hung", () => {
    shimmerUntil.current = elapsedRef.current + 2.4;
  });

  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    elapsedRef.current = t;
    const excited = t < shimmerUntil.current ? 1 : 0;
    if (tagsRef.current) {
      const children = tagsRef.current.children;
      for (let i = 0; i < children.length; i++) {
        const child = children[i];
        const amp = excited ? 0.14 : 0.055;
        child.rotation.z = Math.sin(t * (excited ? 4.2 : 1.5) + i * 1.3) * amp;
      }
    }
    if (starRef.current) {
      starRef.current.rotation.y = t * (excited ? 1.8 : 0.45);
      const scale = excited ? 1.15 + Math.sin(t * 8) * 0.08 : 1;
      starRef.current.scale.setScalar(scale);
    }
  });

  return (
    <group>
      {/* Grounded soft shadow */}
      <mesh rotation-x={-Math.PI / 2} position-y={0.012}>
        <circleGeometry args={[0.92, 22]} />
        <meshBasicMaterial color="#301311" transparent opacity={0.22} depthWrite={false} />
      </mesh>

      {/* Octagonal walnut & snow-rimmed planter */}
      <mesh position-y={0.18} castShadow receiveShadow>
        <cylinderGeometry args={[0.68, 0.74, 0.36, 8]} />
        <meshStandardMaterial color="#633826" roughness={0.86} />
      </mesh>
      <mesh position-y={0.36} castShadow receiveShadow>
        <cylinderGeometry args={[0.72, 0.72, 0.06, 8]} />
        <meshStandardMaterial color="#965334" roughness={0.78} />
      </mesh>
      <mesh position-y={0.395} receiveShadow>
        <cylinderGeometry args={[0.62, 0.62, 0.04, 12]} />
        <meshLambertMaterial color="#eef7ff" />
      </mesh>

      {/* Trunk */}
      <mesh position-y={0.88} castShadow receiveShadow>
        <cylinderGeometry args={[0.11, 0.16, 1.0, 10]} />
        <meshStandardMaterial color="#633826" roughness={0.9} />
      </mesh>

      {/* Three tiered winter pine boughs with snow caps */}
      <mesh position-y={1.18} castShadow receiveShadow>
        <coneGeometry args={[0.84, 0.96, 10]} />
        <meshLambertMaterial color="#305944" />
      </mesh>
      <mesh position-y={1.34}>
        <coneGeometry args={[0.56, 0.38, 10]} />
        <meshLambertMaterial color="#eef7ff" />
      </mesh>

      <mesh position-y={1.68} castShadow receiveShadow>
        <coneGeometry args={[0.64, 0.84, 10]} />
        <meshLambertMaterial color="#35634b" />
      </mesh>
      <mesh position-y={1.82}>
        <coneGeometry args={[0.42, 0.32, 10]} />
        <meshLambertMaterial color="#eef7ff" />
      </mesh>

      <mesh position-y={2.12} castShadow receiveShadow>
        <coneGeometry args={[0.42, 0.64, 10]} />
        <meshLambertMaterial color="#2c513e" />
      </mesh>

      {/* Warm brass topper star */}
      <mesh ref={starRef} position-y={2.52} castShadow>
        <octahedronGeometry args={[0.13, 0]} />
        <meshStandardMaterial
          color="#ddaa58"
          emissive="#ffbb67"
          emissiveIntensity={0.45}
          roughness={0.35}
          metalness={0.4}
        />
      </mesh>

      {/* Hanging paper wish tags */}
      <group ref={tagsRef}>
        {TAG_SLOTS.map(([x, y, z, rotY, color], idx) => (
          <group key={idx} position={[x, y, z]} rotation-y={rotY}>
            <mesh position-y={-0.03}>
              <cylinderGeometry args={[0.008, 0.008, 0.07, 6]} />
              <meshLambertMaterial color="#b13d35" />
            </mesh>
            <mesh position-y={-0.12} castShadow>
              <boxGeometry args={[0.09, 0.14, 0.015]} />
              <meshLambertMaterial color={color} />
            </mesh>
          </group>
        ))}
      </group>

      {/* Unlit warm fairy lantern bulbs (zero dynamic pointLights) */}
      {LANTERN_SLOTS.map(([x, y, z], idx) => (
        <group key={idx} position={[x, y, z]}>
          <mesh>
            <sphereGeometry args={[0.055, 10, 8]} />
            <meshBasicMaterial color="#ffdc91" />
          </mesh>
          <mesh>
            <sphereGeometry args={[0.11, 10, 8]} />
            <meshBasicMaterial color="#ffbb67" transparent opacity={0.22} depthWrite={false} />
          </mesh>
        </group>
      ))}
    </group>
  );
}

function WishTreeOverlay({ onClose }: InteractableOverlayProps) {
  const { selfPlayer } = useWorld();
  const { playSoftChime } = useCozySfx();
  const emit = useEmitRoomEvent(NAMESPACE);
  const { value, loading, saving, error, save, refresh } = usePersistentState<WishTreeState>(
    NAMESPACE,
    STATE_KEY,
    INITIAL_STATE,
  );
  const [draft, setDraft] = useState("");
  const [tone, setTone] = useState<RibbonTone>("gold");
  const [notice, setNotice] = useState<string | null>(null);

  useRoomEvent(NAMESPACE, "wish-hung", () => {
    void refresh();
  });

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 3200);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const state = sanitizeWishState(value);
  const authorName = selfPlayer?.name?.trim() || "Winter Guest";

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    const cleaned = draft.trim().slice(0, MAX_WISH_LENGTH);
    if (!cleaned || saving) return;

    const entry: WishEntry = {
      id: `${Date.now()}-${Math.floor(Math.random() * 10000)}`,
      author: authorName.slice(0, 32),
      text: cleaned,
      tone,
      createdAt: Date.now(),
    };

    const ok = await save((current) => {
      const safe = sanitizeWishState(current);
      return { wishes: [entry, ...safe.wishes].slice(0, MAX_WISHES) };
    });

    if (ok) {
      setDraft("");
      setNotice("Your wish is now swaying on the pine boughs.");
      playSoftChime();
      emit("wish-hung", { author: entry.author });
    }
  }

  return (
    <MenuSheet title="Winter Wish Tree" eyebrow="Snowy Town Square" onClose={onClose}>
      <p className="menu-aside">
        Tie a short winter wish to the lantern-lit boughs for other visitors to discover.
      </p>

      <MenuTabs label="Ribbon color">
        {RIBBON_OPTIONS.map((opt) => (
          <button
            key={opt.id}
            type="button"
            aria-pressed={tone === opt.id}
            onClick={() => setTone(opt.id)}
          >
            {opt.label}
          </button>
        ))}
      </MenuTabs>

      <form className="menu-bar" onSubmit={handleSubmit}>
        <label className="sr-only" htmlFor="wish-tree-input">
          Write a winter wish
        </label>
        <input
          id="wish-tree-input"
          type="text"
          value={draft}
          maxLength={MAX_WISH_LENGTH}
          placeholder="Write a warm winter wish..."
          onChange={(e) => setDraft(e.target.value)}
        />
        <MenuAction type="submit" disabled={saving || !draft.trim()}>
          {saving ? "Hanging..." : "Hang wish"}
        </MenuAction>
      </form>

      {notice && <p className="menu-note">{notice}</p>}
      {error && <p className="menu-note">{error}</p>}

      <MenuRule>
        Hanging on the branches ({state.wishes.length})
      </MenuRule>

      {loading && state.wishes.length === 0 ? (
        <p className="menu-note">Gathering wishes from the snow...</p>
      ) : (
        state.wishes.map((wish) => {
          const swatch =
            RIBBON_OPTIONS.find((opt) => opt.id === wish.tone)?.swatch ?? "#fff6e4";
          return (
            <div key={wish.id} className="menu-row">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span
                    aria-hidden="true"
                    style={{
                      display: "inline-block",
                      width: 10,
                      height: 10,
                      borderRadius: "9999px",
                      backgroundColor: swatch,
                      border: "1px solid #633826",
                      flexShrink: 0,
                    }}
                  />
                  <strong>{wish.author}</strong>
                  {wish.createdAt > 0 && (
                    <span className="menu-note">{formatShortDate(wish.createdAt)}</span>
                  )}
                </div>
                <p className="menu-note">{wish.text}</p>
              </div>
            </div>
          );
        })
      )}
    </MenuSheet>
  );
}

export default defineInteractable({
  slug: NAMESPACE,
  roomSlug: "town-square",
  title: "Winter Wish Tree",
  promptLabel: "Read & hang wishes",
  hint: "Hang a paper wish on the lantern-lit pine in Town Square",
  position: [-4.6, 0, 2.2],
  interactionRadius: 2.3,
  cue: { anchor: [0, 2.6, 0], radii: [0.88, 0.88] },
  colliders: [{ x: 0, z: 0, radius: 0.72 }],
  Component: WishTreeMesh,
  Overlay: WishTreeOverlay,
});

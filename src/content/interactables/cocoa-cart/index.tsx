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

const NAMESPACE = "cocoa-cart";
const STATE_KEY = "stats";

type CartCategory = "drinks" | "treats";

interface CartItem {
  id: string;
  category: CartCategory;
  name: string;
  note: string;
  actionLabel: string;
}

interface CartStats {
  cocoaPoured: number;
  chestnutsServed: number;
  lastGuest: string;
  lastItem: string;
}

const INITIAL_STATS: CartStats = {
  cocoaPoured: 14,
  chestnutsServed: 9,
  lastGuest: "Snowy Baker",
  lastItem: "Spiced Dark Cocoa",
};

const CART_ITEMS: readonly CartItem[] = [
  {
    id: "spiced-cocoa",
    category: "drinks",
    name: "Spiced Dark Cocoa",
    note: "Velvety 70% dark chocolate with a pinch of nutmeg and toasted cream.",
    actionLabel: "Pour mug",
  },
  {
    id: "peppermint-mocha",
    category: "drinks",
    name: "Peppermint Hearth Mocha",
    note: "Espresso-kissed cocoa topped with crushed candy cane.",
    actionLabel: "Pour mug",
  },
  {
    id: "apple-cider",
    category: "drinks",
    name: "Mulled Orchard Cider",
    note: "Steaming pressed cider simmered with cinnamon stick and orange peel.",
    actionLabel: "Pour mug",
  },
  {
    id: "roasted-chestnuts",
    category: "treats",
    name: "Paper Cone of Chestnuts",
    note: "Fire-roasted over glowing coals, warm enough to thaw mittens.",
    actionLabel: "Grab cone",
  },
  {
    id: "honey-gingerbread",
    category: "treats",
    name: "Honey Gingerbread Star",
    note: "Soft spiced cookie glazed with warm vanilla icing.",
    actionLabel: "Grab treat",
  },
  {
    id: "marshmallow-skewer",
    category: "treats",
    name: "Toasted Marshmallow Skewer",
    note: "Three golden-brown marshmallows caramelized over the brazier.",
    actionLabel: "Grab treat",
  },
];

function sanitizeStats(raw: unknown): CartStats {
  if (!raw || typeof raw !== "object") return INITIAL_STATS;
  const rec = raw as Record<string, unknown>;
  const cocoaPoured =
    typeof rec.cocoaPoured === "number" && Number.isFinite(rec.cocoaPoured) && rec.cocoaPoured >= 0
      ? Math.floor(rec.cocoaPoured)
      : INITIAL_STATS.cocoaPoured;
  const chestnutsServed =
    typeof rec.chestnutsServed === "number" &&
    Number.isFinite(rec.chestnutsServed) &&
    rec.chestnutsServed >= 0
      ? Math.floor(rec.chestnutsServed)
      : INITIAL_STATS.chestnutsServed;
  const lastGuest =
    typeof rec.lastGuest === "string" && rec.lastGuest.trim()
      ? rec.lastGuest.trim().slice(0, 32)
      : INITIAL_STATS.lastGuest;
  const lastItem =
    typeof rec.lastItem === "string" && rec.lastItem.trim()
      ? rec.lastItem.trim().slice(0, 48)
      : INITIAL_STATS.lastItem;
  return { cocoaPoured, chestnutsServed, lastGuest, lastItem };
}

function CocoaCartMesh() {
  const steamRef = useRef<THREE.Group>(null);
  const kettleRef = useRef<THREE.Group>(null);
  const pulseUntil = useRef(-10);
  const elapsedRef = useRef(0);

  useRoomEvent(NAMESPACE, "served", () => {
    pulseUntil.current = elapsedRef.current + 1.8;
  });

  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    elapsedRef.current = t;
    const excited = t < pulseUntil.current;

    if (steamRef.current) {
      const puffs = steamRef.current.children;
      for (let i = 0; i < puffs.length; i++) {
        const puff = puffs[i];
        const phase = (t * (excited ? 0.75 : 0.42) + i * 0.33) % 1;
        puff.position.y = 1.24 + phase * 0.45;
        puff.position.x = -0.34 + Math.sin(t * 2.1 + i * 2) * 0.04;
        const s = 0.6 + phase * 0.7;
        puff.scale.setScalar(s);
      }
    }

    if (kettleRef.current) {
      kettleRef.current.rotation.z = excited ? Math.sin(t * 14) * 0.08 : 0;
    }
  });

  return (
    <group>
      {/* Grounded shadow */}
      <mesh rotation-x={-Math.PI / 2} position-y={0.012}>
        <circleGeometry args={[1.08, 22]} />
        <meshBasicMaterial color="#301311" transparent opacity={0.22} depthWrite={false} />
      </mesh>

      {/* Main wooden cart cabinet */}
      <mesh position={[0, 0.54, 0]} castShadow receiveShadow>
        <boxGeometry args={[1.44, 0.68, 0.78]} />
        <meshStandardMaterial color="#633826" roughness={0.86} />
      </mesh>
      {/* Front chestnut trim panels */}
      <mesh position={[0, 0.54, 0.395]} castShadow>
        <boxGeometry args={[1.28, 0.48, 0.03]} />
        <meshStandardMaterial color="#965334" roughness={0.78} />
      </mesh>
      {/* Honey cedar countertop */}
      <mesh position={[0, 0.91, 0]} castShadow receiveShadow>
        <boxGeometry args={[1.56, 0.07, 0.88]} />
        <meshStandardMaterial color="#cb8b51" roughness={0.68} />
      </mesh>

      {/* Push handles on the left side */}
      {[-0.26, 0.26].map((z) => (
        <mesh key={z} position={[-0.86, 0.84, z]} rotation-z={Math.PI / 2} castShadow>
          <cylinderGeometry args={[0.028, 0.028, 0.3, 8]} />
          <meshStandardMaterial color="#633826" roughness={0.82} />
        </mesh>
      ))}
      <mesh position={[-1.0, 0.84, 0]} rotation-x={Math.PI / 2} castShadow>
        <cylinderGeometry args={[0.026, 0.026, 0.56, 8]} />
        <meshStandardMaterial color="#cb8b51" roughness={0.7} />
      </mesh>

      {/* Wooden cart wheels (front-left & front-right under cabinet) */}
      {[-0.56, 0.56].map((x) => (
        <group key={x} position={[x, 0.24, 0.41]}>
          <mesh castShadow>
            <torusGeometry args={[0.22, 0.035, 8, 18]} />
            <meshStandardMaterial color="#633826" roughness={0.85} />
          </mesh>
          <mesh>
            <cylinderGeometry args={[0.045, 0.045, 0.06, 10]} />
            <meshStandardMaterial color="#ddaa58" roughness={0.45} metalness={0.4} />
          </mesh>
          {[0, Math.PI / 3, (2 * Math.PI) / 3].map((rot) => (
            <mesh key={rot} rotation-z={rot}>
              <boxGeometry args={[0.4, 0.024, 0.024]} />
              <meshStandardMaterial color="#965334" roughness={0.82} />
            </mesh>
          ))}
        </group>
      ))}
      {/* Rear support legs */}
      {[-0.56, 0.56].map((x) => (
        <mesh key={x} position={[x, 0.14, -0.3]} castShadow>
          <cylinderGeometry args={[0.035, 0.04, 0.28, 8]} />
          <meshStandardMaterial color="#633826" roughness={0.86} />
        </mesh>
      ))}

      {/* Four brass canopy poles */}
      {(
        [
          [-0.7, -0.36],
          [0.7, -0.36],
          [-0.7, 0.36],
          [0.7, 0.36],
        ] as const
      ).map(([x, z], idx) => (
        <mesh key={idx} position={[x, 1.44, z]} castShadow>
          <cylinderGeometry args={[0.024, 0.024, 1.04, 8]} />
          <meshStandardMaterial color="#ddaa58" roughness={0.42} metalness={0.45} />
        </mesh>
      ))}

      {/* Striped cranberry & cream canopy */}
      <group position={[0, 1.98, 0]} rotation-x={0.08}>
        {[-0.6, -0.3, 0, 0.3, 0.6].map((x, idx) => (
          <mesh key={idx} position={[x, 0, 0]} castShadow receiveShadow>
            <boxGeometry args={[0.305, 0.07, 1.04]} />
            <meshLambertMaterial color={idx % 2 === 0 ? "#b13d35" : "#fff3d7"} />
          </mesh>
        ))}
        {/* Scalloped front valance */}
        <mesh position={[0, -0.07, 0.51]}>
          <boxGeometry args={[1.52, 0.1, 0.03]} />
          <meshLambertMaterial color="#b13d35" />
        </mesh>
      </group>

      {/* Hanging warm bulb under canopy (unlit, zero pointLights) */}
      <group position={[0, 1.82, 0.18]}>
        <mesh position-y={0.06}>
          <cylinderGeometry args={[0.01, 0.01, 0.1, 6]} />
          <meshStandardMaterial color="#633826" roughness={0.8} />
        </mesh>
        <mesh>
          <sphereGeometry args={[0.06, 10, 8]} />
          <meshBasicMaterial color="#ffdc91" />
        </mesh>
        <mesh>
          <sphereGeometry args={[0.13, 10, 8]} />
          <meshBasicMaterial color="#ffbb67" transparent opacity={0.22} depthWrite={false} />
        </mesh>
      </group>

      {/* Copper cocoa kettle */}
      <group ref={kettleRef} position={[-0.36, 1.08, -0.04]}>
        <mesh castShadow>
          <cylinderGeometry args={[0.16, 0.2, 0.28, 14]} />
          <meshStandardMaterial color="#cc623c" roughness={0.42} metalness={0.45} />
        </mesh>
        <mesh position-y={0.16} castShadow>
          <sphereGeometry args={[0.14, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2]} />
          <meshStandardMaterial color="#ddaa58" roughness={0.38} metalness={0.5} />
        </mesh>
        <mesh position={[0.18, 0.04, 0]} rotation-z={-0.65}>
          <cylinderGeometry args={[0.022, 0.032, 0.16, 8]} />
          <meshStandardMaterial color="#ddaa58" roughness={0.4} metalness={0.45} />
        </mesh>
      </group>

      {/* Rising steam puffs above kettle */}
      <group ref={steamRef}>
        {[0, 1, 2].map((i) => (
          <mesh key={i} position={[-0.34, 1.3 + i * 0.14, -0.04]}>
            <sphereGeometry args={[0.055, 8, 6]} />
            <meshBasicMaterial color="#fff9ed" transparent opacity={0.38} depthWrite={false} />
          </mesh>
        ))}
      </group>

      {/* Stack of cream mugs */}
      {[-0.02, 0.14].map((x, idx) => (
        <mesh key={idx} position={[x, 1.01, 0.14]} castShadow>
          <cylinderGeometry args={[0.055, 0.048, 0.12, 10]} />
          <meshLambertMaterial color={idx === 0 ? "#fff3d7" : "#f5c9b1"} />
        </mesh>
      ))}

      {/* Roasted chestnut brazier with warm embers */}
      <group position={[0.42, 1.01, -0.02]}>
        <mesh castShadow>
          <cylinderGeometry args={[0.2, 0.15, 0.14, 12]} />
          <meshStandardMaterial color="#463632" roughness={0.85} />
        </mesh>
        <mesh position-y={0.072}>
          <cylinderGeometry args={[0.17, 0.17, 0.02, 12]} />
          <meshBasicMaterial color="#ff9d4e" />
        </mesh>
        {[
          [-0.06, 0.09, 0.03],
          [0.05, 0.09, -0.04],
          [0.02, 0.095, 0.06],
          [-0.04, 0.09, -0.05],
        ].map(([cx, cy, cz], idx) => (
          <mesh key={idx} position={[cx, cy, cz]}>
            <sphereGeometry args={[0.036, 8, 6]} />
            <meshStandardMaterial color="#5c2d1e" roughness={0.78} />
          </mesh>
        ))}
      </group>
    </group>
  );
}

function CocoaCartOverlay({ onClose }: InteractableOverlayProps) {
  const { selfPlayer } = useWorld();
  const { playSoftChime, playWoodTap } = useCozySfx();
  const emit = useEmitRoomEvent(NAMESPACE);
  const { value, saving, error, save, refresh } = usePersistentState<CartStats>(
    NAMESPACE,
    STATE_KEY,
    INITIAL_STATS,
  );
  const [category, setCategory] = useState<CartCategory>("drinks");
  const [servedNote, setServedNote] = useState<string | null>(null);

  useRoomEvent(NAMESPACE, "served", () => {
    void refresh();
  });

  useEffect(() => {
    if (!servedNote) return;
    const timer = window.setTimeout(() => setServedNote(null), 3600);
    return () => window.clearTimeout(timer);
  }, [servedNote]);

  const stats = sanitizeStats(value);
  const guestName = selfPlayer?.name?.trim() || "Winter Guest";
  const visibleItems = CART_ITEMS.filter((item) => item.category === category);

  async function handleOrder(item: CartItem) {
    if (saving) return;
    const ok = await save((current) => {
      const safe = sanitizeStats(current);
      return {
        cocoaPoured: safe.cocoaPoured + (item.category === "drinks" ? 1 : 0),
        chestnutsServed: safe.chestnutsServed + (item.category === "treats" ? 1 : 0),
        lastGuest: guestName.slice(0, 32),
        lastItem: item.name,
      };
    });

    if (ok) {
      setServedNote(
        item.category === "drinks"
          ? `Poured a steaming ${item.name} for ${guestName}.`
          : `Handed over a warm ${item.name} for ${guestName}.`,
      );
      if (item.category === "drinks") {
        playSoftChime();
      } else {
        playWoodTap();
      }
      emit("served", { item: item.name });
    }
  }

  return (
    <MenuSheet title="Cocoa & Chestnut Cart" eyebrow="Snowy Town Square" onClose={onClose}>
      <p className="menu-aside">
        Steaming copper-kettle cocoa and fire-roasted chestnuts right beside the shopfronts.
      </p>

      <div className="menu-row">
        <div className="min-w-0 flex-1">
          <strong>Served tonight</strong>
          <p className="menu-note">
            <span className="font-mono tabular-nums">{stats.cocoaPoured}</span> mugs poured ·{" "}
            <span className="font-mono tabular-nums">{stats.chestnutsServed}</span> warm treats ·
            Latest: {stats.lastItem} ({stats.lastGuest})
          </p>
        </div>
      </div>

      <MenuTabs label="Cart menu">
        <button
          type="button"
          aria-pressed={category === "drinks"}
          onClick={() => setCategory("drinks")}
        >
          Hot Drinks
        </button>
        <button
          type="button"
          aria-pressed={category === "treats"}
          onClick={() => setCategory("treats")}
        >
          Warm Treats
        </button>
      </MenuTabs>

      {servedNote && <p className="menu-note">{servedNote}</p>}
      {error && <p className="menu-note">{error}</p>}

      <MenuRule>{category === "drinks" ? "From the copper kettle" : "From the ember brazier"}</MenuRule>

      {visibleItems.map((item) => (
        <div key={item.id} className="menu-row">
          <div className="min-w-0 flex-1">
            <strong>{item.name}</strong>
            <p className="menu-note">{item.note}</p>
          </div>
          <MenuAction disabled={saving} onClick={() => void handleOrder(item)}>
            {item.actionLabel}
          </MenuAction>
        </div>
      ))}
    </MenuSheet>
  );
}

export default defineInteractable({
  slug: NAMESPACE,
  roomSlug: "town-square",
  title: "Cocoa & Chestnut Cart",
  promptLabel: "Pour cocoa & chestnuts",
  hint: "Pour steaming hot cocoa or grab roasted chestnuts at the Town Square cart",
  position: [3.8, 0, -4.6],
  interactionRadius: 2.3,
  cue: { anchor: [0, 2.25, 0], radii: [0.95, 0.72] },
  colliders: [{ x: 0, z: 0, width: 1.65, depth: 0.95 }],
  Component: CocoaCartMesh,
  Overlay: CocoaCartOverlay,
});

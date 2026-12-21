"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useFrame } from "@react-three/fiber";
import { Html } from "@react-three/drei";
import * as THREE from "three";
import { createOuting, cushion } from "./outing";
import {
  catTrip,
  defineInteractable,
  MenuSheet,
  useCafeCat,
  useCafeCatClock,
  useEmitRoomEvent,
  usePersistentState,
  useRoomEvent,
  useWorld,
  type InteractableOverlayProps,
} from "@sdk";

const NAMESPACE = "cafe-cat";
const PURR_DURATION_MS = 2600;
const PET_COOLDOWN_MS = 1500;

let lastLocalPetAt = -Infinity;

type PetStyle = "head-pat" | "ear-scritch" | "chin-rub";

interface CatPetEvent {
  style: PetStyle;
}

interface DisplayedPetEvent {
  petterName: string;
  style: PetStyle;
}

const VALID_PET_STYLES = new Set<PetStyle>([
  "head-pat",
  "ear-scritch",
  "chin-rub",
]);

function parseCatPetEvent(payload: unknown): CatPetEvent | null {
  if (!payload || typeof payload !== "object") return null;
  const record = payload as Record<string, unknown>;
  if (
    typeof record.style !== "string" ||
    !VALID_PET_STYLES.has(record.style as PetStyle)
  ) {
    return null;
  }
  return {
    style: record.style as PetStyle,
  };
}

interface CafeCatStats {
  totalPets: number;
}

const PET_ACTIONS: {
  style: PetStyle;
  label: string;
  detail: string;
  reaction: string;
}[] = [
  {
    style: "head-pat",
    label: "Gentle Head Pat",
    detail: "Soft pats between the ears",
    reaction: "lets out a warm, rumbling purr",
  },
  {
    style: "ear-scritch",
    label: "Ear Scritches",
    detail: "Cozy scratches behind the ears",
    reaction: "leans into the scritches and wiggles",
  },
  {
    style: "chin-rub",
    label: "Warm Chin Rub",
    detail: "Tiny tickles under the whiskers",
    reaction: "curls up tighter with happy purrs",
  },
];

function getReactionText(style: PetStyle): string {
  return (
    PET_ACTIONS.find((action) => action.style === style)?.reaction ??
    "purrs softly under the lantern glow"
  );
}

function FloatingHeart({
  groupRef,
}: {
  groupRef: React.RefObject<THREE.Group | null>;
}) {
  return (
    <group ref={groupRef} visible={false} position={[0, 0.72, 0]}>
      <mesh position={[-0.045, 0.04, 0]}>
        <sphereGeometry args={[0.055, 8, 8]} />
        <meshStandardMaterial
          color="#d96b63"
          emissive="#b13d35"
          emissiveIntensity={0.8}
          roughness={0.35}
        />
      </mesh>
      <mesh position={[0.045, 0.04, 0]}>
        <sphereGeometry args={[0.055, 8, 8]} />
        <meshStandardMaterial
          color="#d96b63"
          emissive="#b13d35"
          emissiveIntensity={0.8}
          roughness={0.35}
        />
      </mesh>
      <mesh position={[0, -0.035, 0]} rotation={[Math.PI, 0, 0]}>
        <coneGeometry args={[0.095, 0.13, 6]} />
        <meshStandardMaterial
          color="#d96b63"
          emissive="#b13d35"
          emissiveIntensity={0.8}
          roughness={0.35}
        />
      </mesh>
    </group>
  );
}

function CafeCatMesh() {
  const { now, start, route, lap } = useCafeCat();
  const outing = useMemo(() => route && createOuting(route, lap), [route, lap]);
  const { selfId, selfPlayer, players } = useWorld();
  const worldRef = useRef({ selfId, selfName: selfPlayer.name, players });
  worldRef.current = { selfId, selfName: selfPlayer.name, players };

  const catBodyRef = useRef<THREE.Group>(null);
  const pawsRef = useRef<THREE.Group>(null);
  const tuckedRef = useRef<THREE.Group>(null);
  const raisedTailRef = useRef<THREE.Group>(null);
  const shadowRef = useRef<THREE.Mesh>(null);
  const headRef = useRef<THREE.Group>(null);
  const tailRef = useRef<THREE.Group>(null);
  const heartRef = useRef<THREE.Group>(null);
  const purrStartRef = useRef<number>(-Infinity);
  const purrTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [purrBanner, setPurrBanner] = useState<string | null>(null);

  const handlePetEvent = useCallback(
    (rawPayload: unknown, meta: { senderId: string; timestamp: number }) => {
      const payload = parseCatPetEvent(rawPayload);
      if (!payload || catTrip(now()) !== null) return;

      const { selfId: localId, selfName, players: roomPlayers } =
        worldRef.current;
      const petterName =
        meta.senderId === localId
          ? selfName
          : (roomPlayers[meta.senderId]?.name ?? "A tavern guest");

      purrStartRef.current = performance.now();
      setPurrBanner(`Purr... (${petterName})`);

      if (purrTimerRef.current) {
        clearTimeout(purrTimerRef.current);
      }
      purrTimerRef.current = setTimeout(() => {
        setPurrBanner(null);
        purrTimerRef.current = null;
      }, PURR_DURATION_MS);
    },
    [now],
  );

  useRoomEvent<unknown>(NAMESPACE, "pet", handlePetEvent);

  useEffect(() => {
    return () => {
      if (purrTimerRef.current) {
        clearTimeout(purrTimerRef.current);
      }
    };
  }, []);

  useFrame(({ clock }, delta) => {
    const time = now();
    const away = outing && start !== null && catTrip(time) === start;
    const t = away ? (time - start) / 1000 : clock.getElapsedTime();
    const pose = away ? outing(t) : null;
    const stride = pose?.moving && !pose.jumping ? Math.sin(t * 14) : 0;
    const elapsedSincePurr = performance.now() - purrStartRef.current;
    const isPurring =
      !away && elapsedSincePurr >= 0 && elapsedSincePurr < PURR_DURATION_MS;
    const purrProgress = isPurring ? elapsedSincePurr / PURR_DURATION_MS : 1;
    const purrStrength = isPurring ? Math.sin(purrProgress * Math.PI) : 0;

    // Gentle sleeping breath + cozy purring wiggle when petted
    if (catBodyRef.current) {
      const breath = Math.sin(t * 1.65) * 0.025;
      const wiggleZ = isPurring ? Math.sin(t * 22) * 0.055 * purrStrength : 0;
      const bounceY = isPurring
        ? Math.abs(Math.sin(t * 14)) * 0.02 * purrStrength
        : 0;

      catBodyRef.current.scale.set(
        1 - breath * 0.4,
        1 + breath + purrStrength * 0.03,
        1 - breath * 0.4,
      );
      const cat = catBodyRef.current;
      const yaw = (pose?.yaw ?? 0.95) - cat.rotation.y;
      cat.rotation.y += Math.atan2(Math.sin(yaw), Math.cos(yaw)) * (1 - Math.exp(-12 * delta));
      cat.rotation.z = wiggleZ;
      if (pose) {
        const [x, y, z] = pose.point;
        cat.position.set(x - cushion[0], y + (pose.moving ? 0.14 + Math.abs(stride) * 0.025 : 0.03), z - cushion[2]);
      } else cat.position.set(0, 0.175 + bounceY, 0);
      if (shadowRef.current) {
        shadowRef.current.visible = !!pose && pose.point[1] === 0;
        shadowRef.current.position.set(cat.position.x, 0.024, cat.position.z);
      }
    }

    if (tuckedRef.current) tuckedRef.current.visible = !pose?.moving;
    if (pawsRef.current) {
      pawsRef.current.visible = !!pose?.moving;
      const paws = pawsRef.current.children;
      for (let i = 0; i < paws.length; i++) {
        const paw = paws[i];
        const swing = i === 0 || i === 3 ? stride : -stride;
        paw.position.set((i < 2 ? 0.18 : -0.21) + swing * 0.08, -0.05 + Math.max(0, swing) * 0.06, i % 2 ? 0.12 : -0.12);
      }
    }
    if (raisedTailRef.current) {
      raisedTailRef.current.visible = !!pose?.moving;
      raisedTailRef.current.rotation.x = 0.22 * Math.sin(t * 4);
    }

    if (headRef.current) {
      const nuzzle = isPurring ? Math.sin(t * 12) * 0.14 * purrStrength : 0;
      if (pose?.moving) headRef.current.position.set(0.25, 0.28, 0);
      else headRef.current.position.set(0.2, 0.21, 0.12);
      headRef.current.rotation.y = pose?.moving ? 1.45 : 0.25;
      headRef.current.rotation.z = -0.06 + nuzzle;
      headRef.current.rotation.x = 0.08 + Math.sin(t * 1.65) * 0.02;
    }

    if (tailRef.current) {
      tailRef.current.visible = !pose?.moving;
      const idleTwitch = Math.sin(t * 0.9) > 0.92 ? Math.sin(t * 10) * 0.08 : 0;
      const happyWag = isPurring ? Math.sin(t * 16) * 0.22 * purrStrength : 0;
      tailRef.current.rotation.y = idleTwitch + happyWag;
    }

    if (heartRef.current) {
      heartRef.current.visible = isPurring;
      if (isPurring) {
        const scale = Math.max(0.01, Math.sin(purrProgress * Math.PI) * 1.15);
        heartRef.current.position.set(
          Math.sin(t * 4) * 0.08,
          0.72 + purrProgress * 0.65,
          0.08,
        );
        heartRef.current.rotation.y = t * 2.4;
        heartRef.current.scale.setScalar(scale);
      }
    }
  });

  return (
    <group>
      {/* Soft contact shadow on the kilim rug */}
      <mesh position={[0, 0.021, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <circleGeometry args={[0.62, 20]} />
        <meshBasicMaterial color="#3c2216" transparent opacity={0.28} depthWrite={false} />
      </mesh>

      {/* Round Japanese cafe floor cushion (zabuton) in noren indigo & warm terracotta */}
      <mesh position={[0, 0.087, 0]} castShadow receiveShadow>
        <cylinderGeometry args={[0.49, 0.54, 0.13, 18]} />
        <meshStandardMaterial color="#324752" roughness={0.92} />
      </mesh>
      <mesh position={[0, 0.155, 0]} castShadow receiveShadow>
        <cylinderGeometry args={[0.43, 0.48, 0.036, 18]} />
        <meshStandardMaterial color="#b13d35" roughness={0.9} />
      </mesh>
      <mesh position={[0, 0.145, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[0.485, 0.024, 8, 22]} />
        <meshStandardMaterial color="#edd09a" roughness={0.78} />
      </mesh>
      {/* Decorative corner tassels */}
      {[0, Math.PI / 2, Math.PI, (3 * Math.PI) / 2].map((angle, idx) => (
        <mesh
          key={idx}
          position={[Math.cos(angle) * 0.53, 0.075, Math.sin(angle) * 0.53]}
          rotation={[0, -angle, 0.4]}
        >
          <cylinderGeometry args={[0.016, 0.024, 0.075, 6]} />
          <meshStandardMaterial color="#ddaa58" roughness={0.75} />
        </mesh>
      ))}

      <mesh ref={shadowRef} visible={false} rotation-x={-Math.PI / 2}>
        <circleGeometry args={[0.34, 16]} />
        <meshBasicMaterial color="#3c2216" transparent opacity={0.32} depthWrite={false} />
      </mesh>
      <group name="cinnamon" ref={catBodyRef} position={[0, 0.175, 0]} rotation-y={0.95}>
        {/* Plump curled warm honey-ginger body */}
        <mesh
          position={[-0.05, 0.13, -0.03]}
          scale={[1.22, 0.72, 1.05]}
          castShadow
          receiveShadow
        >
          <sphereGeometry args={[0.25, 12, 10]} />
          <meshStandardMaterial color="#cb7d3c" roughness={0.85} />
        </mesh>

        {/* Cream chest tuft */}
        <mesh position={[0.14, 0.09, 0.1]} scale={[0.9, 0.75, 0.85]}>
          <sphereGeometry args={[0.13, 10, 8]} />
          <meshStandardMaterial color="#fff3d7" roughness={0.85} />
        </mesh>

        {/* Warm walnut tabby back stripes */}
        {[-0.14, -0.04, 0.06].map((x, idx) => (
          <mesh
            key={idx}
            position={[x, 0.275, -0.04]}
            rotation={[0, 0.15, -0.1 * (idx - 1)]}
          >
            <boxGeometry args={[0.045, 0.025, 0.24]} />
            <meshStandardMaterial color="#7c4124" roughness={0.9} />
          </mesh>
        ))}

        {/* Red silk collar and brass maneki-neko bell */}
        <mesh position={[0.15, 0.16, 0.08]} rotation={[0.45, -0.35, 0.2]}>
          <torusGeometry args={[0.115, 0.018, 8, 14]} />
          <meshStandardMaterial color="#b13d35" roughness={0.62} />
        </mesh>
        <mesh position={[0.24, 0.12, 0.16]}>
          <sphereGeometry args={[0.028, 8, 8]} />
          <meshStandardMaterial
            color="#ddaa58"
            emissive="#c48a34"
            emissiveIntensity={0.3}
            roughness={0.32}
            metalness={0.5}
          />
        </mesh>

        {/* Resting head */}
        <group
          ref={headRef}
          position={[0.2, 0.21, 0.12]}
          rotation={[0.08, 0.25, -0.06]}
        >
          <mesh scale={[1.08, 0.94, 1]} castShadow>
            <sphereGeometry args={[0.155, 12, 10]} />
            <meshStandardMaterial color="#d88c48" roughness={0.85} />
          </mesh>

          {/* Ears */}
          <mesh
            position={[-0.095, 0.13, -0.01]}
            rotation={[0.1, 0, 0.35]}
            castShadow
          >
            <coneGeometry args={[0.052, 0.105, 4]} />
            <meshStandardMaterial color="#cb7d3c" roughness={0.85} />
          </mesh>
          <mesh position={[-0.092, 0.125, 0.012]} rotation={[0.15, 0, 0.35]}>
            <coneGeometry args={[0.028, 0.065, 4]} />
            <meshStandardMaterial color="#f9ad97" roughness={0.8} />
          </mesh>
          <mesh
            position={[0.095, 0.13, -0.01]}
            rotation={[0.1, 0, -0.35]}
            castShadow
          >
            <coneGeometry args={[0.052, 0.105, 4]} />
            <meshStandardMaterial color="#cb7d3c" roughness={0.85} />
          </mesh>
          <mesh position={[0.092, 0.125, 0.012]} rotation={[0.15, 0, -0.35]}>
            <coneGeometry args={[0.028, 0.065, 4]} />
            <meshStandardMaterial color="#f9ad97" roughness={0.8} />
          </mesh>

          {/* Cream cheeks, rosy blush & nose */}
          <mesh position={[-0.04, -0.035, 0.13]}>
            <sphereGeometry args={[0.042, 8, 8]} />
            <meshStandardMaterial color="#fff3d7" roughness={0.85} />
          </mesh>
          <mesh position={[0.04, -0.035, 0.13]}>
            <sphereGeometry args={[0.042, 8, 8]} />
            <meshStandardMaterial color="#fff3d7" roughness={0.85} />
          </mesh>
          <mesh position={[-0.095, -0.01, 0.11]} scale={[1.1, 0.6, 0.5]}>
            <sphereGeometry args={[0.028, 8, 8]} />
            <meshStandardMaterial color="#f49986" roughness={0.85} />
          </mesh>
          <mesh position={[0.095, -0.01, 0.11]} scale={[1.1, 0.6, 0.5]}>
            <sphereGeometry args={[0.028, 8, 8]} />
            <meshStandardMaterial color="#f49986" roughness={0.85} />
          </mesh>
          <mesh position={[0, -0.015, 0.155]}>
            <sphereGeometry args={[0.022, 8, 8]} />
            <meshStandardMaterial color="#d97268" roughness={0.6} />
          </mesh>

          {[-1, 1].map(side => (
            <mesh key={side} position={[side * 0.055, 0.025, 0.142]} rotation={[0, side * 0.15, side * 0.15]}>
              {start === null ? <boxGeometry args={[0.048, 0.012, 0.012]} /> : <sphereGeometry args={[0.021, 8, 8]} />}
              <meshStandardMaterial color="#342021" roughness={0.9} />
            </mesh>
          ))}

          {/* Whiskers */}
          <mesh position={[-0.12, -0.025, 0.11]} rotation={[0, 0.25, 0.08]}>
            <boxGeometry args={[0.1, 0.006, 0.006]} />
            <meshStandardMaterial color="#fff3d7" />
          </mesh>
          <mesh position={[-0.12, -0.045, 0.11]} rotation={[0, 0.25, -0.08]}>
            <boxGeometry args={[0.095, 0.006, 0.006]} />
            <meshStandardMaterial color="#fff3d7" />
          </mesh>
          <mesh position={[0.12, -0.025, 0.11]} rotation={[0, -0.25, -0.08]}>
            <boxGeometry args={[0.1, 0.006, 0.006]} />
            <meshStandardMaterial color="#fff3d7" />
          </mesh>
          <mesh position={[0.12, -0.045, 0.11]} rotation={[0, -0.25, 0.08]}>
            <boxGeometry args={[0.095, 0.006, 0.006]} />
            <meshStandardMaterial color="#fff3d7" />
          </mesh>
        </group>

        {/* Alternating diagonal pairs and an upright tail on the move */}
        <group ref={pawsRef} visible={false}>
          {[0, 1, 2, 3].map(i => (
            <mesh key={i} castShadow>
              <capsuleGeometry args={[0.058, 0.085, 4, 8]} />
              <meshStandardMaterial color="#fff3d7" roughness={0.85} />
            </mesh>
          ))}
        </group>
        <group ref={raisedTailRef} position={[-0.27, 0.15, 0]} visible={false}>
          <mesh position={[-0.1, 0.19, 0]} rotation-z={0.47}>
            <capsuleGeometry args={[0.042, 0.43, 4, 8]} />
            <meshStandardMaterial color="#cb7d3c" />
          </mesh>
          <mesh position={[-0.2, 0.39, 0]}>
            <sphereGeometry args={[0.047, 8, 8]} />
            <meshStandardMaterial color="#fff3d7" />
          </mesh>
        </group>
        <group ref={tuckedRef}>
          <mesh position={[0.26, 0.045, 0.22]} scale={[1.1, 0.65, 1.3]} castShadow>
            <sphereGeometry args={[0.055, 8, 8]} />
            <meshStandardMaterial color="#fff3d7" roughness={0.85} />
          </mesh>
          <mesh position={[0.11, 0.045, 0.27]} scale={[1.1, 0.65, 1.3]} castShadow>
            <sphereGeometry args={[0.055, 8, 8]} />
            <meshStandardMaterial color="#fff3d7" roughness={0.85} />
          </mesh>
        </group>

        {/* Curled tail with cream tip */}
        <group ref={tailRef} position={[-0.08, 0.06, 0.02]}>
          <mesh rotation={[Math.PI / 2, 0, 2.35]} castShadow>
            <torusGeometry args={[0.29, 0.042, 8, 16, Math.PI * 1.15]} />
            <meshStandardMaterial color="#cb7d3c" roughness={0.85} />
          </mesh>
          <mesh position={[0.02, 0, 0.29]}>
            <sphereGeometry args={[0.046, 8, 8]} />
            <meshStandardMaterial color="#fff3d7" roughness={0.85} />
          </mesh>
        </group>
      </group>

      {/* Floating 3D heart shown to everyone when petted */}
      <FloatingHeart groupRef={heartRef} />

      {/* Purr status bubble */}
      {start === null && purrBanner && (
        <Html position={[0, 1.88, 0]} center zIndexRange={[5, 4]}>
          <div className="pointer-events-none whitespace-nowrap rounded-lg border border-[#efd4af] bg-[#b13d35] px-3 py-1 font-serif text-xs font-semibold text-[#fff6e4] shadow-md">
            &hearts; {purrBanner}
          </div>
        </Html>
      )}
    </group>
  );
}

function CafeCatOverlay({ onClose }: InteractableOverlayProps) {
  const { start, now: catNow } = useCafeCatClock();
  const { selfId, selfPlayer, players } = useWorld();
  const worldRef = useRef({ selfId, selfName: selfPlayer.name, players });
  worldRef.current = { selfId, selfName: selfPlayer.name, players };

  const emit = useEmitRoomEvent(NAMESPACE);
  const petStats = usePersistentState<CafeCatStats>(NAMESPACE, "stats", {
    totalPets: 0,
  });

  const [lastEvent, setLastEvent] = useState<DisplayedPetEvent | null>(null);
  const [coolingDown, setCoolingDown] = useState(
    () => performance.now() - lastLocalPetAt < PET_COOLDOWN_MS,
  );
  const cooldownTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const displayedTotal = petStats.value.totalPets;

  useEffect(() => {
    const remaining = PET_COOLDOWN_MS - (performance.now() - lastLocalPetAt);
    if (remaining > 0) {
      setCoolingDown(true);
      cooldownTimerRef.current = setTimeout(() => {
        setCoolingDown(false);
        cooldownTimerRef.current = null;
      }, remaining);
    }
    return () => {
      if (cooldownTimerRef.current) {
        clearTimeout(cooldownTimerRef.current);
      }
    };
  }, []);

  const handleRoomPet = useCallback(
    (rawPayload: unknown, meta: { senderId: string; timestamp: number }) => {
      const payload = parseCatPetEvent(rawPayload);
      if (!payload || catTrip(catNow()) !== null) return;
      const { selfId: localId, selfName, players: roomPlayers } =
        worldRef.current;
      const petterName =
        meta.senderId === localId
          ? selfName
          : (roomPlayers[meta.senderId]?.name ?? "A tavern guest");
      setLastEvent({ petterName, style: payload.style });
      if (meta.senderId !== localId) {
        void petStats.refresh();
      }
    },
    [catNow, petStats],
  );

  useRoomEvent<unknown>(NAMESPACE, "pet", handleRoomPet);

  const handlePet = (style: PetStyle) => {
    if (petStats.loading || catTrip(catNow()) !== null) return;
    const now = performance.now();
    if (now - lastLocalPetAt < PET_COOLDOWN_MS) return;
    lastLocalPetAt = now;
    setCoolingDown(true);
    if (cooldownTimerRef.current) {
      clearTimeout(cooldownTimerRef.current);
    }
    cooldownTimerRef.current = setTimeout(() => {
      setCoolingDown(false);
      cooldownTimerRef.current = null;
    }, PET_COOLDOWN_MS);

    emit("pet", { style } satisfies CatPetEvent);
    void petStats.save(({ totalPets }) => ({ totalPets: totalPets + 1 }));
  };

  return (
    <MenuSheet title="Cinnamon the Cafe Cat" eyebrow="Reading nook" onClose={onClose}>
      <p className="menu-caption text-[var(--berry)]">
        {petStats.loading ? "Loading all-time pets..." : `${displayedTotal.toLocaleString()} ${displayedTotal === 1 ? "pet" : "pets"} all-time`}
      </p>
      <p role="status" className="my-3">
        {start !== null ? (
          <span>Cinnamon is exploring the café. She’ll be ready for pets when she curls up on her cushion again.</span>
        ) : lastEvent ? (
          <span>
            <strong className="text-[#b13d35]">{lastEvent.petterName}</strong>{" "}
            petted Cinnamon — she {getReactionText(lastEvent.style)}!
          </span>
        ) : (
          <span className="text-[#634838]">
            Curled up on her indigo zabuton cushion on the kilim rug, snoozing under the paper lanterns.
          </span>
        )}
      </p>
      <div className="border-y-3 border-double border-[var(--brass)]">
        {PET_ACTIONS.map((action) => (
          <button
            key={action.style}
            type="button"
            disabled={start !== null || petStats.loading || coolingDown}
            onClick={() => handlePet(action.style)}
            className="menu-row disabled:opacity-60"
          >
            <strong className="flex-1 font-serif text-base text-[var(--pine)]">{action.label}</strong>
            <span className="menu-note">{action.detail}</span>
          </button>
        ))}
      </div>

      <p className="menu-note mt-3">
        Everyone in the cafe sees Cinnamon wiggle and purr when you pet her.
      </p>
    </MenuSheet>
  );
}

export default defineInteractable({
  slug: "cafe-cat",
  roomSlug: "tavern",
  title: "Sleeping Cafe Cat",
  promptLabel: "Pet Cinnamon",
  cue: { anchor: [0, 1.16, 0], radii: [0.83, 0.76] },
  position: cushion,
  interactionRadius: 2.4,
  Component: CafeCatMesh,
  Overlay: CafeCatOverlay,
});

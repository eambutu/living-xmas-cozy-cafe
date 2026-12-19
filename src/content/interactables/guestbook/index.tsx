"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { useFrame } from "@react-three/fiber";
import { Html } from "@react-three/drei";
import * as THREE from "three";
import {
  defineInteractable,
  useEmitRoomEvent,
  usePersistentState,
  useRoomEvent,
  useWorld,
  type InteractableComponentProps,
  type InteractableOverlayProps,
} from "@sdk";

const NAMESPACE = "guestbook";
const STATE_KEY = "entries";
const MAX_ENTRIES = 40;
const MAX_ENTRIES_PER_VISITOR = 3;
const SIGN_COOLDOWN_MS = 15_000;
const REMOTE_REFRESH_MIN_INTERVAL_MS = 3_000;
const MAX_NAME_LENGTH = 32;
const MAX_MESSAGE_LENGTH = 160;
/** Stay well below the 16 KB /api/state payload limit even with multi-byte UTF-8. */
const MAX_PAYLOAD_BYTES = 12 * 1024;

interface GuestbookEntry {
  id: string;
  authorId?: string;
  name: string;
  message: string;
  timestamp: number;
}

interface GuestbookState {
  entries: GuestbookEntry[];
  totalSigned: number;
}

const INITIAL_GUESTBOOK: GuestbookState = {
  entries: [],
  totalSigned: 0,
};

function sanitizeEntries(raw: unknown): GuestbookEntry[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((item): item is GuestbookEntry => {
    if (!item || typeof item !== "object") return false;
    const candidate = item as Record<string, unknown>;
    return (
      typeof candidate.id === "string" &&
      typeof candidate.name === "string" &&
      typeof candidate.message === "string" &&
      typeof candidate.timestamp === "number"
    );
  });
}

function isSameVisitor(
  entry: GuestbookEntry,
  authorId: string,
  normalizedName: string,
): boolean {
  if (entry.authorId) return entry.authorId === authorId;
  return entry.name.trim().toLowerCase() === normalizedName;
}

function capGuestbookState(state: GuestbookState): GuestbookState {
  const encoder = new TextEncoder();
  const entries = state.entries.slice(0, MAX_ENTRIES);

  while (entries.length > 1) {
    const payload = JSON.stringify({
      value: { entries, totalSigned: state.totalSigned },
    });
    if (encoder.encode(payload).length <= MAX_PAYLOAD_BYTES) {
      break;
    }
    entries.pop();
  }

  return {
    entries,
    totalSigned: state.totalSigned,
  };
}

function formatTimestamp(timestamp: number): string {
  try {
    return new Date(timestamp).toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

function GuestbookMesh({ isNear, openOverlay }: InteractableComponentProps) {
  const flameRef = useRef<THREE.Mesh>(null);
  const flameMatRef = useRef<THREE.MeshStandardMaterial>(null);

  useFrame(({ clock }) => {
    const t = clock.getElapsedTime();
    const flicker = 0.9 + Math.sin(t * 9.5) * 0.08 + Math.cos(t * 15) * 0.05;
    if (flameRef.current) {
      flameRef.current.scale.set(1, flicker, 1);
    }
    if (flameMatRef.current) {
      flameMatRef.current.emissiveIntensity = 1.5 * flicker;
    }
  });

  return (
    <group rotation={[0, -0.18, 0]}>
      {/* Soft grounded floor shadow matching the cafe furniture (non-interactive) */}
      <mesh position={[0, 0.008, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <circleGeometry args={[0.62, 18]} />
        <meshBasicMaterial color="#3c2218" transparent opacity={0.22} depthWrite={false} />
      </mesh>

      <group
        onClick={(e) => {
          e.stopPropagation();
          openOverlay();
        }}
      >
      {/* Stepped walnut base plinth with warm brass trim */}
      <mesh position={[0, 0.04, 0]} castShadow receiveShadow>
        <boxGeometry args={[0.74, 0.08, 0.62]} />
        <meshStandardMaterial color="#633827" roughness={0.86} />
      </mesh>
      <mesh position={[0, 0.11, 0]} castShadow receiveShadow>
        <boxGeometry args={[0.56, 0.06, 0.46]} />
        <meshStandardMaterial color="#7b4630" roughness={0.82} />
      </mesh>
      <mesh position={[0, 0.145, 0]}>
        <boxGeometry args={[0.58, 0.018, 0.48]} />
        <meshStandardMaterial color="#ddaa58" roughness={0.4} metalness={0.45} />
      </mesh>

      {/* Central walnut podium post with honey-wood collars */}
      <mesh position={[0, 0.56, 0]} castShadow receiveShadow>
        <boxGeometry args={[0.24, 0.84, 0.22]} />
        <meshStandardMaterial color="#633827" roughness={0.82} />
      </mesh>
      <mesh position={[0, 0.2, 0]} castShadow>
        <boxGeometry args={[0.3, 0.05, 0.28]} />
        <meshStandardMaterial color="#965334" roughness={0.72} />
      </mesh>
      <mesh position={[0, 0.95, 0]} castShadow>
        <boxGeometry args={[0.32, 0.06, 0.3]} />
        <meshStandardMaterial color="#cb8b51" roughness={0.65} />
      </mesh>

      {/* Slanted honey-chestnut lectern & open leather-bound guestbook */}
      <group position={[-0.04, 1.07, 0.02]} rotation={[0.26, 0, 0]}>
        {/* Lectern board */}
        <mesh castShadow receiveShadow>
          <boxGeometry args={[0.78, 0.05, 0.54]} />
          <meshStandardMaterial color="#cb8b51" roughness={0.6} />
        </mesh>
        {/* Walnut frame trim & brass bottom book ledge */}
        <mesh position={[0, -0.022, 0]} castShadow>
          <boxGeometry args={[0.74, 0.025, 0.5]} />
          <meshStandardMaterial color="#633827" roughness={0.8} />
        </mesh>
        <mesh position={[0, 0.04, 0.25]} castShadow>
          <boxGeometry args={[0.78, 0.036, 0.035]} />
          <meshStandardMaterial color="#633827" roughness={0.72} />
        </mesh>
        <mesh position={[0, 0.06, 0.25]}>
          <boxGeometry args={[0.78, 0.012, 0.038]} />
          <meshStandardMaterial color="#ddaa58" roughness={0.38} metalness={0.5} />
        </mesh>

        {/* Deep pine leather-bound guestbook cover & walnut spine */}
        <mesh position={[-0.145, 0.038, 0]} rotation={[0, 0, -0.05]} castShadow>
          <boxGeometry args={[0.26, 0.018, 0.36]} />
          <meshStandardMaterial color="#305944" roughness={0.68} />
        </mesh>
        <mesh position={[0.145, 0.038, 0]} rotation={[0, 0, 0.05]} castShadow>
          <boxGeometry args={[0.26, 0.018, 0.36]} />
          <meshStandardMaterial color="#305944" roughness={0.68} />
        </mesh>
        <mesh position={[0, 0.034, 0]}>
          <boxGeometry args={[0.04, 0.02, 0.36]} />
          <meshStandardMaterial color="#633827" roughness={0.75} />
        </mesh>

        {/* Open cream washi-parchment pages */}
        <mesh position={[-0.135, 0.055, 0]} rotation={[0, 0, -0.06]} castShadow>
          <boxGeometry args={[0.23, 0.024, 0.32]} />
          <meshStandardMaterial color="#fff3d7" roughness={0.82} />
        </mesh>
        <mesh position={[0.135, 0.055, 0]} rotation={[0, 0, 0.06]} castShadow>
          <boxGeometry args={[0.23, 0.024, 0.32]} />
          <meshStandardMaterial color="#f5d9af" roughness={0.82} />
        </mesh>

        {/* Vermilion silk ribbon bookmark */}
        <mesh position={[0.02, 0.069, 0.12]}>
          <boxGeometry args={[0.022, 0.006, 0.16]} />
          <meshStandardMaterial color="#b13d35" roughness={0.58} />
        </mesh>

        {/* Lacquered inkwell with brass collar & cream feather quill */}
        <mesh position={[0.31, 0.05, 0.14]} castShadow>
          <cylinderGeometry args={[0.024, 0.03, 0.045, 10]} />
          <meshStandardMaterial color="#342021" roughness={0.35} metalness={0.25} />
        </mesh>
        <mesh position={[0.31, 0.074, 0.14]}>
          <cylinderGeometry args={[0.026, 0.026, 0.01, 10]} />
          <meshStandardMaterial color="#ddaa58" roughness={0.35} metalness={0.55} />
        </mesh>
        <mesh position={[0.33, 0.135, 0.12]} rotation={[0.2, 0, -0.35]}>
          <cylinderGeometry args={[0.005, 0.007, 0.18, 6]} />
          <meshStandardMaterial color="#fff3d7" roughness={0.65} />
        </mesh>
      </group>

      {/* Level honey-wood side shelf & brass-saucer lantern candle */}
      <group position={[0.43, 0.99, -0.14]}>
        <mesh castShadow receiveShadow>
          <boxGeometry args={[0.21, 0.04, 0.21]} />
          <meshStandardMaterial color="#965334" roughness={0.75} />
        </mesh>
        {/* Warm brass saucer */}
        <mesh position={[0, 0.03, 0]} castShadow>
          <cylinderGeometry args={[0.072, 0.06, 0.02, 12]} />
          <meshStandardMaterial color="#ddaa58" roughness={0.38} metalness={0.5} />
        </mesh>
        {/* Cream wax pillar */}
        <mesh position={[0, 0.11, 0]} castShadow>
          <cylinderGeometry args={[0.034, 0.038, 0.14, 10]} />
          <meshStandardMaterial color="#fff3d7" roughness={0.68} />
        </mesh>
        {/* Glowing lantern-warm flame (emissive only, keeping tavern dynamic pointLights < 3) */}
        <mesh ref={flameRef} position={[0, 0.21, 0]}>
          <coneGeometry args={[0.024, 0.065, 7]} />
          <meshStandardMaterial
            ref={flameMatRef}
            color="#fff5bf"
            emissive="#ffb24e"
            emissiveIntensity={1.5}
            roughness={0.3}
          />
        </mesh>
      </group>

      <Html position={[0, 0.72, 0.24]} center zIndexRange={[4, 3]}>
        <button
          type="button"
          onClick={openOverlay}
          aria-label="Tavern Guestbook"
          className={`cursor-pointer rounded-lg border px-2.5 py-1 font-serif text-xs font-semibold shadow-md whitespace-nowrap transition ${
            isNear
              ? "border-white bg-[#fff3d6] text-[#513526]"
              : "border-[#dbaa76]/65 bg-[#345042]/90 text-[#fff3da] hover:bg-[#45674f]"
          }`}
        >
          Guestbook
        </button>
      </Html>
      </group>
    </group>
  );
}

function GuestbookOverlay({ onClose }: InteractableOverlayProps) {
  const { selfId, selfPlayer } = useWorld();
  const guestbook = usePersistentState<GuestbookState>(
    NAMESPACE,
    STATE_KEY,
    INITIAL_GUESTBOOK,
  );
  const emit = useEmitRoomEvent(NAMESPACE);

  const { refresh } = guestbook;
  const loadingRef = useRef(guestbook.loading);
  loadingRef.current = guestbook.loading;
  const savingRef = useRef(guestbook.saving);
  savingRef.current = guestbook.saving;
  const lastRemoteRefreshAtRef = useRef(0);
  const remoteRefreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );

  const scheduleRemoteRefresh = useCallback(
    (delay: number) => {
      if (remoteRefreshTimerRef.current) return;
      remoteRefreshTimerRef.current = setTimeout(() => {
        remoteRefreshTimerRef.current = null;
        if (savingRef.current || loadingRef.current) {
          scheduleRemoteRefresh(REMOTE_REFRESH_MIN_INTERVAL_MS);
          return;
        }
        lastRemoteRefreshAtRef.current = Date.now();
        void refresh();
      }, delay);
    },
    [refresh],
  );

  const handleRemoteSigned = useCallback(
    (_payload: unknown, meta?: { senderId?: string }) => {
      if (!meta?.senderId || meta.senderId === selfId) return;

      const elapsed = Date.now() - lastRemoteRefreshAtRef.current;
      const delay =
        loadingRef.current || savingRef.current
          ? REMOTE_REFRESH_MIN_INTERVAL_MS
          : Math.max(0, REMOTE_REFRESH_MIN_INTERVAL_MS - elapsed);

      if (delay === 0) {
        if (remoteRefreshTimerRef.current) {
          clearTimeout(remoteRefreshTimerRef.current);
          remoteRefreshTimerRef.current = null;
        }
        lastRemoteRefreshAtRef.current = Date.now();
        void refresh();
        return;
      }

      scheduleRemoteRefresh(delay);
    },
    [selfId, refresh, scheduleRemoteRefresh],
  );
  useRoomEvent(NAMESPACE, "signed", handleRemoteSigned);

  const [nameInput, setNameInput] = useState(selfPlayer.name);
  const [messageInput, setMessageInput] = useState("");
  const [justSigned, setJustSigned] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const signedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingSaveRef = useRef(false);

  useEffect(() => {
    return () => {
      if (signedTimerRef.current) {
        clearTimeout(signedTimerRef.current);
      }
      if (remoteRefreshTimerRef.current) {
        clearTimeout(remoteRefreshTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!pendingSaveRef.current || guestbook.saving) return;
    pendingSaveRef.current = false;

    if (guestbook.error) {
      setJustSigned(false);
      setSubmitError(guestbook.error);
      void refresh();
      return;
    }

    setSubmitError(null);
    emit("signed", { senderId: selfId });
    setMessageInput("");
    setJustSigned(true);
    if (signedTimerRef.current) {
      clearTimeout(signedTimerRef.current);
    }
    signedTimerRef.current = setTimeout(() => {
      setJustSigned(false);
    }, 3000);
  }, [guestbook.saving, guestbook.error, emit, selfId, refresh]);

  const entries = sanitizeEntries(guestbook.value?.entries);
  const totalSigned =
    typeof guestbook.value?.totalSigned === "number"
      ? guestbook.value.totalSigned
      : entries.length;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedMessage = messageInput.trim().slice(0, MAX_MESSAGE_LENGTH);
    if (!trimmedMessage || guestbook.loading || guestbook.saving) return;

    const trimmedName =
      nameInput.trim().slice(0, MAX_NAME_LENGTH) ||
      selfPlayer.name.slice(0, MAX_NAME_LENGTH) ||
      "Winter Traveler";
    const normalizedName = trimmedName.toLowerCase();
    const now = Date.now();

    const visitorEntries = entries.filter((entry) =>
      isSameVisitor(entry, selfId, normalizedName),
    );
    const latestFromVisitor = visitorEntries[0];
    if (latestFromVisitor) {
      const elapsed = now - latestFromVisitor.timestamp;
      if (elapsed < SIGN_COOLDOWN_MS) {
        const waitSeconds = Math.ceil((SIGN_COOLDOWN_MS - elapsed) / 1000);
        setSubmitError(
          `Please wait ${waitSeconds}s before signing again so everyone has space.`,
        );
        return;
      }
      if (
        latestFromVisitor.message.trim().toLowerCase() ===
        trimmedMessage.toLowerCase()
      ) {
        setSubmitError("You already left that exact note in the guestbook.");
        return;
      }
    }

    const nextEntry: GuestbookEntry = {
      id: `${now}-${selfId.slice(0, 6)}`,
      authorId: selfId,
      name: trimmedName,
      message: trimmedMessage,
      timestamp: now,
    };

    // Keep at most MAX_ENTRIES_PER_VISITOR slots per visitor so repeat posts cannot crowd out others.
    let keptForVisitor = 1;
    const filteredEntries = entries.filter((entry) => {
      if (!isSameVisitor(entry, selfId, normalizedName)) return true;
      if (keptForVisitor < MAX_ENTRIES_PER_VISITOR) {
        keptForVisitor += 1;
        return true;
      }
      return false;
    });

    const nextState = capGuestbookState({
      entries: [nextEntry, ...filteredEntries],
      totalSigned: totalSigned + 1,
    });

    if (remoteRefreshTimerRef.current) {
      clearTimeout(remoteRefreshTimerRef.current);
      remoteRefreshTimerRef.current = null;
    }
    setJustSigned(false);
    setSubmitError(null);
    pendingSaveRef.current = true;
    void guestbook.save(nextState);
  };

  return (
    <div className="rounded-3xl border border-[#efd4af] bg-[#fff6e4] p-5 text-[#432b21] shadow-2xl backdrop-blur">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 className="font-serif text-xl font-bold">Tavern Guestbook</h2>
          <p className="text-xs text-[#755d4d]">
            {totalSigned} {totalSigned === 1 ? "signature" : "signatures"} in
            the hearth ledger
          </p>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => void guestbook.refresh()}
            disabled={guestbook.loading}
            className="cursor-pointer rounded-lg px-2 py-0.5 text-xs text-[#755d4d] hover:bg-[#ebdcc4] disabled:opacity-50"
          >
            Refresh
          </button>
          <button
            type="button"
            onClick={onClose}
            className="cursor-pointer rounded-lg px-2 py-0.5 text-xs text-[#755d4d] hover:bg-[#ebdcc4]"
          >
            Close
          </button>
        </div>
      </div>

      {/* Sign the guestbook form */}
      <form
        onSubmit={handleSubmit}
        className="mt-3 flex flex-col gap-2 rounded-xl border border-[#dfc79f] bg-[#f3e2c8] p-3"
      >
        <div className="flex items-center gap-2">
          <label
            htmlFor="guestbook-name"
            className="text-[11px] font-medium text-[#5c3c28]"
          >
            Name
          </label>
          <input
            id="guestbook-name"
            type="text"
            value={nameInput}
            onChange={(e) => setNameInput(e.target.value)}
            maxLength={MAX_NAME_LENGTH}
            placeholder={selfPlayer.name}
            className="flex-1 rounded-lg border border-[#dfc79f] bg-[#fffdf6] px-2.5 py-1 text-xs text-[#432b21] placeholder-[#9b8270] outline-none focus:border-[#396049]"
          />
        </div>

        <textarea
          value={messageInput}
          onChange={(e) => setMessageInput(e.target.value)}
          maxLength={MAX_MESSAGE_LENGTH}
          rows={2}
          placeholder="Leave a cozy note for future guests..."
          className="resize-none rounded-lg border border-[#dfc79f] bg-[#fffdf6] px-2.5 py-1.5 text-xs text-[#432b21] placeholder-[#9b8270] outline-none focus:border-[#396049]"
        />

        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] text-[#755d4d]">
            {justSigned ? (
              <span className="font-medium text-[#396049]">
                Signed in the ledger!
              </span>
            ) : (
              `${messageInput.length}/${MAX_MESSAGE_LENGTH}`
            )}
          </span>
          <button
            type="submit"
            disabled={
              guestbook.loading ||
              guestbook.saving ||
              messageInput.trim().length === 0
            }
            className="cursor-pointer rounded-lg bg-[#345042] px-3 py-1 text-xs font-semibold text-[#fff3da] transition hover:bg-[#45674f] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {guestbook.saving
              ? "Signing..."
              : guestbook.loading
                ? "Loading..."
                : "Sign Guestbook"}
          </button>
        </div>

        {(submitError ?? guestbook.error) && (
          <p className="text-[11px] text-[#a6362e]">
            {submitError ?? guestbook.error}
          </p>
        )}
      </form>

      {/* Signed entries list */}
      <div className="mt-3 border-t border-[#e5cda8] pt-3">
        <div className="mb-1.5 flex items-center justify-between">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[#396049]">
            Recent Signatures ({entries.length})
          </p>
          {entries.length >= MAX_ENTRIES && (
            <span className="text-[10px] text-[#8a705f]">
              Showing latest {MAX_ENTRIES}
            </span>
          )}
        </div>

        {guestbook.loading && entries.length === 0 ? (
          <p className="py-4 text-center text-xs text-[#755d4d]">
            Opening the leather-bound ledger...
          </p>
        ) : entries.length === 0 ? (
          <p className="py-4 text-center text-xs text-[#755d4d]">
            No signatures yet—be the first traveler to sign!
          </p>
        ) : (
          <div className="flex max-h-52 flex-col gap-1.5 overflow-y-auto pr-1">
            {entries.map((entry) => (
              <div
                key={entry.id}
                className="rounded-lg border border-[#dfc79f] bg-[#fffdf6] px-2.5 py-2 text-xs"
              >
                <div className="flex items-baseline justify-between gap-2">
                  <strong className="truncate text-[#794326]">
                    {entry.name}
                  </strong>
                  <span className="shrink-0 text-[10px] text-[#8a705f]">
                    {formatTimestamp(entry.timestamp)}
                  </span>
                </div>
                <p className="mt-0.5 break-words leading-snug text-[#432b21]">
                  {entry.message}
                </p>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export default defineInteractable({
  slug: "guestbook",
  roomSlug: "tavern",
  title: "Tavern Guestbook",
  promptLabel: "Guestbook",
  position: [0.35, 0, 3.05],
  obstacles: [{ x: 0, z: 0, width: 0.82, depth: 0.62, rotationY: -0.18 }],
  interactionRadius: 2.2,
  Component: GuestbookMesh,
  Overlay: GuestbookOverlay,
});

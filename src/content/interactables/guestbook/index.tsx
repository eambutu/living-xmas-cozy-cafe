"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useFrame } from "@react-three/fiber";
import { useWorldLabel } from "../../rooms/tavern/style";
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
import { readStrokes, type Stroke } from "./ink";
import { InkCanvas, SketchPad } from "./SketchPad";
import { Cocoa, Holly, Quill } from "./Ornaments";
import styles from "./book.module.css";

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
  strokes?: Stroke[];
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
  const entries: GuestbookEntry[] = [];
  for (const item of raw.slice(0, MAX_ENTRIES)) {
    if (!item || typeof item !== "object") continue;
    const { id, authorId, name, message, timestamp } = item;
    if (
      typeof id !== "string" || typeof name !== "string" ||
      typeof message !== "string" || !Number.isFinite(timestamp)
    ) continue;
    const strokes = readStrokes(item.strokes);
    if (!message.trim() && !strokes.length) continue;
    entries.push({
      id,
      authorId: typeof authorId === "string" ? authorId : undefined,
      name: name.slice(0, MAX_NAME_LENGTH),
      message: message.slice(0, MAX_MESSAGE_LENGTH),
      strokes: strokes.length ? strokes : undefined,
      timestamp,
    });
  }
  return entries;
}

function isSameVisitor(
  entry: GuestbookEntry,
  authorId: string,
  normalizedName: string,
): boolean {
  if (entry.authorId) return entry.authorId === authorId;
  return entry.name.trim().toLowerCase() === normalizedName;
}

function appendEntry(
  entry: GuestbookEntry & { authorId: string },
  previous: GuestbookEntry[],
  totalSigned: number,
): GuestbookState | null {
  const encoder = new TextEncoder();
  const byteLength = (value: unknown) => encoder.encode(JSON.stringify(value)).length;
  const normalizedName = entry.name.trim().toLowerCase();
  const entries: GuestbookEntry[] = [];
  // Reserve half the space after the SDK envelope for other guests.
  let available = MAX_PAYLOAD_BYTES - byteLength({ value: { entries, totalSigned } });
  let visitorBytes = Math.floor(available / 2);
  let visitorPages = MAX_ENTRIES_PER_VISITOR;
  for (const candidate of [entry, ...previous]) {
    if (entries.length >= MAX_ENTRIES) break;
    const bytes = byteLength(candidate) + 1; // Include a separating comma.
    if (bytes > available) continue;
    if (isSameVisitor(candidate, entry.authorId, normalizedName)) {
      if (!visitorPages || bytes > visitorBytes) continue;
      visitorPages--;
      visitorBytes -= bytes;
    }
    entries.push(candidate);
    available -= bytes;
  }
  return entries[0] === entry ? { entries, totalSigned } : null;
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

function GuestbookMesh({ openOverlay }: InteractableComponentProps) {
  const label = useWorldLabel();
  const flameRef = useRef<THREE.Mesh>(null);
  const flameMatRef = useRef<THREE.MeshStandardMaterial>(null);
  const leafRef = useRef<THREE.Group>(null);

  useFrame(({ clock }) => {
    const t = clock.getElapsedTime();
    if (leafRef.current) {
      leafRef.current.rotation.z = 0.11 + 0.04 * Math.sin(t * 1.6);
    }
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

        <group ref={leafRef} position={[0.017, 0.063, 0]}>
          <mesh position={[0.116, 0, 0]}>
            <boxGeometry args={[0.232, 0.004, 0.316]} />
            <meshStandardMaterial color="#fff3d7" roughness={0.9} />
          </mesh>
        </group>

        {/* Silk bookmark draped over the lectern's brass ledge */}
        <mesh position={[0.01, 0.075, 0.115]}>
          <boxGeometry args={[0.034, 0.006, 0.32]} />
          <meshStandardMaterial color="#b13d35" roughness={0.58} />
        </mesh>
        <mesh position={[0.01, 0.005, 0.28]} rotation={[-0.08, 0, 0]}>
          <boxGeometry args={[0.034, 0.14, 0.006]} />
          <meshStandardMaterial color="#b13d35" roughness={0.58} />
        </mesh>
        <mesh position={[0.01, -0.063, 0.286]}>
          <boxGeometry args={[0.038, 0.016, 0.009]} />
          <meshStandardMaterial color="#ddaa58" roughness={0.38} metalness={0.5} />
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
          {...label}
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
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [page, setPage] = useState(0);
  const [writing, setWriting] = useState(false);
  const [drawing, setDrawing] = useState(false);
  const [justSigned, setJustSigned] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const signedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The SDK publishes optimistic writes, even if the first PUT fails and
  // refreshing an empty book returns null. Keep the last real page for retries.
  const [write, setWrite] = useState<{
    previous: GuestbookState;
    next: GuestbookState;
  } | null>(null);
  const state = write && guestbook.value === write.next ? write.previous : guestbook.value;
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
    if (!pendingSaveRef.current || guestbook.saving || !write || guestbook.value !== write.next) return;
    pendingSaveRef.current = false;

    if (guestbook.error) {
      setSubmitError("Couldn’t save your page. Your draft is still here.");
      void refresh();
      return;
    }

    setSubmitError(null);
    setWrite(null);
    emit("signed", { senderId: selfId });
    setMessageInput("");
    setStrokes([]);
    setPage(0);
    setWriting(false);
    setJustSigned(true);
    if (signedTimerRef.current) {
      clearTimeout(signedTimerRef.current);
    }
    signedTimerRef.current = setTimeout(() => {
      setJustSigned(false);
    }, 3000);
  }, [write, guestbook.saving, guestbook.value, guestbook.error, emit, selfId, refresh]);

  const entries = useMemo(() => sanitizeEntries(state?.entries), [state?.entries]);
  const totalSigned =
    Number.isSafeInteger(state?.totalSigned) && state.totalSigned >= 0
      ? state.totalSigned
      : entries.length;

  const busy = guestbook.loading || guestbook.saving || drawing;
  const canSign = !busy && !guestbook.error && (messageInput.trim() || strokes.length);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedMessage = messageInput.trim().slice(0, MAX_MESSAGE_LENGTH);
    if (!canSign) return;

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
        trimmedMessage.toLowerCase() &&
        JSON.stringify(latestFromVisitor.strokes ?? []) === JSON.stringify(strokes)
      ) {
        setSubmitError("You already left that exact note in the guestbook.");
        return;
      }
    }

    const nextEntry = {
      id: `${now}-${selfId.slice(0, 6)}`,
      authorId: selfId,
      name: trimmedName,
      message: trimmedMessage,
      strokes: strokes.length ? strokes : undefined,
      timestamp: now,
    };

    const nextState = appendEntry(nextEntry, entries, totalSigned + 1);

    if (!nextState) {
      setSubmitError("This page is too large. Try a shorter note or fewer strokes.");
      return;
    }

    if (remoteRefreshTimerRef.current) {
      clearTimeout(remoteRefreshTimerRef.current);
      remoteRefreshTimerRef.current = null;
    }
    setJustSigned(false);
    setSubmitError(null);
    setWrite({ previous: state, next: nextState });
    pendingSaveRef.current = true;
    void guestbook.save(nextState);
  };

  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const book = dialog.current!;
    book.showModal();
    return () => book.close();
  }, []);
  const current = Math.min(page, Math.max(entries.length - 1, 0));
  const entry = entries[current];
  const [forward, setForward] = useState(true);
  function turn(delta: number) {
    setForward(delta > 0);
    setPage(current + delta);
    setJustSigned(false);
  }

  return (
    <dialog
      ref={dialog} aria-label="Tavern Guestbook" className={styles.dialog}
      onCancel={onClose}
    >
      <div className={styles.cover} data-writing={writing}>
        <button className={styles.close} type="button" aria-label="Close guestbook" onClick={onClose}>
          <svg viewBox="0 0 20 20" width="18" aria-hidden="true">
            <path d="m4 4 12 12M4 16 16 4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          </svg>
        </button>
        <div className={styles.ribbon} aria-hidden="true">✦</div>
        <section className={styles.left} aria-label="Guest signatures">
          <header>
            <div className={styles.imprint}><Holly />Hearth &amp; Mug<Holly /></div>
            <h2>Guestbook</h2>
            <button
              type="button" className={styles.refresh} onClick={() => void refresh()}
              disabled={busy} aria-label="Refresh signatures" title="Refresh signatures"
            >
              {totalSigned} {totalSigned === 1 ? "signature" : "signatures"}
              <svg width="14" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <path d="M21 4v7h-7M20 10a8.5 8.5 0 1 0 0 6" />
              </svg>
            </button>
          </header>
          <div className={styles.leaf} aria-live="polite">
            {entry ? (
              <article key={entry.id} className={forward ? styles.forward : styles.back}>
                {entry.strokes && (
                  <InkCanvas strokes={entry.strokes} role="img" aria-label={`Sketch by ${entry.name}`} />
                )}
                {entry.message && <p dir="auto">{entry.message}</p>}
                <footer>
                  <strong dir="auto">{entry.name}</strong>
                  <time>{formatTimestamp(entry.timestamp)}</time>
                </footer>
              </article>
            ) : (
              <div className={styles.empty}>
                <Cocoa />
                <p>{guestbook.loading ? "Opening the book…" : "Be the first to sign!"}</p>
              </div>
            )}
          </div>
          {guestbook.error && <p role="alert">Couldn’t sync the book. Refresh to try again.</p>}
          {justSigned && <p role="status">Signed in the guestbook!</p>}
          <nav aria-label="Guestbook pages">
            <button type="button" disabled={current === 0} onClick={() => turn(-1)}>
              <span aria-hidden="true">‹</span> Prev
            </button>
            <span>Page {current + 1} of {entries.length || 1}</span>
            <button type="button" disabled={current + 1 >= entries.length} onClick={() => turn(1)}>
              Next <span aria-hidden="true">›</span>
            </button>
          </nav>
          <button className={styles.primary} type="button" onClick={() => setWriting(true)}>
            <Quill /> Sign &amp; Draw
          </button>
        </section>

        <form className={styles.right} onSubmit={handleSubmit}>
          <button type="button" className={styles.read} disabled={drawing} onClick={() => setWriting(false)}>
            ‹ Guestbook
          </button>
          <h2>Sign &amp; Draw</h2>
          <fieldset disabled={guestbook.saving}>
            <div className={styles.note}>
              <textarea
                aria-label="Your note" dir="auto" rows={2} maxLength={MAX_MESSAGE_LENGTH}
                value={messageInput} onChange={(e) => setMessageInput(e.target.value)}
                placeholder="Leave a little note…"
              />
              <span>{messageInput.length}/{MAX_MESSAGE_LENGTH}</span>
            </div>
            <SketchPad strokes={strokes} onChange={setStrokes} onDrawing={setDrawing} disabled={guestbook.saving} />
            <label className={styles.signature}>
              Signed by
              <input
                type="text" dir="auto" maxLength={MAX_NAME_LENGTH} placeholder={selfPlayer.name}
                value={nameInput} onChange={(e) => setNameInput(e.target.value)}
              />
            </label>
            {guestbook.error ? (
              <button type="button" role="alert" onClick={() => void refresh()}>Couldn’t sync. Tap to refresh.</button>
            ) : submitError && <p role="alert">{submitError}</p>}
            <button className={styles.primary} type="submit" disabled={!canSign}>
              <Quill /> {guestbook.saving ? "Signing…" : "Sign Guestbook"}
            </button>
          </fieldset>
        </form>
      </div>
    </dialog>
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

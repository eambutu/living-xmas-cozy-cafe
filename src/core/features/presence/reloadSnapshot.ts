import { guestName, isActivity, type Activity, type Vec3 } from "../../../../party/protocol";
import { isAvatarId } from "../../avatars/catalog";
import { sanitizeOutfit, type Outfit } from "../../avatars/outfits";

export const RELOAD_SNAPSHOT_KEY = "cozy-cafe:reload-snapshot:v1";
export const RELOAD_SNAPSHOT_TTL_MS = 60_000;

export interface ReloadSnapshot {
  roomSlug: string;
  position: Vec3;
  rotationY: number;
  name: string;
  color: string;
  hatColor: string;
  avatarId?: string;
  outfit?: Outfit;
  heldItem: string | null;
  portionsLeft?: number;
  seatId?: string | null;
  activity?: Activity | null;
  role: string | null;
  wispAgeMs?: number;
  snowballRemainingMs?: number;
  savedAt: number;
}

export type ReloadSnapshotInput = Omit<ReloadSnapshot, "savedAt">;

const COLOR_RE = /^#[0-9a-fA-F]{6}$/;

function isValidVec3(value: unknown): value is Vec3 {
  return (
    Array.isArray(value) &&
    value.length === 3 &&
    value.every((n) => typeof n === "number" && Number.isFinite(n))
  );
}

export function saveReloadSnapshot(input: ReloadSnapshotInput): void {
  if (typeof window === "undefined") return;
  try {
    const payload: ReloadSnapshot = {
      ...input,
      position: [...input.position] as Vec3,
      savedAt: Date.now(),
    };
    window.sessionStorage.setItem(RELOAD_SNAPSHOT_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export function consumeReloadSnapshot(): ReloadSnapshot | null {
  if (typeof window === "undefined") return null;
  let raw: string | null = null;
  try {
    raw = window.sessionStorage.getItem(RELOAD_SNAPSHOT_KEY);
    if (raw !== null) {
      window.sessionStorage.removeItem(RELOAD_SNAPSHOT_KEY);
    }
  } catch {
    return null;
  }

  if (!raw) return null;

  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    const obj = parsed as Record<string, unknown>;

    if (typeof obj.savedAt !== "number" || !Number.isFinite(obj.savedAt)) {
      return null;
    }
    const now = Date.now();
    if (now - obj.savedAt < -5_000) return null;
    // Measure from page load, so waiting for the kill switch cannot expire a fresh reload.
    const loadedAt = Math.min(now, performance.timeOrigin);
    if (loadedAt - obj.savedAt > RELOAD_SNAPSHOT_TTL_MS) return null;

    if (typeof obj.roomSlug !== "string" || !obj.roomSlug.trim()) return null;
    if (!isValidVec3(obj.position)) return null;
    if (typeof obj.rotationY !== "number" || !Number.isFinite(obj.rotationY)) {
      return null;
    }
    const name = guestName(obj.name);
    if (!name) return null;
    if (typeof obj.color !== "string" || !COLOR_RE.test(obj.color)) return null;
    if (typeof obj.hatColor !== "string" || !COLOR_RE.test(obj.hatColor)) {
      return null;
    }

    const heldItem =
      typeof obj.heldItem === "string"
        ? obj.heldItem.trim().slice(0, 40) || null
        : null;
    const role =
      typeof obj.role === "string"
        ? obj.role.trim().slice(0, 32) || null
        : null;

    const seatId = typeof obj.seatId === "string" ? obj.seatId.slice(0, 64) : null;
    const activity = seatId && !heldItem && isActivity(obj.activity) ? obj.activity : null;

    return {
      roomSlug: obj.roomSlug,
      position: [obj.position[0], obj.position[1], obj.position[2]],
      rotationY: obj.rotationY,
      name,
      color: obj.color,
      hatColor: obj.hatColor,
      avatarId: isAvatarId(obj.avatarId) ? obj.avatarId : undefined,
      outfit: sanitizeOutfit(obj.outfit),
      heldItem,
      portionsLeft:
        heldItem && typeof obj.portionsLeft === "number" && Number.isInteger(obj.portionsLeft)
          ? Math.min(20, Math.max(0, obj.portionsLeft))
          : undefined,
      seatId,
      activity,
      role,
      wispAgeMs: typeof obj.wispAgeMs === "number" ? obj.wispAgeMs : undefined,
      snowballRemainingMs:
        typeof obj.snowballRemainingMs === "number" && Number.isFinite(obj.snowballRemainingMs) && obj.snowballRemainingMs > 0
          ? obj.snowballRemainingMs
          : undefined,
      savedAt: obj.savedAt,
    };
  } catch {
    return null;
  }
}

export const BLOCKED_GUESTS_STORAGE_KEY = "cozy-cafe:blocked-guests:v1";
export const OPTED_IN_GUESTS_STORAGE_KEY = "cozy-cafe:moderation-opt-in:v1";
export const MAX_BLOCKED_GUESTS = 200;
export const MAX_COMMUNITY_MUTED_IDS = 500;

export interface BlockedGuestEntry {
  id: string;
  name: string;
  blockedAt: number;
}

export interface BlockableIdentity {
  visitorId?: string | null;
  id?: string | null;
  playerId?: string | null;
}

export type BlockTarget = string | BlockableIdentity | null | undefined;

function cleanId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 128) return null;
  return trimmed;
}

function cleanName(value: unknown): string {
  if (typeof value !== "string") return "Guest";
  const trimmed = value.replace(/[\r\n\t]+/g, " ").trim().slice(0, 32);
  return trimmed || "Guest";
}

/**
 * Pick the canonical persistence key for a guest: durable visitorId first,
 * falling back to world/room socket id when a guest has no visitorId.
 */
export function resolveBlockKey(target: BlockTarget): string | null {
  if (!target) return null;
  if (typeof target === "string") return cleanId(target);
  return cleanId(target.visitorId) ?? cleanId(target.playerId) ?? cleanId(target.id);
}

export function sanitizeBlockedGuests(raw: unknown): BlockedGuestEntry[] {
  if (!Array.isArray(raw)) return [];
  const entries: BlockedGuestEntry[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item === "string") {
      const id = cleanId(item);
      if (!id || seen.has(id)) continue;
      seen.add(id);
      entries.push({ id, name: "Guest", blockedAt: 0 });
    } else if (item && typeof item === "object") {
      const obj = item as Record<string, unknown>;
      const id = cleanId(obj.id);
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const blockedAt =
        typeof obj.blockedAt === "number" && Number.isFinite(obj.blockedAt) && obj.blockedAt >= 0
          ? obj.blockedAt
          : 0;
      entries.push({ id, name: cleanName(obj.name), blockedAt });
    }
    if (entries.length >= MAX_BLOCKED_GUESTS) break;
  }
  return entries;
}

function getDefaultStorage(): Storage | undefined {
  if (typeof window === "undefined") return undefined;
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

export function loadBlockedGuests(
  storage?: Pick<Storage, "getItem">,
): BlockedGuestEntry[] {
  const store = storage ?? getDefaultStorage();
  if (!store) return [];
  try {
    const raw = store.getItem(BLOCKED_GUESTS_STORAGE_KEY);
    if (!raw) return [];
    return sanitizeBlockedGuests(JSON.parse(raw));
  } catch {
    return [];
  }
}

export function saveBlockedGuests(
  entries: readonly BlockedGuestEntry[],
  storage?: Pick<Storage, "setItem">,
): void {
  const store = storage ?? getDefaultStorage();
  if (!store) return;
  try {
    store.setItem(
      BLOCKED_GUESTS_STORAGE_KEY,
      JSON.stringify(entries.slice(0, MAX_BLOCKED_GUESTS)),
    );
  } catch {
    // Ignore storage quota / private browsing errors
  }
}

export function addBlockedGuest(
  current: readonly BlockedGuestEntry[],
  visitorId: string,
  name?: string,
  now = Date.now(),
): BlockedGuestEntry[] {
  const id = cleanId(visitorId);
  if (!id) return [...current];
  const existing = current.find((entry) => entry.id === id);
  const nextName = name && name.trim() ? cleanName(name) : existing?.name ?? "Guest";
  const nextEntry: BlockedGuestEntry = {
    id,
    name: nextName,
    blockedAt: existing?.blockedAt || now,
  };
  return [nextEntry, ...current.filter((entry) => entry.id !== id)].slice(0, MAX_BLOCKED_GUESTS);
}

export function removeBlockedGuest(
  current: readonly BlockedGuestEntry[],
  visitorId: string,
): BlockedGuestEntry[] {
  const id = cleanId(visitorId);
  if (!id) return [...current];
  if (!current.some((entry) => entry.id === id)) return [...current];
  return current.filter((entry) => entry.id !== id);
}

export function isKeyBlocked(
  blockedIds: ReadonlySet<string>,
  target: BlockTarget,
): boolean {
  if (!target || blockedIds.size === 0) return false;
  if (typeof target === "string") {
    const id = cleanId(target);
    return id !== null && blockedIds.has(id);
  }
  const visitorId = cleanId(target.visitorId);
  if (visitorId && blockedIds.has(visitorId)) return true;
  const id = cleanId(target.id);
  if (id && blockedIds.has(id)) return true;
  const playerId = cleanId(target.playerId);
  if (playerId && blockedIds.has(playerId)) return true;
  return false;
}

export function sanitizeIdList(raw: unknown, maxItems = MAX_BLOCKED_GUESTS): string[] {
  if (!Array.isArray(raw)) return [];
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const id = cleanId(item);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
    if (ids.length >= maxItems) break;
  }
  return ids;
}

export function loadOptedInIds(storage?: Pick<Storage, "getItem">): string[] {
  const store = storage ?? getDefaultStorage();
  if (!store) return [];
  try {
    const raw = store.getItem(OPTED_IN_GUESTS_STORAGE_KEY);
    if (!raw) return [];
    return sanitizeIdList(JSON.parse(raw));
  } catch {
    return [];
  }
}

export function saveOptedInIds(
  ids: readonly string[],
  storage?: Pick<Storage, "setItem">,
): void {
  const store = storage ?? getDefaultStorage();
  if (!store) return;
  try {
    store.setItem(
      OPTED_IN_GUESTS_STORAGE_KEY,
      JSON.stringify(ids.slice(0, MAX_BLOCKED_GUESTS)),
    );
  } catch {
    // Ignore storage quota / private browsing errors
  }
}

export function addOptedInId(current: readonly string[], visitorId: string): string[] {
  const id = cleanId(visitorId);
  if (!id) return [...current];
  return [id, ...current.filter((entry) => entry !== id)].slice(0, MAX_BLOCKED_GUESTS);
}

export function removeOptedInId(current: readonly string[], visitorId: string): string[] {
  const id = cleanId(visitorId);
  if (!id) return [...current];
  if (!current.includes(id)) return [...current];
  return current.filter((entry) => entry !== id);
}

export function isTargetEffectivelyBlocked(
  personalBlockedIds: ReadonlySet<string>,
  communityMutedIds: ReadonlySet<string>,
  optedInIds: ReadonlySet<string>,
  target: BlockTarget,
): boolean {
  if (isKeyBlocked(personalBlockedIds, target)) return true;
  if (isKeyBlocked(communityMutedIds, target) && !isKeyBlocked(optedInIds, target)) return true;
  return false;
}

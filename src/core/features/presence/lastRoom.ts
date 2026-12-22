export const LAST_ROOM_STORAGE_KEY = "cozy-cafe:last-room:v1";

const ROOM_SLUG_RE = /^[a-z0-9-]{2,48}$/;

export function sanitizeRoomSlug(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return ROOM_SLUG_RE.test(trimmed) ? trimmed : null;
}

function readFrom(getStorage: () => Storage): string | null {
  try {
    return sanitizeRoomSlug(getStorage().getItem(LAST_ROOM_STORAGE_KEY));
  } catch {
    return null;
  }
}

function writeTo(getStorage: () => Storage, slug: string): void {
  try {
    getStorage().setItem(LAST_ROOM_STORAGE_KEY, slug);
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export function readTabLastRoom(): string | null {
  if (typeof window === "undefined") return null;
  return readFrom(() => window.sessionStorage);
}

export function readLastRoom(): string | null {
  if (typeof window === "undefined") return null;
  return readTabLastRoom() ?? readFrom(() => window.localStorage);
}

export function writeLastRoom(slug: string, options?: { shared?: boolean }): void {
  if (typeof window === "undefined") return;
  const clean = sanitizeRoomSlug(slug);
  if (!clean) return;
  writeTo(() => window.sessionStorage, clean);
  if (options?.shared !== false) {
    writeTo(() => window.localStorage, clean);
  }
}

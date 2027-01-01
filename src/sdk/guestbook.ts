export const WIDTH = 320;
export const HEIGHT = 160;
export const INKS = [
  { name: "Espresso Ink", color: "#513027" },
  { name: "Cranberry Red", color: "#b53240" },
  { name: "Pine Green", color: "#326049" },
  { name: "Warm Gold", color: "#db9227" },
  { name: "Slate Blue", color: "#416b90" },
  { name: "Soft Pencil", color: "#898078" },
];
export const SIZES = [2, 4, 8];
export const MAX_STROKES = 48;
// Leave room for 48 stroke headers and a full note in a visitor's 6 KiB share.
export const MAX_POINTS = 384;

export interface Stroke {
  color: number;
  size: number;
  points: number[];
}

export function readStrokes(raw: unknown): Stroke[] {
  if (!Array.isArray(raw)) return [];
  const strokes: Stroke[] = [];
  let remaining = MAX_POINTS;
  for (const item of raw.slice(0, MAX_STROKES)) {
    if (!item || typeof item !== "object") continue;
    const { color, size, points } = item;
    if (
      !Number.isInteger(color) || !INKS[color] ||
      !Number.isInteger(size) || !SIZES[size] ||
      !Array.isArray(points) || !points.length || points.length % 2 ||
      points.length > remaining * 2 ||
      !points.every((v, i) =>
        Number.isInteger(v) && v >= 0 && v <= (i % 2 ? HEIGHT : WIDTH)
      )
    ) continue;
    strokes.push({ color, size, points });
    remaining -= points.length / 2;
  }
  return strokes;
}

export const MAX_ENTRIES = 40;
export const MAX_NAME_LENGTH = 32;
export const MAX_MESSAGE_LENGTH = 160;

let offlineAuthorId: string | undefined;

/** A disconnected tab shares the placeholder player ID with every other tab. */
export function guestbookAuthorId(selfId: string) {
  if (selfId !== "local-guest") return selfId;
  if (offlineAuthorId) return offlineAuthorId;
  const key = "cozy-cafe:guestbook-author:v1";
  const fresh = crypto.getRandomValues(new Uint32Array(4)).join("-");
  try {
    const saved = sessionStorage.getItem(key);
    if (saved && /^\d{1,10}(-\d{1,10}){3}$/.test(saved)) {
      offlineAuthorId = saved;
      return saved;
    }
    sessionStorage.setItem(key, fresh);
  } catch {
    // Storage can be unavailable in private browsing. Keep the page identity.
  }
  offlineAuthorId = fresh;
  return fresh;
}

export interface GuestbookEntry {
  id: string;
  authorId?: string;
  name: string;
  message: string;
  strokes?: Stroke[];
  timestamp: number;
}

export interface GuestbookState {
  entries: GuestbookEntry[];
  totalSigned: number;
}

export const INITIAL_GUESTBOOK: GuestbookState = {
  entries: [],
  totalSigned: 0,
};

export function sanitizeEntries(raw: unknown): GuestbookEntry[] {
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

/** Validate stored pages with the same stroke and point budget used by the canvas. */
export function validGuestbook(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  const { entries, totalSigned } = value as GuestbookState;
  if (!Array.isArray(entries) || entries.length > MAX_ENTRIES ||
      !Number.isSafeInteger(totalSigned) || totalSigned < entries.length) return false;
  const pages = sanitizeEntries(entries);
  return pages.length === entries.length && pages.every((page, i) => {
    const raw = entries[i];
    return page.name === raw.name && page.message === raw.message &&
      page.id.length > 0 && page.id.length <= 128 &&
      page.authorId === raw.authorId && (page.authorId?.length ?? 0) <= 128 &&
      (raw.strokes === undefined || (Array.isArray(raw.strokes) && raw.strokes.length === (page.strokes?.length ?? 0)));
  });
}

export const MAX_ENTRIES_PER_VISITOR = 3;
export const SIGN_COOLDOWN_MS = 15_000;
/** Stay well below the 16 KB /api/state payload limit even with multi-byte UTF-8. */
export const MAX_GUESTBOOK_BYTES = 12 * 1024;

function isSameVisitor(entry: GuestbookEntry, authorId: string, normalizedName: string) {
  if (entry.authorId) return entry.authorId === authorId;
  return entry.name.trim().toLowerCase() === normalizedName;
}

export function guestbookSigningError(entry: GuestbookEntry & { authorId: string }, pages: GuestbookEntry[]) {
  const name = entry.name.trim().toLowerCase();
  // Pages dated well after this one (written before the server stamped pages) never hold a guest back.
  const latest = pages.find(page =>
    isSameVisitor(page, entry.authorId, name) && page.timestamp - entry.timestamp < SIGN_COOLDOWN_MS);
  if (!latest) return;
  const elapsed = entry.timestamp - latest.timestamp;
  if (elapsed < SIGN_COOLDOWN_MS) {
    const seconds = Math.ceil((SIGN_COOLDOWN_MS - Math.max(0, elapsed)) / 1000);
    return `Please wait ${seconds}s before signing again so everyone has space.`;
  }
  if (latest.message.trim().toLowerCase() === entry.message.toLowerCase() &&
      JSON.stringify(latest.strokes ?? []) === JSON.stringify(entry.strokes ?? [])) {
    return "You already left that exact note in the guestbook.";
  }
}

/** Prepend a page, dropping a visitor's oldest pages and any that no longer fit. */
export function appendGuestbookEntry(
  entry: GuestbookEntry & { authorId: string },
  previous: GuestbookEntry[],
  totalSigned: number,
): GuestbookState | null {
  const encoder = new TextEncoder();
  const byteLength = (value: unknown) => encoder.encode(JSON.stringify(value)).length;
  const normalizedName = entry.name.trim().toLowerCase();
  const entries: GuestbookEntry[] = [];
  // Reserve half the space after the SDK envelope for other guests.
  let available = MAX_GUESTBOOK_BYTES - byteLength({ value: { entries, totalSigned } });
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

/**
 * Server check for a guestbook write: the next book must be exactly the stored
 * book with one new signed page appended. The new page is dated with `now`, the
 * server clock. Returns the canonical book to store.
 */
export function acceptGuestbookAppend(stored: unknown, next: unknown, now = Date.now()): GuestbookState | null {
  if (!validGuestbook(next)) return null;
  const book = stored as Partial<GuestbookState> | null | undefined;
  const pages = sanitizeEntries(book?.entries);
  const count = Number.isSafeInteger(book?.totalSigned)
    ? Math.max(book!.totalSigned!, pages.length) : pages.length;
  const proposed = { entries: sanitizeEntries((next as GuestbookState).entries), totalSigned: (next as GuestbookState).totalSigned };
  const current = { entries: pages, totalSigned: count };
  // A replayed save of an already stored page leaves the book unchanged.
  if (stored != null && JSON.stringify(proposed) === JSON.stringify(current)) return current;
  const [entry] = proposed.entries;
  if (!entry?.authorId || pages.some(page => page.id === entry.id)) return null;
  const signed = { ...entry, timestamp: now } as GuestbookEntry & { authorId: string };
  proposed.entries[0] = signed;
  if (guestbookSigningError(signed, pages)) return null;
  const expected = appendGuestbookEntry(signed, pages, count + 1);
  return expected && JSON.stringify(expected) === JSON.stringify(proposed) ? expected : null;
}

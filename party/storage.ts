import type { Hearth } from "./hearth";
import { isChatEmoji, MAX_CHAT_REACTIONS, type ChatReactions, type MessageBody, type SpatialChatMessage } from "./protocol/chat";
import { guestName, type Vec3 } from "./protocol/common";
import { validateStickerBody } from "./handlers/stickers";
import { isRoomWeather, WEATHER_KEY } from "./weather";
import { INTERACTABLE_SLUGS, ROOM_SLUGS } from "../src/generated-slugs";

export const NAMESPACE_RE = /^[a-z0-9-]{2,48}$/;
export const KEY_RE = /^[a-zA-Z0-9._-]{1,64}$/;

export const MAX_CHAT_LENGTH = 180;
export const MAX_CHAT_HISTORY = 30;
export const MAX_STATE_BYTES = 8192;
export const MAX_KEYS_PER_NAMESPACE = 32;
export const MAX_NAMESPACE_BYTES = 64 * 1024;

// Only registered rooms get a Durable Object, and only registered content
// gets live-state storage, so each module's quota is its own.
export const KNOWN_ROOMS = new Set(ROOM_SLUGS);
export const STATE_NAMESPACES = new Set([...ROOM_SLUGS, ...INTERACTABLE_SLUGS]);

export const STORAGE_CHAT_KEY = "chat_history";
export const STORAGE_HEARTH_KEY = "tavern_hearth";
export const STORAGE_STATE_PREFIX = "state:";

// Only the basement server writes this bounded snapshot, not guest content.
export function discoBallKey(room: string, namespace: string) {
  return room === "basement" && namespace === room ? "discoBall" : undefined;
}

const WORLD_BOUND = 200;

export type RoomStorage = Pick<DurableObjectStorage, "get" | "put" | "delete" | "list">;

export function clamp(n: number, min: number, max: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(min, Math.min(max, n));
}

export function sanitizeVec3(pos: unknown, fallback: Vec3 = [0, 0, 3]): Vec3 {
  if (!Array.isArray(pos) || pos.length !== 3) return fallback;
  return [
    clamp(Number(pos[0]), -WORLD_BOUND, WORLD_BOUND),
    clamp(Number(pos[1]), -20, 50),
    clamp(Number(pos[2]), -WORLD_BOUND, WORLD_BOUND),
  ];
}

export function jsonByteLength(value: unknown): number {
  try {
    const serialized = JSON.stringify(value);
    if (serialized === undefined) return 0;
    return new TextEncoder().encode(serialized).length;
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

export function namespaceUsage(
  bucket: Record<string, unknown>,
  ...except: (string | undefined)[]
): { keys: number; bytes: number } {
  let keys = 0;
  let bytes = 0;
  for (const [key, value] of Object.entries(bucket)) {
    if (except.includes(key)) continue;
    keys++;
    bytes += jsonByteLength(value);
  }
  return { keys, bytes };
}

// The usage passed in excludes the key being written.
export function overQuota(usage: { keys: number; bytes: number }, size: number): boolean {
  return usage.keys >= MAX_KEYS_PER_NAMESPACE || usage.bytes + size > MAX_NAMESPACE_BYTES;
}

export function sanitizeMessageBody(raw: { text?: unknown; stickerId?: unknown }): MessageBody | null {
  if (raw.stickerId !== undefined) {
    return validateStickerBody(raw);
  }
  if (typeof raw.text !== "string") return null;
  const text = raw.text.replace(/[\r\n]+/g, " ").trim().slice(0, MAX_CHAT_LENGTH);
  return text ? { text } : null;
}

function sanitizeReactions(raw: unknown): ChatReactions | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return;
  const entries = Object.entries(raw).filter(
    (entry): entry is [string, ChatReactions[string]] => KEY_RE.test(entry[0]) && isChatEmoji(entry[1]),
  );
  return Object.fromEntries(entries.slice(0, MAX_CHAT_REACTIONS));
}

export function sanitizeChatEntry(entry: unknown): SpatialChatMessage | null {
  if (!entry || typeof entry !== "object") return null;
  const raw = entry as Record<string, unknown>;
  if (typeof raw.id !== "string" || raw.id.length === 0 || raw.id.length > 64) {
    return null;
  }
  if (
    typeof raw.senderId !== "string" ||
    raw.senderId.length === 0 ||
    raw.senderId.length > 128
  ) {
    return null;
  }
  const body = sanitizeMessageBody(raw);
  if (!body) return null;
  if (typeof raw.timestamp !== "number" || !Number.isFinite(raw.timestamp)) {
    return null;
  }
  const senderVisitorId =
    typeof raw.senderVisitorId === "string" && KEY_RE.test(raw.senderVisitorId)
      ? raw.senderVisitorId
      : undefined;
  return {
    id: raw.id,
    senderId: raw.senderId,
    ...(senderVisitorId ? { senderVisitorId } : {}),
    senderName: guestName(raw.senderName) || "Guest",
    ...body,
    position: sanitizeVec3(raw.position),
    timestamp: raw.timestamp,
    mentions: body.text && Array.isArray(raw.mentions) ? raw.mentions : undefined,
    reactions: sanitizeReactions(raw.reactions),
  };
}

export async function loadChatHistory(storage: RoomStorage): Promise<SpatialChatMessage[]> {
  try {
    const storedChat = await storage.get(STORAGE_CHAT_KEY);
    if (!Array.isArray(storedChat)) return [];
    const hydratedChat: SpatialChatMessage[] = [];
    for (const item of storedChat) {
      const sanitized = sanitizeChatEntry(item);
      if (sanitized) hydratedChat.push(sanitized);
    }
    return hydratedChat.slice(-MAX_CHAT_HISTORY);
  } catch {
    return [];
  }
}

export async function saveChatHistory(
  storage: RoomStorage,
  messages: SpatialChatMessage[],
): Promise<void> {
  try {
    await storage.put(STORAGE_CHAT_KEY, messages);
  } catch {
    // Keep live room running if storage write fails
  }
}

export async function clearChatHistory(storage: RoomStorage): Promise<void> {
  try {
    await storage.delete(STORAGE_CHAT_KEY);
  } catch {
    // Keep live room running if storage cleanup fails
  }
}

export async function loadHearth(storage: RoomStorage, initial: Hearth): Promise<Hearth> {
  try {
    const saved = await storage.get<Hearth>(STORAGE_HEARTH_KEY);
    if (saved) return saved;
    await storage.put(STORAGE_HEARTH_KEY, initial);
  } catch {
    // Keep the initial fire if storage is temporarily unavailable.
  }
  return initial;
}

export async function saveHearth(storage: RoomStorage, hearth: Hearth): Promise<void> {
  try {
    await storage.put(STORAGE_HEARTH_KEY, hearth);
  } catch {
    // The live room can still share this burn.
  }
}

export async function persistRoomStateKey(
  storage: RoomStorage,
  namespace: string,
  key: string,
  value: unknown,
): Promise<void> {
  const storageKey = `${STORAGE_STATE_PREFIX}${namespace}:${key}`;
  try {
    if (value === undefined) {
      await storage.delete(storageKey);
    } else {
      await storage.put(storageKey, value);
    }
  } catch {
    // Keep live room running if storage write fails
  }
}

export async function loadRoomState(
  storage: RoomStorage,
  roomName: string,
  allowedNamespaces: ReadonlySet<string> = STATE_NAMESPACES,
): Promise<Map<string, Record<string, unknown>>> {
  const roomState = new Map<string, Record<string, unknown>>();
  try {
    const entries = await storage.list({
      prefix: STORAGE_STATE_PREFIX,
    });
    const stale: string[] = [];
    for (const [storageKey, value] of entries) {
      if (!storageKey.startsWith(STORAGE_STATE_PREFIX)) continue;
      const remainder = storageKey.slice(STORAGE_STATE_PREFIX.length);
      const parts = remainder.split(":");
      const [namespace, key] = parts;
      const discoBall = discoBallKey(roomName, namespace);
      const size = jsonByteLength(value);
      let bucket = parts.length === 2 ? roomState.get(namespace) : undefined;
      const roomControl = namespace === roomName && key === "overheadLightsOn";
      const weather = namespace === roomName && key === WEATHER_KEY;
      // Garbage-collect anything a registered module could not have saved,
      // including state left behind by removed modules.
      if (
        parts.length !== 2 || !allowedNamespaces.has(namespace) || !KEY_RE.test(key) ||
        (namespace === "arcade-disco" && (roomName !== "arcade" || key !== "song")) ||
        value === undefined || size > MAX_STATE_BYTES ||
        (roomControl && typeof value !== "boolean") ||
        (weather && (!isRoomWeather(value) || value.changedAt > Date.now())) ||
        (!roomControl && !weather && key !== discoBall && bucket && overQuota(
          namespaceUsage(bucket, discoBall, ...(namespace === roomName ? ["overheadLightsOn", WEATHER_KEY] : [])),
          size,
        ))
      ) {
        stale.push(storageKey);
        continue;
      }
      if (!bucket) {
        bucket = Object.create(null) as Record<string, unknown>;
        roomState.set(namespace, bucket);
      }
      bucket[key] = value;
    }
    try {
      for (let i = 0; i < stale.length; i += 128) {
        await storage.delete(stale.slice(i, i + 128));
      }
    } catch {
      // Stale keys stay out of memory; the next start retries the cleanup.
    }
  } catch {
    roomState.clear();
  }
  return roomState;
}

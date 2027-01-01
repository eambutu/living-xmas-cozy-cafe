import type { Vec3 } from "@/sdk/types";

const storageKey = "cozy-cafe:idea-orb-positions:v1";
const maxPerRoom = 64;

type StoredRooms = Record<string, Record<string, Vec3>>;

let fallback: StoredRooms | undefined;
let cachedRaw: string | null | undefined;
let cachedRooms: StoredRooms = {};

function isVec3(value: unknown): value is Vec3 {
  return Array.isArray(value)
    && value.length === 3
    && value.every(n => typeof n === "number" && Number.isFinite(n));
}

function parse(raw: string | null): StoredRooms {
  if (!raw) return {};
  try {
    const data: unknown = JSON.parse(raw);
    if (!data || typeof data !== "object" || Array.isArray(data)) return {};
    const rooms: StoredRooms = {};
    for (const [slug, entries] of Object.entries(data as Record<string, unknown>)) {
      if (!entries || typeof entries !== "object" || Array.isArray(entries)) continue;
      const valid: Record<string, Vec3> = {};
      for (const [id, pos] of Object.entries(entries as Record<string, unknown>)) {
        if (isVec3(pos)) valid[id] = [pos[0], pos[1], pos[2]];
      }
      if (Object.keys(valid).length) rooms[slug] = valid;
    }
    return rooms;
  } catch {
    return {};
  }
}

function readAll(): StoredRooms {
  if (fallback !== undefined) return fallback;
  try {
    const raw = localStorage.getItem(storageKey);
    if (raw !== cachedRaw) {
      cachedRaw = raw;
      cachedRooms = parse(raw);
    }
    return cachedRooms;
  } catch {
    return cachedRooms;
  }
}

export function getRoomOrbPositions(roomSlug: string): Map<number, Vec3> {
  const all = readAll();
  const entries = Object.prototype.hasOwnProperty.call(all, roomSlug) ? all[roomSlug] : undefined;
  const map = new Map<number, Vec3>();
  if (!entries) return map;
  for (const [id, pos] of Object.entries(entries)) {
    const num = Number(id);
    if (Number.isSafeInteger(num) && num > 0) map.set(num, pos);
  }
  return map;
}

export function saveRoomOrbPositions(
  roomSlug: string,
  spots: readonly { idea: { number: number }; position: Vec3 }[],
) {
  if (!spots.length) return;
  const all = readAll();
  const prev = Object.prototype.hasOwnProperty.call(all, roomSlug) ? all[roomSlug] : {};
  let changed = false;
  for (const { idea, position } of spots) {
    const key = String(idea.number);
    const existing = Object.prototype.hasOwnProperty.call(prev, key) ? prev[key] : undefined;
    if (!existing || existing[0] !== position[0] || existing[1] !== position[1] || existing[2] !== position[2]) {
      changed = true;
      break;
    }
  }
  if (!changed) return;

  const nextRoom: Record<string, Vec3> = { ...prev };
  for (const { idea, position } of spots) {
    const key = String(idea.number);
    delete nextRoom[key];
    nextRoom[key] = [position[0], position[1], position[2]];
  }
  const keys = Object.keys(nextRoom);
  if (keys.length > maxPerRoom) {
    for (const key of keys.slice(0, keys.length - maxPerRoom)) {
      delete nextRoom[key];
    }
  }
  const nextAll: StoredRooms = { ...all, [roomSlug]: nextRoom };
  const serialized = JSON.stringify(nextAll);
  try {
    localStorage.setItem(storageKey, serialized);
    fallback = undefined;
    cachedRaw = serialized;
    cachedRooms = nextAll;
  } catch {
    fallback = nextAll;
  }
}

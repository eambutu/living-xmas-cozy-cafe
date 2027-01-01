import type { Vec3 } from "@/sdk/types";

const storageKey = "cozy-cafe:idea-orb-positions:v1";
const maxPerRoom = 64;

type RoomEntry = [number, Vec3];
type StoredRooms = Record<string, RoomEntry[]>;

let fallback: StoredRooms | undefined;
let cachedRaw: string | null | undefined;
let cachedRooms: StoredRooms = {};

function isVec3(value: unknown): value is Vec3 {
  return Array.isArray(value)
    && value.length === 3
    && value.every(n => typeof n === "number" && Number.isFinite(n));
}

function isIdeaNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function parse(raw: string | null): StoredRooms {
  if (!raw) return {};
  try {
    const data: unknown = JSON.parse(raw);
    if (!data || typeof data !== "object" || Array.isArray(data)) return {};
    const rooms: StoredRooms = {};
    for (const [slug, entries] of Object.entries(data as Record<string, unknown>)) {
      if (!Array.isArray(entries)) continue;
      const valid: RoomEntry[] = [];
      for (const entry of entries) {
        if (!Array.isArray(entry) || entry.length !== 2) continue;
        const [id, pos] = entry as [unknown, unknown];
        if (isIdeaNumber(id) && isVec3(pos)) valid.push([id, [pos[0], pos[1], pos[2]]]);
      }
      if (valid.length) rooms[slug] = valid.slice(-maxPerRoom);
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
  for (const [id, pos] of entries) {
    map.set(id, pos);
  }
  return map;
}

export function saveRoomOrbPositions(
  roomSlug: string,
  spots: readonly { idea: { number: number }; position: Vec3 }[],
) {
  if (!spots.length) return;
  const all = readAll();
  const prev = Object.prototype.hasOwnProperty.call(all, roomSlug) ? all[roomSlug] : [];
  const prevMap = new Map<number, Vec3>(prev);
  let changed = false;
  for (const { idea, position } of spots) {
    const existing = prevMap.get(idea.number);
    if (!existing || existing[0] !== position[0] || existing[1] !== position[1] || existing[2] !== position[2]) {
      changed = true;
      break;
    }
  }
  if (!changed) return;

  const updatedIds = new Set(spots.map(({ idea }) => idea.number));
  const nextRoom: RoomEntry[] = prev.filter(([id]) => !updatedIds.has(id));
  for (const { idea, position } of spots) {
    nextRoom.push([idea.number, [position[0], position[1], position[2]]]);
  }
  const trimmed = nextRoom.length > maxPerRoom ? nextRoom.slice(-maxPerRoom) : nextRoom;
  const nextAll: StoredRooms = { ...all, [roomSlug]: trimmed };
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

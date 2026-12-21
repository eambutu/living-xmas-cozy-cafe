import { TRACKS, type TrackDefinition } from "./audio";

export const DISCO_FLOOR = { x: 0.25, z: -1.35, width: 4.5, depth: 3 };
export const DISCO_PARTNERS = [-1.85, 1.85].map(x => ({ x, z: -1.25, radius: 0.28 }));

export function onDanceFloor({ x, z }: { x: number; z: number }) {
  return Math.abs(x - DISCO_FLOOR.x) <= DISCO_FLOOR.width / 2 &&
    Math.abs(z - DISCO_FLOOR.z) <= DISCO_FLOOR.depth / 2;
}

export interface DiscoSong {
  track: TrackDefinition;
  startedAt: number;
}

const houseSong = { track: TRACKS.find(track => track.id === "jingle-bells")!, startedAt: 0 };

export function discoSong(value: unknown, now: number): DiscoSong {
  if (!value || typeof value !== "object" || !("id" in value) || !("startedAt" in value)) return houseSong;
  const track = TRACKS.find(track => track.id === value.id);
  const { startedAt } = value;
  return track && typeof startedAt === "number" && startedAt >= 0 && startedAt <= now + 1000
    ? { track, startedAt } : houseSong;
}

// The scheduler needs the negative lead-in to place the first note in the future.
export function audioBeat({ track, startedAt }: DiscoSong, now: number) {
  return (now - startedAt) * track.bpm / 60_000;
}

export function discoBeat(song: DiscoSong, now: number) {
  return Math.max(0, audioBeat(song, now));
}

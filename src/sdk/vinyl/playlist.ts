"use client";

export const MAX_QUEUE_LENGTH = 20;
export const MAX_TITLE_LENGTH = 64;
export const MAX_ARTIST_LENGTH = 48;
export const MAX_LICENSE_LENGTH = 48;
export const MAX_ATTRIBUTION_LENGTH = 140;
export const MAX_ADDED_BY_LENGTH = 32;
/** Stay well below PartyKit's 8 KB room-state message limit even with multibyte UTF-8. */
export const MAX_QUEUE_PAYLOAD_BYTES = 6 * 1024;

export function fitsQueuePayloadBudget(tracks: readonly QueueTrack[]): boolean {
  const bytes = new TextEncoder().encode(JSON.stringify(tracks)).length;
  return bytes <= MAX_QUEUE_PAYLOAD_BYTES;
}

const AUDIO_PATH_REGEX = /^audio\/[a-z0-9/_-]+\.(mp3|ogg|m4a|wav)$/i;

export interface VinylPalette {
  labelColor: string;
  sleeveColor: string;
  accentColor: string;
}

export const VINYL_PALETTES: readonly VinylPalette[] = [
  { labelColor: "#b13d35", sleeveColor: "#7e2b27", accentColor: "#fff3d7" },
  { labelColor: "#345042", sleeveColor: "#253e32", accentColor: "#ddaa58" },
  { labelColor: "#c98c3a", sleeveColor: "#8a5c22", accentColor: "#fff5d6" },
  { labelColor: "#324752", sleeveColor: "#24353e", accentColor: "#edd09a" },
  { labelColor: "#965334", sleeveColor: "#633827", accentColor: "#fff3d7" },
];

export interface QueueTrack {
  id: string;
  title: string;
  artist: string;
  /** Relative asset path served from Cloudflare R2 / CDN or local /public. */
  audioPath: string;
  /** Exact track length in seconds for synchronized mid-track joins & continuous playlists. */
  durationSec: number;
  license: string;
  attribution: string;
  addedBy: string;
  labelColor: string;
  sleeveColor: string;
  accentColor: string;
}

export interface RecordPlaybackState {
  currentTrackId: string;
  isPlaying: boolean;
  /** Server epoch ms when playback of currentTrackId started at 0s (adjusted for resume). */
  startedAt: number | null;
  /** Saved offset in seconds when paused. */
  pausedAtSec: number;
  updatedBy: string | null;
}

export interface SyncedTrackPosition {
  track: QueueTrack;
  index: number;
  positionSec: number;
}

export const DEFAULT_PLAYLIST: readonly QueueTrack[] = [
  {
    id: "curated-cafe-jazz",
    title: "Cozy Cafe Jazz Piano",
    artist: "Cozy Tavern House Ensemble",
    audioPath: "audio/ambient/cafe-jazz-piano.mp3",
    durationSec: 32,
    license: "CC0 1.0",
    attribution: "Original procedural recording for Cozy Tavern",
    addedBy: "House Crate",
    ...VINYL_PALETTES[0],
  },
  {
    id: "curated-lofi-winter",
    title: "Winter Study Lo-Fi",
    artist: "Cozy Tavern House Ensemble",
    audioPath: "audio/ambient/winter-lofi-beats.mp3",
    durationSec: 32,
    license: "CC0 1.0",
    attribution: "Original procedural recording for Cozy Tavern",
    addedBy: "House Crate",
    ...VINYL_PALETTES[1],
  },
  {
    id: "curated-chillhop",
    title: "Fireside Chillhop Lounge",
    artist: "Cozy Tavern House Ensemble",
    audioPath: "audio/ambient/chillhop-hearth-lounge.mp3",
    durationSec: 32,
    license: "CC0 1.0",
    attribution: "Original procedural recording for Cozy Tavern",
    addedBy: "House Crate",
    ...VINYL_PALETTES[2],
  },
  {
    id: "curated-hearth",
    title: "Crackling Winter Hearth",
    artist: "Cozy Tavern House Ensemble",
    audioPath: "audio/ambient/winter-hearth-ambience.mp3",
    durationSec: 28,
    license: "CC0 1.0",
    attribution: "Original procedural recording for Cozy Tavern",
    addedBy: "House Crate",
    ...VINYL_PALETTES[3],
  },
];

export const AMBIENT_CATALOG: readonly QueueTrack[] = DEFAULT_PLAYLIST;

export const INITIAL_QUEUE_TRACKS: QueueTrack[] = [...DEFAULT_PLAYLIST];

export const INITIAL_PLAYBACK_STATE: RecordPlaybackState = {
  currentTrackId: DEFAULT_PLAYLIST[0].id,
  isPlaying: false,
  startedAt: null,
  pausedAtSec: 0,
  updatedBy: null,
};

const CURATED_BY_ID = new Map<string, QueueTrack>(
  DEFAULT_PLAYLIST.map((track) => [track.id, track]),
);

const CURATED_BY_PATH = new Map<string, QueueTrack>(
  DEFAULT_PLAYLIST.map((track) => [track.audioPath, track]),
);

const LEGACY_TRACK_ID_MAP: Readonly<Record<string, string>> = {
  "curated-lofi-girl": "curated-lofi-winter",
};

export function isValidAudioPath(value: unknown): value is string {
  return (
    typeof value === "string" &&
    !value.includes("..") &&
    AUDIO_PATH_REGEX.test(value)
  );
}

export function resolveMusicCdnBaseUrl(raw?: string | null): string | null {
  const candidate = (raw ?? process.env.NEXT_PUBLIC_MUSIC_CDN_URL ?? "").trim();
  if (!candidate) return null;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    if (parsed.search || parsed.hash) return null;
    return parsed.toString().replace(/\/+$/, "");
  } catch {
    return null;
  }
}

export function resolveTrackAudioUrl(
  track: Pick<QueueTrack, "audioPath">,
  cdnBaseUrl?: string | null,
): string | null {
  if (!isValidAudioPath(track.audioPath)) return null;
  const base = resolveMusicCdnBaseUrl(cdnBaseUrl);
  const cleanPath = track.audioPath.replace(/^\/+/, "");
  return base ? `${base}/${cleanPath}` : `/${cleanPath}`;
}

export function pickPaletteForIndex(index: number): VinylPalette {
  return VINYL_PALETTES[Math.abs(index) % VINYL_PALETTES.length];
}

export function sanitizeQueueTracks(raw: unknown): QueueTrack[] {
  const rawTracks = Array.isArray(raw) ? raw : [];
  const validTracks: QueueTrack[] = [];
  const seenIds = new Set<string>();

  for (
    let i = 0;
    i < rawTracks.length && validTracks.length < MAX_QUEUE_LENGTH;
    i++
  ) {
    const item = rawTracks[i];
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    const rawId =
      typeof record.id === "string" && record.id.trim().length > 0
        ? record.id.trim().slice(0, 48)
        : "";
    const mappedId = LEGACY_TRACK_ID_MAP[rawId] ?? rawId;

    // Resolve strictly against the canonical house catalog so guest room-state
    // writes can never spoof track titles, artist credits, licenses, or attribution.
    const curated =
      CURATED_BY_ID.get(mappedId) ??
      (isValidAudioPath(record.audioPath)
        ? CURATED_BY_PATH.get(record.audioPath)
        : undefined);
    if (!curated || seenIds.has(curated.id)) continue;
    seenIds.add(curated.id);
    validTracks.push({ ...curated });
  }

  return validTracks.length > 0 ? validTracks : [...DEFAULT_PLAYLIST];
}

export function sanitizePlaybackState(
  raw: unknown,
  tracks: QueueTrack[],
): RecordPlaybackState {
  const fallbackId = tracks[0]?.id ?? DEFAULT_PLAYLIST[0].id;
  if (!raw || typeof raw !== "object") {
    return { ...INITIAL_PLAYBACK_STATE, currentTrackId: fallbackId };
  }
  const candidate = raw as Record<string, unknown>;
  const rawTrackId =
    typeof candidate.currentTrackId === "string"
      ? (LEGACY_TRACK_ID_MAP[candidate.currentTrackId] ?? candidate.currentTrackId)
      : fallbackId;
  const currentTrackId = tracks.some((t) => t.id === rawTrackId)
    ? rawTrackId
    : fallbackId;
  const isPlaying =
    typeof candidate.isPlaying === "boolean" ? candidate.isPlaying : false;
  const startedAt =
    isPlaying &&
    typeof candidate.startedAt === "number" &&
    Number.isFinite(candidate.startedAt) &&
    candidate.startedAt >= 0
      ? candidate.startedAt
      : null;
  const pausedAtSec =
    typeof candidate.pausedAtSec === "number" &&
    Number.isFinite(candidate.pausedAtSec) &&
    candidate.pausedAtSec >= 0
      ? Math.min(candidate.pausedAtSec, 86400)
      : 0;

  return {
    currentTrackId,
    isPlaying,
    startedAt,
    pausedAtSec,
    updatedBy:
      typeof candidate.updatedBy === "string"
        ? candidate.updatedBy.slice(0, MAX_ADDED_BY_LENGTH)
        : null,
  };
}

export function resolveCurrentTrack(
  tracks: readonly QueueTrack[],
  currentTrackId: string,
): { track: QueueTrack; index: number } {
  const idx = tracks.findIndex((t) => t.id === currentTrackId);
  const safeIndex = idx >= 0 ? idx : 0;
  return { track: tracks[safeIndex] ?? DEFAULT_PLAYLIST[0], index: safeIndex };
}

/**
 * Computes the synchronized track and playback position from the shared
 * server-timestamped room state so guests joining mid-track, reconnecting,
 * or listening through continuous playlists stay on the same song and timing.
 */
export function resolveSyncedPlayback(
  tracks: readonly QueueTrack[],
  playback: RecordPlaybackState,
  nowMs: number,
): SyncedTrackPosition {
  const safeTracks = tracks.length > 0 ? tracks : DEFAULT_PLAYLIST;
  const { track: baseTrack, index: baseIndex } = resolveCurrentTrack(
    safeTracks,
    playback.currentTrackId,
  );

  if (!playback.isPlaying) {
    const maxOffset = Math.max(0, baseTrack.durationSec - 0.1);
    return {
      track: baseTrack,
      index: baseIndex,
      positionSec: Math.min(Math.max(0, playback.pausedAtSec), maxOffset),
    };
  }

  const totalDuration = safeTracks.reduce(
    (sum, item) => sum + Math.max(1, item.durationSec),
    0,
  );
  // Legacy persisted playing states without startedAt anchor to epoch 0 so all
  // listeners still share a deterministic position from serverNow().
  const anchorMs = playback.startedAt ?? 0;
  const elapsedSec = Math.max(0, (nowMs - anchorMs) / 1000);
  let remaining = totalDuration > 0 ? elapsedSec % totalDuration : 0;

  for (let offset = 0; offset < safeTracks.length; offset++) {
    const idx = (baseIndex + offset) % safeTracks.length;
    const item = safeTracks[idx];
    const dur = Math.max(1, item.durationSec);
    if (remaining < dur || offset === safeTracks.length - 1) {
      return {
        track: item,
        index: idx,
        positionSec: Math.min(remaining, Math.max(0, dur - 0.05)),
      };
    }
    remaining -= dur;
  }

  return { track: baseTrack, index: baseIndex, positionSec: 0 };
}

"use client";

export const MAX_QUEUE_LENGTH = 20;
export const MAX_TITLE_LENGTH = 64;
export const MAX_ADDED_BY_LENGTH = 32;
/** Stay well below PartyKit's 8 KB room-state message limit even with multibyte UTF-8. */
export const MAX_QUEUE_PAYLOAD_BYTES = 6 * 1024;

export function fitsQueuePayloadBudget(tracks: readonly QueueTrack[]): boolean {
  const bytes = new TextEncoder().encode(JSON.stringify(tracks)).length;
  return bytes <= MAX_QUEUE_PAYLOAD_BYTES;
}

const YOUTUBE_VIDEO_ID_REGEX = /^[A-Za-z0-9_-]{11}$/;

const ALLOWED_YOUTUBE_HOSTS = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "music.youtube.com",
  "youtu.be",
  "youtube-nocookie.com",
  "www.youtube-nocookie.com",
]);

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
  videoId: string;
  title: string;
  addedBy: string;
  labelColor: string;
  sleeveColor: string;
  accentColor: string;
}

export interface RecordPlaybackState {
  currentTrackId: string;
  isPlaying: boolean;
  updatedBy: string | null;
}

export const DEFAULT_PLAYLIST: readonly QueueTrack[] = [
  {
    id: "curated-cafe-jazz",
    videoId: "Dx5qFachd3A",
    title: "Cozy Cafe Jazz Piano Radio",
    addedBy: "House Crate",
    ...VINYL_PALETTES[0],
  },
  {
    id: "curated-lofi-girl",
    videoId: "S-4hwfyK-XQ",
    title: "Lofi Girl — Winter Study Beats",
    addedBy: "House Crate",
    ...VINYL_PALETTES[1],
  },
  {
    id: "curated-chillhop",
    videoId: "5yx6BWlEVcY",
    title: "Chillhop — Jazzy Lofi Beats",
    addedBy: "House Crate",
    ...VINYL_PALETTES[2],
  },
  {
    id: "curated-hearth",
    videoId: "L_LUpnjgPso",
    title: "Crackling Winter Hearth Ambience",
    addedBy: "House Crate",
    ...VINYL_PALETTES[3],
  },
];

export const INITIAL_QUEUE_TRACKS: QueueTrack[] = [...DEFAULT_PLAYLIST];

export const INITIAL_PLAYBACK_STATE: RecordPlaybackState = {
  currentTrackId: DEFAULT_PLAYLIST[0].id,
  isPlaying: false,
  updatedBy: null,
};

export function isValidYouTubeVideoId(value: unknown): value is string {
  return typeof value === "string" && YOUTUBE_VIDEO_ID_REGEX.test(value);
}

/**
 * Strictly parses a YouTube URL (youtube.com/watch?v=..., youtu.be/...,
 * youtube.com/embed/..., youtube.com/shorts/..., youtube.com/live/...)
 * and returns its 11-character video ID, or null if invalid.
 */
export function parseYouTubeVideoId(rawInput: string): string | null {
  const trimmed = rawInput.trim();
  if (!trimmed) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  if (!ALLOWED_YOUTUBE_HOSTS.has(host)) {
    return null;
  }

  let candidate: string | null = null;
  const segments = parsed.pathname.split("/").filter(Boolean);

  if (host === "youtu.be") {
    candidate = segments[0] ?? null;
  } else if (parsed.pathname === "/watch") {
    candidate = parsed.searchParams.get("v");
  } else if (
    segments.length >= 2 &&
    (segments[0] === "embed" ||
      segments[0] === "shorts" ||
      segments[0] === "live")
  ) {
    candidate = segments[1] ?? null;
  }

  return isValidYouTubeVideoId(candidate) ? candidate : null;
}

export function buildYouTubeEmbedUrl(
  videoId: string,
  autoplay: boolean,
): string | null {
  if (!isValidYouTubeVideoId(videoId)) return null;
  const params = autoplay
    ? "rel=0&modestbranding=1&autoplay=1"
    : "rel=0&modestbranding=1";
  return `https://www.youtube-nocookie.com/embed/${videoId}?${params}`;
}

export function pickPaletteForIndex(index: number): VinylPalette {
  return VINYL_PALETTES[Math.abs(index) % VINYL_PALETTES.length];
}

function isSafeHexColor(value: unknown): value is string {
  return typeof value === "string" && /^#[0-9a-fA-F]{6}$/.test(value);
}

const RETIRED_CURATED_VIDEOS: Readonly<
  Record<string, { oldVideoId: string; videoId: string }>
> = {
  "curated-lofi-girl": { oldVideoId: "jfKfPfyJRdk", videoId: "S-4hwfyK-XQ" },
};

export function sanitizeQueueTracks(raw: unknown): QueueTrack[] {
  const rawTracks = Array.isArray(raw) ? raw : [];
  const validTracks: QueueTrack[] = [];
  const seenVideoIds = new Set<string>();

  for (
    let i = 0;
    i < rawTracks.length && validTracks.length < MAX_QUEUE_LENGTH;
    i++
  ) {
    const item = rawTracks[i];
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    if (!isValidYouTubeVideoId(record.videoId)) continue;

    const fallbackPalette = pickPaletteForIndex(validTracks.length);
    const title =
      typeof record.title === "string" && record.title.trim().length > 0
        ? record.title.trim().slice(0, MAX_TITLE_LENGTH)
        : `YouTube Vinyl (${record.videoId})`;
    const addedBy =
      typeof record.addedBy === "string" && record.addedBy.trim().length > 0
        ? record.addedBy.trim().slice(0, MAX_ADDED_BY_LENGTH)
        : "Cafe Guest";
    const id =
      typeof record.id === "string" && record.id.trim().length > 0
        ? record.id.slice(0, 48)
        : `yt-${record.videoId}-${i}`;

    const retired = RETIRED_CURATED_VIDEOS[id];
    const videoId =
      retired && record.videoId === retired.oldVideoId
        ? retired.videoId
        : record.videoId;
    if (seenVideoIds.has(videoId)) continue;
    seenVideoIds.add(videoId);

    validTracks.push({
      id,
      videoId,
      title,
      addedBy,
      labelColor: isSafeHexColor(record.labelColor)
        ? record.labelColor
        : fallbackPalette.labelColor,
      sleeveColor: isSafeHexColor(record.sleeveColor)
        ? record.sleeveColor
        : fallbackPalette.sleeveColor,
      accentColor: isSafeHexColor(record.accentColor)
        ? record.accentColor
        : fallbackPalette.accentColor,
    });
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
      ? candidate.currentTrackId
      : fallbackId;
  const currentTrackId = tracks.some((t) => t.id === rawTrackId)
    ? rawTrackId
    : fallbackId;

  return {
    currentTrackId,
    isPlaying:
      typeof candidate.isPlaying === "boolean" ? candidate.isPlaying : false,
    updatedBy:
      typeof candidate.updatedBy === "string"
        ? candidate.updatedBy.slice(0, MAX_ADDED_BY_LENGTH)
        : null,
  };
}

export function resolveCurrentTrack(
  tracks: QueueTrack[],
  currentTrackId: string,
): { track: QueueTrack; index: number } {
  const idx = tracks.findIndex((t) => t.id === currentTrackId);
  const safeIndex = idx >= 0 ? idx : 0;
  return { track: tracks[safeIndex] ?? DEFAULT_PLAYLIST[0], index: safeIndex };
}

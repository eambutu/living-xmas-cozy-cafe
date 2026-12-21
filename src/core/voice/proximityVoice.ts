export const VOICE_FULL_CLARITY_RADIUS = 3.5;
export const VOICE_HEARING_RADIUS = 12;
export const VOICE_MUTES_STORAGE_KEY = "cozy-cafe:voice-mutes:v1";
export const VOICE_SETTINGS_STORAGE_KEY = "cozy-cafe:voice-settings:v1";
export const DEFAULT_VOICE_VOLUME = 1;
export const MAX_STORED_MUTES = 200;

export type VoiceInputMode = "ptt" | "open";

export interface VoiceSettings {
  enabled: boolean;
  mode: VoiceInputMode;
  micMuted: boolean;
  muteAll: boolean;
  volume: number;
}

export const DEFAULT_VOICE_SETTINGS: VoiceSettings = {
  enabled: false,
  mode: "ptt",
  micMuted: false,
  muteAll: false,
  volume: DEFAULT_VOICE_VOLUME,
};

export function clampVoiceVolume(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return DEFAULT_VOICE_VOLUME;
  }
  return Math.max(0, Math.min(1, value));
}

export function sanitizeVoiceSettings(raw: unknown): VoiceSettings {
  if (!raw || typeof raw !== "object") {
    return { ...DEFAULT_VOICE_SETTINGS };
  }
  const obj = raw as Record<string, unknown>;
  return {
    enabled: obj.enabled === true,
    mode: obj.mode === "open" ? "open" : "ptt",
    micMuted: obj.micMuted === true,
    muteAll: obj.muteAll === true,
    volume: clampVoiceVolume(obj.volume),
  };
}

export function loadVoiceSettings(): VoiceSettings {
  if (typeof window === "undefined") return { ...DEFAULT_VOICE_SETTINGS };
  try {
    const raw = window.localStorage.getItem(VOICE_SETTINGS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_VOICE_SETTINGS };
    return sanitizeVoiceSettings(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_VOICE_SETTINGS };
  }
}

export function saveVoiceSettings(settings: VoiceSettings): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      VOICE_SETTINGS_STORAGE_KEY,
      JSON.stringify(sanitizeVoiceSettings(settings)),
    );
  } catch {
    // Ignore storage quota / private browsing errors
  }
}

/**
 * Compute smooth spatial gain [0..1] for a remote voice peer.
 * Returns 0 when the peer is muted, global sound is muted, mute-all is active,
 * volume is 0, or the peer is beyond VOICE_HEARING_RADIUS.
 */
export function computeVoiceGain(
  distance: number,
  mutedPeer: boolean,
  globalSoundMuted: boolean,
  muteAllVoice: boolean,
  volume = DEFAULT_VOICE_VOLUME,
): number {
  const clampedVolume = clampVoiceVolume(volume);
  if (mutedPeer || globalSoundMuted || muteAllVoice || clampedVolume <= 0) return 0;
  if (!Number.isFinite(distance) || distance < 0 || distance >= VOICE_HEARING_RADIUS) return 0;
  if (distance <= VOICE_FULL_CLARITY_RADIUS) return clampedVolume;
  const t = (VOICE_HEARING_RADIUS - distance) / (VOICE_HEARING_RADIUS - VOICE_FULL_CLARITY_RADIUS);
  return Math.max(0, Math.min(1, t * t)) * clampedVolume;
}

export function avatarDistance(
  a: readonly [number, number, number],
  b: readonly [number, number, number],
): number {
  return Math.hypot(a[0] - b[0], a[2] - b[2]);
}

export function loadMutedVoiceIds(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(VOICE_MUTES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const unique: string[] = [];
    const seen = new Set<string>();
    for (const item of parsed) {
      if (typeof item !== "string") continue;
      const trimmed = item.trim();
      if (!trimmed || trimmed.length > 128 || seen.has(trimmed)) continue;
      seen.add(trimmed);
      unique.push(trimmed);
      if (unique.length >= MAX_STORED_MUTES) break;
    }
    return unique;
  } catch {
    return [];
  }
}

export function saveMutedVoiceIds(ids: Iterable<string>): void {
  if (typeof window === "undefined") return;
  try {
    const list = Array.from(ids).slice(0, MAX_STORED_MUTES);
    window.localStorage.setItem(VOICE_MUTES_STORAGE_KEY, JSON.stringify(list));
  } catch {
    // Ignore storage quota / private browsing errors
  }
}

export function toggleMutedVoiceId(current: readonly string[], peerId: string): string[] {
  const trimmed = peerId.trim();
  if (!trimmed) return [...current];
  if (current.includes(trimmed)) {
    return current.filter((id) => id !== trimmed);
  }
  return [trimmed, ...current].slice(0, MAX_STORED_MUTES);
}

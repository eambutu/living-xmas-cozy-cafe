import { VOICE_HEARING_RADIUS, voiceDistance } from "../../../../party/protocol/voice";

export { VOICE_HEARING_RADIUS };
export const VOICE_FULL_CLARITY_RADIUS = 4.9;
export const VOICE_SILENCE_THRESHOLD = 0.001;
export const VOICE_MUTES_STORAGE_KEY = "cozy-cafe:voice-mutes:v1";
export const VOICE_SETTINGS_STORAGE_KEY = "cozy-cafe:voice-settings:v1";
export const DEFAULT_VOICE_VOLUME = 1;
export const MAX_STORED_MUTES = 200;

export type VoiceInputMode = "ptt" | "open";

export interface VoiceSettings {
  mode: VoiceInputMode;
  micMuted: boolean;
  muteAll: boolean;
  volume: number;
}

export const DEFAULT_VOICE_SETTINGS: VoiceSettings = {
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
  return voiceDistance(a, b);
}

export interface VoiceMuteIdentity {
  visitorId?: string | null;
  playerId?: string | null;
  id?: string | null;
}

export type VoiceMuteTarget = string | VoiceMuteIdentity | null | undefined;

function cleanMuteId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 128) return null;
  return trimmed;
}

/**
 * Pick the canonical persistence key for a voice mute: durable visitorId first,
 * falling back to room/world connection id when a guest has no visitorId.
 */
export function resolveVoiceMuteKey(target: VoiceMuteTarget): string | null {
  if (!target) return null;
  if (typeof target === "string") return cleanMuteId(target);
  return cleanMuteId(target.visitorId) ?? cleanMuteId(target.playerId) ?? cleanMuteId(target.id);
}

export function collectVoiceMuteKeys(target: VoiceMuteTarget): string[] {
  if (!target) return [];
  if (typeof target === "string") {
    const id = cleanMuteId(target);
    return id ? [id] : [];
  }
  const keys: string[] = [];
  for (const candidate of [target.visitorId, target.playerId, target.id]) {
    const id = cleanMuteId(candidate);
    if (id && !keys.includes(id)) keys.push(id);
  }
  return keys;
}

export function isVoiceTargetMuted(
  mutedIds: ReadonlySet<string>,
  target: VoiceMuteTarget,
): boolean {
  if (!target || mutedIds.size === 0) return false;
  if (typeof target === "string") {
    const id = cleanMuteId(target);
    return id !== null && mutedIds.has(id);
  }
  const visitorId = cleanMuteId(target.visitorId);
  if (visitorId && mutedIds.has(visitorId)) return true;
  const playerId = cleanMuteId(target.playerId);
  if (playerId && mutedIds.has(playerId)) return true;
  const id = cleanMuteId(target.id);
  if (id && mutedIds.has(id)) return true;
  return false;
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
      const id = cleanMuteId(item);
      if (!id || seen.has(id)) continue;
      seen.add(id);
      unique.push(id);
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

export function toggleMutedVoiceId(
  current: readonly string[],
  target: VoiceMuteTarget,
): string[] {
  const keys = collectVoiceMuteKeys(target);
  const canonical = keys[0];
  if (!canonical) return [...current];
  const keySet = new Set(keys);
  if (current.some((id) => keySet.has(id))) {
    return current.filter((id) => !keySet.has(id));
  }
  return [canonical, ...current].slice(0, MAX_STORED_MUTES);
}

/**
 * Upgrade any legacy connection-id mutes to the peer's durable visitorId once both are known.
 */
export function upgradeLegacyMutedVoiceIds(
  current: readonly string[],
  targets: Iterable<VoiceMuteTarget>,
): string[] {
  if (current.length === 0) return [...current];
  let next: string[] | null = null;
  for (const target of targets) {
    if (!target || typeof target === "string") continue;
    const visitorId = cleanMuteId(target.visitorId);
    if (!visitorId) continue;
    const legacyIds = [cleanMuteId(target.playerId), cleanMuteId(target.id)].filter(
      (id): id is string => Boolean(id && id !== visitorId),
    );
    if (legacyIds.length === 0) continue;
    const list: readonly string[] = next ?? current;
    const legacySet = new Set(legacyIds);
    if (!list.some((id) => legacySet.has(id))) continue;
    const filtered = list.filter((id) => !legacySet.has(id));
    next = filtered.includes(visitorId)
      ? filtered
      : [visitorId, ...filtered].slice(0, MAX_STORED_MUTES);
  }
  return next ?? [...current];
}

import { guestName, isActivity, type PlayerState } from "../../../../party/protocol";
import { isAvatarId } from "../../avatars/catalog";
import { sanitizeOutfit } from "../../avatars/outfits";

const PROFILE_KEY = "cozy-cafe:guest-profile:v1";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const VISITOR_TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

function newVisitorId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  // randomUUID requires a secure context. LAN phone previews can use HTTP.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

function readStored(): Record<string, unknown> {
  try {
    const data = JSON.parse(localStorage.getItem(PROFILE_KEY) ?? "null");
    if (data && typeof data === "object") return data;
  } catch {
    // Keep playing with an in-memory profile when storage is blocked or corrupt.
  }
  return {};
}

type VisitorIdentity = { visitorId: string; visitorToken: string };

// The latest pair the room issued. It wins over storage, which may be blocked or stale.
let sessionIdentity: VisitorIdentity | null = null;

// The room signs the visitorId it accepts. Only that pair is sent back on join.
export function readVisitorIdentity(): VisitorIdentity | null {
  if (sessionIdentity) return sessionIdentity;
  const { visitorId, visitorToken } = readStored();
  return typeof visitorId === "string" && UUID_RE.test(visitorId) &&
    typeof visitorToken === "string" && VISITOR_TOKEN_RE.test(visitorToken)
    ? { visitorId, visitorToken }
    : null;
}

export function saveVisitorIdentity(visitorId: string, visitorToken: string) {
  if (!UUID_RE.test(visitorId) || !VISITOR_TOKEN_RE.test(visitorToken)) return;
  sessionIdentity = { visitorId, visitorToken };
  const saved = readGuestProfile(visitorId);
  writeGuestProfile({ ...saved, visitorId, visitorToken });
}

export function readGuestProfile(fallbackId?: string) {
  const stored = readStored();
  const { visitorId, visitorToken, name, avatarId, color, hatColor, soundMuted } = stored;
  const uuid = UUID_RE;
  const hex = /^#[0-9a-f]{6}$/i;
  const appearance: Partial<PlayerState> = { outfit: sanitizeOutfit(stored.outfit) };
  const savedName = guestName(name);
  if (savedName) appearance.name = savedName;
  if (isActivity(stored.preferredActivity)) appearance.preferredActivity = stored.preferredActivity;
  if (isAvatarId(avatarId)) appearance.avatarId = avatarId;
  if (typeof color === "string" && hex.test(color)) appearance.color = color;
  if (typeof hatColor === "string" && hex.test(hatColor)) appearance.hatColor = hatColor;
  const storedId = typeof visitorId === "string" && uuid.test(visitorId);
  return {
    visitorId: storedId ? visitorId : fallbackId ?? newVisitorId(),
    visitorToken:
      storedId && typeof visitorToken === "string" && VISITOR_TOKEN_RE.test(visitorToken)
        ? visitorToken
        : undefined,
    soundMuted: typeof soundMuted === "boolean" ? soundMuted : undefined,
    hideWisps: stored.hideWisps === true,
    appearance,
  };
}

export type StoredGuestProfile = ReturnType<typeof readGuestProfile>;

export function writeGuestProfile({ visitorId, visitorToken, appearance, soundMuted, hideWisps }: StoredGuestProfile) {
  try {
    localStorage.setItem(
      PROFILE_KEY,
      JSON.stringify({ visitorId, visitorToken, ...appearance, soundMuted, hideWisps }),
    );
  } catch {
    // Storage is optional. Keep the current preferences for this visit.
  }
}

import type { Vec3 } from "./common";

/** Outer edge of proximity voice: beyond this a guest is inaudible and no audio is sent. */
export const VOICE_HEARING_RADIUS = 16.8;
/** Extra slack before an established voice peer is torn down, so guests at the edge do not flap. */
export const VOICE_RANGE_HYSTERESIS = 2;
/** Furthest distance at which a voice peer may stay connected or exchange signaling. */
export const VOICE_PEER_DISCONNECT_RADIUS = VOICE_HEARING_RADIUS + VOICE_RANGE_HYSTERESIS;

/** Horizontal (XZ) distance between two avatars, matching the listener-side voice gain falloff. */
export function voiceDistance(a: Readonly<Vec3>, b: Readonly<Vec3>): number {
  return Math.hypot(a[0] - b[0], a[2] - b[2]);
}

/**
 * Whether two guests may have a voice peer: new peers need to be within VOICE_HEARING_RADIUS,
 * while an already-connected peer stays until VOICE_PEER_DISCONNECT_RADIUS (hysteresis).
 */
export function isWithinVoiceRange(distance: number, alreadyConnected = false): boolean {
  if (!(distance >= 0)) return false;
  return distance <= (alreadyConnected ? VOICE_PEER_DISCONNECT_RADIUS : VOICE_HEARING_RADIUS);
}

export type VoiceSignalKind = "offer" | "answer" | "ice";

export interface VoiceIceCandidate {
  candidate: string;
  sdpMid?: string | null;
  sdpMLineIndex?: number | null;
}

export interface VoiceSignalPayload {
  type: VoiceSignalKind;
  sdp?: string;
  candidate?: VoiceIceCandidate;
}

export type VoiceClientMessage =
  | { type: "voice_state"; enabled: boolean; speaking?: boolean }
  | { type: "voice_signal"; to: string; signal: VoiceSignalPayload };

export type VoiceServerMessage =
  | { type: "voice_state"; id: string; enabled: boolean; speaking: boolean }
  | { type: "voice_signal"; from: string; signal: VoiceSignalPayload };

export const MAX_VOICE_SDP_BYTES = 12_288;
export const MAX_VOICE_ICE_BYTES = 2_048;

export function sanitizeVoiceSignal(raw: unknown): VoiceSignalPayload | null {
  if (!raw || typeof raw !== "object") return null;
  const rec = raw as Record<string, unknown>;
  const type = rec.type;
  if (type === "offer" || type === "answer") {
    if (typeof rec.sdp !== "string" || !rec.sdp.trim() || rec.sdp.length > MAX_VOICE_SDP_BYTES) {
      return null;
    }
    return { type, sdp: rec.sdp };
  }
  if (type === "ice") {
    const c = rec.candidate;
    if (!c || typeof c !== "object") return null;
    const cand = c as Record<string, unknown>;
    if (typeof cand.candidate !== "string" || cand.candidate.length > MAX_VOICE_ICE_BYTES) {
      return null;
    }
    const sdpMid =
      typeof cand.sdpMid === "string" && cand.sdpMid.length <= 64
        ? cand.sdpMid
        : cand.sdpMid === null
          ? null
          : undefined;
    const sdpMLineIndex =
      typeof cand.sdpMLineIndex === "number" &&
      Number.isInteger(cand.sdpMLineIndex) &&
      cand.sdpMLineIndex >= 0 &&
      cand.sdpMLineIndex <= 32
        ? cand.sdpMLineIndex
        : cand.sdpMLineIndex === null
          ? null
          : undefined;
    return {
      type: "ice",
      candidate: { candidate: cand.candidate, sdpMid, sdpMLineIndex },
    };
  }
  return null;
}

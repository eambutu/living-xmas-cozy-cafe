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

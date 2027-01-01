import type { RoomFeatureHandler } from "../dispatch";
import { isWithinVoiceRange, sanitizeVoiceSignal, voiceDistance } from "../protocol";

const MAX_VOICE_SIGNALS_PER_SECOND = 120;
const MAX_VOICE_SIGNALS_PER_PEER_PER_SECOND = 40;

export function createVoiceHandler(): RoomFeatureHandler {
  const signalWindow = new Map<string, { count: number; resetAt: number }>();
  const peerSignalWindow = new Map<string, { count: number; resetAt: number }>();

  function takeSignalQuota(connId: string, targetId: string): boolean {
    const now = Date.now();
    let entry = signalWindow.get(connId);
    if (!entry || now > entry.resetAt) {
      entry = { count: 0, resetAt: now + 1000 };
      signalWindow.set(connId, entry);
    }
    if (entry.count >= MAX_VOICE_SIGNALS_PER_SECOND) return false;

    const pairKey = `${connId}->${targetId}`;
    let pairEntry = peerSignalWindow.get(pairKey);
    if (!pairEntry || now > pairEntry.resetAt) {
      pairEntry = { count: 0, resetAt: now + 1000 };
      peerSignalWindow.set(pairKey, pairEntry);
    }
    if (pairEntry.count >= MAX_VOICE_SIGNALS_PER_PEER_PER_SECOND) return false;

    entry.count += 1;
    pairEntry.count += 1;
    return true;
  }

  return {
    name: "voice",
    types: ["voice_state", "voice_signal"],
    onClose(_ctx, connId) {
      signalWindow.delete(connId);
      for (const key of Array.from(peerSignalWindow.keys())) {
        if (key.startsWith(`${connId}->`) || key.endsWith(`->${connId}`)) {
          peerSignalWindow.delete(key);
        }
      }
    },
    handle(ctx, sender, msg) {
      if (msg.type === "voice_state") {
        const existing = ctx.players.get(sender.id);
        if (!existing) return;
        const enabled = Boolean(msg.enabled);
        const speaking = enabled && Boolean(msg.speaking);
        if (Boolean(existing.voiceEnabled) === enabled && Boolean(existing.voiceSpeaking) === speaking) {
          return;
        }
        const enabledChanged = Boolean(existing.voiceEnabled) !== enabled;
        // Always honor opt-outs immediately; rate-limit opt-in transitions and speaking updates separately
        // so a recent speaking flicker never blocks joining, while rapid opt-in toggling cannot flood rooms.
        if (enabled) {
          const cooldownKey = enabledChanged
            ? `voice:${sender.id}:voice_enabled`
            : `voice:${sender.id}:voice_speaking`;
          if (!ctx.takeCooldown(cooldownKey, 150)) return;
        }
        existing.voiceEnabled = enabled;
        existing.voiceSpeaking = speaking;
        ctx.checkpoint(sender.id);
        ctx.broadcast({
          type: "voice_state",
          id: sender.id,
          enabled,
          speaking,
        });
        return;
      }

      if (msg.type === "voice_signal") {
        const existing = ctx.players.get(sender.id);
        if (!existing || !existing.voiceEnabled) return;
        if (typeof msg.to !== "string" || !msg.to || msg.to === sender.id) return;
        const targetPlayer = ctx.players.get(msg.to);
        if (!targetPlayer || !targetPlayer.voiceEnabled) return;
        // Proximity is enforced here too, so an out-of-range guest cannot negotiate a mic stream.
        // The hysteresis margin tolerates server-side walk catch-up lag behind client positions.
        if (!isWithinVoiceRange(voiceDistance(existing.position, targetPlayer.position), true)) return;
        const signal = sanitizeVoiceSignal(msg.signal);
        if (!signal) return;
        // ICE candidates arrive in bursts during WebRTC negotiation; rely on the per-second
        // quota for ICE rather than a per-candidate cooldown that drops STUN candidates.
        if (
          signal.type !== "ice" &&
          !ctx.takeCooldown(`voice:${sender.id}:voice_signal:${msg.to}:${signal.type}`, 100)
        ) {
          return;
        }
        if (!takeSignalQuota(sender.id, msg.to)) return;
        ctx.sendTo(msg.to, { type: "voice_signal", from: sender.id, signal });
      }
    },
  };
}

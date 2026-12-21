import type { RoomFeatureHandler } from "../dispatch";
import { sanitizeVoiceSignal } from "../protocol";

export function createVoiceHandler(): RoomFeatureHandler {
  return {
    name: "voice",
    types: ["voice_state", "voice_signal"],
    handle(ctx, sender, msg) {
      if (msg.type === "voice_state") {
        const existing = ctx.players.get(sender.id);
        if (!existing) return;
        const enabled = Boolean(msg.enabled);
        const speaking = enabled && Boolean(msg.speaking);
        if (Boolean(existing.voiceEnabled) === enabled && Boolean(existing.voiceSpeaking) === speaking) {
          return;
        }
        // Always honor opt-outs immediately; rate-limit opt-in/speaking updates.
        if (enabled && !ctx.takeCooldown(`voice:${sender.id}:voice_state`, 150)) return;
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
        if (!ctx.checkEventRateLimit(sender.id)) return;
        const signal = sanitizeVoiceSignal(msg.signal);
        if (!signal) return;
        const cooldownMs = signal.type === "ice" ? 20 : 100;
        if (!ctx.takeCooldown(`voice:${sender.id}:voice_signal:${msg.to}:${signal.type}`, cooldownMs)) return;
        ctx.sendTo(msg.to, { type: "voice_signal", from: sender.id, signal });
      }
    },
  };
}

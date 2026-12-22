import type { SpatialChatMessage } from "../protocol/chat";
import type { Vec3 } from "../protocol/common";
import {
  EMOTE_CHAT_COOLDOWN_MS,
  EMOTE_COOLDOWN_MS,
  EMOTE_EVENT,
  EMOTE_NAMESPACE,
  emoteChatActions,
  isEmote,
} from "../protocol/emotes";
import type { NamespaceEventHook } from "./namespace";

const EMOTE_JITTER_MS = 200;

export function createEmotesHook(): NamespaceEventHook {
  const nextEmoteAt = new Map<string, number>();
  const nextEmoteChatAt = new Map<string, number>();

  return {
    namespace: EMOTE_NAMESPACE,
    onClose(_ctx, connId) {
      nextEmoteAt.delete(connId);
      nextEmoteChatAt.delete(connId);
    },
    beforeBroadcast(ctx, sender, msg) {
      if (msg.event !== EMOTE_EVENT) return { allow: true };
      const player = ctx.players.get(sender.id);
      if (!player || !isEmote(msg.payload)) return { allow: false };
      const now = Date.now();
      // Allow a packet to arrive early but charge it against the next
      // interval, preserving the sustained client rate.
      const next = nextEmoteAt.get(sender.id) ?? now;
      if (now < next - EMOTE_JITTER_MS) return { allow: false };
      nextEmoteAt.set(sender.id, Math.max(next, now) + EMOTE_COOLDOWN_MS);
      // Deliver a coalesced final step before the gesture it precedes.
      if (ctx.hasPendingRelay(sender.id)) ctx.flushPlayer(sender.id);
      const actionText = emoteChatActions[msg.payload];
      let afterBroadcast: (() => void) | undefined;
      if (actionText && now >= (nextEmoteChatAt.get(sender.id) ?? 0)) {
        nextEmoteChatAt.set(sender.id, now + EMOTE_CHAT_COOLDOWN_MS);
        afterBroadcast = () => {
          const actionMsg: SpatialChatMessage = {
            id: crypto.randomUUID(),
            senderId: sender.id,
            ...(player.visitorId ? { senderVisitorId: player.visitorId } : {}),
            senderName: player.name,
            text: actionText,
            position: [...player.position] as Vec3,
            timestamp: now,
            kind: "action",
          };
          ctx.broadcast({ type: "chat", message: actionMsg });
        };
      }
      return { allow: true, afterBroadcast };
    },
  };
}

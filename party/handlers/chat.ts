import type { RoomFeatureHandler } from "../dispatch";
import { resolveMentions } from "../mentions";
import { isChatEmoji, removeGuestReactions, setChatReaction, type SpatialChatMessage } from "../protocol/chat";
import type { Vec3 } from "../protocol/common";
import {
  MAX_CHAT_HISTORY,
  clearChatHistory,
  loadChatHistory,
  sanitizeMessageBody,
  saveChatHistory,
} from "../storage";
import { validateStickerBody } from "./stickers";

const CHAT_COOLDOWN_MS = 600;
const REACTION_COOLDOWN_MS = 350;

export function createChatHandler(): RoomFeatureHandler {
  // Retained only for in-session reactions; never replayed to newly arriving guests.
  let recentChat: SpatialChatMessage[] = [];
  const lastChatAt = new Map<string, number>();

  return {
    name: "chat",
    types: ["chat", "chat_reaction"],
    async onStart(ctx) {
      recentChat = await loadChatHistory(ctx.storage);
    },
    onClose(ctx, connId) {
      lastChatAt.delete(connId);
      ctx.clearCooldown("reaction:" + connId);
      const remainingPlayers = ctx.players.size - (ctx.players.has(connId) ? 1 : 0);
      if (remainingPlayers === 0) {
        if (recentChat.length > 0) {
          recentChat = [];
          void clearChatHistory(ctx.storage);
        }
        return;
      }
      const remaining = removeGuestReactions(recentChat, connId);
      if (remaining !== recentChat) {
        recentChat = remaining;
        void saveChatHistory(ctx.storage, recentChat);
      }
    },
    async handle(ctx, sender, msg) {
      const existing = ctx.players.get(sender.id);
      if (!existing) return;
      if (msg.type === "chat_reaction") {
        if (msg.emoji !== null && !isChatEmoji(msg.emoji)) return;
        const message = recentChat.find(({ id }) => id === msg.messageId);
        if (!message || !ctx.checkEventRateLimit(sender.id)) return;
        const reactions = setChatReaction(message.reactions, sender.id, msg.emoji);
        if (!reactions || reactions === message.reactions) return;
        if (!ctx.takeCooldown("reaction:" + sender.id, REACTION_COOLDOWN_MS)) return;
        message.reactions = reactions;
        ctx.broadcast({ type: "chat_reaction", messageId: message.id, reactions });
        await saveChatHistory(ctx.storage, recentChat);
        return;
      }
      if (msg.type !== "chat") return;
      const now = Date.now();
      const prev = lastChatAt.get(sender.id) ?? 0;
      if (now - prev < CHAT_COOLDOWN_MS) {
        ctx.send(sender, {
          type: "error",
          code: "RATE_LIMITED",
          message: "Slow down a little—cozy tavern pace!",
        });
        return;
      }
      const body = msg.stickerId !== undefined ? validateStickerBody(msg) : sanitizeMessageBody(msg);
      if (!body) return;

      lastChatAt.set(sender.id, now);
      const chatMsg: SpatialChatMessage = {
        id: crypto.randomUUID(),
        senderId: sender.id,
        ...(existing.visitorId ? { senderVisitorId: existing.visitorId } : {}),
        senderName: existing.name,
        ...body,
        position: [...existing.position] as Vec3,
        timestamp: now,
        ...(body.text && resolveMentions(body.text, ctx.players.values())),
      };
      recentChat.push(chatMsg);
      if (recentChat.length > MAX_CHAT_HISTORY) {
        recentChat.shift();
      }
      ctx.broadcast({ type: "chat", message: chatMsg });
      await saveChatHistory(ctx.storage, recentChat);
    },
  };
}

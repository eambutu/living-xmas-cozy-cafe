import type { Vec3 } from "./common";
import type { StickerMessageBody } from "./stickers";

export const chatEmojis = ["❤️", "😂", "❄️", "☕"] as const;
export type ChatEmoji = (typeof chatEmojis)[number];
export type ChatReactions = Record<string, ChatEmoji>;
export const MAX_CHAT_REACTIONS = 64;
export const CHAT_HEARING_RADIUS = 12;

export function isChatEmoji(value: unknown): value is ChatEmoji {
  return chatEmojis.some((emoji) => emoji === value);
}

export function setChatReaction(current: ChatReactions | undefined, playerId: string, emoji: ChatEmoji | null) {
  const previous = current && Object.hasOwn(current, playerId) ? current[playerId] : null;
  if (previous === emoji) return current;
  if (current && !previous && Object.keys(current).length >= MAX_CHAT_REACTIONS) return current;
  if (emoji !== null) return { ...current, [playerId]: emoji };
  const next = { ...current };
  delete next[playerId];
  return next;
}

export type MessageBody =
  | { text: string; stickerId?: never }
  | StickerMessageBody;

export type SpatialChatMessage = MessageBody & {
  id: string;
  senderId: string;
  senderVisitorId?: string;
  senderName: string;
  position: Vec3;
  timestamp: number;
  mentions?: { start: number; end: number }[];
  mentionedIds?: string[];
  kind?: "action";
  reactions?: ChatReactions;
};

export function removeGuestReactions(messages: SpatialChatMessage[], playerId: string) {
  if (!messages.some((m) => m.reactions && Object.hasOwn(m.reactions, playerId))) return messages;
  return messages.map((message) => {
    const reactions = setChatReaction(message.reactions, playerId, null);
    return reactions === message.reactions ? message : { ...message, reactions };
  });
}

export type ChatClientMessage =
  | ({ type: "chat" } & MessageBody)
  | { type: "chat_reaction"; messageId: string; emoji: ChatEmoji | null };

export type ChatServerMessage =
  | { type: "chat"; message: SpatialChatMessage }
  | { type: "chat_reaction"; messageId: string; reactions: ChatReactions };

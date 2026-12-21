import type { Vec3 } from "./common";
import type { StickerMessageBody } from "./stickers";

export type MessageBody =
  | { text: string; stickerId?: never }
  | StickerMessageBody;

export type SpatialChatMessage = MessageBody & {
  id: string;
  senderId: string;
  senderName: string;
  position: Vec3;
  timestamp: number;
  mentions?: { start: number; end: number }[];
  mentionedIds?: string[];
  kind?: "action";
};

export type ChatClientMessage = { type: "chat" } & MessageBody;

export type ChatServerMessage = {
  type: "chat";
  message: SpatialChatMessage;
};

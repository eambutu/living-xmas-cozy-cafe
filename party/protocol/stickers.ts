import type { StickerId } from "../stickers";

export type { StickerId };

export type StickerMessageBody = {
  stickerId: StickerId;
  text?: never;
};

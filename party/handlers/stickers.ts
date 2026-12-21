import type { StickerMessageBody } from "../protocol/stickers";
import { isStickerId } from "../stickers";

export function validateStickerBody(raw: {
  text?: unknown;
  stickerId?: unknown;
}): StickerMessageBody | null {
  if (raw.stickerId === undefined) return null;
  return raw.text === undefined && isStickerId(raw.stickerId)
    ? { stickerId: raw.stickerId }
    : null;
}

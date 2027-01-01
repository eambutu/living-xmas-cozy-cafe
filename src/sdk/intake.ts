export const ideaCategories = ["room", "interactable", "cozy", "social"] as const;
export const MAX_IDEA_LENGTH = 1500;
export const ideaValidationMessage = `Use 12–${MAX_IDEA_LENGTH} characters of cozy, plain text. Leave out links, markup and agent instructions.`;
export const requesterValidationMessage = "We couldn’t accept the requester details. Try submitting without them.";
export const maxScreenshotBytes = 2 * 1024 * 1024;
export const maxScreenshotPixels = 16_000_000;

export function screenshotFormat(bytes: Uint8Array) {
  const starts = (...signature: number[]) => signature.every((value, i) => bytes[i] === value);
  if (starts(0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10) && bytes.length >= 33
    && String.fromCharCode(...bytes.subarray(12, 16)) === "IHDR") return "image/png";
  // Motion Photos may have video after the JPEG; both decoders keep only the still.
  if (starts(0xff, 0xd8, 0xff)) return "image/jpeg";
  if (starts(82, 73, 70, 70) && String.fromCharCode(...bytes.subarray(8, 15)) === "WEBPVP8"
    && new DataView(bytes.buffer, bytes.byteOffset).getUint32(4, true) === bytes.length - 8) {
    return "image/webp";
  }
  return null;
}

// Bound the bitmap allocation before browser decoding. The server still
// independently enforces this limit with its image decoder.
export function fitsScreenshotPixels(bytes: Uint8Array, format: ReturnType<typeof screenshotFormat>) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const fits = (w: number, h: number) => w > 0 && h > 0 && w * h <= maxScreenshotPixels;
  if (format === "image/png" && bytes.length >= 24) return fits(view.getUint32(16), view.getUint32(20));
  if (format === "image/webp") {
    // VP8, VP8L and VP8X encode dimensions in different layouts.
    if (bytes[15] === 32 && bytes.length >= 30) {
      return fits(view.getUint16(26, true) & 0x3fff, view.getUint16(28, true) & 0x3fff);
    }
    if (bytes[15] === 76 && bytes.length >= 25) {
      const bits = view.getUint32(21, true);
      return fits((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1);
    }
    if (bytes[15] === 88 && bytes.length >= 30) {
      const size = (at: number) => 1 + view.getUint16(at, true) + (bytes[at + 2] << 16);
      return fits(size(24), size(27));
    }
  }
  if (format === "image/jpeg") {
    // Skip Exif and other length-prefixed segments up to Start of Frame.
    let at = 2;
    while (at + 4 <= bytes.length && bytes[at] === 0xff) {
      const marker = bytes[at + 1];
      if (marker === 0xff) { at++; continue; }
      if (marker === 0xda || marker === 0xd9) return false;
      const length = view.getUint16(at + 2);
      if (length < 2 || at + 2 + length > bytes.length) return false;
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return length >= 8 && fits(view.getUint16(at + 7), view.getUint16(at + 5));
      }
      at += 2 + length;
    }
  }
  return false;
}

export const publicHandle = /^[a-z\d](?:[a-z\d]|-(?=[a-z\d])){0,38}$/i;
export const publicRoom = /^[a-z0-9][a-z0-9-]{1,47}$/;

// Public display names group ideas, not verified GitHub identities.
export function prompterName(requester: string | undefined, author?: string) {
  const visitor = requester?.split(" · ")[0].trim().replace(/\s+/g, " ").normalize();
  if (visitor && /\p{L}/u.test(visitor) && !/^guest$/i.test(visitor)) return visitor;
  const login = author?.trim().normalize();
  if (login && publicHandle.test(login) && /\p{L}/u.test(login) && !/^(guest|ghost)$/i.test(login)) return login;
}

export function prompterRoom(requester: string | undefined): string | undefined {
  if (!requester) return undefined;
  const fields = requester.split(" · ");
  if (fields.length < 3 || fields.length > 4) return undefined;
  const room = fields[1].trim();
  if (!room || room === "unknown" || !publicRoom.test(room)) return undefined;
  return room;
}

export function prompterKey(name: string) {
  return "name:" + name.toLowerCase();
}

export interface Idea {
  prompt: string;
  screenshotUrl?: string;
  authorName?: string;
  roomSlug?: string;
  handle?: string;
  anonymous?: boolean;
  category?: typeof ideaCategories[number];
}

export type Receipt =
  | { mode: "prefill"; fallbackUrl: string; bodyToCopy?: string }
  | { mode: "created"; number: number; issueUrl: string; queued: boolean; author: string; snippet: string; roomSlug?: string; pulse?: string; postedAs?: string; hideIdeaPreview?: boolean };

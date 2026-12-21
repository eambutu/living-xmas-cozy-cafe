export const ideaCategories = ["room", "interactable", "cozy", "social"] as const;
export const maxScreenshotBytes = 2 * 1024 * 1024;

export function screenshotFormat(bytes: Uint8Array) {
  const starts = (...signature: number[]) => signature.every((value, i) => bytes[i] === value);
  if (starts(0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10) && bytes.length >= 33
    && String.fromCharCode(...bytes.subarray(12, 16)) === "IHDR") return { type: "image/png", extension: "png" };
  if (starts(0xff, 0xd8, 0xff) && bytes.at(-2) === 0xff && bytes.at(-1) === 0xd9) {
    return { type: "image/jpeg", extension: "jpg" };
  }
  if (starts(82, 73, 70, 70) && String.fromCharCode(...bytes.subarray(8, 15)) === "WEBPVP8"
    && new DataView(bytes.buffer, bytes.byteOffset).getUint32(4, true) === bytes.length - 8) {
    return { type: "image/webp", extension: "webp" };
  }
  return null;
}

export interface Idea {
  prompt: string;
  screenshotUrl?: string;
  authorName?: string;
  category?: typeof ideaCategories[number];
}

export type Receipt =
  | { mode: "prefill"; fallbackUrl: string }
  | { mode: "created"; number: number; issueUrl: string; queued: boolean; author: string; snippet: string; pulse?: string };

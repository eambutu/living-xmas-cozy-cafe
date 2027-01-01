// The text the GitHub intake and comment screens publish, so a confirmation can show exactly what posts.
export const bidiControl = /[\u202A-\u202E\u2066-\u2069]/u;
export const invisibleFiller = /[\u034F\u115F\u1160\u180E\u2800\u3164\uFFA0\uFE00-\uFE0F]/gu;

function fold(value: string) {
  // Normalize again so marks split by a removed filler compose the same way on every pass.
  return value.normalize("NFKC").replace(/\p{Cf}/gu, "").replace(invisibleFiller, "").normalize("NFKC");
}

export function normalizeIdeaText(value: string) {
  return fold(value).replace(/\s+/g, " ").trim();
}

export function normalizeCommentText(value: string) {
  return fold(value.replace(/\r\n?|\u2028|\u2029/g, "\n"))
    .split("\n")
    .map(line => line.replace(/[^\S\n]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

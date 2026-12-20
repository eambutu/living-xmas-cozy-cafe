import type { PlayerState } from "./protocol";

export const mentionStarts = /(?<![\p{L}\p{M}\p{N}_@])@/gu;

// Lowercase first for capital ẞ, then uppercase to expand ß and unify both
// Greek sigmas. Keep dotless ı distinct from I in locale-independent chat.
export function foldName(name: string) {
  // Order combining marks before expanding any of them into letters.
  const decomposed = name.normalize("NFD").toLowerCase();
  return decomposed.replace(/[^ı]+/gu, (part) => part.toUpperCase()).normalize("NFD");
}

// Match whole guest names, including spaces and punctuation. Prefer the
// longest name and notify all guests who share it, once per message.
export function resolveMentions(text: string, players: Iterable<Pick<PlayerState, "id" | "name">>) {
  if (!text.includes("@")) return;
  const guests = new Map<string, string[]>();
  for (const player of players) {
    const name = foldName(player.name);
    const matches = guests.get(name) ?? [];
    matches.push(player.id);
    guests.set(name, matches);
  }
  // Case folding can change string length (İ → i plus a combining dot).
  // Keep highlight offsets in the original message and try longest spans first.
  const ends = Array.from(text.matchAll(/(?=[^\p{L}\p{M}\p{N}_-]|$)/gu), (match) => match.index).reverse();
  const mentions: { start: number; end: number }[] = [];
  const ids = new Set<string>();
  for (const match of text.matchAll(mentionStarts)) {
    const start = match.index;
    if (start < (mentions.at(-1)?.end ?? 0)) continue;
    for (const end of ends) {
      if (end <= start + 1) break;
      const matches = guests.get(foldName(text.slice(start + 1, end)));
      if (!matches) continue;
      for (const id of matches) ids.add(id);
      mentions.push({ start, end });
      break;
    }
  }
  if (mentions.length) return { mentions, mentionedIds: [...ids] };
}

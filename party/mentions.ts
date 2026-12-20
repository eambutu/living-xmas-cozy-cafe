import type { PlayerState } from "./protocol";

export const mentionStarts = /(?<![\p{L}\p{M}\p{N}_@])@/gu;

// Lowercasing Greek sigma depends on its position in the word. A partial
// autocomplete query and the full name must use the same form.
export function foldName(name: string) {
  return name.toLowerCase().replaceAll("ς", "σ");
}

// Match whole guest names, including spaces and punctuation. Prefer the
// longest name and notify all guests who share it, once per message.
export function resolveMentions(text: string, players: Iterable<Pick<PlayerState, "id" | "name">>) {
  if (!text.includes("@")) return;
  const guests = Array.from(players).sort((a, b) => b.name.length - a.name.length);
  const mentions: { start: number; end: number }[] = [];
  const ids = new Set<string>();
  for (const match of text.matchAll(mentionStarts)) {
    const start = match.index;
    if (start < (mentions.at(-1)?.end ?? 0)) continue;
    let end = 0;
    for (const guest of guests) {
      const next = start + 1 + guest.name.length;
      if (end && next < end) break;
      if (foldName(text.slice(start + 1, next)) !== foldName(guest.name)) continue;
      if (/^[\p{L}\p{M}\p{N}_-]/u.test(text.slice(next))) continue;
      ids.add(guest.id);
      end = next;
    }
    if (end) mentions.push({ start, end });
  }
  if (mentions.length) return { mentions, mentionedIds: [...ids] };
}

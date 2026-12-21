export function plainText(value: string, limit: number) {
  return value.replace(/[\p{Cc}\p{Bidi_Control}\u200b\ufeff]/gu, " ")
    .replace(/\s+/gu, " ").trim().slice(0, limit).replace(/\p{Cs}/gu, "").trimEnd();
}

export function drawBottle<T extends { authorId?: string }>(notes: T[], authorId: string): T | undefined {
  const others = notes.filter(note => note.authorId && note.authorId !== authorId);
  return others[Math.floor(Math.random() * others.length)];
}

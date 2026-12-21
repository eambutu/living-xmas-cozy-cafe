export type Item = "cocoa" | "chestnuts";

function count(value: unknown) {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : 0;
}

export function readServings(raw: unknown) {
  const value = raw as Partial<Record<Item, unknown>> | null;
  return { cocoa: count(value?.cocoa), chestnuts: count(value?.chestnuts) };
}

export function addServing(raw: unknown, item: Item) {
  const counts = readServings(raw);
  if (counts[item] === Number.MAX_SAFE_INTEGER) throw new Error("Counter full");
  counts[item]++;
  return counts;
}

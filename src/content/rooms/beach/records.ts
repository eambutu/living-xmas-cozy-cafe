import type { VolleyResult } from "@sdk";

type Entry = { name: string; value: number };
export type Records = { wins: Entry[]; rallies: Entry[] };
export const EMPTY_RECORDS: Records = { wins: [], rallies: [] };

const LIMIT = 8;

function rank(raw: unknown, names: string[], rally?: number) {
  const scores = new Map<string, number>();
  if (Array.isArray(raw)) {
    for (const row of raw.slice(0, LIMIT)) {
      if (typeof row?.name === "string" && row.name.trim() && row.name.length <= 32 &&
          Number.isSafeInteger(row.value) && row.value > 0) scores.set(row.name, row.value);
    }
  }
  for (const name of new Set(names)) {
    const previous = scores.get(name) ?? 0;
    scores.set(name, rally === undefined ? Math.min(Number.MAX_SAFE_INTEGER, previous + 1) : Math.max(previous, rally));
  }
  return Array.from(scores, ([name, value]) => ({ name, value }))
    .sort((a, b) => b.value - a.value || a.name.localeCompare(b.name)).slice(0, LIMIT);
}

export function beachRecords(raw: Records, result?: VolleyResult): Records {
  return {
    wins: rank(raw?.wins, result?.winners ?? []),
    rallies: rank(raw?.rallies, result?.players ?? [], result?.longest),
  };
}

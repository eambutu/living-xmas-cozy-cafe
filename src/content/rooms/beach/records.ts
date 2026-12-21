import type { VolleyResult } from "@sdk";

type Entry = { name: string; value: number };
export type Records = { wins: Entry[]; rallies: Entry[] };
export const EMPTY_RECORDS: Records = { wins: [], rallies: [] };

export const DISPLAY_LIMIT = 8;
const WIN_LIMIT = 48;

function rank(raw: unknown, names: string[], limit: number, rally?: number) {
  const scores = new Map<string, number>();
  if (Array.isArray(raw)) {
    for (const row of raw.slice(0, limit)) {
      if (typeof row?.name === "string" && row.name.trim() && row.name.length <= 32 &&
          Number.isSafeInteger(row.value) && row.value > 0) scores.set(row.name, row.value);
    }
  }
  for (const name of new Set(names)) {
    const previous = scores.get(name) ?? 0;
    scores.delete(name);
    scores.set(name, rally === undefined ? Math.min(Number.MAX_SAFE_INTEGER, previous + 1) : Math.max(previous, rally));
  }
  const entries = Array.from(scores, ([name, value]) => ({ name, value }));
  const leaders = [...entries].sort((a, b) => b.value - a.value || a.name.localeCompare(b.name))
    .slice(0, DISPLAY_LIMIT);
  if (limit === DISPLAY_LIMIT) return leaders;
  // Keep recent challengers behind the displayed leaders so repeat wins can catch up.
  return leaders.concat(entries.filter(entry => !leaders.includes(entry)).slice(DISPLAY_LIMIT - limit));
}

export function beachRecords(raw: Records, result?: VolleyResult): Records {
  return {
    wins: rank(raw?.wins, result?.winners ?? [], WIN_LIMIT),
    rallies: rank(raw?.rallies, result?.players ?? [], DISPLAY_LIMIT, result?.longest),
  };
}

import { publicBlockReason } from "@/sdk/exports/intakeSafety";
import type { IntakeSafetyWindow } from "@/sdk/worldFeed";
import { isIntakeAuditVerdict, readSafetyRows, windowToMs, type SafetyRow } from "../intake/audit";

export function summarizeIntake(rows: SafetyRow[], nowMs: number) {
  function summarize(window: "24h" | "7d"): IntakeSafetyWindow {
    const counts = { allow: 0, review: 0, block: 0 };
    const reasons = new Map<string, number>();
    const since = nowMs - windowToMs(window);
    for (const row of rows) {
      const at = Date.parse(row.created_at);
      if (!(at >= since && at <= nowMs) || !isIntakeAuditVerdict(row.verdict)) continue;
      counts[row.verdict]++;
      if (row.verdict === "block") {
        const code = publicBlockReason(row.reason_code);
        reasons.set(code, (reasons.get(code) ?? 0) + 1);
      }
    }
    const topBlockReasons = [...reasons]
      .sort(([a, x], [b, y]) => y - x || a.localeCompare(b))
      .slice(0, 3)
      .map(([reasonCode, count]) => ({ reasonCode, count }));
    return { ...counts, topBlockReasons };
  }
  return { "24h": summarize("24h"), "7d": summarize("7d") };
}

export async function loadIntakeSafety() {
  const now = Date.now();
  const rows = await readSafetyRows(now);
  return rows ? summarizeIntake(rows, now) : null;
}

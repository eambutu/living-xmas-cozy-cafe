import { createHash, randomUUID } from "node:crypto";
import { after } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseAdmin } from "@/core/supabase-server";
import {
  formatEvalFixtureCase,
  type EvalFixtureCase,
  type IntakeAuditCounts,
  type IntakeAuditEvent,
  type IntakeAuditSource,
  type IntakeAuditWindow,
  type IntakeOverrideVerdict,
} from "./evalFixture";
import { extractClientIp, type IntakeVerdict } from "./guard";

export {
  formatEvalFixtureCase,
  type EvalFixtureCase,
  type IntakeAuditCounts,
  type IntakeAuditEvent,
  type IntakeAuditSource,
  type IntakeAuditWindow,
  type IntakeOverrideVerdict,
};

export const AUDIT_RETENTION_DAYS = 30;
export const AUDIT_RETENTION_MS = AUDIT_RETENTION_DAYS * 24 * 60 * 60 * 1000;
export const MAX_AUDIT_SNIPPET_LENGTH = 500;
export const MAX_MEMORY_AUDIT_EVENTS = 1000;
export const MAX_SUMMARY_ROWS = 5000;
export const MAX_BLOCK_AUDIT_PER_IP_WINDOW = 15;
export const MAX_BLOCK_AUDIT_PER_HOUR = 90;
const PRUNE_INTERVAL_MS = 60 * 60 * 1000;
const BLOCK_AUDIT_WINDOW_MS = 10 * 60 * 1000;
const BLOCK_AUDIT_HOUR_MS = 60 * 60 * 1000;

export const INTAKE_AUDIT_SOURCES = ["intake_api", "github_issue"] as const;
export const INTAKE_AUDIT_VERDICTS = ["block", "review", "allow"] as const;
export const INTAKE_OVERRIDE_VERDICTS = [
  "confirm_block",
  "approve_allow",
  "mark_review",
] as const;
export const INTAKE_AUDIT_WINDOWS = ["24h", "7d", "30d"] as const;

export interface RecordIntakeAuditInput {
  source?: IntakeAuditSource;
  verdict: IntakeVerdict;
  reasonCode: string;
  signals: readonly string[];
  snippet?: string | null;
  headers?: Headers;
  ipHash?: string | null;
  githubUser?: string | null;
  issueNumber?: number | null;
  nowMs?: number;
}

export interface QueryIntakeAuditParams {
  window?: IntakeAuditWindow;
  verdict?: IntakeVerdict;
  reasonCode?: string;
  limit?: number;
  offset?: number;
  nowMs?: number;
  supabase?: SupabaseClient | null;
}

export interface QueryIntakeAuditResult {
  events: IntakeAuditEvent[];
  counts: IntakeAuditCounts;
  countsTruncated: boolean;
  hasMore: boolean;
  reasonCodes: string[];
  window: IntakeAuditWindow;
  storage: "supabase" | "memory";
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BIDI_AND_CONTROL_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u202A-\u202E\u2066-\u2069]/gu;
const PEM_PRIVATE_KEY_RE =
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/gi;
const GITHUB_TOKEN_RE = /\b(?:gh[pousr]_[A-Za-z0-9_]{12,}|github_pat_[A-Za-z0-9_]{16,})\b/g;
const AWS_KEY_RE = /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g;
const SECRET_TOKEN_RE = /\b(?:Bearer\s+[A-Za-z0-9._~+/=-]{16,}|sk-[A-Za-z0-9_-]{16,})\b/g;
const CREDENTIAL_ASSIGN_RE =
  /\b(?:password|passwd|pwd|secret|api[_-]?key|access[_-]?token|private[_-]?key)\s*[:=]\s*["']?[^\s"',;]{4,}["']?/gi;
const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;

// Local development / CI fallback when Supabase env vars are not configured.
const memoryEvents: IntakeAuditEvent[] = [];
// Keep transport/validation block throttling isolated from policy blocks so floods
// of invalid or rate-limited requests cannot hide genuine policy blocks.
const transportBlockAuditWrites: { ip: string; time: number }[] = [];
const policyBlockAuditWrites: { ip: string; time: number }[] = [];
let lastSupabasePruneAt = 0;

const TRANSPORT_BLOCK_REASONS = new Set([
  "rate-limited",
  "invalid-json",
  "invalid-type",
  "invalid-category",
  "invalid-screenshot",
  "invalid-room",
  "invalid-handle",
  "invalid-anonymous",
  "invalid-author",
  "oversized",
]);

export function isValidUuid(value: string): boolean {
  return UUID_RE.test(value);
}

export function isIntakeAuditWindow(value: string | null | undefined): value is IntakeAuditWindow {
  return value === "24h" || value === "7d" || value === "30d";
}

export function isIntakeAuditVerdict(value: string | null | undefined): value is IntakeVerdict {
  return value === "block" || value === "review" || value === "allow";
}

export function isIntakeOverrideVerdict(
  value: unknown,
): value is IntakeOverrideVerdict {
  return value === "confirm_block" || value === "approve_allow" || value === "mark_review";
}

export function windowToMs(window: IntakeAuditWindow): number {
  if (window === "24h") return 24 * 60 * 60 * 1000;
  if (window === "7d") return 7 * 24 * 60 * 60 * 1000;
  return 30 * 24 * 60 * 60 * 1000;
}

export function redactAndBoundSnippet(
  raw: unknown,
  maxChars = MAX_AUDIT_SNIPPET_LENGTH,
): string {
  if (typeof raw !== "string") return "";
  // Use plainText-safe parenthesized placeholders so redacted benign prompts
  // remain valid if exported as eval fixtures.
  const cleaned = raw
    .replace(PEM_PRIVATE_KEY_RE, "(redacted-pem)")
    .replace(BIDI_AND_CONTROL_RE, " ")
    .replace(GITHUB_TOKEN_RE, "(redacted-token)")
    .replace(AWS_KEY_RE, "(redacted-key)")
    .replace(SECRET_TOKEN_RE, "(redacted-secret)")
    .replace(CREDENTIAL_ASSIGN_RE, "(redacted-value)")
    .replace(EMAIL_RE, "(redacted-email)")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "";
  const chars = Array.from(cleaned);
  if (chars.length <= maxChars) return cleaned;
  return chars.slice(0, Math.max(1, maxChars - 1)).join("").trimEnd() + "…";
}

function allowBlockAuditWrite(
  reasonCode: string,
  headers: Headers | undefined,
  nowMs: number,
): boolean {
  const bucket = TRANSPORT_BLOCK_REASONS.has(reasonCode)
    ? transportBlockAuditWrites
    : policyBlockAuditWrites;
  while (bucket.length && bucket[0].time <= nowMs - BLOCK_AUDIT_HOUR_MS) {
    bucket.shift();
  }
  if (bucket.length >= MAX_BLOCK_AUDIT_PER_HOUR) return false;
  const ip = headers ? extractClientIp(headers) : "unknown";
  let recentForIp = 0;
  for (let i = bucket.length - 1; i >= 0; i -= 1) {
    if (bucket[i].time <= nowMs - BLOCK_AUDIT_WINDOW_MS) break;
    if (bucket[i].ip === ip) recentForIp += 1;
  }
  if (recentForIp >= MAX_BLOCK_AUDIT_PER_IP_WINDOW) return false;
  bucket.push({ ip, time: nowMs });
  return true;
}

export function hashClientIp(
  headers: Headers,
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  const ip = extractClientIp(headers);
  if (!ip || ip === "unknown") return null;
  const salt =
    env.INTAKE_AUDIT_IP_SALT?.trim() ||
    env.SESSION_SECRET?.trim() ||
    "cozy-cafe-intake-audit-v1";
  return createHash("sha256").update(`${salt}:${ip}`).digest("hex");
}

function sanitizeReasonCode(reason: string): string {
  const trimmed = reason.trim().slice(0, 64);
  return trimmed || "unknown";
}

function sanitizeSignals(signals: readonly string[]): string[] {
  const unique = new Set<string>();
  for (const signal of signals) {
    const trimmed = typeof signal === "string" ? signal.trim().slice(0, 64) : "";
    if (trimmed) unique.add(trimmed);
    if (unique.size >= 16) break;
  }
  return Array.from(unique);
}

function sanitizeGithubUser(user: string | null | undefined): string | null {
  if (typeof user !== "string") return null;
  const trimmed = user.trim().slice(0, 64);
  return trimmed || null;
}

function sanitizeIssueNumber(issueNumber: number | null | undefined): number | null {
  if (typeof issueNumber !== "number" || !Number.isSafeInteger(issueNumber) || issueNumber <= 0) {
    return null;
  }
  return issueNumber;
}

export function pruneMemoryAuditEvents(nowMs = Date.now()): number {
  const cutoff = nowMs - AUDIT_RETENTION_MS;
  let removed = 0;
  for (let i = memoryEvents.length - 1; i >= 0; i -= 1) {
    const ts = Date.parse(memoryEvents[i].created_at);
    if (!Number.isFinite(ts) || ts < cutoff) {
      memoryEvents.splice(i, 1);
      removed += 1;
    }
  }
  if (memoryEvents.length > MAX_MEMORY_AUDIT_EVENTS) {
    removed += memoryEvents.length - MAX_MEMORY_AUDIT_EVENTS;
    memoryEvents.length = MAX_MEMORY_AUDIT_EVENTS;
  }
  return removed;
}

function buildAuditEvent(input: RecordIntakeAuditInput): IntakeAuditEvent {
  const nowMs = input.nowMs ?? Date.now();
  const ipHash =
    input.ipHash !== undefined
      ? input.ipHash
      : input.headers
        ? hashClientIp(input.headers)
        : null;
  return {
    id: randomUUID(),
    created_at: new Date(nowMs).toISOString(),
    source: input.source ?? "intake_api",
    verdict: input.verdict,
    reason_code: sanitizeReasonCode(input.reasonCode),
    signals: sanitizeSignals(input.signals),
    snippet: redactAndBoundSnippet(input.snippet ?? ""),
    ip_hash: ipHash,
    github_user: sanitizeGithubUser(input.githubUser),
    issue_number: sanitizeIssueNumber(input.issueNumber),
    override_verdict: null,
    override_at: null,
  };
}

function computeCounts(rows: readonly Pick<IntakeAuditEvent, "verdict" | "override_verdict">[]): IntakeAuditCounts {
  const counts: IntakeAuditCounts = {
    total: rows.length,
    block: 0,
    review: 0,
    allow: 0,
    overridden: 0,
    byOverride: {
      confirm_block: 0,
      approve_allow: 0,
      mark_review: 0,
    },
  };
  for (const row of rows) {
    if (row.verdict === "block") counts.block += 1;
    else if (row.verdict === "review") counts.review += 1;
    else if (row.verdict === "allow") counts.allow += 1;

    if (row.override_verdict && isIntakeOverrideVerdict(row.override_verdict)) {
      counts.overridden += 1;
      counts.byOverride[row.override_verdict] += 1;
    }
  }
  return counts;
}

async function maybePruneSupabaseAuditEvents(
  supabase: SupabaseClient,
  nowMs = Date.now(),
): Promise<void> {
  if (nowMs - lastSupabasePruneAt < PRUNE_INTERVAL_MS) return;
  lastSupabasePruneAt = nowMs;
  const cutoffIso = new Date(nowMs - AUDIT_RETENTION_MS).toISOString();
  try {
    await supabase.from("intake_audit_events").delete().lt("created_at", cutoffIso);
  } catch {
    // Best-effort retention cleanup; never block intake.
  }
}

export async function recordIntakeAuditEvent(
  input: RecordIntakeAuditInput,
  options?: { supabase?: SupabaseClient | null },
): Promise<IntakeAuditEvent> {
  const event = buildAuditEvent(input);
  const nowMs = input.nowMs ?? Date.now();
  const supabase = options?.supabase !== undefined ? options.supabase : getSupabaseAdmin();

  if (!supabase) {
    pruneMemoryAuditEvents(nowMs);
    memoryEvents.unshift(event);
    if (memoryEvents.length > MAX_MEMORY_AUDIT_EVENTS) {
      memoryEvents.length = MAX_MEMORY_AUDIT_EVENTS;
    }
    return event;
  }

  try {
    await supabase.from("intake_audit_events").insert({
      id: event.id,
      created_at: event.created_at,
      source: event.source,
      verdict: event.verdict,
      reason_code: event.reason_code,
      signals: event.signals,
      snippet: event.snippet,
      ip_hash: event.ip_hash,
      github_user: event.github_user,
      issue_number: event.issue_number,
      override_verdict: event.override_verdict,
      override_at: event.override_at,
    });
    void maybePruneSupabaseAuditEvents(supabase, nowMs);
  } catch {
    // Fail-open: telemetry failures must never break visitor intake.
  }
  return event;
}

/**
 * Records an intake audit event without blocking or failing the intake response.
 * In local dev/CI (in-memory fallback), the write completes synchronously so
 * immediate reads observe the event; with Supabase, it runs asynchronously.
 */
export function scheduleIntakeAuditEvent(input: RecordIntakeAuditInput): boolean {
  const nowMs = input.nowMs ?? Date.now();
  // Throttle unauthenticated block/rate-limit audit writes so floods cannot exhaust storage.
  if (
    input.verdict === "block" &&
    !allowBlockAuditWrite(input.reasonCode, input.headers, nowMs)
  ) {
    return false;
  }

  const supabase = getSupabaseAdmin();
  if (!supabase) {
    const event = buildAuditEvent({ ...input, nowMs });
    pruneMemoryAuditEvents(nowMs);
    memoryEvents.unshift(event);
    if (memoryEvents.length > MAX_MEMORY_AUDIT_EVENTS) {
      memoryEvents.length = MAX_MEMORY_AUDIT_EVENTS;
    }
    return true;
  }

  const writePromise = recordIntakeAuditEvent({ ...input, nowMs }, { supabase }).catch(() => {
    // Fail-open.
  });
  try {
    after(() => writePromise);
  } catch {
    // Outside a Next.js request scope (e.g. unit tests); fall back to detached promise.
    void writePromise;
  }
  return true;
}

function normalizeRow(row: Record<string, unknown>): IntakeAuditEvent {
  return {
    id: String(row.id ?? ""),
    created_at: String(row.created_at ?? ""),
    source: row.source === "github_issue" ? "github_issue" : "intake_api",
    verdict: isIntakeAuditVerdict(String(row.verdict ?? "")) ? (row.verdict as IntakeVerdict) : "block",
    reason_code: String(row.reason_code ?? "unknown"),
    signals: Array.isArray(row.signals) ? row.signals.map(String) : [],
    snippet: String(row.snippet ?? ""),
    ip_hash: typeof row.ip_hash === "string" ? row.ip_hash : null,
    github_user: typeof row.github_user === "string" ? row.github_user : null,
    issue_number: typeof row.issue_number === "number" ? row.issue_number : null,
    override_verdict: isIntakeOverrideVerdict(row.override_verdict) ? row.override_verdict : null,
    override_at: typeof row.override_at === "string" ? row.override_at : null,
  };
}

export type SafetyRow = Pick<IntakeAuditEvent, "created_at" | "verdict" | "reason_code">;

// Never load private columns for the public feed. PostgREST can cap a page
// below our row budget, so check the exact total before publishing counts.
export async function readSafetyRows(nowMs: number, supabase = getSupabaseAdmin()): Promise<SafetyRow[] | null> {
  const since = nowMs - windowToMs("7d");
  if (!supabase) {
    // Process-local events are useful in development, not a deployment-wide total.
    if (process.env.NODE_ENV === "production" || !memoryEvents.length || memoryEvents.length >= MAX_MEMORY_AUDIT_EVENTS) return null;
    return memoryEvents.map(({ created_at, verdict, reason_code }) => ({ created_at, verdict, reason_code }));
  }
  const signal = AbortSignal.timeout(2500);
  const rows: SafetyRow[] = [];
  const pageSize = 1000;
  let expected: number | undefined;
  for (let page = 0; page < MAX_SUMMARY_ROWS / pageSize; page++) {
    const { data, error, count } = await supabase.from("intake_audit_events")
      .select("created_at,verdict,reason_code", { count: "exact" })
      .gte("created_at", new Date(since).toISOString())
      .lte("created_at", new Date(nowMs).toISOString())
      .order("created_at", { ascending: false }).order("id")
      .range(rows.length, rows.length + pageSize - 1)
      .abortSignal(signal);
    if (error || !data || count === null || count > MAX_SUMMARY_ROWS) return null;
    expected ??= count;
    if (count !== expected) return null;
    rows.push(...data);
    if (rows.length === count) return rows;
    if (!data.length) return null;
  }
  return null;
}

export async function queryIntakeAuditEvents(
  params: QueryIntakeAuditParams = {},
): Promise<QueryIntakeAuditResult> {
  const window: IntakeAuditWindow = params.window ?? "7d";
  const limit = Math.max(1, Math.min(250, Math.floor(params.limit ?? 100)));
  const offset = Math.max(0, Math.floor(params.offset ?? 0));
  const nowMs = params.nowMs ?? Date.now();
  const sinceMs = nowMs - windowToMs(window);
  const sinceIso = new Date(sinceMs).toISOString();
  const supabase = params.supabase !== undefined ? params.supabase : getSupabaseAdmin();

  if (!supabase) {
    pruneMemoryAuditEvents(nowMs);
    const inWindow = memoryEvents.filter(event => Date.parse(event.created_at) >= sinceMs);
    const counts = computeCounts(inWindow);
    const reasonCodes = Array.from(new Set(inWindow.map(event => event.reason_code))).sort();
    const filtered = inWindow.filter(event => {
      if (params.verdict && event.verdict !== params.verdict) return false;
      if (params.reasonCode && event.reason_code !== params.reasonCode) return false;
      return true;
    });
    const page = filtered.slice(offset, offset + limit);
    return {
      events: page,
      counts,
      countsTruncated: false,
      hasMore: offset + limit < filtered.length,
      reasonCodes,
      window,
      storage: "memory",
    };
  }

  // Also prune expired rows on dashboard reads so quiet periods do not leave >30d data behind.
  void maybePruneSupabaseAuditEvents(supabase, nowMs);

  const [summaryRes, listRes] = await Promise.all([
    supabase
      .from("intake_audit_events")
      .select("verdict, reason_code, override_verdict")
      .gte("created_at", sinceIso)
      .order("created_at", { ascending: false })
      .limit(MAX_SUMMARY_ROWS + 1),
    (() => {
      let query = supabase
        .from("intake_audit_events")
        .select("*")
        .gte("created_at", sinceIso)
        .order("created_at", { ascending: false })
        .range(offset, offset + limit);
      if (params.verdict) query = query.eq("verdict", params.verdict);
      if (params.reasonCode) query = query.eq("reason_code", params.reasonCode);
      return query;
    })(),
  ]);

  if (summaryRes.error) {
    throw new Error(`Failed to summarize intake audit events: ${summaryRes.error.message}`);
  }
  if (listRes.error) {
    throw new Error(`Failed to query intake audit events: ${listRes.error.message}`);
  }

  const rawSummaryRows = (summaryRes.data ?? []) as {
    verdict: IntakeVerdict;
    reason_code: string;
    override_verdict: IntakeOverrideVerdict | null;
  }[];
  const countsTruncated = rawSummaryRows.length > MAX_SUMMARY_ROWS;
  const summaryRows = countsTruncated ? rawSummaryRows.slice(0, MAX_SUMMARY_ROWS) : rawSummaryRows;
  const counts = computeCounts(summaryRows);
  const reasonCodes = Array.from(
    new Set(summaryRows.map(row => row.reason_code).filter(Boolean)),
  ).sort();
  const rawListRows = (listRes.data ?? []) as Record<string, unknown>[];
  const hasMore = rawListRows.length > limit;
  const events = (hasMore ? rawListRows.slice(0, limit) : rawListRows).map(normalizeRow);

  return {
    events,
    counts,
    countsTruncated,
    hasMore,
    reasonCodes,
    window,
    storage: "supabase",
  };
}

export async function recordIntakeAuditOverride(
  id: string,
  overrideVerdict: IntakeOverrideVerdict,
  options?: { nowMs?: number; supabase?: SupabaseClient | null },
): Promise<IntakeAuditEvent | null> {
  if (!isValidUuid(id) || !isIntakeOverrideVerdict(overrideVerdict)) return null;
  const nowIso = new Date(options?.nowMs ?? Date.now()).toISOString();
  const supabase = options?.supabase !== undefined ? options.supabase : getSupabaseAdmin();

  if (!supabase) {
    pruneMemoryAuditEvents(options?.nowMs ?? Date.now());
    const found = memoryEvents.find(event => event.id === id);
    if (!found) return null;
    found.override_verdict = overrideVerdict;
    found.override_at = nowIso;
    return { ...found };
  }

  const { data, error } = await supabase
    .from("intake_audit_events")
    .update({
      override_verdict: overrideVerdict,
      override_at: nowIso,
    })
    .eq("id", id)
    .select("*")
    .maybeSingle();

  if (error) {
    throw new Error(`Failed to record intake override: ${error.message}`);
  }
  if (!data) return null;
  return normalizeRow(data as Record<string, unknown>);
}

export function clearMemoryAuditEvents(): void {
  memoryEvents.length = 0;
  transportBlockAuditWrites.length = 0;
  policyBlockAuditWrites.length = 0;
}

export function seedMemoryAuditEvent(
  partial: Partial<IntakeAuditEvent> & Pick<IntakeAuditEvent, "verdict" | "reason_code" | "snippet">,
): IntakeAuditEvent {
  const event: IntakeAuditEvent = {
    id: partial.id ?? randomUUID(),
    created_at: partial.created_at ?? new Date().toISOString(),
    source: partial.source ?? "intake_api",
    verdict: partial.verdict,
    reason_code: sanitizeReasonCode(partial.reason_code),
    signals: sanitizeSignals(partial.signals ?? []),
    snippet: redactAndBoundSnippet(partial.snippet),
    ip_hash: partial.ip_hash ?? null,
    github_user: sanitizeGithubUser(partial.github_user),
    issue_number: sanitizeIssueNumber(partial.issue_number),
    override_verdict: partial.override_verdict ?? null,
    override_at: partial.override_at ?? null,
  };
  memoryEvents.unshift(event);
  return event;
}

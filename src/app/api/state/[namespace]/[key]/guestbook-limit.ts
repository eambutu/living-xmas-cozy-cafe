import { createHmac } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { extractClientIp } from "@/app/api/github/intake/guard";
import { MAX_ENTRIES_PER_VISITOR, SIGN_COOLDOWN_MS } from "@/sdk/guestbook";

export const GUESTBOOK_WINDOW_MS = 10 * 60_000;
const MAX_VISITORS = 4096;
const MAX_CAS_ATTEMPTS = 4;
const PRUNE_INTERVAL_MS = 5 * 60_000;
const PRUNE_BUFFER_MS = 60_000;
const PRUNE_BATCH_SIZE = 100;
const MISSING_TABLE_CODES = new Set(["42P01", "PGRST205"]);

type Signature = { at: number };
export type GuestbookClaim = { release(): Promise<void> | void };

let lastSupabasePruneAt = 0;

function retryAfterSeconds(timestamps: number[], now: number): number {
  const last = timestamps.at(-1);
  const retryAt = Math.max(
    last !== undefined ? last + SIGN_COOLDOWN_MS : 0,
    timestamps.length >= MAX_ENTRIES_PER_VISITOR ? timestamps[0] + GUESTBOOK_WINDOW_MS : 0,
  );
  return retryAt > now ? Math.ceil((retryAt - now) / 1000) : 0;
}

function activeTimestamps(raw: unknown, now: number): number[] {
  if (!Array.isArray(raw)) return [];
  const cutoff = now - GUESTBOOK_WINDOW_MS;
  return raw
    .map(value => (typeof value === "string" ? Date.parse(value) : NaN))
    .filter(time => Number.isFinite(time) && time > cutoff)
    .sort((a, b) => a - b);
}

function nextVersionIso(now: number, previousUpdatedAt?: string | null): string {
  const previous = previousUpdatedAt ? Date.parse(previousUpdatedAt) : NaN;
  return new Date(Number.isFinite(previous) ? Math.max(now, previous + 1) : now).toISOString();
}

/**
 * Per-IP guestbook signing budget. Page author IDs are chosen by the client, so
 * the cooldown and page limit are also enforced against the caller's address.
 */
export class GuestbookSigners {
  private visitors = new Map<string, Signature[]>();

  /** Reserve a signature, or return the seconds until the visitor may sign. */
  claim(visitor: string, now = Date.now()): { release(): void } | number {
    const signatures = (this.visitors.get(visitor) ?? []).filter(s => s.at > now - GUESTBOOK_WINDOW_MS);
    const wait = retryAfterSeconds(signatures.map(s => s.at), now);
    if (wait > 0) return wait;
    if (!this.visitors.has(visitor) && this.visitors.size >= MAX_VISITORS) {
      this.prune(now);
      if (this.visitors.size >= MAX_VISITORS) return Math.ceil(SIGN_COOLDOWN_MS / 1000);
    }
    const signature = { at: now };
    signatures.push(signature);
    this.visitors.set(visitor, signatures);
    return {
      release: () => {
        const kept = (this.visitors.get(visitor) ?? []).filter(s => s !== signature);
        if (kept.length) this.visitors.set(visitor, kept);
        else this.visitors.delete(visitor);
      },
    };
  }

  private prune(now: number) {
    for (const [visitor, signatures] of this.visitors) {
      if (!signatures.some(s => s.at > now - GUESTBOOK_WINDOW_MS)) this.visitors.delete(visitor);
    }
  }
}

async function maybePruneSupabaseSigners(supabase: SupabaseClient, now: number): Promise<void> {
  if (now - lastSupabasePruneAt < PRUNE_INTERVAL_MS) return;
  const cutoffIso = new Date(now - GUESTBOOK_WINDOW_MS - PRUNE_BUFFER_MS).toISOString();
  try {
    const { data, error } = await supabase
      .from("guestbook_signers")
      .select("ip_hash")
      .lt("updated_at", cutoffIso)
      .limit(PRUNE_BATCH_SIZE);
    if (error) {
      lastSupabasePruneAt = now;
      return;
    }
    if (!data?.length) {
      lastSupabasePruneAt = now;
      return;
    }
    const stale = data.map(row => row.ip_hash).filter((hash): hash is string => typeof hash === "string");
    if (!stale.length) {
      lastSupabasePruneAt = now;
      return;
    }
    await supabase
      .from("guestbook_signers")
      .delete()
      .in("ip_hash", stale)
      .lt("updated_at", cutoffIso);
    if (stale.length < PRUNE_BATCH_SIZE) lastSupabasePruneAt = now;
  } catch {
    lastSupabasePruneAt = now;
  }
}

async function releaseSupabaseSignature(
  supabase: SupabaseClient,
  visitor: string,
  stampMs: number,
  nowFn: () => number,
): Promise<void> {
  for (let attempt = 0; attempt < MAX_CAS_ATTEMPTS; attempt++) {
    const { data, error } = await supabase
      .from("guestbook_signers")
      .select("signed_at, updated_at")
      .eq("ip_hash", visitor)
      .maybeSingle();
    if (error || !data) return;
    const now = nowFn();
    const active = activeTimestamps(data.signed_at, now);
    const index = active.lastIndexOf(stampMs);
    if (index === -1) return;
    active.splice(index, 1);
    const nextUpdatedAt = nextVersionIso(now, data.updated_at);
    const mutation = active.length
      ? supabase
          .from("guestbook_signers")
          .update({
            signed_at: active.map(ms => new Date(ms).toISOString()),
            updated_at: nextUpdatedAt,
          })
          .eq("ip_hash", visitor)
          .eq("updated_at", data.updated_at)
      : supabase
          .from("guestbook_signers")
          .delete()
          .eq("ip_hash", visitor)
          .eq("updated_at", data.updated_at);
    const { data: updated, error: writeError } = await mutation.select("ip_hash").maybeSingle();
    if (writeError) return;
    if (updated) return;
  }
}

/**
 * Reserve a guestbook signature in shared Supabase storage (when configured) so
 * the per-address cooldown and 10-minute budget apply across API instances.
 * Falls back to the in-memory limiter if the table has not been created yet,
 * and returns null on unexpected storage errors so callers fail closed.
 */
export async function claimGuestbookSignature(
  supabase: SupabaseClient | null,
  visitor: string,
  fallback: GuestbookSigners,
  nowFn: () => number = Date.now,
): Promise<GuestbookClaim | number | null> {
  if (!supabase) return fallback.claim(visitor, nowFn());

  for (let attempt = 0; attempt < MAX_CAS_ATTEMPTS; attempt++) {
    const now = nowFn();
    const { data, error } = await supabase
      .from("guestbook_signers")
      .select("signed_at, updated_at")
      .eq("ip_hash", visitor)
      .maybeSingle();
    if (error) {
      if (MISSING_TABLE_CODES.has(error.code ?? "")) return fallback.claim(visitor, now);
      return null;
    }

    const active = activeTimestamps(data?.signed_at, now);
    const wait = retryAfterSeconds(active, now);
    if (wait > 0) return wait;

    const stampMs = now;
    const nextSignedAt = [...active, stampMs].map(ms => new Date(ms).toISOString());
    const nextUpdatedAt = nextVersionIso(now, data?.updated_at);
    const table = supabase.from("guestbook_signers");
    const mutation = data
      ? table
          .update({ signed_at: nextSignedAt, updated_at: nextUpdatedAt })
          .eq("ip_hash", visitor)
          .eq("updated_at", data.updated_at)
      : table.insert({ ip_hash: visitor, signed_at: nextSignedAt, updated_at: nextUpdatedAt });
    const { data: written, error: writeError } = await mutation.select("updated_at").maybeSingle();
    if (writeError?.code === "23505") continue;
    if (writeError) {
      if (MISSING_TABLE_CODES.has(writeError.code ?? "")) return fallback.claim(visitor, now);
      return null;
    }
    if (!written) continue;

    await maybePruneSupabaseSigners(supabase, now);
    return {
      release: () => releaseSupabaseSignature(supabase, visitor, stampMs, nowFn),
    };
  }

  return Math.ceil(SIGN_COOLDOWN_MS / 1000);
}

/** The platform-provided client address, salted and hashed so raw IPs are never kept. */
export function guestbookVisitor(headers: Headers, env: NodeJS.ProcessEnv = process.env) {
  const salt =
    env.GUESTBOOK_IP_SALT?.trim() ||
    env.INTAKE_AUDIT_IP_SALT?.trim() ||
    env.SESSION_SECRET?.trim() ||
    "cozy-cafe-guestbook-v1";
  return createHmac("sha256", salt)
    .update(`guestbook:${extractClientIp(headers)}`)
    .digest("hex");
}

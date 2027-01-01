import { NextResponse } from "next/server";
import { requireMaintainerSession } from "@/app/api/admin/intake/auth";
import {
  MAX_KEYS_PER_NAMESPACE, countMemoryKeys, deleteMemoryState, getMemoryState, getSupabaseAdmin,
  isReservedStateKey, reservedStateKeys, setMemoryState,
} from "@/core/supabase-server";
import { INTERACTABLE_SLUGS, ROOM_SLUGS } from "@/generated-slugs";
import { acceptGuestbookAppend, validGuestbook } from "@/sdk/guestbook";
import {
  claimGuestbookSignature, type GuestbookClaim, GuestbookSigners, guestbookVisitor,
} from "./guestbook-limit";

type Context = { params: Promise<{ namespace: string; key: string }> };
const MAX_PAYLOAD_BYTES = 16 * 1024;
const writeCounts = new Map<string, number>();
let resetAt = 0;
const MODULE_NAMESPACES = new Set([...ROOM_SLUGS, ...INTERACTABLE_SLUGS]);
const guestbookSigners = new GuestbookSigners();

// A bounded per-instance guard against runaway clients in both storage modes.
function allowWrite(namespace: string, caller: string | null) {
  if (Date.now() >= resetAt) {
    writeCounts.clear();
    resetAt = Date.now() + 10_000;
  }
  function count(key: string, limit: number) {
    const previous = writeCounts.get(key) ?? 0;
    if (previous >= limit || (!previous && writeCounts.size >= 4096)) return false;
    writeCounts.set(key, previous + 1);
    return true;
  }
  return (!caller || count("caller:" + caller, 60)) && count(namespace, 60);
}

function validParams(namespace: string, key: string) {
  return /^[a-z0-9-]{2,48}$/.test(namespace) && /^[a-zA-Z0-9._-]{1,64}$/.test(key) &&
    key !== "." && key !== "..";
}

function failure(status: number, error: string) {
  return NextResponse.json({ error }, { status });
}

function snapshot(value: unknown, version: string | null, storage: "memory" | "supabase") {
  return NextResponse.json({ value, version, updatedAt: version, storage });
}

export async function GET(_req: Request, context: Context) {
  const { namespace, key } = await context.params;
  if (!validParams(namespace, key)) return failure(400, "Invalid namespace or key");

  try {
    const supabase = getSupabaseAdmin();
    if (!supabase) {
      const entry = getMemoryState(namespace, key);
      return snapshot(entry?.value ?? null, entry?.updatedAt ?? null, "memory");
    }
    const { data, error } = await supabase.from("world_state")
      .select("value, updated_at").eq("namespace", namespace).eq("key", key).maybeSingle();
    if (error) return failure(500, "Failed to read world state");
    return snapshot(data?.value ?? null, data?.updated_at ?? null, "supabase");
  } catch {
    return failure(500, "Failed to read world state");
  }
}

async function readBody(req: Request) {
  const reader = req.body?.getReader();
  if (!reader) return null;
  const bytes = new Uint8Array(MAX_PAYLOAD_BYTES);
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (size + value.length > bytes.length) {
        await reader.cancel();
        return undefined;
      }
      bytes.set(value, size);
      size += value.length;
    }
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, size));
    const body = JSON.parse(text);
    if (!body || typeof body !== "object" || Array.isArray(body)) return null;
    return body as Record<string, unknown>;
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

function validVersion(version: unknown): version is string | null {
  // Preserve the exact Postgres timestamp (including the original microseconds).
  return version === null || (typeof version === "string" &&
    /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:\d\d)$/.test(version) &&
    Number.isFinite(Date.parse(version)));
}

const COUNTERS: Record<string, string> = { "cafe-cat": "totalPets", "bar-counter": "totalServed" };

function counterField(namespace: string, key: string) {
  return key === "stats" && Object.hasOwn(COUNTERS, namespace) ? COUNTERS[namespace] : undefined;
}

function isGuestbook(namespace: string, key: string) {
  return namespace === "guestbook" && key === "entries";
}

function validValue(namespace: string, key: string, value: unknown) {
  if (value == null) return false;
  if (isGuestbook(namespace, key)) return validGuestbook(value);
  const field = counterField(namespace, key);
  if (field) {
    const count = (value as Record<string, unknown>)[field];
    return typeof count === "number" && Number.isSafeInteger(count) && count > 0;
  }
  return true;
}

/**
 * Shared books and counters only move forward: the guestbook gains one page and
 * each counter one step relative to the stored row for the sent version.
 */
function nextValue(namespace: string, key: string, value: unknown, stored: unknown) {
  if (isGuestbook(namespace, key)) return acceptGuestbookAppend(stored, value) ?? undefined;
  const field = counterField(namespace, key);
  if (!field) return value;
  const previous = (stored as Record<string, unknown> | null)?.[field];
  const count = Number.isSafeInteger(previous) && (previous as number) >= 0 ? previous as number : 0;
  return (value as Record<string, unknown>)[field] === count + 1 ? { [field]: count + 1 } : undefined;
}

// A replayed guestbook save keeps its version so other guests' pending signatures stay valid.
function unchanged(value: unknown, stored: unknown) {
  return stored != null && JSON.stringify(value) === JSON.stringify(stored);
}

export async function PUT(req: Request, context: Context) {
  const { namespace, key } = await context.params;
  if (!validParams(namespace, key)) return failure(400, "Invalid namespace or key");
  if (!MODULE_NAMESPACES.has(namespace)) return failure(404, "Unknown module namespace");
  if (req.headers.get("sec-fetch-site") === "cross-site") return failure(403, "Cross-site write");
  if (req.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return failure(415, "Expected application/json");
  }
  if (!allowWrite(namespace, req.headers.get("x-real-ip"))) return failure(429, "Rate limited");
  const body = await readBody(req);
  if (body === undefined) return failure(413, "Payload exceeds 16KB limit");
  if (!body || !Object.hasOwn(body, "value")) return failure(400, "Invalid state body");
  if (!Object.hasOwn(body, "version")) return failure(428, "Provide the version from GET");
  const { version } = body;
  if (!validVersion(version) || !validValue(namespace, key, body.value)) return failure(400, "Invalid state or version");
  const guestbook = isGuestbook(namespace, key);
  const guarded = guestbook || !!counterField(namespace, key);
  const reserved = isReservedStateKey(namespace, key);
  // Page author IDs come from the client, so the signing budget follows the caller's address.
  // Only a write that adds a page spends it; stale and replayed saves keep their 409/200.
  let signature: GuestbookClaim | undefined;
  let signed = false;
  const applyClaim = (claim: GuestbookClaim | number | null) => {
    if (claim === null) return failure(500, "Failed to persist world state");
    if (typeof claim !== "number") {
      signature = claim;
      return;
    }
    const response = failure(429, "Please wait before signing the guestbook again.");
    response.headers.set("retry-after", String(claim));
    return response;
  };

  // The token must change even on the same millisecond or on a slower server clock.
  const updatedAt = new Date(Math.max(Date.now(), version ? Date.parse(version) + 1 : 0)).toISOString();
  const conflict = () => failure(409, "State changed. Refresh and retry.");
  const quotaFull = () => failure(507, "Namespace storage quota reached");
  try {
    const supabase = getSupabaseAdmin();
    if (!supabase) {
      // Keep the in-memory check-and-set synchronous so concurrent saves cannot interleave.
      const current = getMemoryState(namespace, key);
      if ((current?.updatedAt ?? null) !== version) return conflict();
      if (!current && !reserved && countMemoryKeys(namespace) >= MAX_KEYS_PER_NAMESPACE) return quotaFull();
      const value = nextValue(namespace, key, body.value, current?.value ?? null);
      if (value === undefined) return failure(400, "Invalid state change");
      if (guarded && unchanged(value, current?.value)) return snapshot(current!.value, version, "memory");
      if (guestbook) {
        const limited = applyClaim(guestbookSigners.claim(guestbookVisitor(req.headers)));
        if (limited) return limited;
      }
      if (!setMemoryState(namespace, key, value, updatedAt)) return failure(507, "Local state store full");
      signed = true;
      return snapshot(value, updatedAt, "memory");
    }

    let stored: unknown = null;
    if (guarded) {
      if (version !== null) {
        const { data, error } = await supabase.from("world_state").select("value")
          .eq("namespace", namespace).eq("key", key).eq("updated_at", version).maybeSingle();
        if (error) return failure(500, "Failed to read world state");
        if (!data) return conflict();
        stored = data.value;
      } else {
        const { data, error } = await supabase.from("world_state").select("updated_at")
          .eq("namespace", namespace).eq("key", key).maybeSingle();
        if (error) return failure(500, "Failed to read world state");
        if (data) return conflict();
      }
    }
    // The update below still matches this version, so the checked row is the one replaced.
    const value = nextValue(namespace, key, body.value, stored);
    if (value === undefined) return failure(400, "Invalid state change");
    if (guarded && unchanged(value, stored)) return snapshot(stored, version, "supabase");
    if (guestbook) {
      const limited = applyClaim(
        await claimGuestbookSignature(supabase, guestbookVisitor(req.headers), guestbookSigners),
      );
      if (limited) return limited;
    }
    // The primary key arbitrates first creation. Existing rows are compared and
    // updated in one statement, so concurrent requests cannot both succeed.
    const table = supabase.from("world_state");
    if (version === null && !reserved) {
      // Fast rejection. The world_state_quota trigger enforces it atomically. Excluding
      // this key lets a create that lost a race still return 409 so clients can replay.
      // Reserved keys never count toward the budget.
      const excluded = [key, ...reservedStateKeys(namespace)].map(k => `"${k}"`).join(",");
      const { count, error } = await supabase.from("world_state").select("key", { count: "exact", head: true })
        .eq("namespace", namespace).not("key", "in", `(${excluded})`);
      if (error) return failure(500, "Failed to persist world state");
      if ((count ?? 0) >= MAX_KEYS_PER_NAMESPACE) return quotaFull();
    }
    const fields = { value, updated_at: updatedAt };
    const mutation = version === null
      ? table.insert({ namespace, key, ...fields })
      : table.update(fields).eq("namespace", namespace).eq("key", key).eq("updated_at", version);
    const { data, error } = await mutation.select("updated_at").maybeSingle();
    if (error?.code === "23505") return conflict();
    if (error?.code === "54000") return quotaFull();
    if (error) return failure(500, "Failed to persist world state");
    if (!data) return conflict();
    signed = true;
    return snapshot(value, data.updated_at, "supabase");
  } catch {
    return failure(500, "Failed to persist world state");
  } finally {
    // Rejected, conflicting or replayed saves do not spend the visitor's budget.
    if (signature && !signed) {
      try {
        await signature.release();
      } catch {
        // Best-effort release so cleanup errors never mask the HTTP response.
      }
    }
  }
}

/** Lets the repository owner reclaim namespace space held by junk or abandoned keys. */
export async function DELETE(req: Request, context: Context) {
  const auth = await requireMaintainerSession(req, { requireSameOrigin: true });
  if (!auth.ok) return auth.response;
  const { namespace, key } = await context.params;
  const reply = (status: number, body: Record<string, unknown>) =>
    NextResponse.json(body, { status, headers: auth.headers });
  if (!validParams(namespace, key)) return reply(400, { error: "Invalid namespace or key" });
  try {
    const supabase = getSupabaseAdmin();
    if (!supabase) return reply(200, { deleted: deleteMemoryState(namespace, key), storage: "memory" });
    const { data, error } = await supabase.from("world_state").delete()
      .eq("namespace", namespace).eq("key", key).select("key");
    if (error) return reply(500, { error: "Failed to delete world state" });
    return reply(200, { deleted: data.length > 0, storage: "supabase" });
  } catch {
    return reply(500, { error: "Failed to delete world state" });
  }
}

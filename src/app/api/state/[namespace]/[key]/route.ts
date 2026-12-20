import { NextResponse } from "next/server";
import {
  MAX_KEYS_PER_NAMESPACE, countMemoryKeys, getMemoryState, getSupabaseAdmin, setMemoryState,
} from "@/core/supabase-server";
import { CONTENT_SLUGS } from "@/generated-content-slugs";
import { validGuestbook } from "@/sdk/guestbook";

type Context = { params: Promise<{ namespace: string; key: string }> };
const MAX_PAYLOAD_BYTES = 16 * 1024;
const writeCounts = new Map<string, number>();
let resetAt = 0;
const MODULE_NAMESPACES = new Set(CONTENT_SLUGS);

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

function validValue(namespace: string, key: string, value: unknown) {
  if (value == null) return false;
  if (namespace === "guestbook" && key === "entries") return validGuestbook(value);
  if (key === "stats" && (namespace === "cafe-cat" || namespace === "bar-counter")) {
    const field = namespace === "cafe-cat" ? "totalPets" : "totalServed";
    const count = (value as Record<string, unknown>)[field];
    return typeof count === "number" && Number.isSafeInteger(count) && count >= 0;
  }
  return true;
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
  const { value, version } = body;
  if (!validVersion(version) || !validValue(namespace, key, value)) return failure(400, "Invalid state or version");

  // The token must change even on the same millisecond or on a slower server clock.
  const updatedAt = new Date(Math.max(Date.now(), version ? Date.parse(version) + 1 : 0)).toISOString();
  const conflict = () => failure(409, "State changed. Refresh and retry.");
  const quotaFull = () => failure(507, "Namespace storage quota reached");
  try {
    const supabase = getSupabaseAdmin();
    if (!supabase) {
      const current = getMemoryState(namespace, key);
      if ((current?.updatedAt ?? null) !== version) return conflict();
      if (!current && countMemoryKeys(namespace) >= MAX_KEYS_PER_NAMESPACE) return quotaFull();
      if (!setMemoryState(namespace, key, value, updatedAt)) return failure(507, "Local state store full");
      return snapshot(value, updatedAt, "memory");
    }

    // The primary key arbitrates first creation. Existing rows are compared and
    // updated in one statement, so concurrent requests cannot both succeed.
    const table = supabase.from("world_state");
    if (version === null) {
      // Fast rejection. The world_state_quota trigger enforces it atomically. Excluding
      // this key lets a create that lost a race still return 409 so clients can replay.
      const { count, error } = await supabase.from("world_state").select("key", { count: "exact", head: true })
        .eq("namespace", namespace).neq("key", key);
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
    return snapshot(value, data.updated_at, "supabase");
  } catch {
    return failure(500, "Failed to persist world state");
  }
}

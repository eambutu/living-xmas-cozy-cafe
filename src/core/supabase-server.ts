import { createClient, type SupabaseClient } from "@supabase/supabase-js";

let cached: { url: string; key: string; client: SupabaseClient } | undefined;

export function getSupabaseAdmin(): SupabaseClient | null {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    cached = undefined;
    return null;
  }
  if (cached?.url === url && cached.key === key) return cached.client;

  const client = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  cached = { url, key, client };
  return client;
}

/** New keys beyond this per-namespace budget return HTTP 507 in both storage modes. */
export const MAX_KEYS_PER_NAMESPACE = 128;

// Local development / CI fallback when Supabase env vars are not configured.
const memoryStore = new Map<string, { value: unknown; updatedAt: string }>();
const MAX_MEMORY_KEYS = 2048;
const MEMORY_TTL_MS = 60 * 60 * 1000;

export function getMemoryState(namespace: string, key: string) {
  const id = `${namespace}:${key}`;
  const entry = memoryStore.get(id);
  if (!entry) return null;
  if (Date.parse(entry.updatedAt) + MEMORY_TTL_MS > Date.now()) return entry;
  memoryStore.delete(id);
  return null;
}

export function setMemoryState(namespace: string, key: string, value: unknown, updatedAt: string) {
  const id = `${namespace}:${key}`;
  // New keys may only reclaim expired entries. Updates still work at capacity.
  if (!memoryStore.has(id) && memoryStore.size >= MAX_MEMORY_KEYS) {
    const cutoff = Date.now() - MEMORY_TTL_MS;
    for (const [key, entry] of memoryStore) {
      if (Date.parse(entry.updatedAt) <= cutoff) memoryStore.delete(key);
    }
    if (memoryStore.size >= MAX_MEMORY_KEYS) return false;
  }
  memoryStore.set(id, { value, updatedAt });
  return true;
}

export function countMemoryKeys(namespace: string) {
  const prefix = `${namespace}:`;
  let count = 0;
  for (const id of memoryStore.keys()) {
    if (id.startsWith(prefix) && getMemoryState(namespace, id.slice(prefix.length))) count++;
  }
  return count;
}

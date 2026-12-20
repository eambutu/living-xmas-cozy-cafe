import { createClient, type SupabaseClient } from "@supabase/supabase-js";

let cachedClient: SupabaseClient | null | undefined;

export function getSupabaseAdmin(): SupabaseClient | null {
  if (cachedClient !== undefined) return cachedClient;

  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    cachedClient = null;
    return null;
  }

  cachedClient = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return cachedClient;
}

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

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

export function getMemoryState(namespace: string, key: string) {
  return memoryStore.get(`${namespace}:${key}`) ?? null;
}

export function setMemoryState(namespace: string, key: string, value: unknown, updatedAt: string) {
  const id = `${namespace}:${key}`;
  if (memoryStore.size >= MAX_MEMORY_KEYS && !memoryStore.has(id)) return false;
  memoryStore.set(id, { value, updatedAt });
  return true;
}

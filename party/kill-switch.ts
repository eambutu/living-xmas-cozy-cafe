export interface KillSwitchEnv {
  DISABLED_CONTENT_SLUGS?: string;
  KILL_SWITCH_URL?: string;
  KILL_SWITCH_TTL_MS?: string;
  SUPABASE_URL?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
}

const DEFAULT_TTL_MS = 10_000;
const FETCH_TIMEOUT_MS = 5_000;

export function parseDisabledSlugs(raw?: string): Set<string> {
  return new Set(
    (raw ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  );
}

export function killSwitchTtlMs(env?: KillSwitchEnv): number {
  const configured = Number(env?.KILL_SWITCH_TTL_MS);
  return Number.isFinite(configured) && configured >= 0 ? configured : DEFAULT_TTL_MS;
}

export function hasRemoteKillSwitch(env?: KillSwitchEnv): boolean {
  return Boolean(env?.KILL_SWITCH_URL || (env?.SUPABASE_URL && env?.SUPABASE_SERVICE_ROLE_KEY));
}

export async function fetchSlugDisabled(
  slug: string,
  env?: KillSwitchEnv,
  previous = false,
): Promise<boolean> {
  if (parseDisabledSlugs(env?.DISABLED_CONTENT_SLUGS).has(slug)) return true;

  if (env?.KILL_SWITCH_URL) {
    try {
      const response = await fetch(env.KILL_SWITCH_URL, {
        headers: { "Cache-Control": "no-cache" },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      const usable = response.ok || response.status === 503;
      const data = usable
        ? ((await response.json()) as { disabled?: unknown; partial?: unknown })
        : null;
      if (
        Array.isArray(data?.disabled) &&
        data.disabled.every((entry: unknown) => typeof entry === "string")
      ) {
        if (data.disabled.includes(slug)) return true;
        if (response.ok && !data.partial) return false;
      }
    } catch {
      // Keep the last recorded state on transient failure.
    }
    return previous;
  }

  if (env?.SUPABASE_URL && env?.SUPABASE_SERVICE_ROLE_KEY) {
    try {
      const base = env.SUPABASE_URL.replace(/\/$/, "");
      const url = `${base}/rest/v1/disabled_modules?select=slug&slug=eq.${encodeURIComponent(slug)}`;
      const response = await fetch(url, {
        headers: {
          apikey: env.SUPABASE_SERVICE_ROLE_KEY,
          Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
          Accept: "application/json",
        },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      if (response.ok) {
        const rows = await response.json();
        if (Array.isArray(rows)) return rows.length > 0;
      }
    } catch {
      // Keep the last recorded state on transient failure.
    }
    return previous;
  }

  return false;
}

import { createHash, createPrivateKey, type KeyObject } from "node:crypto";
import { createAppJwt } from "@/app/api/github/intake/auth";
import { GITHUB_API_VERSION } from "./session";

const PUBLIC_TTL_MS = 10 * 60_000;
const PRIVATE_TTL_MS = 5 * 60_000;
const CHECK_TIMEOUT_MS = 3_000;

type CacheEntry = {
  cacheKey: string;
  available: boolean;
  expiresAt: number;
};

let cached: CacheEntry | null = null;
let inflight: { cacheKey: string; promise: Promise<boolean> } | null = null;

export function clearOAuthAvailabilityCache() {
  cached = null;
  inflight = null;
}

function readAppSigningConfig(): { appId: string; privateKey: KeyObject; cacheKey: string } | null {
  const appId = process.env.GITHUB_APP_ID?.trim() ?? "";
  const rawKey = process.env.GITHUB_APP_PRIVATE_KEY?.trim() ?? "";
  if (!appId || !/^\d+$/.test(appId) || !rawKey) return null;
  const pem = rawKey.includes("\\n") ? rawKey.replace(/\\n/g, "\n") : rawKey;
  try {
    const privateKey = createPrivateKey(pem);
    const keyHash = createHash("sha256").update(pem).digest("hex").slice(0, 16);
    return { appId, privateKey, cacheKey: `${appId}:${keyHash}` };
  } catch {
    return null;
  }
}

/**
 * A private GitHub App ("Only on this account") causes GitHub's /login/oauth/authorize
 * endpoint to return 404 for every GitHub user except the app owner. When the OAuth
 * client_id belongs to the configured GitHub App, verify that the app is publicly
 * visible via the unauthenticated GET /apps/{slug} endpoint (which returns 404 for
 * private apps and 200 for public apps). Fails open on transient errors.
 */
export async function isGitHubOAuthPubliclyAvailable(clientId: string): Promise<boolean> {
  const appConfig = readAppSigningConfig();
  if (!appConfig) return true;

  const cacheKey = `${appConfig.cacheKey}:${clientId}`;
  const now = Date.now();
  if (cached && cached.cacheKey === cacheKey && cached.expiresAt > now) {
    return cached.available;
  }
  if (inflight && inflight.cacheKey === cacheKey) {
    return inflight.promise;
  }

  const run = (async () => {
    try {
      const jwt = createAppJwt(appConfig.appId, appConfig.privateKey);
      const appRes = await fetch("https://api.github.com/app", {
        headers: {
          Accept: "application/vnd.github+json",
          Authorization: `Bearer ${jwt}`,
          "User-Agent": "living-xmas-cozy-cafe",
          "X-GitHub-Api-Version": GITHUB_API_VERSION,
        },
        signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
        redirect: "error",
      });
      if (!appRes.ok) return true;
      const app = (await appRes.json()) as { slug?: unknown; client_id?: unknown };
      if (typeof app?.slug !== "string" || !app.slug) return true;
      if (typeof app.client_id !== "string" || app.client_id !== clientId) {
        return true;
      }

      const publicRes = await fetch(
        `https://api.github.com/apps/${encodeURIComponent(app.slug)}`,
        {
          headers: {
            Accept: "application/vnd.github+json",
            "User-Agent": "living-xmas-cozy-cafe",
            "X-GitHub-Api-Version": GITHUB_API_VERSION,
          },
          signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
          redirect: "error",
        },
      );
      if (publicRes.status === 404) {
        cached = { cacheKey, available: false, expiresAt: Date.now() + PRIVATE_TTL_MS };
        return false;
      }
      if (publicRes.ok) {
        cached = { cacheKey, available: true, expiresAt: Date.now() + PUBLIC_TTL_MS };
        return true;
      }
      return true;
    } catch {
      return true;
    } finally {
      if (inflight?.cacheKey === cacheKey) inflight = null;
    }
  })();

  inflight = { cacheKey, promise: run };
  return run;
}

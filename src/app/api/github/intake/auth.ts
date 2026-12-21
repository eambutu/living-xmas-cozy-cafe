import { createHash, createPrivateKey, sign, type KeyObject } from "node:crypto";
import { repository } from "@/sdk/worldFeed";

const JWT_ISSUED_AT_SKEW_SECONDS = 60;
const JWT_LIFETIME_SECONDS = 9 * 60;
const REFRESH_BUFFER_MS = 60_000;
const TOKEN_EXCHANGE_TIMEOUT_MS = 4000;
const GITHUB_API_VERSION = "2022-11-28";
const REPO_NAME = repository.split("/")[1];

export type GitHubAppConfig =
  | { status: "absent" }
  | { status: "invalid" }
  | {
      status: "configured";
      appId: string;
      installationId: string;
      privateKey: KeyObject;
      canonicalPem: string;
      cacheKey: string;
    };

export interface IntakeAuth {
  token: string;
  pulseSecret: string;
  source: "app" | "token";
}

type TokenScope = "intake" | "feed";
type TokenCacheEntry = { cacheKey: string; token: string; expiresAt: number };
type InflightEntry = { cacheKey: string; promise: Promise<{ token: string; expiresAt: number } | null> };

let cachedConfig: { rawKey: string; config: GitHubAppConfig } | null = null;
const cachedTokens = new Map<TokenScope, TokenCacheEntry>();
const inflightTokens = new Map<TokenScope, InflightEntry>();

export function clearInstallationTokenCache() {
  cachedConfig = null;
  cachedTokens.clear();
  inflightTokens.clear();
}

export function invalidateInstallationToken(token: string) {
  for (const [scope, entry] of cachedTokens) {
    if (entry.token === token) cachedTokens.delete(scope);
  }
}

export function parsePrivateKey(raw: string): { key: KeyObject; canonicalPem: string } | null {
  let value = raw.trim();
  if (!value) return null;
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    value = value.slice(1, -1).trim();
  }
  const normalized = value.replace(/\\r\\n/g, "\n").replace(/\\n/g, "\n").replace(/\r\n/g, "\n");
  let pem = normalized;
  if (!pem.includes("-----BEGIN ")) {
    const compact = value.replace(/\s+/g, "");
    if (!compact || !/^[A-Za-z0-9+/]+=*$/.test(compact)) return null;
    const decoded = Buffer.from(compact, "base64").toString("utf8");
    const decodedNormalized = decoded
      .replace(/\\r\\n/g, "\n")
      .replace(/\\n/g, "\n")
      .replace(/\r\n/g, "\n");
    if (!decodedNormalized.includes("-----BEGIN ")) return null;
    pem = decodedNormalized;
  }
  try {
    const key = createPrivateKey(pem);
    if (key.type !== "private" || key.asymmetricKeyType !== "rsa") return null;
    const canonicalPem = key.export({ type: "pkcs8", format: "pem" }).toString();
    return { key, canonicalPem };
  } catch {
    return null;
  }
}

export function readGitHubAppConfig(env: NodeJS.ProcessEnv = process.env): GitHubAppConfig {
  const appId = env.GITHUB_APP_ID?.trim() ?? "";
  const installationId = env.GITHUB_APP_INSTALLATION_ID?.trim() ?? "";
  const rawPrivateKey = env.GITHUB_APP_PRIVATE_KEY?.trim() ?? "";

  if (!appId && !installationId && !rawPrivateKey) return { status: "absent" };

  const rawKey = `${appId}\0${installationId}\0${rawPrivateKey}`;
  if (cachedConfig && cachedConfig.rawKey === rawKey) return cachedConfig.config;

  let config: GitHubAppConfig;
  if (
    !appId ||
    !installationId ||
    !rawPrivateKey ||
    !/^[A-Za-z0-9._-]+$/.test(appId) ||
    !/^[1-9]\d*$/.test(installationId)
  ) {
    config = { status: "invalid" };
  } else {
    const parsed = parsePrivateKey(rawPrivateKey);
    if (!parsed) {
      config = { status: "invalid" };
    } else {
      const cacheKey = createHash("sha256")
        .update(`${appId}\0${installationId}\0${parsed.canonicalPem}`)
        .digest("hex");
      config = {
        status: "configured",
        appId,
        installationId,
        privateKey: parsed.key,
        canonicalPem: parsed.canonicalPem,
        cacheKey,
      };
    }
  }

  cachedConfig = { rawKey, config };
  return config;
}

function base64UrlJson(value: unknown) {
  return Buffer.from(JSON.stringify(value), "utf8").toString("base64url");
}

export function createAppJwt(appId: string, privateKey: KeyObject, nowMs = Date.now()) {
  const nowSeconds = Math.floor(nowMs / 1000);
  const header = base64UrlJson({ alg: "RS256", typ: "JWT" });
  const payload = base64UrlJson({
    iat: nowSeconds - JWT_ISSUED_AT_SKEW_SECONDS,
    exp: nowSeconds + JWT_LIFETIME_SECONDS,
    iss: appId,
  });
  const signingInput = `${header}.${payload}`;
  const signature = sign("RSA-SHA256", Buffer.from(signingInput, "utf8"), privateKey).toString("base64url");
  return `${signingInput}.${signature}`;
}

export function resolvePulseSecret(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const explicit = env.INTAKE_PULSE_SECRET?.trim();
  if (explicit) return explicit;

  const appConfig = readGitHubAppConfig(env);
  if (appConfig.status === "configured") return appConfig.canonicalPem;
  if (appConfig.status === "invalid") return undefined;

  const token = env.GITHUB_TOKEN?.trim();
  return token || undefined;
}

async function fetchInstallationToken(
  config: Extract<GitHubAppConfig, { status: "configured" }>,
  permissions: Record<string, "read" | "write">,
): Promise<{ token: string; expiresAt: number } | null> {
  try {
    const jwt = createAppJwt(config.appId, config.privateKey);
    const response = await fetch(
      `https://api.github.com/app/installations/${config.installationId}/access_tokens`,
      {
        method: "POST",
        headers: {
          Accept: "application/vnd.github+json",
          Authorization: "Bearer " + jwt,
          "Content-Type": "application/json",
          "User-Agent": "living-xmas-cozy-cafe",
          "X-GitHub-Api-Version": GITHUB_API_VERSION,
        },
        body: JSON.stringify({
          repositories: [REPO_NAME],
          permissions,
        }),
        signal: AbortSignal.timeout(TOKEN_EXCHANGE_TIMEOUT_MS),
        redirect: "error",
        cache: "no-store",
      },
    );
    if (!response.ok) return null;
    const data = (await response.json()) as { token?: unknown; expires_at?: unknown };
    const token = typeof data?.token === "string" ? data.token.trim() : "";
    const expiresAt = typeof data?.expires_at === "string" ? Date.parse(data.expires_at) : NaN;
    if (!token || !Number.isFinite(expiresAt)) return null;
    return { token, expiresAt };
  } catch {
    return null;
  }
}

async function getInstallationToken(
  config: Extract<GitHubAppConfig, { status: "configured" }>,
  scope: TokenScope,
  permissions: Record<string, "read" | "write">,
): Promise<string | null> {
  const now = Date.now();
  const cached = cachedTokens.get(scope);
  if (
    cached &&
    cached.cacheKey === config.cacheKey &&
    cached.expiresAt - now > REFRESH_BUFFER_MS
  ) {
    return cached.token;
  }

  let promise: Promise<{ token: string; expiresAt: number } | null>;
  const existing = inflightTokens.get(scope);
  if (existing && existing.cacheKey === config.cacheKey) {
    promise = existing.promise;
  } else {
    promise = fetchInstallationToken(config, permissions);
    const current = { cacheKey: config.cacheKey, promise };
    inflightTokens.set(scope, current);
    promise.finally(() => {
      if (inflightTokens.get(scope) === current) inflightTokens.delete(scope);
    });
  }

  const fresh = await promise;
  if (!fresh) return null;
  cachedTokens.set(scope, { cacheKey: config.cacheKey, token: fresh.token, expiresAt: fresh.expiresAt });
  return fresh.token;
}

export async function resolveIntakeAuth(
  env: NodeJS.ProcessEnv = process.env,
): Promise<IntakeAuth | null> {
  const appConfig = readGitHubAppConfig(env);
  if (appConfig.status === "invalid") return null;

  if (appConfig.status === "configured") {
    const token = await getInstallationToken(appConfig, "intake", { issues: "write" });
    if (!token) return null;
    const pulseSecret = env.INTAKE_PULSE_SECRET?.trim() || appConfig.canonicalPem;
    return { token, pulseSecret, source: "app" };
  }

  const token = env.GITHUB_TOKEN?.trim();
  if (!token) return null;
  const pulseSecret = env.INTAKE_PULSE_SECRET?.trim() || token;
  return { token, pulseSecret, source: "token" };
}

export async function resolveFeedToken(
  env: NodeJS.ProcessEnv = process.env,
): Promise<string | null> {
  const appConfig = readGitHubAppConfig(env);
  if (appConfig.status === "configured") {
    const token = await getInstallationToken(appConfig, "feed", { metadata: "read" });
    if (token) return token;
  }
  return env.GITHUB_TOKEN?.trim() || null;
}

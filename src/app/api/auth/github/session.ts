import {
  createCipheriv,
  createDecipheriv,
  hkdfSync,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { publicHandle } from "@/sdk/intake";

export const SESSION_COOKIE = "cozy_github_session";
export const STATE_COOKIE = "cozy_github_oauth_state";
export const STATE_TTL_SECONDS = 10 * 60;
export const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;
export const GITHUB_API_VERSION = "2022-11-28";

const SESSION_AAD = Buffer.from("cozy-github-session-v1", "utf8");
const STATE_AAD = Buffer.from("cozy-github-oauth-state-v1", "utf8");
const HKDF_SALT = Buffer.from("cozy-cafe:github-oauth:v1", "utf8");
const HKDF_INFO = Buffer.from("aes-256-gcm-cookie", "utf8");
const TOKEN_REFRESH_BUFFER_MS = 60_000;
const OAUTH_TIMEOUT_MS = 5_000;
const VERSION_PREFIX = "v1";

export interface GitHubOAuthConfig {
  clientId: string;
  clientSecret: string;
  sessionSecret: string;
}

export interface GitHubSessionUser {
  login: string;
  avatarUrl: string;
}

export interface GitHubSession {
  accessToken: string;
  accessTokenExpiresAt?: number;
  refreshToken?: string;
  refreshTokenExpiresAt?: number;
  user: GitHubSessionUser;
  issuedAt: number;
}

export interface OAuthStatePayload {
  state: string;
  returnTo: string;
  issuedAt: number;
}

export function readGitHubOAuthConfig(
  env: NodeJS.ProcessEnv = process.env,
): GitHubOAuthConfig | null {
  const clientId = env.GITHUB_APP_CLIENT_ID?.trim() ?? "";
  const clientSecret = env.GITHUB_APP_CLIENT_SECRET?.trim() ?? "";
  const sessionSecret = env.SESSION_SECRET?.trim() ?? "";
  if (!clientId || !clientSecret || !sessionSecret) return null;
  return { clientId, clientSecret, sessionSecret };
}

function deriveKey(sessionSecret: string): Buffer {
  return Buffer.from(
    hkdfSync("sha256", Buffer.from(sessionSecret, "utf8"), HKDF_SALT, HKDF_INFO, 32),
  );
}

function encryptPayload(payload: unknown, sessionSecret: string, aad: Buffer): string {
  const key = deriveKey(sessionSecret);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(aad);
  const plaintext = Buffer.from(JSON.stringify(payload), "utf8");
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [
    VERSION_PREFIX,
    iv.toString("base64url"),
    tag.toString("base64url"),
    ciphertext.toString("base64url"),
  ].join(".");
}

function decryptPayload(token: string, sessionSecret: string, aad: Buffer): unknown | null {
  if (!token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 4 || parts[0] !== VERSION_PREFIX) return null;
  try {
    const iv = Buffer.from(parts[1], "base64url");
    const tag = Buffer.from(parts[2], "base64url");
    const ciphertext = Buffer.from(parts[3], "base64url");
    if (iv.length !== 12 || tag.length !== 16 || ciphertext.length === 0) return null;
    const key = deriveKey(sessionSecret);
    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAAD(aad);
    decipher.setAuthTag(tag);
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return JSON.parse(plaintext.toString("utf8"));
  } catch {
    return null;
  }
}

export function validAvatarUrl(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) return "";
  const parsed = URL.parse(value.trim());
  if (!parsed || parsed.protocol !== "https:") return "";
  return parsed.toString();
}

export function encryptSession(session: GitHubSession, sessionSecret: string): string {
  return encryptPayload(session, sessionSecret, SESSION_AAD);
}

export function decryptSession(
  raw: string,
  sessionSecret: string,
  nowMs = Date.now(),
): GitHubSession | null {
  const parsed = decryptPayload(raw, sessionSecret, SESSION_AAD) as Record<string, unknown> | null;
  if (!parsed || typeof parsed !== "object") return null;
  const accessToken = typeof parsed.accessToken === "string" ? parsed.accessToken.trim() : "";
  const issuedAt = typeof parsed.issuedAt === "number" ? parsed.issuedAt : NaN;
  const user = parsed.user as Record<string, unknown> | null | undefined;
  const login = typeof user?.login === "string" ? user.login.trim() : "";
  const avatarUrl = validAvatarUrl(user?.avatarUrl);
  if (!accessToken || !Number.isFinite(issuedAt) || !login || !publicHandle.test(login)) {
    return null;
  }
  if (nowMs - issuedAt > SESSION_TTL_SECONDS * 1000 || issuedAt > nowMs + 60_000) {
    return null;
  }
  const accessTokenExpiresAt =
    typeof parsed.accessTokenExpiresAt === "number" && Number.isFinite(parsed.accessTokenExpiresAt)
      ? parsed.accessTokenExpiresAt
      : undefined;
  const refreshToken =
    typeof parsed.refreshToken === "string" && parsed.refreshToken.trim()
      ? parsed.refreshToken.trim()
      : undefined;
  const refreshTokenExpiresAt =
    typeof parsed.refreshTokenExpiresAt === "number" && Number.isFinite(parsed.refreshTokenExpiresAt)
      ? parsed.refreshTokenExpiresAt
      : undefined;
  return {
    accessToken,
    accessTokenExpiresAt,
    refreshToken,
    refreshTokenExpiresAt,
    user: { login, avatarUrl },
    issuedAt,
  };
}

export function encryptOAuthState(payload: OAuthStatePayload, sessionSecret: string): string {
  return encryptPayload(payload, sessionSecret, STATE_AAD);
}

export function decryptOAuthState(
  raw: string,
  sessionSecret: string,
  nowMs = Date.now(),
): OAuthStatePayload | null {
  const parsed = decryptPayload(raw, sessionSecret, STATE_AAD) as Record<string, unknown> | null;
  if (!parsed || typeof parsed !== "object") return null;
  const state = typeof parsed.state === "string" ? parsed.state : "";
  const returnTo = typeof parsed.returnTo === "string" ? sanitizeReturnTo(parsed.returnTo) : "/";
  const issuedAt = typeof parsed.issuedAt === "number" ? parsed.issuedAt : NaN;
  if (!state || state.length < 16 || !Number.isFinite(issuedAt)) return null;
  if (nowMs - issuedAt > STATE_TTL_SECONDS * 1000 || issuedAt > nowMs + 60_000) return null;
  return { state, returnTo, issuedAt };
}

export function constantTimeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

export function sanitizeReturnTo(raw: string | null | undefined): string {
  if (!raw || typeof raw !== "string") return "/";
  const trimmed = raw.trim();
  if (
    !trimmed.startsWith("/") ||
    trimmed.startsWith("//") ||
    trimmed.includes("\\") ||
    /[\r\n\0]/.test(trimmed) ||
    trimmed.length > 200
  ) {
    return "/";
  }
  const parsed = URL.parse(trimmed, "http://cafe.local");
  if (!parsed || parsed.origin !== "http://cafe.local") return "/";
  return parsed.pathname + parsed.search + parsed.hash;
}

export function requestOrigin(request: Request): string {
  const url = new URL(request.url);
  const forwardedHost = request.headers.get("x-forwarded-host")?.split(",")[0].trim();
  const host = forwardedHost || request.headers.get("host") || url.host;
  const forwardedProto = request.headers.get("x-forwarded-proto")?.split(",")[0].trim();
  const proto = forwardedProto === "https" || forwardedProto === "http"
    ? forwardedProto
    : url.protocol.replace(/:$/, "");
  return `${proto}://${host}`;
}

function isLoopbackHost(host: string): boolean {
  const hostname = host.replace(/^\[([^\]]+)\](?::\d+)?$/, "$1").replace(/:\d+$/, "").toLowerCase();
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1";
}

export function isSecureRequest(request: Request, env: NodeJS.ProcessEnv = process.env): boolean {
  const origin = requestOrigin(request);
  if (origin.startsWith("https://")) return true;
  const host = new URL(origin).host;
  return env.NODE_ENV === "production" && !isLoopbackHost(host);
}

export function isSameOriginRequest(request: Request): boolean {
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin") return false;
  const expected = requestOrigin(request);
  const url = new URL(request.url);
  const direct = url.protocol + "//" + (request.headers.get("host") || url.host);
  const origin = request.headers.get("origin");
  if (origin) return origin === expected || origin === direct;
  const referer = request.headers.get("referer");
  if (referer) {
    const parsed = URL.parse(referer);
    if (!parsed) return false;
    return parsed.origin === expected || parsed.origin === direct;
  }
  return true;
}

export function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get("cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    if (key === name) return part.slice(idx + 1).trim();
  }
  return null;
}

export function serializeCookie(
  name: string,
  value: string,
  options: { path: string; maxAge: number; secure: boolean },
): string {
  const parts = [
    `${name}=${value}`,
    `Path=${options.path}`,
    `Max-Age=${options.maxAge}`,
    "HttpOnly",
    "SameSite=Lax",
  ];
  if (options.secure) parts.push("Secure");
  return parts.join("; ");
}

export function clearSessionCookie(request: Request, env: NodeJS.ProcessEnv = process.env): string {
  return serializeCookie(SESSION_COOKIE, "", {
    path: "/",
    maxAge: 0,
    secure: isSecureRequest(request, env),
  });
}

export function clearStateCookie(request: Request, env: NodeJS.ProcessEnv = process.env): string {
  return serializeCookie(STATE_COOKIE, "", {
    path: "/api/auth/github/callback",
    maxAge: 0,
    secure: isSecureRequest(request, env),
  });
}

export function createSessionCookie(
  session: GitHubSession,
  sessionSecret: string,
  request: Request,
  env: NodeJS.ProcessEnv = process.env,
): string {
  const value = encryptSession(session, sessionSecret);
  return serializeCookie(SESSION_COOKIE, value, {
    path: "/",
    maxAge: SESSION_TTL_SECONDS,
    secure: isSecureRequest(request, env),
  });
}

export interface TokenExchangeResult {
  accessToken: string;
  accessTokenExpiresAt?: number;
  refreshToken?: string;
  refreshTokenExpiresAt?: number;
}

export function parseTokenExchange(data: unknown, nowMs = Date.now()): TokenExchangeResult | null {
  if (!data || typeof data !== "object") return null;
  const obj = data as Record<string, unknown>;
  const accessToken = typeof obj.access_token === "string" ? obj.access_token.trim() : "";
  if (!accessToken) return null;
  const expiresIn = typeof obj.expires_in === "number" && Number.isFinite(obj.expires_in) && obj.expires_in > 0
    ? obj.expires_in
    : undefined;
  const refreshToken = typeof obj.refresh_token === "string" && obj.refresh_token.trim()
    ? obj.refresh_token.trim()
    : undefined;
  const refreshExpiresIn =
    typeof obj.refresh_token_expires_in === "number" &&
    Number.isFinite(obj.refresh_token_expires_in) &&
    obj.refresh_token_expires_in > 0
      ? obj.refresh_token_expires_in
      : undefined;
  return {
    accessToken,
    accessTokenExpiresAt: expiresIn ? nowMs + expiresIn * 1000 : undefined,
    refreshToken,
    refreshTokenExpiresAt: refreshExpiresIn ? nowMs + refreshExpiresIn * 1000 : undefined,
  };
}

async function refreshUserToken(
  config: GitHubOAuthConfig,
  refreshToken: string,
  nowMs = Date.now(),
): Promise<TokenExchangeResult | null> {
  try {
    const response = await fetch("https://github.com/login/oauth/access_token", {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        "User-Agent": "living-xmas-cozy-cafe",
      },
      body: JSON.stringify({
        client_id: config.clientId,
        client_secret: config.clientSecret,
        grant_type: "refresh_token",
        refresh_token: refreshToken,
      }),
      signal: AbortSignal.timeout(OAUTH_TIMEOUT_MS),
      redirect: "error",
      cache: "no-store",
    });
    if (!response.ok) return null;
    const data = await response.json();
    return parseTokenExchange(data, nowMs);
  } catch {
    return null;
  }
}

export type ResolvedUserSession =
  | { status: "unconfigured" }
  | { status: "none" }
  | { status: "invalid" }
  | { status: "valid"; session: GitHubSession; refreshedCookie?: string };

export async function resolveValidUserSession(
  request: Request,
  env: NodeJS.ProcessEnv = process.env,
  nowMs = Date.now(),
): Promise<ResolvedUserSession> {
  const config = readGitHubOAuthConfig(env);
  if (!config) return { status: "unconfigured" };
  const raw = readCookie(request, SESSION_COOKIE);
  if (!raw) return { status: "none" };
  const session = decryptSession(raw, config.sessionSecret, nowMs);
  if (!session) return { status: "invalid" };

  if (
    session.accessTokenExpiresAt !== undefined &&
    session.accessTokenExpiresAt - nowMs <= TOKEN_REFRESH_BUFFER_MS
  ) {
    if (
      !session.refreshToken ||
      (session.refreshTokenExpiresAt !== undefined && session.refreshTokenExpiresAt <= nowMs)
    ) {
      return { status: "invalid" };
    }
    const refreshed = await refreshUserToken(config, session.refreshToken, nowMs);
    if (!refreshed) return { status: "invalid" };
    const updated: GitHubSession = {
      ...session,
      accessToken: refreshed.accessToken,
      accessTokenExpiresAt: refreshed.accessTokenExpiresAt,
      refreshToken: refreshed.refreshToken ?? session.refreshToken,
      refreshTokenExpiresAt: refreshed.refreshTokenExpiresAt ?? session.refreshTokenExpiresAt,
      issuedAt: nowMs,
    };
    return {
      status: "valid",
      session: updated,
      refreshedCookie: createSessionCookie(updated, config.sessionSecret, request, env),
    };
  }

  return { status: "valid", session };
}

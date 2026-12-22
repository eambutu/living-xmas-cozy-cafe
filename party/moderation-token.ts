import {
  MAINTAINER_LOGIN,
  MAX_MOD_TOKEN_TTL_MS,
  MOD_TOKEN_TTL_MS,
} from "./protocol/moderation";

const TOKEN_VERSION = "v1";
const SIGNING_DOMAIN = "cozy-cafe:mod-token:v1:";
const MAX_TOKEN_LENGTH = 512;
const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;

export interface ModTokenPayload {
  actor: string;
  exp: number;
}

export interface ModTokenEnv {
  MODERATION_SECRET?: string;
  SESSION_SECRET?: string;
}

export type ModTokenVerification =
  | { ok: true; payload: ModTokenPayload }
  | {
      ok: false;
      reason:
        | "unconfigured"
        | "malformed"
        | "invalid_signature"
        | "expired"
        | "unauthorized_actor";
    };

export function readModerationSecret(env?: ModTokenEnv | null): string | null {
  const dedicated = typeof env?.MODERATION_SECRET === "string" ? env.MODERATION_SECRET.trim() : "";
  if (dedicated) return dedicated;
  const fallback = typeof env?.SESSION_SECRET === "string" ? env.SESSION_SECRET.trim() : "";
  if (fallback) return fallback;
  return null;
}

export function isMaintainerLogin(login: string | null | undefined): boolean {
  return typeof login === "string" && login.trim().toLowerCase() === MAINTAINER_LOGIN;
}

function encodeBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function decodeBase64Url(raw: string): Uint8Array<ArrayBuffer> | null {
  if (!raw || !BASE64URL_RE.test(raw)) return null;
  const padded = raw.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (raw.length % 4)) % 4);
  try {
    const binary = atob(padded);
    const bytes = new Uint8Array(new ArrayBuffer(binary.length));
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

async function importHmacKey(secret: string, usages: ("sign" | "verify")[]): Promise<CryptoKey> {
  const keyBytes = new TextEncoder().encode(secret);
  return crypto.subtle.importKey(
    "raw",
    keyBytes,
    { name: "HMAC", hash: "SHA-256" },
    false,
    usages,
  );
}

export async function signModToken(
  actor: string,
  secret: string,
  options?: { nowMs?: number; ttlMs?: number },
): Promise<{ token: string; actor: string; expiresAt: number }> {
  const trimmedSecret = secret.trim();
  if (!trimmedSecret) {
    throw new Error("Moderation signing secret is required");
  }
  const nowMs = options?.nowMs ?? Date.now();
  const ttlMs = options?.ttlMs ?? MOD_TOKEN_TTL_MS;
  const exp = nowMs + ttlMs;
  const payload: ModTokenPayload = { actor, exp };
  const payloadB64 = encodeBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
  const signingInput = new TextEncoder().encode(`${SIGNING_DOMAIN}${payloadB64}`);
  const key = await importHmacKey(trimmedSecret, ["sign"]);
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, signingInput));
  return {
    token: `${TOKEN_VERSION}.${payloadB64}.${encodeBase64Url(signature)}`,
    actor,
    expiresAt: exp,
  };
}

export async function verifyModToken(
  token: unknown,
  secret: string | null | undefined,
  nowMs = Date.now(),
): Promise<ModTokenVerification> {
  const trimmedSecret = typeof secret === "string" ? secret.trim() : "";
  if (!trimmedSecret) return { ok: false, reason: "unconfigured" };
  if (typeof token !== "string" || token.length === 0 || token.length > MAX_TOKEN_LENGTH) {
    return { ok: false, reason: "malformed" };
  }
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== TOKEN_VERSION || !parts[1] || !parts[2]) {
    return { ok: false, reason: "malformed" };
  }

  const signatureBytes = decodeBase64Url(parts[2]);
  if (!signatureBytes || signatureBytes.length !== 32) {
    return { ok: false, reason: "malformed" };
  }

  const signingInput = new TextEncoder().encode(`${SIGNING_DOMAIN}${parts[1]}`);
  const key = await importHmacKey(trimmedSecret, ["verify"]);
  const valid = await crypto.subtle.verify("HMAC", key, signatureBytes, signingInput);
  if (!valid) return { ok: false, reason: "invalid_signature" };

  const payloadBytes = decodeBase64Url(parts[1]);
  if (!payloadBytes) return { ok: false, reason: "malformed" };

  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder("utf8", { fatal: true }).decode(payloadBytes));
  } catch {
    return { ok: false, reason: "malformed" };
  }
  if (!parsed || typeof parsed !== "object") return { ok: false, reason: "malformed" };

  const record = parsed as Record<string, unknown>;
  const actor = typeof record.actor === "string" ? record.actor.trim() : "";
  const exp = typeof record.exp === "number" && Number.isFinite(record.exp) ? record.exp : NaN;
  if (!actor || !Number.isFinite(exp)) return { ok: false, reason: "malformed" };
  if (!isMaintainerLogin(actor)) return { ok: false, reason: "unauthorized_actor" };
  if (exp <= nowMs || exp > nowMs + MAX_MOD_TOKEN_TTL_MS + 60_000) {
    return { ok: false, reason: "expired" };
  }
  return { ok: true, payload: { actor: MAINTAINER_LOGIN, exp } };
}

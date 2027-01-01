// The world server signs every visitorId it hands out. A room join keeps a
// client's visitorId only when its token verifies, so guests can't borrow the
// public ID of another guest (or the maintainer) that the directory broadcasts.

const SIGNING_DOMAIN = "cozy-cafe:visitor:v1:";
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
const VISITOR_ID_RE = /^[a-zA-Z0-9._-]{1,64}$/;

export const STORAGE_VISITOR_KEY = "moderation:visitor_key";

export interface VisitorIdentity {
  visitorId: string;
  visitorToken: string;
}

function encodeBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function generateVisitorKey(): string {
  return encodeBase64Url(crypto.getRandomValues(new Uint8Array(32)));
}

async function hmac(visitorId: string, key: string): Promise<Uint8Array> {
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(key),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const data = new TextEncoder().encode(SIGNING_DOMAIN + visitorId);
  return new Uint8Array(await crypto.subtle.sign("HMAC", cryptoKey, data));
}

export async function signVisitorId(visitorId: string, key: string): Promise<string> {
  return encodeBase64Url(await hmac(visitorId, key));
}

export async function verifyVisitorToken(visitorId: unknown, token: unknown, key: string): Promise<boolean> {
  if (typeof visitorId !== "string" || !VISITOR_ID_RE.test(visitorId)) return false;
  if (typeof token !== "string" || !TOKEN_RE.test(token)) return false;
  const expected = await signVisitorId(visitorId, key);
  let diff = 0;
  for (let i = 0; i < expected.length; i += 1) diff |= expected.charCodeAt(i) ^ token.charCodeAt(i);
  return diff === 0;
}

// Keeps a verified identity, otherwise mints a new one.
export async function admitVisitor(visitorId: unknown, token: unknown, key: string): Promise<VisitorIdentity> {
  if (await verifyVisitorToken(visitorId, token, key)) {
    return { visitorId: visitorId as string, visitorToken: token as string };
  }
  const fresh = crypto.randomUUID();
  return { visitorId: fresh, visitorToken: await signVisitorId(fresh, key) };
}

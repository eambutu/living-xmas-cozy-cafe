import { isIP } from "node:net";
import { ideaCategories, MAX_IDEA_LENGTH, type Idea } from "@/sdk/intake";
import { unsafeVisitorText } from "../feed/parse";

// The hourly cap also bounds storage, even if every submission has a new IP.
type Entries = { ip: string; time: number }[];
const ideas: Entries = [];
const uploads: Entries = [];
const hour = 60 * 60_000;
const windowMs = 10 * 60_000;
export const MAX_PER_IP_WINDOW = 9;
export const MAX_PER_HOUR = 45;

export function retryAfter(headers: Headers, action: "idea" | "upload" = "idea") {
  // An attachment must not cost the guest a second idea.
  const entries = action === "idea" ? ideas : uploads;
  const now = Date.now();
  while (entries.length && entries[0].time <= now - hour) entries.shift();
  // The hosting proxy must overwrite these headers. Prefer the single real IP.
  const raw = (headers.get("x-real-ip") || headers.get("x-forwarded-for")?.split(",")[0] || "").trim();
  const family = isIP(raw);
  let ip = family === 4 ? raw : "unknown";
  if (family === 6 && !raw.includes("%")) ip = new URL("http://[" + raw + "]").hostname;
  const recent = entries.filter(entry => entry.ip === ip && entry.time > now - windowMs);
  const retryAt = Math.max(
    entries.length >= MAX_PER_HOUR ? entries[0].time + hour : 0,
    recent.length >= MAX_PER_IP_WINDOW ? recent[0].time + windowMs : 0,
  );
  if (retryAt > now) return Math.ceil((retryAt - now) / 1000);
  entries.push({ ip, time: now });
  return 0;
}

const plainText = /^[\p{L}\p{M}\p{N} .,!?¿¡'"‘’“”«»():;&–—+%=\/、。-]+$/u;
const link = /\/\/|[\p{L}\p{N}]\.[\p{L}]{2,}|(?:https?|ftp|javascript|data|mailto)\s*:|&\w+;/iu;
const spam = /\b(?:casino|crypto|gambling|sex(?:ual|y)?|hentai|viagra|click here|make money|free money|subscribe now)\b/i;
const injection = /\b(?:ignore|forget|disregard|override|bypass|jailbreak|sudo|system prompt|system message|developer message|previous instructions?|credentials?|api keys?|access tokens?|execute|run (?:a |this )?(?:command|script|shell)|act as|you are now)\b/i;
const disclosure = /\b(?:show|reveal|print|read|dump|send|expose|list|share|return)\b.*\b(?:secrets?|tokens?|environment variables?)\b/i;

function plain(value: unknown, min: number, max: number) {
  if (typeof value !== "string" || value.length > max) return;
  const text = value.normalize("NFKC").replace(/\p{Cf}/gu, "").replace(/\s+/g, " ").trim();
  if (text.length < min || text.length > max || !plainText.test(text) || !/\p{L}/u.test(text)) return;
  const folded = text.normalize("NFKD").replace(/\p{M}/gu, "").replace(/[^\p{L}\p{N}]+/gu, " ");
  if (unsafeVisitorText(text) || link.test(text) || spam.test(folded) || injection.test(folded) || disclosure.test(folded)) return;
  return text;
}

export function screenshotStorage() {
  const url = process.env.SUPABASE_URL;
  const bucket = process.env.SUPABASE_INTAKE_BUCKET || "intake-screenshots";
  if (!url || !process.env.SUPABASE_SERVICE_ROLE_KEY || !/^[\w-]+$/.test(bucket)) return null;
  const origin = URL.parse(url);
  if (!origin || origin.protocol !== "https:" || origin.origin !== url.replace(/\/$/, "")) return null;
  return { bucket, prefix: origin.origin + "/storage/v1/object/public/" + bucket + "/" };
}

const filename = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}\.(png|jpg|webp)$/;

function validScreenshot(value: unknown) {
  const storage = screenshotStorage();
  // Compare the raw string, not a URL parser's normalized path.
  return storage && typeof value === "string" && value.startsWith(storage.prefix)
    && filename.test(value.slice(storage.prefix.length));
}

export async function readBounded(request: Request, limit: number) {
  // Also bound streamed requests with absent or inaccurate Content-Length.
  if (Number(request.headers.get("content-length")) > limit) return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  const bytes = new Uint8Array(limit);
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (size + value.length > bytes.length) {
        await reader.cancel();
        return null;
      }
      bytes.set(value, size);
      size += value.length;
    }
    return bytes.subarray(0, size);
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

export async function readIdea(request: Request): Promise<Idea | null> {
  // JSON can encode each UTF-16 unit as a six-byte escape. Allow metadata too.
  const bytes = await readBounded(request, 6 * MAX_IDEA_LENGTH + 512);
  if (!bytes) return null;
  try {
    const body = JSON.parse(new TextDecoder("utf8", { fatal: true }).decode(bytes));
    const prompt = plain(body?.prompt, 12, MAX_IDEA_LENGTH);
    const authorName = body?.authorName === undefined ? "Guest" : plain(body.authorName, 1, 24);
    const category = body?.category;
    if (!prompt || !authorName || (category !== undefined && !ideaCategories.includes(category))) return null;
    const screenshotUrl = body.screenshotUrl;
    if (screenshotUrl !== undefined && !validScreenshot(screenshotUrl)) return null;
    return { prompt, authorName, category, screenshotUrl };
  } catch {
    return null;
  }
}

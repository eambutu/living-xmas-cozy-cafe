import { isIP } from "node:net";
import { ideaCategories, publicRoom, publicHandle, MAX_IDEA_LENGTH, type Idea } from "@/sdk/intake";
import {
  classifyVisitorPolicy,
  screenVisitorText,
  type IntakeVerdict,
  type PolicyClassification,
  type ScreenResult,
} from "../feed/parse";

export { classifyVisitorPolicy, screenVisitorText };
export type { IntakeVerdict, PolicyClassification, ScreenResult };

// The hourly cap also bounds storage, even if every submission has a new IP.
type Entries = { ip: string; time: number }[];
const ideas: Entries = [];
const uploads: Entries = [];
const comments: Entries = [];
const hour = 60 * 60_000;
const windowMs = 10 * 60_000;
export const MAX_PER_IP_WINDOW = 9;
export const MAX_PER_HOUR = 45;

export function extractClientIp(headers: Headers): string {
  // The hosting proxy must overwrite these headers. Prefer the single real IP.
  const raw = (headers.get("x-real-ip") || headers.get("x-forwarded-for")?.split(",")[0] || "").trim();
  const family = isIP(raw);
  if (family === 4) return raw;
  if (family === 6 && !raw.includes("%")) return new URL("http://[" + raw + "]").hostname;
  return "unknown";
}

export function retryAfter(headers: Headers, action: "idea" | "upload" | "comment" = "idea") {
  // An attachment or comment must not cost the guest an idea submission.
  const entries = action === "idea" ? ideas : action === "upload" ? uploads : comments;
  const now = Date.now();
  while (entries.length && entries[0].time <= now - hour) entries.shift();
  const ip = extractClientIp(headers);
  const recent = entries.filter(entry => entry.ip === ip && entry.time > now - windowMs);
  const retryAt = Math.max(
    entries.length >= MAX_PER_HOUR ? entries[0].time + hour : 0,
    recent.length >= MAX_PER_IP_WINDOW ? recent[0].time + windowMs : 0,
  );
  if (retryAt > now) return Math.ceil((retryAt - now) / 1000);
  entries.push({ ip, time: now });
  return 0;
}

const bidiControl = /[\u202A-\u202E\u2066-\u2069]/u;
const invisibleFiller = /[\u034F\u115F\u1160\u180E\u2800\u3164\uFFA0\uFE00-\uFE0F]/gu;
const commentText = /^[\p{L}\p{M}\p{N} \n.,!?¿¡'"‘’“”«»():;&–—+%=\/#@*、。-]+$/u;

function blockScreen(reason: string): ScreenResult {
  return { ok: false, verdict: "block", reason, signals: [reason] };
}

export function screenCommentText(value: unknown, min: number, max: number): ScreenResult {
  if (typeof value !== "string") return blockScreen("invalid-type");
  if (value.length > max) return blockScreen("oversized");
  if (bidiControl.test(value)) return blockScreen("bidi-override");
  const text = value
    .normalize("NFKC")
    .replace(/\r\n?|\u2028|\u2029/g, "\n")
    .replace(/\p{Cf}/gu, "")
    .replace(invisibleFiller, "")
    .split("\n")
    .map(line => line.replace(/[^\S\n]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (text.length < min) return blockScreen("too-short");
  if (text.length > max) return blockScreen("oversized");
  if (!commentText.test(text) || !/\p{L}/u.test(text)) return blockScreen("disallowed-characters");
  const classified = classifyVisitorPolicy(text);
  if (classified.verdict === "block") {
    return { ok: false, verdict: "block", reason: classified.reason, signals: classified.signals };
  }
  return { ok: true, verdict: classified.verdict, text, reason: classified.reason, signals: classified.signals };
}

function plain(value: unknown, min: number, max: number) {
  const result = screenVisitorText(value, min, max);
  return result.ok ? result.text : undefined;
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

export type ReadIdeaResult =
  | { ok: true; idea: Idea; verdict: "allow" | "review"; reason: string; signals: string[] }
  | { ok: false; field: "prompt" | "requester"; verdict: "block"; reason: string; signals: string[]; rawSnippet?: string };

function blockIdea(
  field: "prompt" | "requester",
  reason: string,
  signals: string[] = [reason],
  rawSnippet?: string,
): ReadIdeaResult {
  return { ok: false, field, verdict: "block", reason, signals, rawSnippet };
}

export async function readIdeaResult(request: Request): Promise<ReadIdeaResult> {
  // JSON can encode each UTF-16 unit as a six-byte escape. Allow metadata too.
  const bytes = await readBounded(request, 6 * MAX_IDEA_LENGTH + 512);
  if (!bytes) return blockIdea("prompt", "oversized");
  try {
    const body = JSON.parse(new TextDecoder("utf8", { fatal: true }).decode(bytes));
    const rawPrompt = typeof body?.prompt === "string" ? body.prompt.slice(0, 1000) : undefined;
    const promptScreen = screenVisitorText(body?.prompt, 12, MAX_IDEA_LENGTH);
    if (!promptScreen.ok) return blockIdea("prompt", promptScreen.reason, promptScreen.signals, rawPrompt);
    const category = body?.category;
    if (category !== undefined && !ideaCategories.includes(category)) {
      return blockIdea("prompt", "invalid-category", ["invalid-category"], promptScreen.text);
    }
    const screenshotUrl = body.screenshotUrl;
    if (screenshotUrl !== undefined && !validScreenshot(screenshotUrl)) {
      return blockIdea("prompt", "invalid-screenshot", ["invalid-screenshot"], promptScreen.text);
    }
    const authorName = body?.authorName === undefined ? "Guest" : plain(body.authorName, 1, 24);
    const roomSlug = body?.roomSlug;
    if (roomSlug !== undefined && (typeof roomSlug !== "string" || !publicRoom.test(roomSlug) || !plain(roomSlug, 2, 48))) {
      return blockIdea("requester", "invalid-room", ["invalid-room"], promptScreen.text);
    }
    const handle = body?.handle;
    if (handle !== undefined && (typeof handle !== "string" || !publicHandle.test(handle) || !plain(handle, 1, 39))) {
      return blockIdea("requester", "invalid-handle", ["invalid-handle"], promptScreen.text);
    }
    const anonymous = body?.anonymous;
    if (anonymous !== undefined && typeof anonymous !== "boolean") {
      return blockIdea("requester", "invalid-anonymous", ["invalid-anonymous"], promptScreen.text);
    }
    if (!authorName) return blockIdea("requester", "invalid-author", ["invalid-author"], promptScreen.text);
    return {
      ok: true,
      idea: { prompt: promptScreen.text, authorName, roomSlug, handle, anonymous, category, screenshotUrl },
      verdict: promptScreen.verdict,
      reason: promptScreen.reason,
      signals: promptScreen.signals,
    };
  } catch {
    return blockIdea("prompt", "invalid-json", ["invalid-json"]);
  }
}

export async function readIdea(request: Request): Promise<Idea | null> {
  const result = await readIdeaResult(request);
  return result.ok ? result.idea : null;
}

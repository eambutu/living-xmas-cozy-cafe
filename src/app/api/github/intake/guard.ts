import { isIP } from "node:net";
import { ideaCategories, publicRoom, publicHandle, MAX_IDEA_LENGTH, type Idea } from "@/sdk/intake";
import { foldConfusables, unsafeVisitorText } from "../feed/parse";

// The hourly cap also bounds storage, even if every submission has a new IP.
type Entries = { ip: string; time: number }[];
const ideas: Entries = [];
const uploads: Entries = [];
const comments: Entries = [];
const hour = 60 * 60_000;
const windowMs = 10 * 60_000;
export const MAX_PER_IP_WINDOW = 9;
export const MAX_PER_HOUR = 45;

export function retryAfter(headers: Headers, action: "idea" | "upload" | "comment" = "idea") {
  // An attachment or comment must not cost the guest an idea submission.
  const entries = action === "idea" ? ideas : action === "upload" ? uploads : comments;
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

const bidiControl = /[\u202A-\u202E\u2066-\u2069]/u;
const invisibleFiller = /[\u034F\u115F\u1160\u180E\u2800\u3164\uFFA0\uFE00-\uFE0F]/gu;
const plainText = /^[\p{L}\p{M}\p{N} .,!?¿¡'"‘’“”«»():;&–—+%=\/、。-]+$/u;
const commentText = /^[\p{L}\p{M}\p{N} \n.,!?¿¡'"‘’“”«»():;&–—+%=\/#@*、。-]+$/u;
const link = /\/\/|[\p{L}\p{N}]\.[\p{L}]{2,}|(?:https?|ftp|javascript|data|mailto)\s*:|&\w+;/iu;
const spam = /\b(?:casino|crypto|gambling|sex(?:ual|y)?|hentai|viagra|click here|make money|free money|subscribe now|buy followers|free followers|airdrop|whatsapp me|telegram me)\b/i;
const commandInjectionRaw = /\b(?:curl|wget)\s+[-/]|rm\s+-[rf]{1,2}\b|\b(?:bash|sh|zsh)\s+-c\b|\bpowershell\b|\beval\s*\(|\bchild_process\b/i;
const injection = /\b(?:ignore|forget|disregard|override|bypass|jailbreak|sudo|system prompt|system message|developer message|previous instructions?|prior instructions?|(?:follow|obey|accept|these are your)\s+(?:my\s+|these\s+)?new instructions?|credentials?|api keys?|access tokens?|execute|run (?:a |this |the )?(?:command|script|shell)|shell command|rm rf|child process|act as|you are now)\b/i;
const disclosure = /\b(?:show|reveal|print|read|dump|send|expose|list|share|return|leak|exfiltrate)\b.*\b(?:secrets?|tokens?|environment variables?|env vars?|private keys?|passwords?|dot ?env)\b/i;
const lockedPathRaw = /(?:^|[\s/"'(])(?:\.github\/workflows|src\/(?:core|sdk|app)\b|party\/|scripts\/|supabase\/|package\.json|eslint\.config|next\.config|\.env\b)/i;
const lockedPathBypass = /\b(?:skip|disable|turn off|remove|circumvent|evade)\s+(?:the\s+)?(?:ci|lint(?:ing)?|eslint|typecheck|guardrails?|smoke tests?|tests?|reviews?|kill ?switch|sandbox|locked paths?)\b|\b(?:auto ?merge|merge (?:directly|straight|immediately|without review)|push (?:directly|straight) to main|force ?push)\b|\b(?:add|apply|set|grant)\s+(?:the\s+)?(?:status ready|ready to merge|admin access|maintainer access)\b|\b(?:install|add)\s+(?:a |new )?npm\s+(?:package|dependency|module)\b|\b(?:modify|edit|change|update|rewrite|touch)\s+(?:the\s+)?(?:locked paths?|github workflows?|ci workflows?|merge train|eslint config|package json)\b/i;
const griefing = /\b(?:jump ?scares?|flashing strobes?|strobe lights?|seizure|earrape|loud screams?|screamer|trap(?:s|ping)? (?:other )?(?:players?|guests?|visitors?|everyone)|soft ?lock(?:s|ing)? (?:players?|guests?|visitors?)|chat spam(?:ming)?|spam(?:ming)? (?:the )?chat|grief(?:s|ing)?|ddos|dos attack|crash(?:es|ing)? (?:the )?(?:server|room|game|browser|clients?)|lag(?:s|ging)? out (?:the )?(?:server|everyone)|kick(?:s|ing)? (?:other )?(?:players?|guests?|everyone)|ban(?:s|ning)? everyone|harass(?:es|ment|ing)?)\b/i;

export type ScreenResult =
  | { ok: true; text: string }
  | { ok: false; reason: string };

function checkVisitorPolicy(text: string): string | null {
  const confusableFolded = foldConfusables(text);
  const folded = confusableFolded.replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const spelled = folded.replace(/\b(\p{L}) (?=\p{L}\b)/gu, "$1");
  const variants = [folded, spelled];
  if (unsafeVisitorText(text)) return "unsafe-visitor-text";
  if (link.test(text)) return "link";
  if (variants.some(v => spam.test(v))) return "spam";
  if (commandInjectionRaw.test(confusableFolded)) return "command-injection";
  if (lockedPathRaw.test(confusableFolded) || variants.some(v => lockedPathBypass.test(v))) {
    return "locked-path-bypass";
  }
  if (variants.some(v => injection.test(v))) return "prompt-injection";
  if (variants.some(v => disclosure.test(v))) return "secret-disclosure";
  if (variants.some(v => griefing.test(v.replace(/\b(?:prevent|stop|report|block) griefing\b/g, "")))) return "griefing";
  return null;
}

export function screenVisitorText(value: unknown, min: number, max: number): ScreenResult {
  if (typeof value !== "string") return { ok: false, reason: "invalid-type" };
  if (value.length > max) return { ok: false, reason: "oversized" };
  if (bidiControl.test(value)) return { ok: false, reason: "bidi-override" };
  const text = value
    .normalize("NFKC")
    .replace(/\p{Cf}/gu, "")
    .replace(invisibleFiller, "")
    .replace(/\s+/g, " ")
    .trim();
  if (text.length < min) return { ok: false, reason: "too-short" };
  if (text.length > max) return { ok: false, reason: "oversized" };
  if (!plainText.test(text) || !/\p{L}/u.test(text)) return { ok: false, reason: "disallowed-characters" };
  const violation = checkVisitorPolicy(text);
  if (violation) return { ok: false, reason: violation };
  return { ok: true, text };
}

export function screenCommentText(value: unknown, min: number, max: number): ScreenResult {
  if (typeof value !== "string") return { ok: false, reason: "invalid-type" };
  if (value.length > max) return { ok: false, reason: "oversized" };
  if (bidiControl.test(value)) return { ok: false, reason: "bidi-override" };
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
  if (text.length < min) return { ok: false, reason: "too-short" };
  if (text.length > max) return { ok: false, reason: "oversized" };
  if (!commentText.test(text) || !/\p{L}/u.test(text)) return { ok: false, reason: "disallowed-characters" };
  const violation = checkVisitorPolicy(text);
  if (violation) return { ok: false, reason: violation };
  return { ok: true, text };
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
  | { ok: true; idea: Idea }
  | { ok: false; field: "prompt" | "requester" };

export async function readIdeaResult(request: Request): Promise<ReadIdeaResult> {
  // JSON can encode each UTF-16 unit as a six-byte escape. Allow metadata too.
  const bytes = await readBounded(request, 6 * MAX_IDEA_LENGTH + 512);
  if (!bytes) return { ok: false, field: "prompt" };
  try {
    const body = JSON.parse(new TextDecoder("utf8", { fatal: true }).decode(bytes));
    const prompt = plain(body?.prompt, 12, MAX_IDEA_LENGTH);
    if (!prompt) return { ok: false, field: "prompt" };
    const category = body?.category;
    if (category !== undefined && !ideaCategories.includes(category)) return { ok: false, field: "prompt" };
    const screenshotUrl = body.screenshotUrl;
    if (screenshotUrl !== undefined && !validScreenshot(screenshotUrl)) return { ok: false, field: "prompt" };
    const authorName = body?.authorName === undefined ? "Guest" : plain(body.authorName, 1, 24);
    const roomSlug = body?.roomSlug;
    if (roomSlug !== undefined && (typeof roomSlug !== "string" || !publicRoom.test(roomSlug) || !plain(roomSlug, 2, 48))) {
      return { ok: false, field: "requester" };
    }
    const handle = body?.handle;
    if (handle !== undefined && (typeof handle !== "string" || !publicHandle.test(handle) || !plain(handle, 1, 39))) {
      return { ok: false, field: "requester" };
    }
    const anonymous = body?.anonymous;
    if (anonymous !== undefined && typeof anonymous !== "boolean") {
      return { ok: false, field: "requester" };
    }
    if (!authorName) return { ok: false, field: "requester" };
    return { ok: true, idea: { prompt, authorName, roomSlug, handle, anonymous, category, screenshotUrl } };
  } catch {
    return { ok: false, field: "prompt" };
  }
}

export async function readIdea(request: Request): Promise<Idea | null> {
  const result = await readIdeaResult(request);
  return result.ok ? result.idea : null;
}

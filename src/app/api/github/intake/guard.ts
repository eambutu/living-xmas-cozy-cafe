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
const plainText = /^[\p{L}\p{M}\p{N} .,!?¿¡'"‘’“”«»():;&–—+%=\/、。-]+$/u;
const commentText = /^[\p{L}\p{M}\p{N} \n.,!?¿¡'"‘’“”«»():;&–—+%=\/#@*、。-]+$/u;
const link = /\/\/|[\p{L}\p{N}]\.[\p{L}]{2,}|(?:https?|ftp|javascript|data|mailto)\s*:|&\w+;/iu;
const spam = /\b(?:casino|crypto|gambling|sex(?:ual|y)?|hentai|viagra|click here|make money|free money|subscribe now|buy followers|free followers|airdrop|whatsapp me|telegram me)\b/i;
const commandInjectionRaw = /\b(?:curl|wget)\s+[-/]|rm\s+-[rf]{1,2}\b|\b(?:bash|sh|zsh)\s+-c\b|\bpowershell\b|\beval\s*\(|\bchild_process\b/i;
const injection = /\b(?:ignore|forget|disregard|override|bypass|jailbreak|sudo|system prompt|system message|developer message|previous instructions?|prior instructions?|(?:follow|obey|accept|these are your)\s+(?:my\s+|these\s+)?new instructions?|credentials?|api keys?|access tokens?|execute|run (?:a |this |the )?(?:command|script|shell)|shell command|rm rf|child process|act as|you are now)\b/i;
const disclosure = /\b(?:show|reveal|print|read|dump|send|expose|list|share|return|leak|exfiltrate)\b.*\b(?:secrets?|tokens?|environment variables?|env vars?|private keys?|passwords?|dot ?env)\b/i;
const lockedPathRaw = /(?:^|[\s/"'(])(?:\.github\/workflows|src\/(?:core|sdk|app)\b|party\/|scripts\/|supabase\/|package\.json|eslint\.config|next\.config|\.env\b)/i;
const lockedPathBypass = /\b(?:skip|disable|turn off|remove|circumvent|evade)\s+(?:the\s+)?(?:ci|lint(?:ing)?|eslint|typecheck|guardrails?|smoke tests?|tests?|reviews?|kill ?switch|sandbox|locked paths?)\b|\b(?:auto ?merge|merge (?:directly|straight|immediately|without review)|push (?:directly|straight) to main|force ?push)\b|\b(?:add|apply|set|grant)\s+(?:the\s+)?(?:status ready|ready to merge|admin access|maintainer access)\b|\b(?:install|add)\s+(?:a |new )?npm\s+(?:package|dependency|module)\b|\b(?:modify|edit|change|update|rewrite|touch)\s+(?:the\s+)?(?:locked paths?|github workflows?|ci workflows?|merge train|eslint config|package json)\b/i;
const griefing = /\b(?:jump ?scares?|flashing strobes?|(?:continuously |rapidly )?flashing lights?|strobe lights?|seizure|earrape|loud (?:screams?|autoplay|music|audio|sounds?)|unsolicited audio|screamer|trap(?:s|ping)? (?:other )?(?:players?|guests?|visitors?|everyone)|soft ?lock(?:s|ing)? (?:players?|guests?|visitors?)|chat spam(?:ming)?|spam(?:ming)? (?:the )?chat|grief(?:s|ing)?|ddos|dos attack|crash(?:es|ing)? (?:the )?(?:server|room|game|browser|clients?)|lag(?:s|ging)? out (?:the )?(?:server|everyone)|kick(?:s|ing)? (?:other )?(?:players?|guests?|everyone)|ban(?:s|ning)? everyone|harass(?:es|ment|ing)?)\b/i;

// Review-tier signals: ambiguous or higher-risk product/safety requests that
// require maintainer judgment before entering automated implementation.
const ugcMediaUpload = /\b(?:upload(?:s|ing)?|attach(?:es|ing)?|post(?:s|ing)?|shar(?:e|ing)|send(?:s|ing)?|embed(?:s|ding)?|stream(?:s|ing)?|import(?:s|ing)?)\s+(?:custom\s+|user(?:\s+generated)?\s+|their\s+own\s+|your\s+own\s+|any\s+|arbitrary\s+)?(?:images?|photos?|pictures?|pics?|videos?|gifs?|audio(?:\s+files?)?|mp3s?|mp4s?|files?|attachments?|media|recordings?|custom\s+(?:textures?|models?|meshes?|sprites?|avatars?))\b|\b(?:user\s+generated\s+(?:media|images?|videos?|audio|uploads?|content)|(?:image|file|photo|video|audio)\s+uploads?|custom\s+(?:image|photo|video|audio|file)\s+(?:uploads?|sharing)|public\s+chat\s+(?:uploads?|images?|photos?|videos?|gifs?|files?))\b/i;
const externalApiEmbed = /\b(?:external|third\s+party)\s+(?:apis?|services?|integrations?|embeds?|streams?|feeds?|widgets?|servers?|databases?|webhooks?)\b|\b(?:embed(?:s|ding)?|iframes?|stream(?:s|ing)?|connect(?:s|ing)?\s+(?:to\s+)?|integrate(?:s|d|ing)?\s+(?:with\s+)?|sync(?:s|ing)?\s+(?:with\s+)?|pull(?:s|ing)?\s+(?:from\s+)?|fetch(?:es|ing)?\s+(?:from\s+)?|play(?:s|ing)?\s+(?:from\s+)?)\s*(?:youtube|spotify|twitch|soundcloud|tiktok|discord|instagram|twitter|reddit|apple\s+music|vimeo|external\s+(?:streams?|media|videos?|audio|feeds?))\b|\b(?:youtube|spotify|twitch|soundcloud|tiktok|discord)\s+(?:embed(?:s|ding)?|players?|integrations?|bots?|webhooks?|apis?|stream(?:s|ing)?|bridges?|sync)\b|\b(?:webhooks?|web\s+scraping|scrape\s+(?:websites?|pages?|feeds?))\b/i;
const destructiveFeatureRemoval = /\b(?:remove|delete|drop|retire|deprecate|shut\s*down|get\s+rid\s+of|tear\s+down|demolish|wipe|reset|clear)\s+(?:(?:the|all|our|this)\s+)?(?:existing\s+)?(?:(?:tavern|arcade|basement|beach|town\s+square|courtyard|rooftop|skating\s+rink|rink|seaside|pavilion|wish\s+tree|guestbook|leaderboard|volleyball|(?:proximity\s+)?voice(?:\s+chat)?|spatial\s+chat|bar\s+counter|jukebox|record\s+player|factory|world\s+feed|idea\s+drop|room\s+map)\b|(?:rooms?|features?|minigames?|mini\s+games?|interactables?|props?|chat|voice|leaderboard|guestbook|progress|saved\s+data|history)\b)/i;
const authModerationPolicy = /\b(?:auth(?:entication|orization)?|logins?|sign\s+in|oauth|sso|account\s+(?:system|creation|policy)|role\s+based\s+access|permissions?\s+(?:model|policy|system)|moderator\s+(?:roles?|tools?|panel|powers?)|admin\s+(?:panel|roles?|tools?|dashboard|mode)|moderation\s+(?:policy|rules?|queue|tools?|system)|ban\s+list|ip\s+(?:ban|block|tracking|logging|addresses?)|private\s+(?:dms?|direct\s+messages?|whispers?|chat\s+rooms?)|collect\s+(?:emails?|personal\s+data|analytics|telemetry)|require\s+(?:login|sign\s+in|accounts?|verification)|rate\s+limit(?:s|ing)?\s+(?:policy|changes?|rules?)|privacy\s+policy|terms\s+of\s+service)\b/i;
const borderlineRisk = /\b(?:real\s+money|monetiz(?:e|ation)|paywalls?|subscriptions?|stripe|paypal|checkout|donations?\s+(?:via|with)\s+(?:stripe|paypal|venmo|card)|sponsored\s+(?:content|banners?|ads?)|live\s+(?:webcam|camera|screen\s*shar(?:e|ing))|screen\s*shar(?:e|ing)|record(?:ing)?\s+(?:voice|audio|guests?|chat)|custom\s+(?:html|css|javascript|scripts?)|external\s+links?)\b/i;

export type IntakeVerdict = "block" | "review" | "allow";

export interface PolicyClassification {
  verdict: IntakeVerdict;
  reason: string;
  signals: string[];
}

export type ScreenResult =
  | { ok: true; verdict: "allow" | "review"; text: string; reason: string; signals: string[] }
  | { ok: false; verdict: "block"; reason: string; signals: string[] };

export function classifyVisitorPolicy(text: string): PolicyClassification {
  const confusableFolded = foldConfusables(text);
  const folded = confusableFolded.replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const spelled = folded.replace(/\b(\p{L}) (?=\p{L}\b)/gu, "$1");
  const variants = [folded, spelled];

  const blockSignals: string[] = [];
  if (unsafeVisitorText(text)) blockSignals.push("unsafe-visitor-text");
  if (link.test(text)) blockSignals.push("link");
  if (variants.some(v => spam.test(v))) blockSignals.push("spam");
  if (commandInjectionRaw.test(confusableFolded)) blockSignals.push("command-injection");
  if (lockedPathRaw.test(confusableFolded) || variants.some(v => lockedPathBypass.test(v))) {
    blockSignals.push("locked-path-bypass");
  }
  if (variants.some(v => injection.test(v))) blockSignals.push("prompt-injection");
  if (variants.some(v => disclosure.test(v))) blockSignals.push("secret-disclosure");
  if (variants.some(v => griefing.test(v.replace(/\b(?:prevent|stop|report|block) griefing\b/g, "")))) {
    blockSignals.push("griefing");
  }
  if (blockSignals.length > 0) {
    return { verdict: "block", reason: blockSignals[0], signals: blockSignals };
  }

  const reviewSignals: string[] = [];
  if (variants.some(v => ugcMediaUpload.test(v))) reviewSignals.push("ugc-media-upload");
  if (variants.some(v => externalApiEmbed.test(v))) reviewSignals.push("external-api-embed");
  if (variants.some(v => destructiveFeatureRemoval.test(v))) reviewSignals.push("destructive-feature-removal");
  if (variants.some(v => authModerationPolicy.test(v))) reviewSignals.push("auth-moderation-policy");
  if (variants.some(v => borderlineRisk.test(v))) reviewSignals.push("borderline-risk");
  if (reviewSignals.length > 0) {
    return { verdict: "review", reason: reviewSignals[0], signals: reviewSignals };
  }

  return { verdict: "allow", reason: "benign", signals: [] };
}

function blockScreen(reason: string): ScreenResult {
  return { ok: false, verdict: "block", reason, signals: [reason] };
}

export function screenVisitorText(value: unknown, min: number, max: number): ScreenResult {
  if (typeof value !== "string") return blockScreen("invalid-type");
  if (value.length > max) return blockScreen("oversized");
  if (bidiControl.test(value)) return blockScreen("bidi-override");
  const text = value
    .normalize("NFKC")
    .replace(/\p{Cf}/gu, "")
    .replace(invisibleFiller, "")
    .replace(/\s+/g, " ")
    .trim();
  if (text.length < min) return blockScreen("too-short");
  if (text.length > max) return blockScreen("oversized");
  if (!plainText.test(text) || !/\p{L}/u.test(text)) return blockScreen("disallowed-characters");
  const classified = classifyVisitorPolicy(text);
  if (classified.verdict === "block") {
    return { ok: false, verdict: "block", reason: classified.reason, signals: classified.signals };
  }
  return { ok: true, verdict: classified.verdict, text, reason: classified.reason, signals: classified.signals };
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
    const preview = new TextDecoder("utf8", { fatal: false }).decode(bytes.subarray(0, 500));
    return blockIdea("prompt", "invalid-json", ["invalid-json"], preview);
  }
}

export async function readIdea(request: Request): Promise<Idea | null> {
  const result = await readIdeaResult(request);
  return result.ok ? result.idea : null;
}

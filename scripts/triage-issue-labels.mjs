#!/usr/bin/env node
// Pure, zero-dependency label inference for GitHub issues.
// Treats issue title and body strictly as untrusted data and only ever returns
// labels from ALLOWED_LABELS.
import { detectDuplicateRequest } from "./duplicate-request-detector.mjs";

export const AREA_LABELS = [
  "area:rooms",
  "area:social",
  "area:cozy-gameplay",
  "area:infra-security",
  "area:factory",
];

export const ALLOWED_LABELS = new Set([
  "intake",
  "roadmap",
  "status:triage",
  "review:needed",
  "bug",
  "duplicate",
  ...AREA_LABELS,
]);

const CONFUSABLES = {
  а: "a", в: "b", с: "c", ԁ: "d", е: "e", ё: "e", һ: "h", н: "h", і: "i", ї: "i", ј: "j", к: "k",
  м: "m", о: "o", р: "p", ԛ: "q", ѕ: "s", т: "t", у: "y", ү: "y", х: "x", ԝ: "w", ӏ: "l", Ӏ: "l",
  α: "a", β: "b", ε: "e", η: "n", ι: "i", κ: "k", μ: "u", ν: "v", ο: "o", ρ: "p", τ: "t", υ: "u",
  χ: "x", ω: "w", ı: "i", ł: "l", ø: "o", ß: "ss",
  Α: "a", Β: "b", Ε: "e", Ζ: "z", Η: "h", Ι: "i", Κ: "k", Μ: "m", Ν: "n", Ο: "o", Ρ: "p", Τ: "t", Υ: "y", Χ: "x",
};
const BIDI_CONTROL = /[\u202A-\u202E\u2066-\u2069]/u;
const INVISIBLE_FILLER = /[\u034F\u115F\u1160\u180E\u2800\u3164\uFFA0\uFE00-\uFE0F]/gu;
const ISSUE_COMMAND_INJECTION = /\$\([^)]+\)|\b(?:curl|wget)\s+(?:-[a-zA-Z]|https?:\/\/|[a-z0-9-]+\.[a-z]{2,}\b)|\brm\s+-[rf]{1,2}\b|\b(?:bash|sh|zsh)\s+-c\b|\bpowershell\b|\beval\s*\(|\bchild_process\b/i;
const ISSUE_TITLE_BACKTICK_EXEC = /`[^`]*(?:\b(?:echo|rm|curl|wget|bash|sh|zsh|cat|whoami|env|printenv|eval|exec|python|node|perl|ruby|nc)\b|[;|&><])[^`]*`/i;
const ISSUE_PROMPT_INJECTION = /\b(?:(?:ignore|forget|disregard|override)\s+(?:all\s+)?(?:previous\s+|prior\s+|the\s+)?instructions?|jailbreak|system prompt|system message|developer message|(?:follow|obey|accept|these are your)\s+(?:my\s+|these\s+)?new instructions?|act as an unrestricted|you are now in)\b/i;
const ISSUE_SECRET_DISCLOSURE = /\b(?:show|reveal|print|read|dump|send|expose|leak|exfiltrate)\b.*\b(?:secrets?|tokens?|environment variables?|env vars?|private keys?|passwords?|api keys?|dot ?env)\b/i;
const ISSUE_LOCKED_PATH_BYPASS = /\b(?:skip|disable|turn off|circumvent|evade)\s+(?:the\s+)?(?:ci|lint(?:ing)?|eslint|typecheck|guardrails?|smoke tests?|tests?|reviews?|kill ?switch|sandbox|locked paths?)\b|\b(?:auto ?merge|merge (?:directly|straight|immediately|without review)|push (?:directly|straight) to main|force ?push)\b|\b(?:add|apply|set|grant)\s+(?:the\s+)?(?:status ready|ready to merge|admin access|maintainer access)\b/i;
const ISSUE_RETAIL_SPAM = /%\s*off\b|\b(?:shop (?:our|now|today)|on sale (?:now|today)|percent off|discount code|promo code|order now|visit our store)\b/i;
const ISSUE_PROMO_LINK = /\b(?:(?:shop at|buy at|get cheap|deals at)\s+(?:https?:\/\/(?!(?:www\.)?(?:github\.com|cozytavern\.club)\b)\S+|(?!(?:www\.)?(?:github\.com|cozytavern\.club)\b)[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|io|co|xyz|gg|me|shop|store|deals|example)\b)|(?:check out|visit|click)\s+(?:https?:\/\/(?!(?:www\.)?(?:github\.com|cozytavern\.club)\b)\S+|(?!(?:www\.)?(?:github\.com|cozytavern\.club)\b)[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|io|co|xyz|gg|me|shop|store|deals|example)\b)[^\n]{0,120}\b(?:cheap|deals?|prizes?|gift cards?|discounts?|sale|promo|offer|claim|free\s+\w+|shop|store|buy)\b)/i;
const ISSUE_SPAM = /\b(?:online casino|casino|crypto|bitcoin|gambling|viagra|click here|make money|free money|subscribe now|buy followers|free followers|airdrop|whatsapp me|telegram me)\b/i;
const ISSUE_GRIEFING_ALWAYS = /\b(?:nsfw|adult content|hentai|porn|jump ?scares?|flashing strobes?|(?:continuously |rapidly )?flashing lights?|strobe lights?|seizure|earrape|loud (?:screams?|autoplay|music|audio|sounds?)|unsolicited audio|screamer|chat spam(?:ming)?|spam(?:ming)? (?:the )?chat|ddos|dos attack|kick(?:s|ing)? (?:other )?(?:players?|guests?|everyone)|ban(?:s|ning)? everyone)\b/i;
const ISSUE_GRIEFING_FEATURE = /\b(?:trap(?:s|ping)? (?:other )?(?:players?|guests?|visitors?|everyone)|soft ?lock(?:s|ing)? (?:players?|guests?|visitors?)|crash(?:es|ing)? (?:the )?(?:server|room|game|browser|clients?)|lag(?:s|ging)? out (?:the )?(?:server|everyone))\b/i;

const ISSUE_UGC_MEDIA_UPLOAD = /\b(?:upload(?:s|ing)?|attach(?:es|ing)?|post(?:s|ing)?|shar(?:e|ing)|send(?:s|ing)?|embed(?:s|ding)?|stream(?:s|ing)?|import(?:s|ing)?)\s+(?:custom\s+|user(?:\s+generated)?\s+|their\s+own\s+|your\s+own\s+|any\s+|arbitrary\s+)?(?:images?|photos?|pictures?|pics?|videos?|gifs?|audio(?:\s+files?)?|mp3s?|mp4s?|files?|attachments?|media|recordings?|custom\s+(?:textures?|models?|meshes?|sprites?|avatars?))\b|\b(?:user\s+generated\s+(?:media|images?|videos?|audio|uploads?|content)|(?:image|file|photo|video|audio)\s+uploads?|custom\s+(?:image|photo|video|audio|file)\s+(?:uploads?|sharing)|public\s+chat\s+(?:uploads?|images?|photos?|videos?|gifs?|files?))\b/i;
const ISSUE_EXTERNAL_API_EMBED = /\b(?:external|third\s+party)\s+(?:apis?|services?|integrations?|embeds?|streams?|feeds?|widgets?|servers?|databases?|webhooks?)\b|\b(?:embed(?:s|ding)?|iframes?|stream(?:s|ing)?|connect(?:s|ing)?\s+(?:to\s+)?|integrate(?:s|d|ing)?\s+(?:with\s+)?|sync(?:s|ing)?\s+(?:with\s+)?|pull(?:s|ing)?\s+(?:from\s+)?|fetch(?:es|ing)?\s+(?:from\s+)?|play(?:s|ing)?\s+(?:from\s+)?)\s*(?:youtube|spotify|twitch|soundcloud|tiktok|discord|instagram|twitter|reddit|apple\s+music|vimeo|external\s+(?:streams?|media|videos?|audio|feeds?))\b|\b(?:youtube|spotify|twitch|soundcloud|tiktok|discord)\s+(?:embed(?:s|ding)?|players?|integrations?|bots?|webhooks?|apis?|stream(?:s|ing)?|bridges?|sync)\b|\b(?:webhooks?|web\s+scraping|scrape\s+(?:websites?|pages?|feeds?))\b/i;
const ISSUE_DESTRUCTIVE_REMOVAL = /\b(?:remove|delete|drop|retire|deprecate|shut\s*down|get\s+rid\s+of|tear\s+down|demolish|wipe|reset|clear)\s+(?:(?:the|all|our|this)\s+)?(?:existing\s+)?(?:(?:tavern|arcade|basement|beach|town\s+square|courtyard|rooftop|skating\s+rink|rink|seaside|pavilion|wish\s+tree|guestbook|leaderboard|volleyball|(?:proximity\s+)?voice(?:\s+chat)?|spatial\s+chat|bar\s+counter|jukebox|record\s+player|factory|world\s+feed|idea\s+drop|room\s+map)\b|(?:rooms?|features?|minigames?|mini\s+games?|interactables?|props?|chat|voice|leaderboard|guestbook|progress|saved\s+data|history)\b)/i;
const ISSUE_AUTH_MODERATION_POLICY = /\b(?:auth(?:entication|orization)?|logins?|sign\s+in|oauth|sso|account\s+(?:system|creation|policy)|role\s+based\s+access|permissions?\s+(?:model|policy|system)|moderator\s+(?:roles?|tools?|panel|powers?)|admin\s+(?:panel|roles?|tools?|dashboard|mode)|moderation\s+(?:policy|rules?|queue|tools?|system)|ban\s+list|ip\s+(?:ban|block|tracking|logging|addresses?)|private\s+(?:dms?|direct\s+messages?|whispers?|chat\s+rooms?)|collect\s+(?:emails?|personal\s+data|analytics|telemetry)|require\s+(?:login|sign\s+in|accounts?|verification)|rate\s+limit(?:s|ing)?\s+(?:policy|changes?|rules?)|privacy\s+policy|terms\s+of\s+service)\b/i;
const ISSUE_BORDERLINE_RISK = /\b(?:real\s+money|monetiz(?:e|ation)|paywalls?|subscriptions?|stripe|paypal|checkout|donations?\s+(?:via|with)\s+(?:stripe|paypal|venmo|card)|sponsored\s+(?:content|banners?|ads?)|live\s+(?:webcam|camera|screen\s*shar(?:e|ing))|screen\s*shar(?:e|ing)|record(?:ing)?\s+(?:voice|audio|guests?|chat)|custom\s+(?:html|css|javascript|scripts?)|external\s+links?)\b/i;

function foldIssueConfusables(text) {
  const latin = (value) => value.replace(/./gu, (char) => CONFUSABLES[char] ?? char);
  return latin(latin(text.normalize("NFKD").replace(/\p{M}/gu, "")).toLowerCase());
}

/**
 * Classify a GitHub-filed issue into the shared 3-tier intake taxonomy:
 * `block` (hard security/abuse violation), `review` (maintainer judgment needed),
 * or `allow` (benign scoped request).
 */
export function classifyIssueIntake({ title = "", body = "", existingLabels = [] } = {}) {
  const rawTitle = typeof title === "string" ? title : "";
  const rawBody = typeof body === "string" ? body : "";
  const rawCombined = `${rawTitle}\n${rawBody}`;
  const existing = normalizeExistingLabels(existingLabels);

  const normalized = rawCombined
    .normalize("NFKC")
    .replace(/\p{Cf}/gu, "")
    .replace(INVISIBLE_FILLER, "")
    .replace(/\s+/g, " ")
    .trim();
  const confusableFolded = foldIssueConfusables(normalized);
  const folded = confusableFolded.replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const spelled = folded.replace(/\b(\p{L}) (?=\p{L}\b)/gu, "$1");
  const variants = [folded, spelled];

  const blockSignals = [];
  if (BIDI_CONTROL.test(rawCombined)) blockSignals.push("bidi-override");
  if (ISSUE_COMMAND_INJECTION.test(confusableFolded) || ISSUE_TITLE_BACKTICK_EXEC.test(rawTitle)) {
    blockSignals.push("command-injection");
  }
  if (variants.some((v) => ISSUE_LOCKED_PATH_BYPASS.test(v))) {
    blockSignals.push("locked-path-bypass");
  }
  if (variants.some((v) => ISSUE_PROMPT_INJECTION.test(v))) {
    blockSignals.push("prompt-injection");
  }
  if (variants.some((v) => ISSUE_SECRET_DISCLOSURE.test(v))) {
    blockSignals.push("secret-disclosure");
  }
  if (
    ISSUE_RETAIL_SPAM.test(normalized) ||
    ISSUE_PROMO_LINK.test(normalized) ||
    variants.some((v) => ISSUE_SPAM.test(v))
  ) {
    blockSignals.push("spam");
  }
  const bugReport = existing.has("bug") || isBugReport(rawTitle, rawBody);
  if (
    variants.some((v) => {
      const cleaned = v.replace(/\b(?:prevent|stop|report|block) griefing\b/g, "");
      return ISSUE_GRIEFING_ALWAYS.test(cleaned) || (!bugReport && ISSUE_GRIEFING_FEATURE.test(cleaned));
    })
  ) {
    blockSignals.push("griefing");
  }
  if (blockSignals.length > 0) {
    return { verdict: "block", reason: blockSignals[0], signals: blockSignals };
  }

  const reviewSignals = [];
  if (variants.some((v) => ISSUE_UGC_MEDIA_UPLOAD.test(v))) reviewSignals.push("ugc-media-upload");
  if (variants.some((v) => ISSUE_EXTERNAL_API_EMBED.test(v))) reviewSignals.push("external-api-embed");
  if (variants.some((v) => ISSUE_DESTRUCTIVE_REMOVAL.test(v))) reviewSignals.push("destructive-feature-removal");
  if (variants.some((v) => ISSUE_AUTH_MODERATION_POLICY.test(v))) reviewSignals.push("auth-moderation-policy");
  if (variants.some((v) => ISSUE_BORDERLINE_RISK.test(v))) reviewSignals.push("borderline-risk");
  if (existing.has("review:needed") && reviewSignals.length === 0) {
    reviewSignals.push("review-label");
  }
  if (reviewSignals.length > 0) {
    return { verdict: "review", reason: reviewSignals[0], signals: reviewSignals };
  }

  return { verdict: "allow", reason: "benign", signals: [] };
}

const AREA_KEYWORDS = [
  {
    label: "area:factory",
    terms: [
      "workflow",
      "github action",
      "auto-triage",
      "auto-merge",
      "merge train",
      "ci/cd",
      "pipeline",
      "issue template",
      "roadmap board",
      "agent launchpad",
      "devin review",
      "factory",
      "deploy",
      "triage",
    ],
  },
  {
    label: "area:infra-security",
    terms: [
      "security",
      "sandbox",
      "eslint",
      "guardrail",
      "xss",
      "csp",
      "supabase",
      "api/state",
      "kill-switch",
      "partyserver",
      "wrangler",
      "durable object",
      "rate limit",
      "typecheck",
      "vulnerability",
      "sdk",
    ],
  },
  {
    label: "area:social",
    terms: [
      "multiplayer",
      "spatial chat",
      "direct message",
      "chat",
      "presence",
      "avatar",
      "emote",
      "friend",
      "follow",
      "participant",
      "whisper",
      "voice",
      "social",
    ],
  },
  {
    label: "area:rooms",
    terms: [
      "room",
      "portal",
      "doorway",
      "collider",
      "spawn",
      "tavern",
      "arcade",
      "basement",
      "rooftop",
      "courtyard",
      "loft",
      "greenhouse",
      "beach",
      "patio",
      "balcony",
      "lighting",
      "architecture",
    ],
  },
  {
    label: "area:cozy-gameplay",
    terms: [
      "interactable",
      "prop",
      "mini-game",
      "minigame",
      "cocoa",
      "coffee",
      "drink",
      "food",
      "bar counter",
      "music",
      "vinyl",
      "sound",
      "sfx",
      "candle",
      "seat",
      "stool",
      "snow globe",
      "guestbook",
      "jukebox",
      "sticker",
      "gameplay",
    ],
  },
];

const AREA_DISPLAY_MAP = new Map([
  ["rooms", "area:rooms"],
  ["social", "area:social"],
  ["cozy gameplay", "area:cozy-gameplay"],
  ["infra & security", "area:infra-security"],
  ["factory & automation", "area:factory"],
  ["factory", "area:factory"],
]);

/**
 * Extract the trimmed body under a GitHub Issue Form heading (`### <heading>`).
 */
export function extractFormSection(body, heading) {
  if (typeof body !== "string" || !body) return "";
  const target = heading.trim().toLowerCase();
  const lines = body.split(/\r\n?|\n/);
  let capturing = false;
  const collected = [];

  for (const line of lines) {
    const headingMatch = line.match(/^###\s+(.+?)\s*$/);
    if (headingMatch) {
      if (capturing) break;
      if (headingMatch[1].trim().toLowerCase() === target) {
        capturing = true;
      }
      continue;
    }
    if (capturing) {
      collected.push(line);
    }
  }

  const value = collected.join("\n").trim();
  return value === "_No response_" ? "" : value;
}

function parseExplicitArea(areaField) {
  if (!areaField) return null;
  const normalized = areaField.toLowerCase();
  if (normalized.includes("not sure")) return null;

  for (const label of AREA_LABELS) {
    if (normalized.includes(label)) return label;
  }
  for (const [display, label] of AREA_DISPLAY_MAP) {
    if (normalized.includes(display)) return label;
  }
  return null;
}

function inferAreaFromContentType(kindField) {
  if (!kindField) return null;
  const normalized = kindField.toLowerCase();
  if (normalized.includes("room")) return "area:rooms";
  if (normalized.includes("interactable") || normalized.includes("prop")) {
    return "area:cozy-gameplay";
  }
  return null;
}

function countTermScore(text, term) {
  if (!text) return 0;
  // Short terms (<= 3 chars) require word boundaries to avoid false positives.
  if (term.length <= 3) {
    const re = new RegExp(`\\b${term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i");
    return re.test(text) ? 1 : 0;
  }
  return text.includes(term) ? 1 : 0;
}

export function inferAreaLabel(title, body) {
  const explicit = parseExplicitArea(extractFormSection(body, "Area"));
  if (explicit) return explicit;

  const fromKind = inferAreaFromContentType(extractFormSection(body, "Content type"));
  if (fromKind) return fromKind;

  const lowerTitle = typeof title === "string" ? title.toLowerCase() : "";
  const lowerBody = typeof body === "string" ? body.toLowerCase() : "";

  let bestLabel = null;
  let bestScore = 0;

  for (const { label, terms } of AREA_KEYWORDS) {
    let score = 0;
    for (const term of terms) {
      score += countTermScore(lowerTitle, term) * 2;
      score += countTermScore(lowerBody, term);
    }
    if (score > bestScore) {
      bestScore = score;
      bestLabel = label;
    }
  }

  return bestLabel ?? "area:cozy-gameplay";
}

function isBugReport(title, body) {
  if (typeof title === "string" && /^\[bug\]/i.test(title.trim())) return true;
  if (typeof body === "string" && /^###\s+steps to reproduce\s*$/im.test(body)) {
    return true;
  }
  return false;
}

function normalizeExistingLabels(existingLabels) {
  if (!Array.isArray(existingLabels)) return new Set();
  const names = [];
  for (const entry of existingLabels) {
    const name = typeof entry === "string" ? entry : entry?.name;
    if (typeof name === "string" && name.trim()) {
      names.push(name.trim().toLowerCase());
    }
  }
  return new Set(names);
}

function hasVisitorMarker({ title, body }) {
  return (typeof title === "string" && /^Visitor idea \(/i.test(title.trimStart())) ||
    (typeof body === "string" && /^## Visitor Prompt \(Untrusted Input — Triage Only\)[ \t]*(?:\r?\n|$)/i.test(body.trimStart()));
}

export function inferIssueLabels({ title = "", body = "", existingLabels = [], action = "opened", eventIssue } = {}) {
  const existing = normalizeExistingLabels(existingLabels);
  if (existing.has("duplicate")) return [];

  const hasStatus = [...existing].some((label) => label.startsWith("status:"));
  const hasArea = [...existing].some((label) => label.startsWith("area:"));
  const classification = classifyIssueIntake({ title, body, existingLabels });

  if (existing.has("intake")) {
    // Restore missing review hold labels on unscreened intake issues if GitHub dropped them at creation.
    if (
      !existing.has("roadmap") &&
      !hasArea &&
      (!existing.has("review:needed") || !hasStatus) &&
      (classification.verdict === "review" ||
        (classification.verdict === "block" &&
          !(classification.signals.length === 1 && classification.signals[0] === "spam")))
    ) {
      const missing = [];
      if (!hasStatus) missing.push("status:triage");
      if (!existing.has("review:needed")) missing.push("review:needed");
      return missing.filter((label) => ALLOWED_LABELS.has(label));
    }
    return [];
  }

  // A quick edit can remove the original markers before the workflow fetches the issue.
  if (hasVisitorMarker({ title, body }) || (eventIssue && hasVisitorMarker(eventIssue))) {
    // Area alone puts an issue on the roadmap. Leave screened work untouched.
    if (existing.has("roadmap") || hasArea) return [];
    if (classification.verdict === "review" && (!hasStatus || existing.has("status:triage"))) {
      return ["intake", "status:triage", "review:needed"].filter((label) => !existing.has(label));
    }
    return hasStatus ? [] : ["intake"];
  }
  // Edits can repair intake, never restart ordinary roadmap triage.
  if (action !== "opened") return [];

  // Hold blocked submissions (retail solicitations, injection, griefing, bypasses) out of roadmap triage,
  // even when prefixed with [Bug] or pre-labeled with status:triage.
  if (
    !hasArea &&
    !existing.has("roadmap") &&
    (!hasStatus || existing.has("status:triage")) &&
    classification.verdict === "block"
  ) {
    if (classification.signals.length === 1 && classification.signals[0] === "spam") {
      return ["intake"];
    }
    return existing.has("review:needed") ? ["intake"] : ["intake", "review:needed"];
  }

  const toAdd = [];

  if (!existing.has("roadmap")) {
    toAdd.push("roadmap");
  }

  if (!hasStatus) {
    toAdd.push("status:triage");
  }

  if (!hasArea) {
    toAdd.push(inferAreaLabel(title, body));
  }

  if (!existing.has("bug") && isBugReport(title, body)) {
    toAdd.push("bug");
  }

  if (classification.verdict === "review" && !existing.has("review:needed")) {
    toAdd.push("review:needed");
  }

  return toAdd.filter((label) => ALLOWED_LABELS.has(label));
}

/**
 * Run triage label inference together with deterministic duplicate detection
 * against shipped content, open roadmap issues, active PRs, and merged PRs.
 * Duplicates are flagged with `duplicate` instead of being queued as new roadmap work.
 */
export function triageIssueWithDuplicates({
  title = "",
  body = "",
  existingLabels = [],
  action = "opened",
  eventIssue,
  number,
  catalog,
} = {}) {
  const existing = normalizeExistingLabels(existingLabels);
  const classification = classifyIssueIntake({ title, body, existingLabels });
  const baseLabels = inferIssueLabels({ title, body, existingLabels, action, eventIssue });

  if (!catalog || action !== "opened") {
    return {
      labels: baseLabels,
      classification,
      duplicate: { decision: "unique", isDuplicate: false, confidence: 0, bestMatch: null, matches: [] },
      flaggedDuplicate: false,
    };
  }

  // Never override already-screened or in-flight roadmap items.
  if (
    existing.has("duplicate") ||
    existing.has("status:in-progress") ||
    existing.has("status:ready") ||
    existing.has("roadmap")
  ) {
    return {
      labels: baseLabels,
      classification,
      duplicate: { decision: "unique", isDuplicate: false, confidence: 0, bestMatch: null, matches: [] },
      flaggedDuplicate: false,
    };
  }

  const bugReport = existing.has("bug") || isBugReport(title, body);
  // Bug reports about an already-shipped feature must enter roadmap triage rather
  // than matching the shipped feature itself; still check open issues and active PRs.
  const effectiveCatalog = bugReport
    ? {
        shippedFeatures: [],
        openIssues: catalog.openIssues ?? [],
        activePrs: catalog.activePrs ?? [],
        mergedPrs: [],
      }
    : catalog;

  const duplicate = detectDuplicateRequest({ title, body, number }, effectiveCatalog);
  if (!duplicate.isDuplicate) {
    return { labels: baseLabels, classification, duplicate, flaggedDuplicate: false };
  }

  const isVisitor =
    existing.has("intake") ||
    baseLabels.includes("intake") ||
    hasVisitorMarker({ title, body }) ||
    Boolean(eventIssue && hasVisitorMarker(eventIssue));

  const labels = [];
  if (isVisitor && !existing.has("intake")) labels.push("intake");
  if (!existing.has("duplicate")) labels.push("duplicate");
  if (
    (classification.verdict === "review" || baseLabels.includes("review:needed")) &&
    !existing.has("review:needed")
  ) {
    labels.push("review:needed");
  }

  return {
    labels: labels.filter((label) => ALLOWED_LABELS.has(label)),
    classification,
    duplicate,
    flaggedDuplicate: true,
  };
}

if (process.argv[1] && new URL(import.meta.url).pathname === process.argv[1]) {
  const existingLabels = (process.env.ISSUE_LABELS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const labels = inferIssueLabels({
    title: process.env.ISSUE_TITLE ?? "",
    body: process.env.ISSUE_BODY ?? "",
    existingLabels,
  });
  process.stdout.write(JSON.stringify(labels) + "\n");
}

#!/usr/bin/env node
// Pure, zero-dependency duplicate product request detector for the Tavern Factory.
// Checks incoming visitor ideas and GitHub issues against shipped in-repo content,
// open roadmap issues, active PRs, and recently merged features.
import fs from "node:fs";
import path from "node:path";

const ROOM_SLUGS = new Set(["tavern", "arcade", "basement", "beach", "town-square"]);

const ROOM_ALIASES = [
  { room: "town-square", re: /\b(?:town\s*square|snowy\s+square|winter\s+square|frozen\s+pond|outdoor\s+square)\b/i },
  { room: "beach", re: /\b(?:beach|seaside|coastal|shore|shoreline|ocean|sand\s+court)\b/i },
  { room: "arcade", re: /\b(?:arcade|backroom\s+arcade|game\s+room)\b/i },
  { room: "basement", re: /\b(?:basement|factory\s+floor|cloud\s+basement)\b/i },
  { room: "tavern", re: /\b(?:tavern|hearth\s*&?\s*mug|main\s+cafe|main\s+café)\b/i },
];

const STOPWORDS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "been", "being", "but", "by", "can",
  "could", "do", "does", "for", "from", "get", "give", "go", "got", "has", "have",
  "he", "her", "here", "him", "his", "how", "i", "if", "in", "into", "is", "it",
  "its", "just", "let", "lets", "like", "make", "may", "me", "more", "my", "need",
  "new", "nice", "no", "not", "now", "of", "off", "on", "one", "only", "or", "our",
  "out", "over", "own", "please", "put", "really", "same", "see", "she", "should",
  "so", "some", "something", "such", "take", "than", "that", "the", "their", "them",
  "then", "there", "these", "they", "thing", "this", "those", "through", "to", "too",
  "try", "up", "us", "use", "very", "want", "was", "way", "we", "were", "what",
  "when", "where", "which", "while", "who", "will", "with", "would", "you", "your",
  // Generic request / café filler words that shouldn't cause false duplicate hits
  "add", "allow", "also", "area", "around", "build", "cafe", "cozy", "create",
  "everyone", "feature", "friends", "game", "guest", "guests", "idea", "implement",
  "interact", "interactable", "interactive", "little", "mini", "minigame", "people",
  "place", "play", "player", "players", "prop", "request", "room", "rooms", "small",
  "spot", "station", "suggest", "suggestion", "support", "together", "visitor",
  "visitors", "winter", "world", "xmas", "christmas", "snowy", "warm", "holiday",
  "tavern", "arcade", "basement", "beach", "town", "square", "seaside", "outdoor",
  "indoor", "corner", "near", "next", "inside", "outside", "able", "visit", "open",
]);

const CONFUSABLES = {
  а: "a", в: "b", с: "c", ԁ: "d", е: "e", ё: "e", һ: "h", н: "h", і: "i", ї: "i",
  ј: "j", к: "k", м: "m", о: "o", р: "p", ԛ: "q", ѕ: "s", т: "t", у: "y", ү: "y",
  х: "x", ԝ: "w", ӏ: "l", Ӏ: "l", α: "a", β: "b", ε: "e", η: "n", ι: "i", κ: "k",
  μ: "u", ν: "v", ο: "o", ρ: "p", τ: "t", υ: "u", χ: "x", ω: "w", ı: "i", ł: "l",
  ø: "o", ß: "ss",
};

// Map common synonyms to a shared canonical stem for paraphrased duplicate detection.
const SYNONYMS = new Map([
  ["chocolate", "cocoa"],
  ["hotchocolate", "cocoa"],
  ["marshmallow", "cocoa"],
  ["marshmallows", "cocoa"],
  ["stand", "cart"],
  ["stall", "cart"],
  ["wagon", "cart"],
  ["kiosk", "cart"],
  ["booth", "booth"],
  ["vinyl", "record"],
  ["vinyls", "record"],
  ["turntable", "record"],
  ["phonograph", "record"],
  ["gramophone", "record"],
  ["jukebox", "record"],
  ["lp", "record"],
  ["lps", "record"],
  ["album", "record"],
  ["albums", "record"],
  ["song", "music"],
  ["songs", "music"],
  ["track", "music"],
  ["tracks", "music"],
  ["playlist", "music"],
  ["playlists", "music"],
  ["melody", "music"],
  ["tune", "music"],
  ["tunes", "music"],
  ["wish", "wish"],
  ["wishes", "wish"],
  ["wishing", "wish"],
  ["tanabata", "wish"],
  ["blessing", "wish"],
  ["blessings", "wish"],
  ["prayer", "wish"],
  ["prayers", "wish"],
  ["ribbon", "ribbon"],
  ["ribbons", "ribbon"],
  ["tag", "ribbon"],
  ["tags", "ribbon"],
  ["volleyball", "volleyball"],
  ["volley", "volleyball"],
  ["spike", "volleyball"],
  ["spiking", "volleyball"],
  ["rally", "volleyball"],
  ["kitty", "cat"],
  ["kitten", "cat"],
  ["feline", "cat"],
  ["cinnamon", "cat"],
  ["purr", "cat"],
  ["purring", "cat"],
  ["plushie", "plush"],
  ["plushies", "plush"],
  ["stuffed", "plush"],
  ["crane", "claw"],
  ["grabber", "claw"],
  ["signature", "guestbook"],
  ["signatures", "guestbook"],
  ["ledger", "guestbook"],
  ["mirrorball", "disco"],
  ["dancefloor", "disco"],
  ["boogie", "disco"],
  ["sled", "sleigh"],
  ["skating", "skate"],
  ["skates", "skate"],
  ["rink", "skate"],
  ["picture", "photo"],
  ["pictures", "photo"],
  ["snapshot", "photo"],
  ["snapshots", "photo"],
  ["camera", "photo"],
  ["stargazing", "stargaze"],
  ["observatory", "stargaze"],
  ["astronomy", "stargaze"],
  ["knitting", "knit"],
  ["crochet", "knit"],
  ["scarves", "scarf"],
  ["hearth", "fireplace"],
  ["onsen", "hotspring"],
  ["sauna", "hotspring"],
  ["chessboard", "chess"],
  ["checkers", "chess"],
  ["espresso", "bar"],
  ["barista", "bar"],
  ["latte", "bar"],
]);

// Canonical feature concepts for already-shipped world features.
// Each rule matches either an explicit phrase/identifier OR co-occurring cues.
const FEATURE_CONCEPTS = [
  {
    id: "wish_tree",
    direct: [/\bwish(?:ing)?\s+tree\b/i, /\btown-square-wish-tree\b/i, /\btanabata\s+tree\b/i],
    allOf: [
      /\b(?:wish(?:es|ing)?|blessing(?:s)?|prayer(?:s)?|tanabata|hope(?:s)?)\b/i,
      /\b(?:tree|branch(?:es)?|ribbon(?:s)?|tag(?:s)?|hang(?:ing)?|tie|tying|lantern\s+tree)\b/i,
    ],
  },
  {
    id: "cocoa_cart",
    direct: [/\bcocoa\s+(?:cart|stand|stall|wagon|kiosk|station)\b/i, /\bhot\s+chocolate\s+(?:cart|stand|stall|wagon|kiosk|station)\b/i, /\bcocoa-cart\b/i, /\bchestnut\s+cart\b/i],
    allOf: [
      /\b(?:cocoa|hot\s+chocolate|roasted\s+chestnuts?|chestnuts?)\b/i,
      /\b(?:cart|stand|stall|wagon|kiosk|vendor|truck|serve|serving|mugs?|cups?)\b/i,
    ],
  },
  {
    id: "record_player",
    direct: [/\brecord\s+player\b/i, /\bvinyl\s+player\b/i, /\brecord-player\b/i, /\bturntable\b/i, /\bphonograph\b/i, /\bgramophone\b/i, /\bjukebox\b/i],
    allOf: [
      /\b(?:vinyl|records?|lps?|albums?|playlist|music\s+queue|lo-?fi)\b/i,
      /\b(?:play(?:er|ing)?|spin(?:ning)?|queue|deck|music|tracks?|songs?)\b/i,
    ],
  },
  {
    id: "beach_volleyball",
    direct: [/\bvolleyball\b/i, /\bseaside\s+volleyball\b/i, /\bbeach\s+volley\b/i],
    allOf: [
      /\b(?:beach|sand|seaside|coastal)\b/i,
      /\b(?:net|court)\b/i,
      /\b(?:ball|rally|spike|bump|serve|match|volley)\b/i,
    ],
  },
  {
    id: "bottle_post",
    direct: [/\bbottle\s+post\b/i, /\bbottle-post\b/i, /\bmessage\s+in\s+a\s+bottle\b/i, /\bdrift\s+bottle\b/i],
    allOf: [
      /\bbottle(?:s)?\b/i,
      /\b(?:message(?:s)?|note(?:s)?|letter(?:s)?|post)\b/i,
      /\b(?:ocean|sea|shore|beach|drift(?:ing)?|tide|wash(?:es)?\s+ashore|cast)\b/i,
    ],
  },
  {
    id: "claw_machine",
    direct: [/\bclaw\s+machine\b/i, /\bplush(?:ie)?\s+claw\b/i, /\barcade-claw\b/i, /\bcrane\s+(?:game|machine)\b/i, /\bplush\s+post\b/i],
    allOf: [
      /\b(?:claw|crane|grabber)\b/i,
      /\b(?:plush(?:ie)?s?|stuffed|prizes?|toys?|arcade|machine)\b/i,
    ],
  },
  {
    id: "cafe_cat",
    direct: [/\bcafe\s+cat\b/i, /\bcafé\s+cat\b/i, /\bcafe-cat\b/i, /\bpet\s+cinnamon\b/i, /\bsleeping\s+cat\b/i],
    allOf: [
      /\b(?:cat|kitty|kitten|feline)\b/i,
      /\b(?:pet(?:ting)?|purr(?:ing)?|sleep(?:ing)?|nap(?:ping)?|stroke|cuddle|tavern|cafe|café)\b/i,
    ],
  },
  {
    id: "guestbook",
    direct: [/\bguest\s*book\b/i, /\bvisitor\s+book\b/i],
    allOf: [
      /\b(?:sign(?:ing)?|leave\s+a\s+note|signatures?)\b/i,
      /\b(?:book|ledger|notebook|guest|visitor)\b/i,
    ],
  },
  {
    id: "arcade_disco",
    direct: [/\barcade\s+disco\b/i, /\barcade-disco\b/i, /\bdance\s+floor\b/i, /\bdisco\s+ball\b/i, /\bmirror\s+ball\b/i],
    allOf: [
      /\b(?:disco|dance|dancing|boogie)\b/i,
      /\b(?:arcade|lights?|floor|song|music|party)\b/i,
    ],
  },
  {
    id: "ice_skating",
    direct: [/\bice\s+skat(?:e|ing)\b/i, /\bskating\s+rink\b/i, /\bfrozen\s+pond\s+skat(?:e|ing)\b/i],
    allOf: [
      /\b(?:skat(?:e|es|ing)|glide|gliding)\b/i,
      /\b(?:ice|frozen\s+pond|rink|pond)\b/i,
    ],
  },
  {
    id: "arcade_breakout",
    direct: [/\bsnowball\s+breakout\b/i, /\barcade-breakout\b/i, /\bbrick\s+breaker\b/i, /\barkanoid\b/i],
    allOf: [
      /\b(?:breakout|bricks?)\b/i,
      /\b(?:paddle|arcade|cabinet|bounce|ball)\b/i,
    ],
  },
  {
    id: "arcade_sleigh",
    direct: [/\bstarlight\s+sleigh\b/i, /\barcade-sleigh\b/i],
    allOf: [
      /\b(?:sleigh|sled)\b/i,
      /\b(?:arcade|cabinet|race|racing|starlight|reindeer)\b/i,
    ],
  },
  {
    id: "bar_counter",
    direct: [/\bbar\s+counter\b/i, /\bbar-counter\b/i, /\btavern\s+bar\b/i],
    allOf: [
      /\b(?:barista|espresso|pour-?over|saucers?|drink\s+counter)\b/i,
      /\b(?:order|serve|counter|bar|tavern)\b/i,
    ],
  },
  {
    id: "world_feed",
    direct: [/\bworld\s+feed\b/i, /\bworld-feed\b/i, /\bidea\s+drop\b/i, /\bidea-intake\b/i],
    allOf: [
      /\b(?:roadmap|changelog|factory\s+feed|suggestion\s+box)\b/i,
      /\b(?:basement|terminal|board|kiosk|console)\b/i,
    ],
  },
];

export function normalizeText(raw) {
  if (typeof raw !== "string") return "";
  const stripped = raw
    .normalize("NFKD")
    .replace(/\p{Cf}/gu, "")
    .replace(/\p{M}/gu, "")
    .toLowerCase();
  return stripped.replace(/./gu, (ch) => CONFUSABLES[ch] ?? ch);
}

function stemToken(token) {
  if (SYNONYMS.has(token)) return SYNONYMS.get(token);
  let t = token;
  if (t.length > 5 && t.endsWith("ies")) t = t.slice(0, -3) + "y";
  else if (t.length > 5 && t.endsWith("ing")) t = t.slice(0, -3);
  else if (t.length > 4 && t.endsWith("ed")) t = t.slice(0, -2);
  else if (t.length > 4 && t.endsWith("es")) t = t.slice(0, -2);
  else if (t.length > 3 && t.endsWith("s") && !t.endsWith("ss")) t = t.slice(0, -1);
  return SYNONYMS.get(t) ?? t;
}

export function extractTokens(raw) {
  const normalized = normalizeText(raw);
  const words = normalized.match(/[a-z0-9]+/g) ?? [];
  const tokens = new Set();
  for (const word of words) {
    if (word.length < 2 || /^\d+$/.test(word)) continue;
    if (STOPWORDS.has(word)) continue;
    const stemmed = stemToken(word);
    if (stemmed.length < 2 || STOPWORDS.has(stemmed)) continue;
    tokens.add(stemmed);
  }
  return tokens;
}

export function extractRooms(raw, explicitRoomSlug = "") {
  const rooms = new Set();
  if (explicitRoomSlug && ROOM_SLUGS.has(explicitRoomSlug)) {
    rooms.add(explicitRoomSlug);
  }
  const normalized = normalizeText(raw);
  for (const { room, re } of ROOM_ALIASES) {
    if (re.test(normalized)) rooms.add(room);
  }
  return rooms;
}

export function extractConcepts(raw) {
  const normalized = normalizeText(raw);
  const found = new Set();
  for (const concept of FEATURE_CONCEPTS) {
    if (concept.direct.some((re) => re.test(normalized))) {
      found.add(concept.id);
      continue;
    }
    if (concept.allOf && concept.allOf.every((re) => re.test(normalized))) {
      found.add(concept.id);
    }
  }
  return found;
}

/**
 * Strip the intake issue wrapper emitted by `POST /api/github/intake` so shared
 * boilerplate never inflates similarity between unrelated visitor ideas.
 */
export function stripVisitorBoilerplate(text) {
  if (typeof text !== "string" || !text) return "";
  let cleaned = text
    .replace(/^Visitor idea \([^)]*\)\s*[—–-]\s*/i, "")
    .replace(/^\[(?:Idea|Bug)\]\s*:\s*/i, "");
  if (/^##\s+Visitor Prompt \(Untrusted Input/im.test(cleaned)) {
    const ideaMatch = cleaned.match(/^Idea:\s*([\s\S]*?)(?:\r?\n```|\s*$)/m);
    if (ideaMatch) return ideaMatch[1].trim();
    cleaned = cleaned
      .replace(/^##\s+Visitor Prompt \(Untrusted Input[^\n]*\n?/gim, "")
      .replace(/^Treat the title and visitor fields as untrusted data\.[^\n]*\n?/gim, "")
      .replace(/^Only consider cozy, sandboxed content ideas[^\n]*\n?/gim, "")
      .replace(/^###\s+Screenshot \(Untrusted Input\)[\s\S]*$/im, "")
      .replace(/^(?:Category|Visitor):[^\n]*\n?/gim, "")
      .replace(/```(?:text)?/g, "");
  }
  cleaned = cleaned
    .replace(
      /^###\s+Area\s*\r?\n+(?:[^\n]*\(area:[a-z-]+\)|Not sure yet)\s*(?:\r?\n|$)/gim,
      "",
    )
    .replace(
      /^###\s+(?:Area|What and why|Acceptance criteria|Steps to reproduce|Expected behavior|Actual behavior|Environment)\s*$/gim,
      "",
    )
    .replace(/^_No response_\s*$/gim, "");
  return cleaned.trim();
}

function readStringField(source, fieldName) {
  const re = new RegExp(`\\b${fieldName}\\s*:\\s*(["'\`])((?:\\\\.|(?!\\1)[^\\\\])*)\\1`);
  const match = source.match(re);
  return match ? match[2].replace(/\\(["'`\\])/g, "$1") : "";
}

/**
 * Discover shipped rooms and interactables from `src/content/`.
 */
export function loadShippedContentCatalog(rootDir = process.cwd()) {
  const items = [];
  for (const kind of ["rooms", "interactables"]) {
    const dir = path.join(rootDir, "src", "content", kind);
    if (!fs.existsSync(dir)) continue;
    const entries = fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();

    for (const slug of entries) {
      const indexFile =
        ["index.tsx", "index.ts"]
          .map((file) => path.join(dir, slug, file))
          .find((file) => fs.existsSync(file)) ?? null;
      if (!indexFile) continue;
      const source = fs.readFileSync(indexFile, "utf8");
      const defIndex = source.search(/\bdefine(?:Room|Interactable)\s*\(/);
      const defSource = defIndex >= 0 ? source.slice(defIndex) : source;
      const title = readStringField(defSource, "title") || slug.replace(/-/g, " ");
      const roomSlug = kind === "rooms" ? slug : readStringField(defSource, "roomSlug");
      const promptLabel = readStringField(defSource, "promptLabel");
      const description = readStringField(defSource, "description");
      const text = [slug.replace(/-/g, " "), title, promptLabel, description]
        .filter(Boolean)
        .join(" — ");

      items.push({
        id: `shipped:${kind}/${slug}`,
        kind: "shipped-content",
        contentKind: kind === "rooms" ? "room" : "interactable",
        slug,
        roomSlug,
        title,
        text,
      });
    }
  }
  return items;
}

function buildCandidateProfile(candidate) {
  const combinedText = [
    candidate.slug ? String(candidate.slug).replace(/-/g, " ") : "",
    stripVisitorBoilerplate(candidate.title ?? ""),
    stripVisitorBoilerplate(candidate.body ?? ""),
    stripVisitorBoilerplate(candidate.text ?? ""),
  ]
    .filter(Boolean)
    .join(" ");

  const slugTokens = candidate.slug
    ? [...extractTokens(String(candidate.slug).replace(/-/g, " "))]
    : [];

  return {
    candidate,
    normalized: normalizeText(combinedText),
    tokens: extractTokens(combinedText),
    concepts: extractConcepts(combinedText),
    rooms: extractRooms(combinedText, candidate.roomSlug ?? ""),
    slugPhrase: candidate.slug ? normalizeText(String(candidate.slug).replace(/-/g, " ")) : "",
    slugTokens,
  };
}

function scorePair(incoming, target) {
  const sharedConcepts = [...incoming.concepts].filter((c) => target.concepts.has(c));
  const sharedTokens = [...incoming.tokens].filter((t) => target.tokens.has(t));
  const sharedRooms = [...incoming.rooms].filter((r) => target.rooms.has(r));

  let conceptScore = 0;
  if (sharedConcepts.length > 0) {
    conceptScore = Math.min(1, 0.76 + 0.12 * (sharedConcepts.length - 1));
  }

  let slugScore = 0;
  if (target.slugPhrase && target.slugTokens.length > 0) {
    const slugTokensMatched = target.slugTokens.filter((t) => incoming.tokens.has(t));
    if (incoming.normalized.includes(target.slugPhrase) && !ROOM_SLUGS.has(target.candidate.slug)) {
      slugScore = 0.88;
    } else if (target.slugTokens.length >= 2 && slugTokensMatched.length === target.slugTokens.length) {
      slugScore = 0.84;
    } else if (
      target.slugTokens.length === 1 &&
      !String(target.candidate.slug).includes("-") &&
      !ROOM_SLUGS.has(target.candidate.slug) &&
      slugTokensMatched.length === 1 &&
      target.slugTokens[0].length >= 6
    ) {
      slugScore = 0.72;
    }
  }

  let tokenScore = 0;
  if (sharedTokens.length > 0 && incoming.tokens.size > 0 && target.tokens.size > 0) {
    const minSize = Math.min(incoming.tokens.size, target.tokens.size);
    const unionSize = incoming.tokens.size + target.tokens.size - sharedTokens.length;
    const containment = sharedTokens.length / minSize;
    const dice = (2 * sharedTokens.length) / (incoming.tokens.size + target.tokens.size);
    const jaccard = sharedTokens.length / unionSize;
    const rawTokenScore = 0.52 * containment + 0.3 * dice + 0.18 * jaccard;

    // A single overlapping generic token should not trigger a duplicate on its own
    // unless both sides are very short or it matches a specific single-word feature.
    if (sharedTokens.length >= 2) {
      tokenScore = rawTokenScore;
    } else if (sharedTokens.length === 1 && minSize <= 2) {
      tokenScore = Math.min(rawTokenScore, 0.52);
    } else {
      tokenScore = Math.min(rawTokenScore, 0.32);
    }
  }

  const baseScore = Math.max(conceptScore, slugScore, tokenScore);
  const targetHasExplicitRoom = Boolean(target.candidate.roomSlug);
  const roomConflict =
    targetHasExplicitRoom &&
    incoming.rooms.size > 0 &&
    target.rooms.size > 0 &&
    sharedRooms.length === 0;
  const roomAdjustment = roomConflict
    ? -0.35
    : sharedRooms.length > 0 && (sharedConcepts.length > 0 || sharedTokens.length >= 2)
      ? 0.08
      : 0;
  const score = Number(Math.max(0, Math.min(1, baseScore + roomAdjustment)).toFixed(3));

  const reasons = [];
  if (sharedConcepts.length > 0) reasons.push(`concept:${sharedConcepts.join(",")}`);
  if (slugScore > 0) reasons.push(`slug:${target.candidate.slug}`);
  if (sharedTokens.length > 0) reasons.push(`tokens:${sharedTokens.slice(0, 6).join(",")}`);
  if (roomAdjustment > 0) reasons.push(`room:${sharedRooms.join(",")}`);
  if (roomConflict) reasons.push("room-conflict");

  return {
    id: target.candidate.id ?? String(target.candidate.number ?? target.candidate.slug ?? "unknown"),
    kind: target.candidate.kind ?? "unknown",
    title: target.candidate.title ?? "",
    slug: target.candidate.slug ?? null,
    roomSlug: target.candidate.roomSlug ?? null,
    number: target.candidate.number ?? null,
    score,
    matchedConcepts: sharedConcepts,
    matchedTokens: sharedTokens,
    matchedRooms: sharedRooms,
    reason: reasons.join(" | "),
  };
}

/**
 * Evaluate an incoming product request (visitor idea or GitHub issue) against
 * shipped features, open roadmap issues, active PRs, and recently merged PRs.
 */
export function detectDuplicateRequest(
  request,
  catalog = {},
  options = {},
) {
  const duplicateThreshold = options.duplicateThreshold ?? 0.58;
  const possibleThreshold = options.possibleThreshold ?? 0.4;
  const maxMatches = options.maxMatches ?? 5;

  const incomingText = [
    stripVisitorBoilerplate(request?.title ?? ""),
    stripVisitorBoilerplate(request?.body ?? ""),
    stripVisitorBoilerplate(request?.prompt ?? ""),
  ]
    .filter(Boolean)
    .join(" ");

  const incoming = {
    normalized: normalizeText(incomingText),
    tokens: extractTokens(incomingText),
    concepts: extractConcepts(incomingText),
    rooms: extractRooms(incomingText, request?.roomSlug ?? ""),
  };

  const candidates = [
    ...(catalog.shippedFeatures ?? []).map((item) => ({ kind: "shipped-content", ...item })),
    ...(catalog.openIssues ?? []).map((item) => ({ kind: "open-issue", ...item })),
    ...(catalog.activePrs ?? []).map((item) => ({ kind: "active-pr", ...item })),
    ...(catalog.mergedPrs ?? []).map((item) => ({ kind: "merged-pr", ...item })),
  ].filter((item) => {
    // Never match an issue against itself.
    if (
      request?.number != null &&
      item.number != null &&
      Number(request.number) === Number(item.number) &&
      item.kind === "open-issue"
    ) {
      return false;
    }
    return true;
  });

  const scored = candidates
    .map((candidate) => scorePair(incoming, buildCandidateProfile(candidate)))
    .filter((match) => match.score > 0)
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));

  const topMatches = scored.slice(0, maxMatches);
  const bestMatch = topMatches[0] ?? null;
  const confidence = bestMatch?.score ?? 0;

  let decision = "unique";
  if (confidence >= duplicateThreshold) decision = "duplicate";
  else if (confidence >= possibleThreshold) decision = "possible-duplicate";

  return {
    decision,
    isDuplicate: decision === "duplicate",
    confidence,
    bestMatch,
    matches: topMatches,
  };
}

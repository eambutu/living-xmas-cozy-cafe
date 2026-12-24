export interface HelpTopic {
  id: string;
  title: string;
  chip: string;
  sampleQuestion: string;
  answer: string;
  phrases: readonly string[];
  keywords: readonly string[];
  related?: readonly string[];
}

export type HelpResult =
  | { kind: "overview"; topics: readonly HelpTopic[] }
  | { kind: "answer"; question: string; topic: HelpTopic; related: readonly HelpTopic[] }
  | { kind: "no-match"; question: string; suggestions: readonly HelpTopic[] };

export const HELP_TOPICS: readonly HelpTopic[] = [
  {
    id: "avatar-name",
    title: "Rename your avatar or add a GitHub username",
    chip: "Avatar & GitHub name",
    sampleQuestion: "How do I add my GitHub username to my avatar?",
    answer:
      "Click or tap your character pill in the top-right corner to open Your character (Dressing room). Type your GitHub username (or any display name) in Display name and press Save—it appears on your avatar's nametag. You can also swap your character, hat, top, and accessory there.",
    phrases: [
      "github username",
      "github handle",
      "github name",
      "username to my avatar",
      "name on my avatar",
      "display name",
      "change my name",
      "rename my avatar",
      "change character",
      "change outfit",
      "dressing room",
    ],
    keywords: [
      "avatar",
      "username",
      "handle",
      "rename",
      "name",
      "nametag",
      "nickname",
      "character",
      "outfit",
      "hat",
      "top",
      "accessory",
      "clothes",
      "appearance",
      "skin",
      "github",
    ],
    related: ["github-signin", "emotes-seats"],
  },
  {
    id: "github-signin",
    title: "Sign in or out with GitHub",
    chip: "GitHub sign-in",
    sampleQuestion: "How do I sign in with GitHub?",
    answer:
      "GitHub sign-in is optional and separate from your avatar's display name. Open /change (Idea Drop) or /factory (World Feed) and select Sign in with GitHub to submit ideas or comment on issues under your GitHub account. You can disconnect anytime from Menu → Sign out of GitHub.",
    phrases: [
      "sign in with github",
      "sign out of github",
      "connect github",
      "github account",
      "github login",
      "log in with github",
      "disconnect github",
    ],
    keywords: [
      "github",
      "signin",
      "sign",
      "login",
      "logout",
      "signout",
      "oauth",
      "account",
      "comment",
    ],
    related: ["avatar-name", "ideas-factory"],
  },
  {
    id: "rooms",
    title: "Explore rooms and use the Room map",
    chip: "Rooms & map",
    sampleQuestion: "How do I switch rooms?",
    answer:
      "Walk up to any doorway and press E (or tap its prompt) to step through, or open Menu in the top-left corner and choose Rooms or Map to travel directly to another room.",
    phrases: [
      "switch room",
      "change room",
      "other rooms",
      "another room",
      "different room",
      "move to a new room",
      "go to a new room",
      "room map",
      "go to basement",
      "go to arcade",
      "go to beach",
    ],
    keywords: [
      "room",
      "map",
      "door",
      "portal",
      "travel",
      "teleport",
      "basement",
      "arcade",
      "beach",
      "tavern",
      "rink",
      "tennis",
      "square",
    ],
    related: ["controls", "ideas-factory"],
  },
  {
    id: "chat-dm",
    title: "Spatial chat, mentions, stickers, and private DMs",
    chip: "Chat & DMs",
    sampleQuestion: "How do I send a private message?",
    answer:
      "Press Enter or tap the Chat bar to talk with guests within 12m; type @ to mention someone, tap the sticker button for stickers, or click a chat bubble to react. For private 1-on-1 DMs, open Guests in the top-right and select a guest.",
    phrases: [
      "private message",
      "direct message",
      "send a dm",
      "mention someone",
      "chat bubble",
      "react to chat",
      "slash commands",
    ],
    keywords: [
      "chat",
      "dm",
      "dms",
      "whisper",
      "message",
      "mention",
      "sticker",
      "react",
      "reaction",
      "emoji",
      "command",
      "slash",
    ],
    related: ["voice", "privacy-guests"],
  },
  {
    id: "voice",
    title: "Use proximity voice chat",
    chip: "Voice chat",
    sampleQuestion: "How do I turn on voice chat?",
    answer:
      "Use the Voice button in the top-right corner to join proximity voice chat so nearby guests can hear you. You can switch between open mic and push-to-talk (Hold to talk on touch devices), mute everyone in the Voice panel, or mute individual guests from the Guests list.",
    phrases: [
      "voice chat",
      "push to talk",
      "hold to talk",
      "turn on mic",
      "proximity voice",
    ],
    keywords: [
      "voice",
      "mic",
      "microphone",
      "talk",
      "speak",
      "ptt",
      "audio",
      "hear",
    ],
    related: ["chat-dm", "privacy-guests"],
  },
  {
    id: "ideas-factory",
    title: "Suggest ideas (/change) and follow projects (/factory)",
    chip: "Ideas & Factory",
    sampleQuestion: "How do I suggest a new feature or room?",
    answer:
      "Type /change <your idea> in chat (or visit the Factory Idea Drop in the Basement) to submit a suggestion for the café. Type /factory to open the Basement World Feed and follow selected projects, or /factory mine to view your own requests.",
    phrases: [
      "suggest an idea",
      "suggest a change",
      "suggest a new room",
      "propose a new room",
      "propose a room",
      "propose an idea",
      "request a new room",
      "add a new room",
      "build a new room",
      "new feature",
      "idea drop",
      "world feed",
      "my tasks",
      "tavern factory",
    ],
    keywords: [
      "change",
      "idea",
      "suggest",
      "suggestion",
      "propose",
      "proposal",
      "request",
      "feature",
      "factory",
      "roadmap",
      "board",
      "triage",
      "submit",
      "contribute",
    ],
    related: ["github-signin", "rooms"],
  },
  {
    id: "controls",
    title: "Walking, camera, zoom, and first-person view",
    chip: "Controls & camera",
    sampleQuestion: "How do I switch to first-person view?",
    answer:
      "Walk with WASD (or arrow keys in third-person; hold Shift to sprint), double-click open floor, or drag the on-screen joystick on touch devices. Drag to look around (or use arrow keys in first-person), scroll/pinch or press +/− to zoom, and press F (or Menu → First-person view) to toggle first-person camera.",
    phrases: [
      "first person",
      "first-person",
      "how to walk",
      "how to move",
      "how to sprint",
      "look around",
      "zoom in",
      "zoom out",
      "keyboard shortcuts",
    ],
    keywords: [
      "walk",
      "move",
      "movement",
      "sprint",
      "run",
      "wasd",
      "controls",
      "shortcut",
      "camera",
      "zoom",
      "joystick",
      "pan",
      "turn",
    ],
    related: ["rooms", "emotes-seats"],
  },
  {
    id: "emotes-seats",
    title: "Emotes, sitting down, and seated activities",
    chip: "Emotes & seats",
    sampleQuestion: "How do I sit down or wave?",
    answer:
      "Tap the smile button near chat (or press M) to open the emote menu, or press 1–9 to play an emote like waving or laughing. Walk up to a chair, stool, or bench and press E (or tap its prompt) to sit; press R to start or put away a seated activity, and press Space to stand up.",
    phrases: [
      "sit down",
      "stand up",
      "seated activity",
      "play an emote",
      "emote menu",
      "emoji menu",
      "how to wave",
      "how to dance",
    ],
    keywords: [
      "emote",
      "emoji",
      "wave",
      "laugh",
      "dance",
      "smile",
      "sit",
      "seat",
      "chair",
      "stool",
      "bench",
      "stand",
      "laptop",
      "activity",
    ],
    related: ["drinks", "controls"],
  },
  {
    id: "drinks",
    title: "Order drinks, snacks, and sip or eat",
    chip: "Drinks & snacks",
    sampleQuestion: "How do I order cocoa or coffee?",
    answer:
      "Walk up to the bar counter or a serving station and press E (or tap its prompt) to order a drink or snack. Once it's ready, press C (or tap the prompt) to pick it up, sip, or eat.",
    phrases: [
      "order a drink",
      "get cocoa",
      "get coffee",
      "bar counter",
      "pick up",
    ],
    keywords: [
      "drink",
      "cocoa",
      "coffee",
      "tea",
      "espresso",
      "snack",
      "cake",
      "food",
      "eat",
      "sip",
      "order",
      "bar",
      "barista",
      "mug",
    ],
    related: ["emotes-seats", "rooms"],
  },
  {
    id: "weather",
    title: "Match room weather with /weather",
    chip: "Room weather",
    sampleQuestion: "How do I change the weather?",
    answer:
      "Type /weather on its own in chat (without typing a city name). If you grant browser location permission, the café checks your approximate local weather via Open-Meteo and updates the room's window weather to clear, cloudy, rain, or snow.",
    phrases: [
      "change the weather",
      "local weather",
      "room weather",
      "make it snow",
      "make it rain",
    ],
    keywords: [
      "weather",
      "rain",
      "snow",
      "cloudy",
      "clear",
      "window",
      "forecast",
      "location",
    ],
    related: ["controls", "rooms"],
  },
  {
    id: "privacy-guests",
    title: "Follow guests, sound settings, snowballs, and blocking",
    chip: "Guests, sound & privacy",
    sampleQuestion: "How do I block someone or mute sound?",
    answer:
      "Open Guests in the top-right to locate, follow, DM, or Block another guest, or toggle Snowball play. You can also block someone from their chat message or DM thread, and toggle Cafe sound or wisps in Your character (top-right).",
    phrases: [
      "block someone",
      "block a guest",
      "mute sound",
      "turn off sound",
      "follow a guest",
      "turn off snowballs",
      "stinky wisps",
    ],
    keywords: [
      "block",
      "unblock",
      "privacy",
      "mute",
      "sound",
      "volume",
      "music",
      "vinyl",
      "follow",
      "locate",
      "snowball",
      "wisp",
      "guests",
      "participants",
    ],
    related: ["chat-dm", "avatar-name"],
  },
];

const TOPIC_BY_ID = new Map(HELP_TOPICS.map((topic) => [topic.id, topic]));

const STOPWORDS = new Set([
  "a",
  "about",
  "add",
  "am",
  "an",
  "and",
  "any",
  "are",
  "at",
  "be",
  "by",
  "can",
  "could",
  "do",
  "does",
  "for",
  "from",
  "get",
  "go",
  "help",
  "here",
  "how",
  "i",
  "if",
  "in",
  "into",
  "is",
  "it",
  "make",
  "me",
  "my",
  "of",
  "on",
  "or",
  "please",
  "put",
  "set",
  "should",
  "show",
  "some",
  "something",
  "that",
  "the",
  "there",
  "this",
  "to",
  "up",
  "use",
  "want",
  "what",
  "when",
  "where",
  "which",
  "who",
  "why",
  "with",
  "would",
  "you",
  "your",
]);

function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9/@-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function stem(word: string): string {
  if (word.length <= 3) return word;
  if (word.endsWith("ing") && word.length > 5) return word.slice(0, -3);
  if (word.endsWith("ies") && word.length > 4) return word.slice(0, -3) + "y";
  if (word.endsWith("es") && word.length > 4) return word.slice(0, -2);
  if (word.endsWith("ed") && word.length > 4) return word.slice(0, -2);
  if (word.endsWith("s") && !word.endsWith("ss") && word.length > 3) return word.slice(0, -1);
  return word;
}

function tokenize(normalized: string): string[] {
  const raw = normalized
    .replace(/[/]/g, " ")
    .replace(/@/g, "")
    .split(/[\s-]+/)
    .filter(Boolean);
  const tokens: string[] = [];
  const seen = new Set<string>();
  for (const word of raw) {
    if (STOPWORDS.has(word) || seen.has(word)) continue;
    seen.add(word);
    tokens.push(word);
  }
  return tokens;
}

function scoreTopic(topic: HelpTopic, normalized: string, tokens: readonly string[]): number {
  let score = 0;

  for (const phrase of topic.phrases) {
    const cleanPhrase = normalize(phrase);
    if (cleanPhrase && normalized.includes(cleanPhrase)) {
      score += 6 + Math.min(2, cleanPhrase.split(" ").length - 1);
    }
  }

  const stemmedKeywords = new Map<string, string>();
  for (const keyword of topic.keywords) {
    stemmedKeywords.set(stem(keyword), keyword);
  }

  const titleTokens = new Set(tokenize(normalize(topic.title)).map(stem));

  for (const token of tokens) {
    const tokenStem = stem(token);
    if (topic.keywords.includes(token)) {
      score += 3.5;
    } else if (stemmedKeywords.has(tokenStem)) {
      score += 2.5;
    } else if (
      token.length >= 4 &&
      topic.keywords.some((kw) => kw.length >= 4 && (kw.startsWith(token) || token.startsWith(kw)))
    ) {
      score += 1.5;
    } else if (titleTokens.has(tokenStem)) {
      score += 1;
    }
  }

  return score;
}

export function getHelpTopicById(id: string): HelpTopic | undefined {
  return TOPIC_BY_ID.get(id);
}

export function getRelatedTopics(topic: HelpTopic): readonly HelpTopic[] {
  return (topic.related ?? [])
    .map((id) => TOPIC_BY_ID.get(id))
    .filter((entry): entry is HelpTopic => entry !== undefined);
}

export function answerHelpQuestion(rawQuestion: string): HelpResult {
  const question = rawQuestion.trim();
  if (!question) {
    return { kind: "overview", topics: HELP_TOPICS };
  }

  const byId = TOPIC_BY_ID.get(question.toLowerCase());
  if (byId) {
    return { kind: "answer", question, topic: byId, related: getRelatedTopics(byId) };
  }

  const normalized = normalize(question);
  const tokens = tokenize(normalized);

  let best: HelpTopic | undefined;
  let bestScore = 0;

  for (const topic of HELP_TOPICS) {
    const score = scoreTopic(topic, normalized, tokens);
    if (score > bestScore) {
      bestScore = score;
      best = topic;
    }
  }

  if (best && bestScore >= 2.5) {
    return { kind: "answer", question, topic: best, related: getRelatedTopics(best) };
  }

  return {
    kind: "no-match",
    question,
    suggestions: HELP_TOPICS.slice(0, 5),
  };
}

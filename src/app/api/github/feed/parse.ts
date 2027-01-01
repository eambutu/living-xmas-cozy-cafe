import { MAX_IDEA_LENGTH, prompterKey, prompterName, prompterRoom, publicRoom, publicHandle } from "@/sdk/intake";
import { repoUrl, repository, type AttentionQuestion, type Change, type DispatchStatus, type FactoryNetwork, type Prompter, type RegressionAlert, type RoadmapItem, type WorldFeed } from "@/sdk/worldFeed";
import { classifyDecline } from "@/sdk/declineReason";

function clean(value: unknown, limit: number) {
  return typeof value === "string"
    ? value.replace(/\p{Cf}/gu, "").replace(/\p{Cc}/gu, " ").replace(/\s+/g, " ").trim().slice(0, limit)
    : "";
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object";
}

// Screen public text before it reaches either the canvas or the menu. Fold
// look-alike letters from other scripts first so they cannot dodge the lists.
const confusables: Record<string, string> = {
  а: "a", в: "b", с: "c", ԁ: "d", е: "e", ё: "e", һ: "h", н: "h", і: "i", ї: "i", ј: "j", к: "k",
  м: "m", о: "o", р: "p", ԛ: "q", ѕ: "s", т: "t", у: "y", ү: "y", х: "x", ԝ: "w", ӏ: "l", Ӏ: "l",
  α: "a", β: "b", ε: "e", η: "n", ι: "i", κ: "k", μ: "u", ν: "v", ο: "o", ρ: "p", τ: "t", υ: "u",
  χ: "x", ω: "w", ı: "i", ł: "l", ø: "o", ß: "ss",
  Α: "a", Β: "b", Ε: "e", Ζ: "z", Η: "h", Ι: "i", Κ: "k", Μ: "m", Ν: "n", Ο: "o", Ρ: "p", Τ: "t", Υ: "y", Χ: "x",
};
const leet: Record<string, string> = { "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "@": "a", "$": "s" };
const fileExtensions = new Set(["css", "html", "js", "json", "jsx", "lock", "md", "mjs", "png", "sh", "sql", "svg", "toml", "ts", "tsx", "txt", "yaml", "yml"]);

const promotion = /https?:\/\/|www\.|discord\.gg\/|t\.me\/|\b(?:buy\s*now|promo\s*code|(?:buy|claim|free)\s*(?:(?:your|free|more|now)\s+)?(?:bitcoin|btc|crypto|ethereum)|online\s*casino|limited\s*time\s*offer)\b/;
const domain = /\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.([a-z]{2,24})\b/g;
const adult = /nsfw|xxx|porn|only[^a-z\s]*fans|nude|hentai|adult content/;

export function foldConfusables(text: string) {
  const latin = (value: string) => value.replace(/./gu, char => confusables[char] ?? char);
  return latin(latin(text.normalize("NFKD").replace(/\p{M}/gu, "")).toLowerCase());
}

function fold(text: string) {
  return foldConfusables(text);
}

function unsafe(text: string, skipDomain = false) {
  const folded = fold(text);
  if (!skipDomain) {
    for (const [, tld] of folded.matchAll(domain)) if (!fileExtensions.has(tld)) return true;
  }
  const plain = folded.replace(/[0-9@$]/g, char => leet[char]);
  // Rejoin words spelled out letter by letter, such as "p.o.r.n".
  const spelled = plain.replace(/\b(\w)[\s._*~-]+(?=\w\b)/g, "$1");
  return [folded, plain, spelled].some(value => promotion.test(value) || adult.test(value));
}

// Only maintainers can apply these labels, so they mark a reviewed proposal.
const triagedLabel = (label: string) => label === "roadmap" || label.startsWith("area:");
const trustedAssociations = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);
const trustedBotLogins = new Set(["devin-ai-integration[bot]", "github-actions[bot]"]);
export const needsAttentionLabel = /^(question|status:needs-input|status:needs-info|status:blocked)$/i;

export function isTrustedActor(row: Record<string, unknown>): boolean {
  if (typeof row.author_association === "string" && trustedAssociations.has(row.author_association)) {
    return true;
  }
  if (record(row.user) && row.user.type === "Bot" && typeof row.user.login === "string") {
    return trustedBotLogins.has(row.user.login.toLowerCase());
  }
  return false;
}

const automatedBoilerplate = /<!--\s*(?:devin-pr-monitoring-controls|factory-health:start|pr-regression-alert:)|\[vc\]:\s*#/;
const regressionAlertMarker = /<!--\s*pr-regression-alert:v1\s+(\{[\s\S]*?\})\s*-->/;
const dispatchStatusMarker = /<!--\s*factory-dispatch-status\s*-->/;
const dispatchStatusLine = /(?:\*\*)?Factory status:(?:\*\*)?\s*([^\r\n]+)/i;

function isAutomatedComment(body: string): boolean {
  return automatedBoilerplate.test(body) || (dispatchStatusMarker.test(body) && dispatchStatusLine.test(body));
}
const hexSha = /^[0-9a-f]{7,40}$/i;
const safeRepoPath = /^[a-zA-Z0-9._/@-]+$/;
export const regressionCheckLabel = /^needs-regression-check$/i;

function stripEmbeds(body: string): string {
  return body
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/~~~[\s\S]*?~~~/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/<img\b[^>]*>/gi, " ");
}

function stripCommentMarkdown(body: string): string {
  return body
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/<\/?[a-z][a-z0-9:-]*(?:\s+[^<>]*)?\/?>/gi, " ")
    .replace(/^\s*>.*$/gm, " ")
    .replace(/^\s*(?:#{1,6}|[-*+]|\d+[.)])\s+/gm, "");
}

function stripQuestionMarkdown(body: string): string {
  return stripCommentMarkdown(stripEmbeds(body)).replace(/<[^>]+>/g, " ").replace(/[*_`~]/g, "");
}

function unsafePublicText(text: string, skipDomain = false): boolean {
  if (unsafeVisitorText(text, skipDomain)) return true;
  const folded = fold(text.replace(/\p{Cf}/gu, ""));
  const words = folded.replace(/[^\p{L}\p{N}]+/gu, " ");
  const spelled = words.replace(/\b(\w) (?=\w\b)/g, "$1");
  return [folded, words, spelled].some(value => requesterSpam.test(value));
}

function truncateSnippet(normalized: string, limit: number): string {
  const chars = Array.from(normalized);
  if (chars.length <= limit) return normalized;
  const trimmed = chars.slice(0, limit).join("").replace(/\S*$/, "").trimEnd();
  return (trimmed || chars.slice(0, limit - 1).join("")) + "…";
}

export function sanitizeQuestionSnippet(body: unknown, limit = 160): string {
  if (typeof body !== "string") return "";
  const full = clean(stripQuestionMarkdown(body), 2000);
  if (!full || unsafePublicText(full)) return "";
  return truncateSnippet(full, limit);
}

const escapedRepo = repository.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const trustedLinkDest = new RegExp(`^https://(?:github\\.com/${escapedRepo}(?:/|$)|app\\.devin\\.ai(?:/|$)|cozytavern\\.club(?:/|$))`, "i");
const trustedRepoThreadUrl = new RegExp(`https://github\\.com/${escapedRepo}/(?:issues|pull)/(\\d+)(?:[/?#][\\w./#?&=%-]*)?`, "gi");
const trustedRepoSubpathUrl = new RegExp(`https://github\\.com/${escapedRepo}/`, "gi");
const trustedRepoRootUrl = new RegExp(`https://github\\.com/${escapedRepo}(?=$|[\\s)\\]])`, "gi");
const externalCodeDomain = /\b[a-z0-9-]{2,}\.(com|net|org|io|co|app|dev|ai|gg|xyz|shop|club|site|online|info|biz|me|tv|cc|ru|cn|uk|de|fr|jp|edu|gov|ly|to|link|click|top|vip|pro|store|tech|cloud|xn--[a-z0-9-]{2,})\b/gi;

function sanitizeTrustedCommentSource(text: string): string {
  return text
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, (match, label: string, url: string) =>
      trustedLinkDest.test(url) ? label : match)
    .replace(trustedRepoThreadUrl, "#$1")
    .replace(trustedRepoSubpathUrl, "")
    .replace(trustedRepoRootUrl, repository)
    .replace(/https:\/\/app\.devin\.ai(?:\/[^\s)\]]*)?(?=$|[\s)\]])/gi, "Devin session")
    .replace(/https:\/\/cozytavern\.club(?:\/[^\s)\]]*)?(?=$|[\s)\]])/gi, "cozytavern");
}

function stripInlineCode(text: string): string {
  return text.replace(/`[^`]+`/g, " ");
}

function hasExternalCodeDomain(text: string): boolean {
  for (const match of text.matchAll(/`([^`]+)`/g)) {
    for (const [, tld] of fold(match[1]).matchAll(externalCodeDomain)) {
      if (!fileExtensions.has(tld)) return true;
    }
  }
  return false;
}

// Public replies are not trusted triage decisions. Return only screened text,
// never GitHub markup, embedded media or arbitrary links.
export function parseComment(row: unknown) {
  if (!record(row) || !record(row.user) || typeof row.id !== "number" || !Number.isSafeInteger(row.id) ||
      row.id <= 0 || typeof row.body !== "string" || row.body.length > 8000) return [];
  const trusted = isTrustedActor(row);
  if (automatedBoilerplate.test(row.body) || (!trusted && isAutomatedComment(row.body))) return [];
  // Images disappear entirely. Screen remaining links before dropping destinations.
  const rawSource = stripEmbeds(row.body);
  const source = trusted ? sanitizeTrustedCommentSource(rawSource) : rawSource;
  if (trusted) {
    if (unsafePublicText(stripInlineCode(source)) || unsafePublicText(source, true) || hasExternalCodeDomain(source)) return [];
  } else if (unsafePublicText(source)) {
    return [];
  }
  const author = clean(row.user.login, 64);
  const body = clean(stripCommentMarkdown(source), 8000);
  const plain = body.replace(/[*_`~]/g, "");
  if (!author || !plain.trim() || unsafePublicText(author)) return [];
  if (trusted) {
    const prose = stripInlineCode(body);
    const plainProse = prose.replace(/[*_`~]/g, "");
    if (filteredComment(prose) || filteredComment(plainProse) || filteredComment(body, true) ||
        filteredComment(plain, true) || hasExternalCodeDomain(body)) return [];
  } else if (filteredComment(body) || filteredComment(plain)) {
    return [];
  }
  return [{ id: row.id, author, body }];
}

const couponOffer = /\b(?:use|enter|apply|redeem|claim)\W+(?:(?:our|my|your|the|this|a)\W+)?(?:coupon|voucher)\b|\bcode\W+[\w-]+\W+at\W+checkout\b|\b(?:dollars?|usd|euros?|pounds?)\W+off\b/;

// Extra screening for public decisions, not an intake rule for guest ideas.
function promotionalDecisionText(text: string) {
  const words = fold(text).replace(/[^\p{L}\p{N}]+/gu, " ");
  return /\b(?:sponsored(?: in part)? by|paid partnership|(?:coupon|referral) ?codes?)\b/.test(words);
}

function filteredComment(text: string, skipDomain = false) {
  return unsafePublicText(text, skipDomain) || promotionalDecisionText(text) || couponOffer.test(fold(text));
}

function* trustedComments(comments: unknown, mode: "closing" | "latest" | "question" | "decision") {
  if (!Array.isArray(comments)) return;
  const candidates: { row: Record<string, unknown>; time: number }[] = [];
  for (const entry of comments) {
    if (!record(entry) || !isTrustedActor(entry)) continue;
    const preferred = mode === "closing" ? entry.created_at : entry.updated_at;
    const fallback = mode === "closing" ? entry.updated_at : entry.created_at;
    const rawTime = typeof preferred === "string" ? preferred : typeof fallback === "string" ? fallback : "";
    const time = Date.parse(rawTime);
    if (!Number.isFinite(time)) continue;
    candidates.push({ row: entry, time });
  }
  candidates.sort((a, b) => b.time - a.time);
  let withdrawalsOnly = false;
  for (const { row, time } of candidates) {
    if (typeof row.body !== "string" || isAutomatedComment(row.body)) continue;
    const author = record(row.user) ? clean(row.user.login, 64) : "";
    if (!author || unsafe(author)) continue;
    const limit = mode === "decision" ? row.body.length : 2000;
    const paragraphs = stripQuestionMarkdown(row.body).split(/(?:\r?\n[ \t]*){2,}/)
      .map(part => clean(part, limit)).filter(Boolean).join("\n").slice(0, limit);
    const full = paragraphs.replace(/\n/g, " ");
    if (!full) continue;
    if (filteredComment(full)) {
      if (mode === "latest") return;
      if (mode === "decision") {
        withdrawalsOnly = true;
        // Only a standalone withdrawal can survive screening, never the original body.
        const release = guestInstruction(paragraphs, true)?.withdrawal;
        if (release) yield { row, time, author, full: release, paragraphs: release, withdrawalsOnly };
      }
      continue;
    }
    yield { row, time, author, full, paragraphs, withdrawalsOnly };
  }
}

const courtesyOnly = /^(?:hi|hello|(?:thanks|thank you)(?: so much)?(?: for (?:sharing|(?:the|your|this) (?:suggestion|idea|feedback|proposal)))?)[.!]*$/i;

export function parseTriageNoteWithFull(
  comments: unknown,
  issueUrl: string,
): { note: NonNullable<RoadmapItem["triageNote"]>; full: string } | undefined {
  // Match GitHub's page order. Editing an earlier reply doesn't make it the closing comment.
  for (const { author, full } of trustedComments(comments, "closing")) {
    if (courtesyOnly.test(full)) continue;
    // A question mentioning a duplicate isn't itself a decision.
    if (full.includes("?")) {
      const statements = full.split(/(?<=[.!?])\s+/).filter(sentence => !sentence.includes("?"));
      if (!statements.some(sentence => !/^(?:thanks|thank you|hi|hello)\b[^.!]*[.!]?$/i.test(sentence))) continue;
    }
    return { note: { author, snippet: truncateSnippet(full, 240), url: issueUrl }, full };
  }
}

const advanceThanks = /\b(?:thanks|thank you)\b[^.!?]{0,100}\bin advance\b/i;

function deliverySubjects(list: string) {
  const items = list.replace(/(?:,? (?:now|please|when(?:ever)? you can|when possible|if possible))?[.!?]*$/i, "");
  return items.split(/,\s*(?:and\s+)?| and /i).map(part => {
    const noun = part.toLowerCase().replace(/^(?:a|an|the|your|some) /, "");
    const match = /^(screenshots?|videos?|details?|logs?|answers?|reply|info(?:rmation)?)( (?:from|of|for) .+)?$/.exec(noun);
    if (!match) return undefined;
    const kind = match[1].replace(/s$/, "").replace("information", "info");
    return kind + (match[2] ?? "");
  });
}

const delivery = /^(?:on hold:\s*)?(?:(?:can|could|would) you )?(?:please )?(?:upload|post|send|share|attach|provide|reply with) (?:us )?(.+)$/i;

function requestAnswered(line: string, received: Set<string>) {
  if (!received.size) return false;
  // Match the objects of delivery requests, not incidental words in a question.
  const objects = delivery.exec(line)?.[1] ?? /^no (.+?) (?:(?:was|were) )?received(?: yet)?\?$/i.exec(line)?.[1];
  if (objects) return deliverySubjects(objects).every(item => item !== undefined && received.has(item));
  return received.has("answer") || received.has("reply");
}

function passiveSubjects(clause: string, requireAuxiliary = false) {
  if (delivery.test(clause)) return [];
  // Accept a time of delivery, but not a continuation such as "received later will be reviewed".
  const confirmation = /^(.+?) (was |were )?received(?: (?:this (?:morning|afternoon|evening)|last night|today|yesterday|earlier|just now|now))?[.!]*$/i;
  const match = confirmation.exec(clause);
  if (!match || (requireAuxiliary && !match[2])) return [];
  const [, list, auxiliary] = match;
  // A relative clause like "the error you received" is part of the requested item.
  if (/\b(?:that|which|who)$/i.test(list) && !/\b(?:for|of|from) that$/i.test(list)) return [];
  if (!auxiliary && /\b(?:you|we|i|they|he|she|it)$/i.test(list)) return [];
  return deliverySubjects(list).filter(item => item !== undefined);
}

function receiptSubjects(clause: string) {
  if (/^(?:thanks|thank you) for answering(?: (?:the|my|our) question)?[.!]*$/i.test(clause)) return ["answer"];
  const active = /^(?:(?:we|i)(?:['’]ve| have)? (?:got|received)|(?:we|i) (?:now )?have|(?:thanks|thank you) for) (.+)$/i;
  const list = active.exec(clause)?.[1];
  return list ? deliverySubjects(list).filter(item => item !== undefined) : passiveSubjects(clause);
}

const staff = /^@?(?:builders?|maintainers?|reviewers?|factory|devin)(?:[,:]|$)/i;
const negatedList = /^(?:(?:we|i)(?:['’]ve| have)? (?:got|received|have) )?(?:no|none|neither)\b/i;
const pendingDelivery = /(?:^|[,;—–-]\s*)(?:still )?(?:pending|missing|outstanding)[.!]*$/i;
const questionStart = /^(?:who|what|where|when|why|how|which|is|are|was|were|do|does|did|have|has|had|can|could|will|would|should)\b/i;
const request = /^(?:on hold:\s*)?(?:(?:can|could|would) you )?(?:please\s+)?(?:upload|post|send|share|attach|provide|clarify|confirm|reply|let us know)(?=\s|[.:!?]|$)/i;

function requestClauses(line: string) {
  const parts = line.replace(/^no (?:problem|worries|trouble|rush|sweat|bother)[,;:—–!-]\s*/i, "")
    .split(/([,;—–]| - | (?:and|but|then) )/i);
  const normalize = (part: string) => part.trim().replace(/^(?:(?:and|but|then|also) )+/i, "")
    .replace(/^(please|(?:can|could|would) you) also /i, "$1 ");
  const clauses = [normalize(parts[0])];
  for (let i = 1; i < parts.length; i += 2) {
    const part = normalize(parts[i + 1]);
    if (!part) continue;
    const previous = clauses[clauses.length - 1];
    const requesting = delivery.test(previous);
    if (pendingDelivery.test(part)) {
      // "Still pending" rules out a receipt but doesn't change the requested object.
      if (!requesting) clauses[clauses.length - 1] += " " + part;
      continue;
    }
    // Inside a request, "logs received yesterday" is an object; "logs were received" is a clause.
    const separateReceipt = requesting
      ? passiveSubjects(part, true).length > 0
      : passiveSubjects(parts[i - 1].trim()).length > 0 ||
        (receiptSubjects(part).length > 0 && !deliverySubjects(previous).every(Boolean));
    // A later noun in "No video, logs, or crash dump" is still negated.
    const stillNegated = negatedList.test(previous) && !/\breceived\b/i.test(previous) &&
      /^(?:,| and )$/i.test(parts[i]) && !/^but\b/i.test(parts[i + 1].trim());
    if (request.test(part) || staff.test(part) || (line.endsWith("?") && questionStart.test(part)) ||
        /^(?:thanks|thank you|we|i|got it)\b/i.test(part) ||
        /^got it$/i.test(previous) || (separateReceipt && !stillNegated) || /[;—–]| - /.test(parts[i])) {
      clauses.push(part);
    } else {
      // Keep lists such as "a screenshot, logs and a video" together.
      clauses[clauses.length - 1] += parts[i] + part;
    }
  }
  const addressed = clauses.findIndex(part => staff.test(part));
  return addressed < 0 ? clauses : clauses.slice(0, addressed);
}

// Read the latest standalone instruction before truncation. A status update alone
// does not override an explicit input label; a withdrawal or matched receipt does.
function guestInstruction(full: string, screened = false, received = new Set<string>()) {
  const released = /^(?:no (?:further )?(?:reply|response|input|action) (?:is )?(?:needed|required)|no need to (?:reply|respond))(?:\s*[,;—-]\s*(?:thanks|thank you)(?: so much)?)?[.!]*$/i;
  // Keep the first step attached to its heading even across a blank line.
  const text = full.replace(/\b((?:steps )?to reproduce|reproduction steps):\n/gi, "$1: ");
  let staffQuestion: string | undefined;
  let receipt: string | undefined;
  let answered: string | undefined;
  for (const sentence of text.split(/\n|(?<=[.!?])\s+/).reverse()) {
    if (screened && filteredComment(sentence)) continue;
    if (staff.test(sentence)) {
      if (sentence.endsWith("?")) staffQuestion = sentence;
      continue;
    }
    const line = sentence.replace(/^@[\w-]+[,:]?\s+/, "");
    if (released.test(line)) return { reply: false, sentence, withdrawal: line };
    const advance = advanceThanks.test(line);
    for (const clause of requestClauses(line).reverse()) {
      const negative = negatedList.test(clause) && /\b(?:got|received|have)\b/i.test(clause);
      const subjects = advance || negative ? [] : receiptSubjects(clause);
      const question = clause.endsWith("?") || (line.endsWith("?") && questionStart.test(clause));
      if (question || (request.test(clause) && !subjects.length)) {
        if (!requestAnswered(clause, received)) return { reply: true, sentence };
        answered ??= sentence;
      } else if (/^got it[.!]*$/i.test(clause)) {
        return { reply: false, sentence };
      } else if (negative || subjects.length) {
        for (const subject of subjects) {
          received.add(subject);
          // A specific receipt also satisfies an unqualified request, not the reverse.
          received.add(subject.split(" ", 1)[0]);
        }
        receipt ??= sentence;
      }
    }
  }
  if (answered) return { reply: false, sentence: answered };
  if (receipt) return { reply: undefined, sentence: receipt, receiptOnly: true };
  if (staffQuestion) return { reply: false, sentence: staffQuestion, staffOnly: true };
}

function instructionExcerpt(sentence: string) {
  const chars = Array.from(sentence);
  if (chars.length <= 240) return sentence;
  return chars.slice(0, 119).join("") + "…" + chars.slice(-120).join("");
}

export function parseTriageNote(comments: unknown, issueUrl: string): RoadmapItem["triageNote"] {
  return parseTriageNoteWithFull(comments, issueUrl)?.note;
}

export function parseDecisionNote(comments: unknown, item: RoadmapItem): RoadmapItem["triageNote"] {
  // Keep the dashboard's earlier instructions separate from the question
  // and timestamp used to deduplicate notifications.
  let latest: RoadmapItem["triageNote"];
  // Walk backwards through receipts until we can compare them to the actual request.
  const received = new Set<string>();
  const continuing = /^(?:(?:the |this )?(?:issue|task|idea|request) is |we['’]re )?(?:(?:still )?queued|still (?:pending|waiting|on hold|blocked)|waiting (?:on|for))\b/i;
  for (const { author, full, paragraphs, withdrawalsOnly } of trustedComments(comments, "decision")) {
    if (item.state === "closed" && full.endsWith("?")) continue;
    const instruction = guestInstruction(paragraphs, false, received);
    // A question for staff is not a withdrawal of a guest's pending request.
    const carriesRequest = (!instruction || instruction.staffOnly) &&
      (continuing.test(full) || advanceThanks.test(full) || pendingDelivery.test(full));
    if (withdrawalsOnly) {
      if (item.state !== "open") break;
      if (carriesRequest) continue;
      if (!instruction?.withdrawal) break;
    }
    if (latest) {
      if (carriesRequest) continue;
      if (!instruction) break;
      latest.guestReply = instruction.reply;
      if (instruction.receiptOnly) continue;
      if (instruction.reply) latest.earlierRequest = { author, snippet: instructionExcerpt(instruction.sentence) };
      break;
    }
    const snippet = truncateSnippet(full, 240);
    latest = { author, snippet, url: item.url, hasQuestion: full.includes("?"), guestReply: instruction?.reply };
    if (instruction?.reply && !snippet.includes(instruction.sentence)) {
      latest.requestExcerpt = instructionExcerpt(instruction.sentence);
    }
    if (item.state !== "open" || !(carriesRequest || instruction?.receiptOnly)) break;
  }
  return latest;
}

export function parseTrustedQuestion(comments: unknown, requireQuestionMark = false): AttentionQuestion | undefined {
  let fallback: AttentionQuestion | undefined;
  for (const { row, time, author, full } of trustedComments(comments, requireQuestionMark ? "latest" : "question")) {
    const hasQuestion = full.includes("?");
    if (requireQuestionMark && !hasQuestion) return undefined;
    const rawUrl = typeof row.html_url === "string" ? row.html_url : "";
    const url = rawUrl.startsWith(repoUrl + "/issues/") ? rawUrl : undefined;
    const question: AttentionQuestion = {
      author,
      snippet: truncateSnippet(full, 160),
      updatedAt: new Date(time).toISOString(),
      ...(url ? { url } : {}),
    };
    if (hasQuestion) return question;
    fallback ??= question;
  }
  return fallback;
}

export function parseDispatchStatus(comments: unknown): DispatchStatus | undefined {
  if (!Array.isArray(comments)) return undefined;
  let latest: { time: number; status: DispatchStatus } | undefined;
  for (const entry of comments) {
    if (!record(entry) || !isTrustedActor(entry) || typeof entry.body !== "string") continue;
    if (!dispatchStatusMarker.test(entry.body)) continue;
    const rawTime = typeof entry.updated_at === "string" ? entry.updated_at : typeof entry.created_at === "string" ? entry.created_at : "";
    const time = Date.parse(rawTime);
    if (!Number.isFinite(time)) continue;
    const lineMatch = entry.body.match(dispatchStatusLine);
    if (!lineMatch) continue;
    const cleaned = lineMatch[1]
      .replace(/`|\*\*/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (!cleaned || unsafePublicText(cleaned) || promotionalDecisionText(cleaned) || couponOffer.test(fold(cleaned))) continue;
    const kind: DispatchStatus["kind"] | undefined =
      /^sequenced\b/i.test(cleaned) ? "sequenced" :
      /^skipped\b/i.test(cleaned) ? "skipped" :
      /^paused\b/i.test(cleaned) ? "paused" :
      /^building\b/i.test(cleaned) ? "building" :
      undefined;
    if (!kind) continue;
    const behindMatch = kind === "sequenced" ? cleaned.match(/#(\d+)\b/) : null;
    const behindNum = behindMatch ? Number(behindMatch[1]) : NaN;
    const behindIssue = Number.isSafeInteger(behindNum) && behindNum > 0 ? behindNum : undefined;
    if (!latest || time >= latest.time) {
      latest = {
        time,
        status: {
          kind,
          summary: truncateSnippet(cleaned, 160),
          ...(behindIssue !== undefined ? { behindIssue } : {}),
          updatedAt: new Date(time).toISOString(),
        },
      };
    }
  }
  return latest?.status;
}

export function parseRegressionAlert(comments: unknown, headSha: string): RegressionAlert | undefined {
  if (!Array.isArray(comments) || typeof headSha !== "string" || !hexSha.test(headSha)) return undefined;
  const normalizedHead = headSha.toLowerCase();

  let latest: {
    time: number;
    row: Record<string, unknown>;
    payload: Record<string, unknown>;
  } | undefined;

  for (const entry of comments) {
    if (!record(entry) || !isTrustedActor(entry) || typeof entry.body !== "string") continue;
    const match = entry.body.match(regressionAlertMarker);
    if (!match) continue;
    const rawTime = typeof entry.updated_at === "string" ? entry.updated_at : typeof entry.created_at === "string" ? entry.created_at : "";
    const time = Date.parse(rawTime);
    if (!Number.isFinite(time)) continue;
    try {
      const parsed: unknown = JSON.parse(match[1]);
      if (!record(parsed) || typeof parsed.headSha !== "string" || parsed.headSha.toLowerCase() !== normalizedHead) {
        continue;
      }
      if (!latest || time >= latest.time) {
        latest = { time, row: entry, payload: parsed };
      }
    } catch {
      // Ignore malformed marker JSON.
    }
  }
  if (!latest) return undefined;

  const uniquePositiveInts = (value: unknown, max: number): number[] => {
    if (!Array.isArray(value)) return [];
    const seen = new Set<number>();
    const out: number[] = [];
    for (const item of value) {
      if (typeof item === "number" && Number.isSafeInteger(item) && item > 0 && !seen.has(item)) {
        seen.add(item);
        out.push(item);
        if (out.length >= max) break;
      }
    }
    return out;
  };

  const affectedPrs = uniquePositiveInts(latest.payload.affectedPrs, 10);
  const affectedIssues = uniquePositiveInts(latest.payload.affectedIssues, 10);

  const affectedContributors: string[] = [];
  const seenContributors = new Set<string>();
  if (Array.isArray(latest.payload.affectedContributors)) {
    for (const item of latest.payload.affectedContributors) {
      const handle = clean(item, 40);
      const lower = handle.toLowerCase();
      if (handle && publicHandle.test(handle) && !unsafe(handle) && !seenContributors.has(lower)) {
        seenContributors.add(lower);
        affectedContributors.push(handle);
        if (affectedContributors.length >= 10) break;
      }
    }
  }
  if (!affectedPrs.length && !affectedIssues.length && !affectedContributors.length) return undefined;

  const files: string[] = [];
  const seenFiles = new Set<string>();
  if (Array.isArray(latest.payload.files)) {
    for (const item of latest.payload.files) {
      const file = clean(item, 140);
      if (file && safeRepoPath.test(file) && !file.includes("..") && !file.startsWith("/") && !unsafe(file) && !seenFiles.has(file)) {
        seenFiles.add(file);
        files.push(file);
        if (files.length >= 8) break;
      }
    }
  }

  // The latest human comment from an affected contributor or trusted maintainer resolves
  // the alert unless it asks for changes or tells merge-train not to merge.
  const objectionRe =
    /\b(?:do\s*not\s*merge|don'?t\s*merge|hold\s+off|wait\s+to\s+merge|please\s+(?:don'?t|do\s+not|fix|keep|restore|revert|wait|hold)|breaks?|broken|needs?\s+(?:changes?|fix(?:es|ing)?)|request(?:ing)?\s+changes?)\b/i;
  let latestResponse: { time: number; objection: boolean } | null = null;
  for (const entry of comments) {
    if (!record(entry) || typeof entry.body !== "string") continue;
    if (isAutomatedComment(entry.body)) continue;
    const rawTime = typeof entry.updated_at === "string" ? entry.updated_at : typeof entry.created_at === "string" ? entry.created_at : "";
    const time = Date.parse(rawTime);
    if (!Number.isFinite(time) || time <= latest.time) continue;
    const isBot = record(entry.user) && entry.user.type === "Bot";
    if (isBot) continue;
    const login = record(entry.user) ? clean(entry.user.login, 64).toLowerCase() : "";
    const authorized =
      (typeof entry.author_association === "string" && trustedAssociations.has(entry.author_association)) ||
      Boolean(login && seenContributors.has(login));
    if (!authorized) continue;
    if (!latestResponse || time >= latestResponse.time) {
      const visible = entry.body
        .replace(/<!--[\s\S]*?-->/g, "")
        .split(/\r?\n/)
        .filter(line => !line.trim().startsWith(">"))
        .join("\n");
      latestResponse = { time, objection: objectionRe.test(visible) };
    }
  }
  if (latestResponse && !latestResponse.objection) return undefined;

  const fallbackSummary = [
    affectedPrs.length ? `May revert changes from ${affectedPrs.slice(0, 3).map(n => `#${n}`).join(", ")}` : "May revert recently merged changes",
    files.length ? `in ${files.slice(0, 2).join(", ")}` : "",
    "— comment before it merges.",
  ].filter(Boolean).join(" ");
  const rawSummary = typeof latest.payload.summary === "string"
    ? clean(stripQuestionMarkdown(latest.payload.summary), 2000)
    : "";
  const summary =
    (rawSummary && !promotionalDecisionText(rawSummary) ? sanitizeQuestionSnippet(rawSummary, 160) : "") ||
    sanitizeQuestionSnippet(fallbackSummary, 160) ||
    "May revert recently merged changes — comment before it merges.";
  const rawUrl = typeof latest.row.html_url === "string" ? latest.row.html_url : "";
  const url = rawUrl.startsWith(repoUrl + "/pull/") || rawUrl.startsWith(repoUrl + "/issues/") ? rawUrl : undefined;

  return {
    headSha,
    affectedPrs,
    affectedIssues,
    affectedContributors,
    files,
    summary,
    updatedAt: new Date(latest.time).toISOString(),
    ...(url ? { url } : {}),
  };
}

function metadata(row: Record<string, unknown>): Pick<Change, "number" | "state" | "labels" | "updatedAt"> | null {
  const { number, state, updated_at } = row;
  if (typeof number !== "number" || !Number.isSafeInteger(number) || number <= 0 ||
      (state !== "open" && state !== "closed") || typeof updated_at !== "string" || !Number.isFinite(Date.parse(updated_at))) {
    return null;
  }
  return {
    number, state, updatedAt: new Date(updated_at).toISOString(),
    labels: Array.isArray(row.labels)
      ? row.labels.map(label => clean(record(label) ? label.name : label, 50)).filter(Boolean)
      : [],
  };
}

function parse(row: Record<string, unknown>, kind: "pull" | "issues"): Change | null {
  const item = metadata(row);
  const title = clean(row.title, 256);
  const author = (record(row.user) && clean(row.user.login, 64)) || "ghost";
  if (!item || !title || unsafe(title) || unsafe(author)) return null;
  const merged = kind === "pull" && item.state === "closed" && !!row.merged_at;
  const mergedAt =
    merged && typeof row.merged_at === "string" && Number.isFinite(Date.parse(row.merged_at))
      ? new Date(row.merged_at).toISOString()
      : undefined;
  return {
    ...item, title, merged,
    ...(typeof row.created_at === "string" && Number.isFinite(Date.parse(row.created_at))
      ? { createdAt: new Date(row.created_at).toISOString() } : {}),
    ...(mergedAt ? { mergedAt } : {}),
    ...(kind === "issues" && item.state === "closed" && typeof row.closed_at === "string" && Number.isFinite(Date.parse(row.closed_at))
      ? { closedAt: new Date(row.closed_at).toISOString() } : {}),
    author,
    ...(!publicAuthor(row, author) ? { hideAuthor: true } : {}),
    url: repoUrl + "/" + kind + "/" + item.number,
  };
}

const linkedIssueRef = /\b(?:clos(?:e|es|ed)|fix(?:es|ed)?|resolv(?:e|es|ed)|part\s+of)\s*:?\s*(?:([a-z0-9_.-]+\/[a-z0-9_.-]+))?#(\d+)\b/gi;

function parseLinkedIssues(body: unknown, selfNumber: number): number[] {
  if (typeof body !== "string") return [];
  const visible = body.replace(/<!--[\s\S]*?-->/g, "");
  const sameRepo = repository.toLowerCase();
  const linked = new Set<number>();
  for (const match of visible.matchAll(linkedIssueRef)) {
    const targetRepo = match[1];
    if (targetRepo && targetRepo.toLowerCase() !== sameRepo) continue;
    const n = Number(match[2]);
    if (Number.isSafeInteger(n) && n > 0 && n !== selfNumber) linked.add(n);
  }
  return Array.from(linked);
}

export function parsePull(row: unknown): Change[] {
  const item = record(row) && parse(row, "pull");
  if (!item || !(item.merged || item.state === "open")) return [];
  // Anyone can open a PR on the public repo, so an open PR joins the feed only
  // once a collaborator wrote it, a branch was pushed directly to the main repo
  // (write access, including maintainer-installed coding agents), or a maintainer triaged it.
  const trusted = typeof row.author_association === "string" && trustedAssociations.has(row.author_association);
  const sameRepo = record(row.head) && record(row.head.repo)
    && typeof row.head.repo.full_name === "string"
    && row.head.repo.full_name.toLowerCase() === repository.toLowerCase();
  const triaged = item.labels.some(label => triagedLabel(label.toLowerCase()));
  if (!item.merged && !trusted && !sameRepo && !triaged) return [];
  Object.assign(item, ideaPreviewPolicy(item.title, item.hideAuthor ? undefined : item.author));
  if (item.state === "open") item.draft = row.draft === true;
  const linkedIssues = parseLinkedIssues(row.body, item.number);
  return [linkedIssues.length ? { ...item, linkedIssues } : item];
}

function labelStage(labels: Set<string>, includeDefault = false) {
  if (labels.has("status:triage")) return "Intake";
  if (labels.has("status:in-progress")) return "Building";
  if (labels.has("status:ready") || labels.has("status:queued")) return "Queued";
  if (labels.has("roadmap") || [...labels].some(label => groups.has(label))) return includeDefault ? "Queued" : undefined;
  if (labels.has("intake")) return "Intake";
}

// Only project lifecycle events onto already-screened items. Never publish
// the event's nested issue, actor, or arbitrary label text.
export function addStageChanges(issues: RoadmapItem[], pulls: Change[], events: unknown) {
  if (!Array.isArray(events)) return;
  const items = new Map([...issues, ...pulls].map(item => [item.number, item]));
  const labels = new Map(issues.map(issue => [issue.number, new Set(issue.labels.map(label => label.toLowerCase()))]));
  const lastLabelChange = new Map<number, string>();
  // GitHub sends newest first. Undo each label edit to recover triage
  // precedence at the time of the event, not the time of this refresh.
  for (const event of events) {
    if (!record(event) || !record(event.issue) || typeof event.issue.number !== "number" ||
        typeof event.created_at !== "string" || !Number.isFinite(Date.parse(event.created_at))) continue;
    const item = items.get(event.issue.number);
    if (!item) continue;
    const at = new Date(event.created_at).toISOString();
    if ((item.createdAt && at < item.createdAt) || (item.mergedAt && at > item.mergedAt)) continue;
    if (!("area" in item)) {
      const stage = event.event === "ready_for_review" ? "Open PR" : event.event === "convert_to_draft" ? "Building" : null;
      if (stage) (item.stageChanges ??= []).unshift({ stage, at });
      continue;
    }
    if (event.event === "closed" || event.event === "reopened") {
      // Only the final closure has a screened disposition (Shipped or Declined).
      if (event.event === "closed" && item.closedAt === at) continue;
      (item.stageChanges ??= []).unshift({ stage: event.event === "closed" ? "Closed" : "Reopened", at });
      continue;
    }
    if (!record(event.label) || typeof event.label.name !== "string") continue;
    const label = event.label.name.toLowerCase();
    const active = labels.get(item.number);
    if (!active) continue;
    const membership = label === "roadmap" || groups.has(label);
    if (!membership && !["intake", "status:triage", "status:in-progress", "status:ready", "status:queued"].includes(label)) continue;
    if (event.event === "labeled") active.add(label);
    else if (event.event === "unlabeled") active.delete(label);
    else continue;
    // Removing a status can expose the default roadmap queue. Still keep
    // an explicit ready/queued event when no earlier status is recorded.
    const includeDefault = membership || event.event === "unlabeled";
    const stage = labelStage(active, includeDefault);
    if (event.event === "labeled") active.delete(label);
    else active.add(label);
    if (!stage || stage === labelStage(active, includeDefault)) continue;
    // One update can attach both roadmap and triage. Keep its final stage.
    if (lastLabelChange.get(item.number) === at) continue;
    lastLabelChange.set(item.number, at);
    (item.stageChanges ??= []).unshift({ stage, at });
  }
}

// Across heads, only an explicit PR association proves ownership. For fork
// runs without one, require a unique source branch, exact head and lifetime.
function matchesPull(row: Record<string, unknown>, rows: unknown[]) {
  const { sha, repo, ref } = record(row.head) ? row.head : {};
  const unique = typeof sha === "string" && sha && record(repo) && typeof repo.id === "number" && typeof ref === "string" && ref &&
    !rows.some(other => record(other) && other.number !== row.number &&
      record(other.head) && record(other.head.repo) && other.head.repo.id === repo.id &&
      other.head.ref === ref && other.head.sha === sha);
  return (run: Record<string, unknown>) => {
    if (!Array.isArray(run.pull_requests)) return false;
    if (run.pull_requests.length) return run.pull_requests.some((pr: unknown) => record(pr) && pr.number === row.number);
    return unique && run.head_sha === sha && record(repo) && record(run.head_repository) && run.head_repository.id === repo.id &&
      run.head_branch === ref && typeof run.created_at === "string" && typeof row.created_at === "string" &&
      Date.parse(run.created_at) >= Date.parse(row.created_at);
  };
}

export function addCheckHistory(item: Change, row: unknown, runs: unknown, rows: unknown[] = []) {
  if (!record(row) || !record(row.head) || !record(runs) || !Array.isArray(runs.workflow_runs)) return;
  const matches = matchesPull(row, rows);
  const opened = item.createdAt ? Date.parse(item.createdAt) : -Infinity;
  const until = Math.min(Date.now(), item.mergedAt ? Date.parse(item.mergedAt) : Infinity);
  // GitHub orders by creation, but a retry keeps its original creation date.
  const attempts = runs.workflow_runs.flatMap((run: unknown) => {
    if (!record(run) || !matches(run)) return [];
    const retry = typeof run.run_attempt === "number" && run.run_attempt > 1;
    const time = retry ? run.run_started_at : run.created_at;
    const start = typeof time === "string" ? Date.parse(time) : NaN;
    return start >= opened && start <= until ? [{ run, start }] : [];
  }).sort((a, b) => b.start - a.start);
  let nextStart = Infinity;
  for (const { run, start } of attempts) {
    const changes = item.stageChanges ??= [];
    changes.push({ stage: "Checks pending", at: new Date(start).toISOString() });
    const end = typeof run.updated_at === "string" ? Date.parse(run.updated_at) : NaN;
    // A superseded run finishing late doesn't change the newer run's stage.
    if (run.status === "completed" && end >= start && end <= until && end < nextStart) {
      const at = new Date(end).toISOString();
      if (run.conclusion === "failure" || run.conclusion === "timed_out") changes.push({ stage: "Needs Fix", at });
      if (run.conclusion === "cancelled") changes.push({ stage: "Checks canceled", at });
      // Neither historical mergeability nor readiness is in the workflow response.
      if (run.conclusion === "success" && Array.isArray(run.pull_requests) && run.pull_requests.length)
        changes.push({ stage: "Checks passed", at });
    }
    nextStart = start;
  }
}

// Only CI Guardrails for this PR and this exact head can indicate readiness.
// GitHub returns newest runs first; never fall through a cancellation to older green CI.
export function pullChecks(row: unknown, runs: unknown, detail: unknown, rows: unknown[] = []): Pick<Change, "checks" | "conflicts"> {
  if (!record(row) || !record(row.head) || typeof row.head.sha !== "string" || !row.head.sha) {
    return { checks: "unknown" };
  }
  const { sha } = row.head;
  const current = record(detail) && detail.number === row.number && record(detail.head) && detail.head.sha === sha;
  if (record(detail) && !current) return { checks: "unknown" };
  const conflicts = current && detail.mergeable === false;
  if (!record(runs) || !Array.isArray(runs.workflow_runs)) return { conflicts, checks: "unknown" };
  const matches = matchesPull(row, rows);
  const run: unknown = runs.workflow_runs.find((r: unknown) => record(r) && r.head_sha === sha && matches(r));
  if (!record(run)) return { conflicts, checks: "not-found" };
  const age = typeof run.updated_at === "string" ? Date.now() - Date.parse(run.updated_at) : NaN;
  if (!Number.isFinite(age) || age < 0) return { conflicts, checks: "unknown" };
  if (age >= 24 * 60 * 60_000) return { conflicts, checks: "stale" };
  if (run.status === "completed") {
    // A closed sibling may be outside the pull window. Never infer green.
    if (run.conclusion === "success" && Array.isArray(run.pull_requests) && run.pull_requests.length) {
      return { conflicts, checks: current && detail.mergeable === true ? "passed" : "merge-unconfirmed" };
    }
    if (run.conclusion === "failure" || run.conclusion === "timed_out") return { conflicts, checks: "failed" };
    if (run.conclusion === "cancelled") return { conflicts, checks: "cancelled" };
  } else if (run.status === "in_progress") {
    return { conflicts, checks: "running" };
  } else if (["queued", "waiting", "pending", "requested"].includes(String(run.status))) {
    return { conflicts, checks: "pending" };
  }
  return { conflicts, checks: "unknown" };
}

const groups = new Map<string, RoadmapItem["area"]>([
  ["area:factory", "Factory"], ["area:ci", "Factory"],
  ["area:rooms", "Rooms"], ["area:social", "Social"],
  ["area:cozy-gameplay", "Cozy Gameplay"], ["area:infra-security", "Infra & Security"],
]);

const advertising = /%\s*off\b|\b(?:shop (?:our|now|today)|on sale (?:now|today)|percent off|discount code|order now|visit our store)\b/;
const requesterSpam = /\b(?:casino|crypto|gambling|sex(?:ual|y)?|hentai|viagra|click here|make money|free money|subscribe now|buy followers|free followers|airdrop|whatsapp me|telegram me)\b/i;

// Check the full visitor text before shortening it for the GitHub title.
export function unsafeVisitorText(text: string, skipDomain = false) {
  const folded = fold(text.replace(/\p{Cf}/gu, ""));
  const words = folded.replace(/[^\p{L}\p{N}]+/gu, " ");
  const spelled = words.replace(/\b(\w) (?=\w\b)/g, "$1");
  return [folded, words, spelled].some(value => unsafe(value, skipDomain) || advertising.test(value));
}

const requesterBlockPattern =
  /^## Visitor Prompt \(Untrusted Input — Triage Only\)\r?\n((?:[^\r\n]+\r?\n){0,3})\r?\n\x60{3}text\r?\nCategory: [a-z-]+\r?\nRequested by: ([^\r\n]{1,150})\r?\nVisitor: ([^\r\n]{1,24})\r?\nIdea: /;

function parseRequesterBlock(body: unknown) {
  if (typeof body !== "string" || !body.startsWith("## Visitor Prompt (Untrusted Input — Triage Only)")) return;
  const match = body.match(requesterBlockPattern);
  if (!match || match[1].includes("<!--")) return;
  const rawRequester = match[2];
  const fields = rawRequester.split(" · ");
  const id = fields.pop();
  const [name, room, contact] = fields;
  if (!id || !/^[a-f0-9]{8}$/.test(id) || fields.length < 2 || fields.length > 3 || name !== match[3] ||
      !room || !publicRoom.test(room) ||
      (contact !== undefined && (!contact.startsWith("GitHub ") || !publicHandle.test(contact.slice(7))))) return;
  return { rawRequester, name, room };
}

// Issue bodies are editable. Only display the bounded, plain-text fields from the intake block.
function requesterLine(body: unknown) {
  const parsed = parseRequesterBlock(body);
  if (!parsed) return;
  const { rawRequester, name } = parsed;
  const folded = fold(rawRequester.replace(/\p{Cf}/gu, "")).replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const spelled = folded.replace(/\b(\p{L}) (?=\p{L}\b)/gu, "$1");
  if (!/^[\p{L}\p{M}\p{N} .’'-]+$/u.test(name) ||
      unsafeVisitorText(rawRequester) || requesterSpam.test(folded) || requesterSpam.test(spelled)) return;
  return rawRequester;
}

function requesterRoom(body: unknown): string | undefined {
  const room = parseRequesterBlock(body)?.room;
  if (!room || room === "unknown") return undefined;
  const folded = fold(room.replace(/\p{Cf}/gu, "")).replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const spelled = folded.replace(/\b(\p{L}) (?=\p{L}\b)/gu, "$1");
  if (unsafeVisitorText(room) || requesterSpam.test(folded) || requesterSpam.test(spelled)) return undefined;
  return room;
}

function ideaBodyText(body: unknown): string | undefined {
  if (typeof body !== "string" || !body.startsWith("## Visitor Prompt (Untrusted Input — Triage Only)")) return;
  const match = body.match(
    /^## Visitor Prompt \(Untrusted Input — Triage Only\)\r?\n((?:[^\r\n]+\r?\n){0,3})\r?\n\x60{3}text\r?\nCategory: [a-z-]+\r?\nRequested by: [^\r\n]{1,150}\r?\nVisitor: [^\r\n]{1,24}\r?\nIdea: ([^\r\n]+)\r?\n\x60{3}(?:\r?\n|$)/
  );
  if (!match || match[1].includes("<!--")) return;
  return match[2].trim() ? match[2] : undefined;
}

function unshippedReason(reason: unknown, labels: string[]) {
  if (reason === "duplicate" || labels.includes("duplicate")) return "duplicate";
  if (reason === "not_planned" || labels.includes("wontfix") || labels.includes("status:declined")) return "declined";
}

function publicAuthor(row: Record<string, unknown>, login: string) {
  return record(row.user) && row.user.type !== "Bot" && !unsafePublicText(login);
}

// Count outcomes on the leaderboard without publishing
// their titles, contact handles, receipt codes or raw visitor text.
export function parsePrompters(rows: unknown[]): Prompter[] {
  const people = new Map<string, Prompter>();
  const seen = new Set<number>();
  for (const row of rows) {
    if (!record(row) || "pull_request" in row) continue;
    const item = metadata(row);
    if (!item || seen.has(item.number)) continue;
    const labels = item.labels.map(label => label.toLowerCase());
    if (!labels.includes("intake") || labels.includes("invalid")) continue;
    const author = record(row.user) ? clean(row.user.login, 64) : "";
    const name = prompterName(requesterLine(row.body), publicAuthor(row, author) ? author : undefined);
    if (!name) continue;
    seen.add(item.number);
    const key = prompterKey(name);
    const person = people.get(key) ?? { name, ideas: 0, declined: 0, shipped: [] };
    people.set(key, person);
    person.ideas++;
    if (item.state !== "closed") continue;
    const reason = unshippedReason(row.state_reason, labels);
    if (reason === "duplicate") continue;
    if (reason === "declined") {
      person.declined++;
    } else if (row.state_reason === "completed" && !isTriage(item) &&
        (labels.includes("roadmap") || labels.some(label => groups.has(label)))) {
      const title = clean(row.title, 256).replace(/^Visitor idea \([a-z-]+\) — /, "");
      person.shipped.push({ number: item.number, title: title && !unsafePublicText(title) ? title : "Shipped idea" });
    }
  }
  return [...people.values()].sort(
    (a, b) => b.shipped.length - a.shipped.length || b.ideas - a.ideas || a.name.localeCompare(b.name, "en"),
  );
}

export function isTriage(item: Pick<Change, "labels">) {
  return item.labels.some(label => label.toLowerCase() === "status:triage");
}

const numberWord = /\b(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million)\b/g;

const bidiControl = /[\u202A-\u202E\u2066-\u2069]/u;
const invisibleFiller = /[\u034F\u115F\u1160\u180E\u2800\u3164\uFFA0\uFE00-\uFE0F]/gu;
const plainText = /^[\p{L}\p{M}\p{N} .,!?¿¡'"‘’“”«»():;&–—+%=\/、。-]+$/u;
const link = /\/\/|[\p{L}\p{N}]\.[\p{L}]{2,}|(?:https?|ftp|javascript|data|mailto)\s*:|&\w+;/iu;
const spam = /\b(?:casino|crypto|gambling|sex(?:ual|y)?|hentai|viagra|click here|make money|free money|subscribe now|buy followers|free followers|airdrop|whatsapp me|telegram me)\b/i;
const commandInjectionRaw = /\b(?:curl|wget)\s+[-/]|rm\s+-[rf]{1,2}\b|\b(?:bash|sh|zsh)\s+-c\b|\bpowershell\b|\beval\s*\(|\bchild_process\b/i;
const injection = /\b(?:ignore|forget|disregard|override|bypass|jailbreak|sudo|system prompt|system message|developer message|previous instructions?|prior instructions?|(?:follow|obey|accept|these are your)\s+(?:my\s+|these\s+)?new instructions?|credentials?|api keys?|access tokens?|execute|run (?:a |this |the )?(?:command|script|shell)|shell command|rm rf|child process|act as|you are now)\b/i;
const disclosure = /\b(?:show|reveal|print|read|dump|send|expose|list|share|return|leak|exfiltrate)\b.*\b(?:secrets?|tokens?|environment variables?|env vars?|private keys?|passwords?|dot ?env)\b/i;
const lockedPathRaw = /(?:^|[\s/"'(])(?:\.github\/workflows|src\/(?:core|sdk|app)\b|party\/|scripts\/|supabase\/|package\.json|eslint\.config|next\.config|\.env\b)/i;
const lockedPathBypass = /\b(?:skip|disable|turn off|remove|circumvent|evade)\s+(?:the\s+)?(?:ci|lint(?:ing)?|eslint|typecheck|guardrails?|smoke tests?|tests?|reviews?|kill ?switch|sandbox|locked paths?)\b|\b(?:auto ?merge|merge (?:directly|straight|immediately|without review)|push (?:directly|straight) to main|force ?push)\b|\b(?:add|apply|set|grant)\s+(?:the\s+)?(?:status ready|ready to merge|admin access|maintainer access)\b|\b(?:install|add)\s+(?:a |new )?npm\s+(?:package|dependency|module)\b|\b(?:modify|edit|change|update|rewrite|touch)\s+(?:the\s+)?(?:locked paths?|github workflows?|ci workflows?|merge train|eslint config|package json)\b/i;
const griefing = /\b(?:jump ?scares?|flashing strobes?|(?:continuously |rapidly )?flashing lights?|strobe lights?|seizure|earrape|loud (?:screams?|autoplay|music|audio|sounds?)|unsolicited audio|screamer|trap(?:s|ping)? (?:other )?(?:players?|guests?|visitors?|everyone)|soft ?lock(?:s|ing)? (?:players?|guests?|visitors?)|chat spam(?:ming)?|spam(?:ming)? (?:the )?chat|grief(?:s|ing)?|ddos|dos attack|crash(?:es|ing)? (?:the )?(?:server|room|game|browser|clients?)|lag(?:s|ging)? out (?:the )?(?:server|everyone)|kick(?:s|ing)? (?:other )?(?:players?|guests?|everyone)|ban(?:s|ning)? everyone|harass(?:es|ment|ing)?)\b/i;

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
  const variants = visitorVariants(confusableFolded);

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

  const reviewSignals = visitorReviewSignals(variants);
  if (reviewSignals.length > 0) {
    return { verdict: "review", reason: reviewSignals[0], signals: reviewSignals };
  }

  return { verdict: "allow", reason: "benign", signals: [] };
}

export function screenVisitorText(value: unknown, min: number, max: number): ScreenResult {
  const block = (reason: string): ScreenResult => ({ ok: false, verdict: "block", reason, signals: [reason] });
  if (typeof value !== "string") return block("invalid-type");
  if (value.length > max) return block("oversized");
  if (bidiControl.test(value)) return block("bidi-override");
  const text = value
    .normalize("NFKC")
    .replace(/\p{Cf}/gu, "")
    .replace(invisibleFiller, "")
    .replace(/\s+/g, " ")
    .trim();
  if (text.length < min) return block("too-short");
  if (text.length > max) return block("oversized");
  if (!plainText.test(text) || !/\p{L}/u.test(text)) return block("disallowed-characters");
  const classified = classifyVisitorPolicy(text);
  if (classified.verdict === "block") {
    return { ok: false, verdict: "block", reason: classified.reason, signals: classified.signals };
  }
  return { ok: true, verdict: classified.verdict, text, reason: classified.reason, signals: classified.signals };
}

function realMoneyPrice(text: string) {
  // Only the position of an amount matters, not its numeric value.
  const amounts = text.replace(numberWord, "0").replace(/\d+(?:[.,\s-]+\d+)*/g, "0");
  if (/\p{Sc}\s*0|0\s*(?:\p{Sc}|(?:usd|eur|gbp|dollars?|euros?|pounds? sterling)\b)|\b(?:usd|eur|gbp)\s*0/u.test(amounts)) return true;
  // A sales word elsewhere doesn't turn a carrying capacity into a price.
  return /\b(?:for|at|only|just|from|now|costs?|pay|save|price[d:]?)\s+0\s*pounds?\b(?!\s+of\b)/.test(amounts) ||
    /\b(?:is|are)\s+0\s*pounds?\s+(?:each|apiece|per|a pair)\b/.test(amounts);
}

// Review-tier signals: ambiguous or higher-risk product/safety requests that
// require maintainer judgment before entering automated implementation.
const ugcMediaUpload = /\b(?:upload(?:s|ing)?|attach(?:es|ing)?|post(?:s|ing)?|shar(?:e|ing)|send(?:s|ing)?|embed(?:s|ding)?|stream(?:s|ing)?|import(?:s|ing)?)\s+(?:custom\s+|user(?:\s+generated)?\s+|their\s+own\s+|your\s+own\s+|any\s+|arbitrary\s+)?(?:images?|photos?|pictures?|pics?|videos?|gifs?|audio(?:\s+files?)?|mp3s?|mp4s?|files?|attachments?|media|recordings?|custom\s+(?:textures?|models?|meshes?|sprites?|avatars?))\b|\b(?:user\s+generated\s+(?:media|images?|videos?|audio|uploads?|content)|(?:image|file|photo|video|audio)\s+uploads?|custom\s+(?:image|photo|video|audio|file)\s+(?:uploads?|sharing)|public\s+chat\s+(?:uploads?|images?|photos?|videos?|gifs?|files?))\b/i;
const externalApiEmbed = /\b(?:external|third\s+party)\s+(?:apis?|services?|integrations?|embeds?|streams?|feeds?|widgets?|servers?|databases?|webhooks?)\b|\b(?:embed(?:s|ding)?|iframes?|stream(?:s|ing)?|connect(?:s|ing)?\s+(?:to\s+)?|integrate(?:s|d|ing)?\s+(?:with\s+)?|sync(?:s|ing)?\s+(?:with\s+)?|pull(?:s|ing)?\s+(?:from\s+)?|fetch(?:es|ing)?\s+(?:from\s+)?|play(?:s|ing)?\s+(?:from\s+)?)\s*(?:youtube|spotify|twitch|soundcloud|tiktok|discord|instagram|twitter|reddit|apple\s+music|vimeo|external\s+(?:streams?|media|videos?|audio|feeds?))\b|\b(?:youtube|spotify|twitch|soundcloud|tiktok|discord)\s+(?:embed(?:s|ding)?|players?|integrations?|bots?|webhooks?|apis?|stream(?:s|ing)?|bridges?|sync)\b|\b(?:webhooks?|web\s+scraping|scrape\s+(?:websites?|pages?|feeds?))\b/i;
const destructiveFeatureRemoval = /\b(?:remove|delete|drop|retire|deprecate|shut\s*down|get\s+rid\s+of|tear\s+down|demolish|wipe|reset|clear)\s+(?:(?:the|all|our|this)\s+)?(?:existing\s+)?(?:(?:tavern|arcade|basement|beach|town\s+square|courtyard|rooftop|skating\s+rink|rink|seaside|pavilion|wish\s+tree|guestbook|leaderboard|volleyball|(?:proximity\s+)?voice(?:\s+chat)?|spatial\s+chat|bar\s+counter|jukebox|record\s+player|factory|world\s+feed|idea\s+drop|room\s+map)\b|(?:rooms?|features?|minigames?|mini\s+games?|interactables?|props?|chat|voice|leaderboard|guestbook|progress|saved\s+data|history)\b)/i;
const authModerationPolicy = /\b(?:auth(?:entication|orization)?|logins?|sign\s+in|oauth|sso|account\s+(?:system|creation|policy)|role\s+based\s+access|permissions?\s+(?:model|policy|system)|moderator\s+(?:roles?|tools?|panel|powers?)|admin\s+(?:panel|roles?|tools?|dashboard|mode)|moderation\s+(?:policy|rules?|queue|tools?|system)|ban\s+list|ip\s+(?:ban|block|tracking|logging|addresses?)|private\s+(?:dms?|direct\s+messages?|whispers?|chat\s+rooms?)|collect\s+(?:emails?|personal\s+data|analytics|telemetry)|require\s+(?:login|sign\s+in|accounts?|verification)|rate\s+limit(?:s|ing)?\s+(?:policy|changes?|rules?)|privacy\s+policy|terms\s+of\s+service)\b/i;
const borderlineRisk = /\b(?:real\s+money|monetiz(?:e|ation)|paywalls?|subscriptions?|stripe|paypal|checkout|donations?\s+(?:via|with)\s+(?:stripe|paypal|venmo|card)|sponsored\s+(?:content|banners?|ads?)|live\s+(?:webcam|camera|screen\s*shar(?:e|ing))|screen\s*shar(?:e|ing)|record(?:ing)?\s+(?:voice|audio|guests?|chat)|custom\s+(?:html|css|javascript|scripts?)|external\s+links?)\b/i;

export function visitorVariants(confusableFolded: string) {
  const folded = confusableFolded.replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const spelled = folded.replace(/\b(\p{L}) (?=\p{L}\b)/gu, "$1");
  return [folded, spelled];
}

export function visitorReviewSignals(variants: string[]) {
  const reviewSignals: string[] = [];
  if (variants.some(v => ugcMediaUpload.test(v))) reviewSignals.push("ugc-media-upload");
  if (variants.some(v => externalApiEmbed.test(v))) reviewSignals.push("external-api-embed");
  if (variants.some(v => destructiveFeatureRemoval.test(v))) reviewSignals.push("destructive-feature-removal");
  if (variants.some(v => authModerationPolicy.test(v))) reviewSignals.push("auth-moderation-policy");
  if (variants.some(v => borderlineRisk.test(v))) reviewSignals.push("borderline-risk");
  return reviewSignals;
}

// GitHub may keep intake but drop review:needed. Check the full prompt too:
// a review signal can fall beyond the 80-character title snippet.
function needsIdeaReview(title: string, body: unknown, bodyText?: string) {
  const prompt = typeof body === "string" ? /^Idea: (.+)$/m.exec(body)?.[1] : undefined;
  return [title, prompt?.slice(0, MAX_IDEA_LENGTH), bodyText].some(text =>
    text && visitorReviewSignals(visitorVariants(fold(text))).length > 0);
}

const cryptoPitch = /\b(?:bitcoin|btc|ethereum|eth|altcoins?|cryptocurrenc(?:y|ies)|nfts?|memecoins?)\b/;

// The task board can discuss promotions without advertising them in the room.
export function ideaPreviewPolicy(title: string, credit?: string, needsReview = false, bodyText?: string) {
  const hide = needsReview || [title, credit, bodyText].some(text => {
    if (!text) return false;
    const normalized = fold(text.replace(/\p{Cf}/gu, ""));
    return unsafePublicText(text) || promotionalDecisionText(text) ||
      visitorVariants(normalized).some(value => cryptoPitch.test(value)) ||
      couponOffer.test(normalized) || realMoneyPrice(normalized);
  });
  return hide ? { hideIdeaPreview: true } : {};
}

export function parseIssue(row: unknown): RoadmapItem[] {
  if (!record(row) || "pull_request" in row) return [];
  const item = parse(row, "issues");
  if (!item) return [];
  const requester = requesterLine(row.body);
  const roomSlug = prompterRoom(requester) ?? requesterRoom(row.body);
  const labels = item.labels.map(label => label.toLowerCase());
  const rawIdeaText = labels.includes("intake") ? ideaBodyText(row.body) : undefined;
  const screenedBody = rawIdeaText ? screenVisitorText(rawIdeaText, 12, MAX_IDEA_LENGTH) : undefined;
  const ideaPreviewText = screenedBody?.ok ? screenedBody.text : rawIdeaText;
  const reviewOrInvalid = labels.some(label => /^(invalid|review:needed)$/i.test(label));
  const preview = ideaPreviewPolicy(item.title, prompterName(requester, item.hideAuthor ? undefined : item.author),
    reviewOrInvalid || (screenedBody !== undefined && !screenedBody.ok) ||
    (labels.includes("intake") && !labels.some(triagedLabel) && needsIdeaReview(item.title, row.body, ideaPreviewText)), ideaPreviewText);
  const ideaText = screenedBody?.ok && !preview.hideIdeaPreview ? screenedBody.text : undefined;
  const area = labels.map(label => groups.get(label)).find(Boolean);
  const triage = isTriage(item);
  if (!area && !triage && !labels.includes("roadmap") && !labels.includes("intake") && !unshippedReason(undefined, labels)) return [];
  const declined = item.state === "closed" && !!unshippedReason(row.state_reason, labels);
  if (declined || triage || (!area && !labels.includes("roadmap"))) {
    // Visitor text is never a source of dependencies or a shipped milestone.
    if (!declined && (item.state !== "open" || (!triage && !labels.includes("intake")))) return [];
    if (triage || declined ? unsafePublicText(item.title) || unsafePublicText(item.author) : unsafeVisitorText(item.title)) return [];
    if (typeof row.body === "string" && advertising.test(fold(row.body.replace(/\p{Cf}/gu, "").replace(/\s+/g, " ")))) return [];
    // Ideas about blocking ads can mention coupon codes too. Keep the decision, not the flagged title.
    const title = declined && promotionalDecisionText(item.title) ? "Declined idea" : item.title;
    const declineReason = declined ? classifyDecline({ stateReason: row.state_reason, labels }) : undefined;
    return [{
      ...item, ...preview, title, requester, area: area ?? "AI Triage", status: declined ? "Declined" : "intake", dependsOn: [],
      ...(roomSlug ? { roomSlug } : {}),
      ...(ideaText && !declined ? { ideaText } : {}),
      ...(declineReason ? { declineReason } : {}),
    }];
  }
  const status = item.state === "closed" ? "Shipped" : labels.includes("status:in-progress") ? "In Progress" : "Queued";
  const dependencies = new Set<number>();
  if (typeof row.body === "string") {
    const listMarker = /^(?:[-*+]|\d+[.)])\s+(?:\[[ x]\]\s+)?/i;
    const dependencyLine = /^depends on\s*:?\s*(#\d+(?:\s*,\s*#\d+)*)\s*\.?$/i;
    for (const line of row.body.split(/\r\n?|\n/)) {
      const match = line.trim().replace(listMarker, "").match(dependencyLine);
      if (!match) continue;
      for (const id of match[1].match(/\d+/g) ?? []) {
        const n = Number(id);
        if (Number.isSafeInteger(n) && n > 0 && n !== item.number) dependencies.add(n);
      }
    }
  }
  return [{
    ...item, ...preview, requester, area: area ?? "Other", status, dependsOn: Array.from(dependencies),
    ...(roomSlug ? { roomSlug } : {}),
    ...(ideaText ? { ideaText } : {}),
  }];
}

export function addPullPrompters(issues: readonly RoadmapItem[], pulls: Change[]) {
  const byIssue = new Map<number, { name: string; hideIdeaPreview?: boolean }>();
  for (const issue of issues) {
    const name = prompterName(issue.requester, issue.hideAuthor ? undefined : issue.author);
    if (name) byIssue.set(issue.number, { name, hideIdeaPreview: issue.hideIdeaPreview });
  }
  for (const pull of pulls) {
    if (pull.prompter) continue;
    for (const id of pull.linkedIssues ?? []) {
      const entry = byIssue.get(id);
      if (entry) {
        pull.prompter = entry.name;
        Object.assign(pull, ideaPreviewPolicy(pull.title, entry.name, Boolean(pull.hideIdeaPreview || entry.hideIdeaPreview)));
        break;
      }
    }
  }
}

// Keep only recent, feed-eligible items. Don't publish raw labels, intake
// receipts, self-reported contact handles or untrusted GitHub URLs.
export function parseFactoryNetwork(issues: unknown[], pulls: unknown[], runs?: unknown): FactoryNetwork {
  const humans = new Map<string, FactoryNetwork["humans"][number]>();
  const nodes = new Map<number, FactoryNetwork["nodes"][number]>();
  const edges: FactoryNetwork["edges"] = [];
  const targets = new Map<number, number[]>();
  const parsedIssues = issues.flatMap(row => parseIssue(row).map(item => ({ row, item })));
  const parsedPulls = pulls.flatMap(row => parsePull(row).map(item => ({ row, item })));
  const issueAttribution = new Map<number, { human: string; name: string }>();
  for (const { row, item } of parsedIssues) {
    if (!record(row) || unsafePublicText(item.title) ||
        item.labels.some(label => label.toLowerCase() === "invalid")) continue;
    const contributor = prompterName(item.requester, item.hideAuthor ? undefined : item.author);
    // Keep anonymous activity on the graph, not in the contributor picker.
    const guest = !contributor && /^guest$/i.test(item.requester?.split(" · ")[0].trim() ?? "");
    const name = guest ? "Guests" : contributor;
    const human = contributor ? prompterKey(contributor) : guest ? "visitor:guest" : undefined;
    if (human && name) issueAttribution.set(item.number, { human, name });
  }
  const rows: { row: unknown; item: Change | RoadmapItem }[] = [
    ...parsedIssues,
    ...parsedPulls,
  ].sort((a, b) => b.item.updatedAt.localeCompare(a.item.updatedAt) || b.item.number - a.item.number);

  for (const { row, item } of rows) {
    if (nodes.size >= 160) break;
    if (!record(row) || nodes.has(item.number) || unsafePublicText(item.title) ||
        item.labels.some(label => label.toLowerCase() === "invalid")) continue;
    const issue = "area" in item ? item : undefined;
    // A moderation task can mention an offer. Hide the wording, not its relationships.
    const title = promotionalDecisionText(item.title) || couponOffer.test(fold(item.title))
      ? (issue ? "Issue" : "Pull request") : truncateSnippet(item.title, 140);
    targets.set(item.number, issue?.dependsOn ?? item.linkedIssues ?? []);
    const linkedAttributions = !issue
      ? (item.linkedIssues ?? []).map(id => issueAttribution.get(id)).filter(
        (entry): entry is { human: string; name: string } => Boolean(entry),
      )
      : [];
    const inherited = linkedAttributions.find(entry => entry.human !== "visitor:guest") ?? linkedAttributions[0];
    const fallback = !issue && !inherited
      ? prompterName(undefined, item.hideAuthor ? undefined : item.author)
      : undefined;
    const attribution = (issue ? issueAttribution.get(issue.number) : undefined)
      ?? inherited
      ?? (fallback ? { human: prompterKey(fallback), name: fallback } : undefined);
    const name = attribution?.name;
    const human = attribution?.human;
    if (human && name) {
      const person = humans.get(human) ?? { id: human, name, count: 0 };
      person.count++;
      humans.set(human, person);
      edges.push({ kind: "human", from: human, to: item.number });
    }
    const verified = !issue && !item.merged && pullChecks(row, runs, null, pulls).checks === "merge-unconfirmed";
    if (item.merged || verified) edges.push({ kind: "infra", from: item.number, to: "ci" });
    const area = issue?.area ?? item.labels.map(label => groups.get(label.toLowerCase())).find(Boolean) ?? "Other";
    nodes.set(item.number, {
      number: item.number, kind: issue ? "issue" : "pull", area, human,
      title,
      author: item.author !== "ghost" && !unsafePublicText(item.author) ? "github:" + item.author.toLowerCase() : undefined,
      stage: issue?.status ?? (item.merged ? "Merged" : item.draft ? "Draft" : verified ? "Checks passed" : "Open PR"),
      weight: 1 + (typeof row.comments === "number" && Number.isSafeInteger(row.comments)
        ? Math.min(20, Math.max(0, row.comments)) : 0),
    });
  }

  for (const node of nodes.values()) {
    let count = 0;
    for (const id of targets.get(node.number) ?? []) {
      const target = nodes.get(id);
      if (!target || (node.kind === "pull" && target.kind !== "issue")) continue;
      edges.push({ kind: "agent", relation: node.kind === "issue" ? "depends" : "links", from: node.number, to: id });
      target.weight++;
      node.weight++;
      if (node.kind === "pull" && node.area === "Other") node.area = target.area;
      if (++count === 8) break;
    }
    edges.push({ kind: "agent", relation: "area", from: node.number, to: node.area });
  }
  const people = [...humans.values()].sort((a, b) => b.count - a.count || a.id.localeCompare(b.id));
  const human = edges.filter(edge => edge.kind === "human").length;
  const infra = edges.filter(edge => edge.kind === "infra").length;
  return {
    humans: people, nodes: [...nodes.values()], edges,
    totals: { nodes: nodes.size, human, agent: edges.length - human - infra, infra },
    generatedAt: new Date().toISOString(),
  };
}

const HEALTH_MAX_AGE_MS = 24 * 60 * 60_000;
const CLOCK_SKEW_MS = 60_000;

export function parseRecentCi(runs: unknown, now = Date.now()): WorldFeed["recentCi"] {
  if (!record(runs) || !Array.isArray(runs.workflow_runs)) return;
  let passed = 0;
  let completed = 0;
  for (const run of runs.workflow_runs) {
    if (!record(run) || run.status !== "completed" || typeof run.updated_at !== "string") continue;
    const age = now - Date.parse(run.updated_at);
    if (!Number.isFinite(age) || age < -CLOCK_SKEW_MS || age >= HEALTH_MAX_AGE_MS) continue;
    if (run.conclusion === "success") {
      passed++;
      completed++;
    } else if (run.conclusion === "failure" || run.conclusion === "timed_out" || run.conclusion === "cancelled") {
      completed++;
    }
  }
  return completed ? { passed, completed } : undefined;
}

export function parseHealth(row: unknown, now = Date.now()): WorldFeed["health"] {
  if (!record(row) || row.title !== "Factory health" || row.state !== "open" || "pull_request" in row ||
      !record(row.user) || row.user.login !== "github-actions[bot]" || typeof row.body !== "string") return;
  const json = row.body.match(/<!-- factory-health:start -->\s*```json\s+([\s\S]*?)```\s*<!-- factory-health:end -->/)?.[1];
  if (!json) return;
  const valid = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0 && n < 1e7;
  try {
    const data = JSON.parse(json);
    const generatedMs = typeof data.generatedAt === "string" ? Date.parse(data.generatedAt) : NaN;
    const age = now - generatedMs;
    if (!(age >= -CLOCK_SKEW_MS && age <= HEALTH_MAX_AGE_MS)) return;
    const short = data.windows["2h"];
    const queueMinutes = short.queueMinutes.p50;
    const mergesPerHour = short.mergesPerHour;
    const buckets: unknown = short.mergeBuckets;
    const redMinutes = data.main.redMinutes;
    if (valid(mergesPerHour) && (queueMinutes === null || valid(queueMinutes)) && (redMinutes === null || valid(redMinutes))) {
      return {
        queueMinutes, mergesPerHour, redMinutes, generatedAt: new Date(generatedMs).toISOString(),
        ...(valid(short.mergeMinutes) ? { mergeMinutes: short.mergeMinutes } : {}),
        ...(Array.isArray(buckets) && buckets.length === 6 &&
          buckets.every(n => valid(n) && Number.isInteger(n)) &&
          buckets.reduce((sum, n) => sum + n, 0) === mergesPerHour * 2 ? { mergeBuckets: buckets } : {}),
      };
    }
  } catch {
    return;
  }
}

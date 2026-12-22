// Structured reasons for ideas closed without shipping. The server derives
// them from GitHub's close reason, labels and the trusted closing note, so the
// World Feed can say why something was declined even without a note.

export const declineKinds = ["duplicate", "superseded", "rules", "out-of-scope", "not-planned"] as const;
export type DeclineKind = typeof declineKinds[number];

export interface DeclineReason {
  kind: DeclineKind;
  /** The issue or PR it was closed in favour of, when one is named. */
  ref?: number;
}

export const declineCopy: Record<DeclineKind, { title: string; detail: string }> = {
  duplicate: { title: "Duplicate", detail: "Another idea already covers this." },
  superseded: { title: "Superseded", detail: "Replaced by another issue or PR." },
  rules: { title: "Breaks a house rule", detail: "Conflicts with the café's safety, content or contribution rules." },
  "out-of-scope": { title: "Out of scope", detail: "Not a fit for the café." },
  "not-planned": { title: "Not planned", detail: "Closed with no plans to build it." },
};

const ruleLabels = new Set([
  "invalid", "spam", "abuse", "unsafe", "security", "policy", "locked-path",
  "status:rejected-policy", "declined:rules",
]);
const scopeLabels = new Set(["out-of-scope", "declined:out-of-scope"]);
const supersededLabels = new Set(["superseded", "declined:superseded"]);

const explicitRefPattern =
  /\b(?:duplicate of|dupe of|superseded by|replaced by|covered (?:by|in)|tracked in|folded into|merged into|in fav(?:ou)?r of|closing for)\s+(?:issue |pr |pull request )?#(\d{1,7})\b/i;
const fallbackRefPattern = /\bsee\s+(?:issue |pr |pull request )?#(\d{1,7})\b/i;
const supersededNote = /\b(?:superseded|replaced by|in fav(?:ou)?r of|folded into|merged into)\b/i;
const duplicateNote = /\b(?:duplicate|dupe)\b/i;
const rulesNote =
  /\b(?:violat(?:es|ed|ing|ion)|against (?:the |our )?(?:rules|guidelines|policy)|locked paths?|not allowed|unsafe|spam|abus(?:e|ive)|prompt[- ]injection|security (?:risk|rules?|policy))\b/i;
const scopeNote = /\b(?:out of scope|outside (?:the |our )?scope|not a (?:good )?fit|doesn['’]t fit)\b/i;

export function classifyDecline({
  stateReason,
  labels,
  note,
}: {
  stateReason?: unknown;
  labels: readonly string[];
  note?: string;
}): DeclineReason {
  const lower = labels.map(label => label.toLowerCase());
  const raw = typeof note === "string" ? note : "";
  // Ignore follow-up questions so asking about a duplicate never overrides a closing statement.
  const text = raw.split(/(?<=[.!?])\s+/).filter(sentence => !sentence.includes("?")).join(" ");
  const refMatch = text.match(explicitRefPattern) ?? text.match(fallbackRefPattern);
  const ref = refMatch ? Number(refMatch[1]) : undefined;
  const withRef = (kind: DeclineKind): DeclineReason => (ref ? { kind, ref } : { kind });

  // Explicit signals from GitHub and maintainers' labels win over note wording.
  if (lower.some(label => supersededLabels.has(label))) return withRef("superseded");
  if (stateReason === "duplicate" || lower.includes("duplicate")) {
    return supersededNote.test(text) ? withRef("superseded") : withRef("duplicate");
  }
  if (lower.some(label => ruleLabels.has(label))) return { kind: "rules" };
  if (lower.some(label => scopeLabels.has(label))) return { kind: "out-of-scope" };

  if (supersededNote.test(text)) return withRef("superseded");
  if (duplicateNote.test(text)) return withRef("duplicate");
  if (rulesNote.test(text)) return { kind: "rules" };
  if (scopeNote.test(text)) return { kind: "out-of-scope" };
  return { kind: "not-planned" };
}

export function isDeclineReason(value: unknown): value is DeclineReason {
  if (!value || typeof value !== "object") return false;
  const { kind, ref } = value as Record<string, unknown>;
  return (declineKinds as readonly unknown[]).includes(kind) &&
    (ref === undefined || (typeof ref === "number" && Number.isInteger(ref) && ref > 0));
}

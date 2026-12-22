import type { IntakeVerdict } from "./guard";

export type IntakeAuditSource = "intake_api" | "github_issue";
export type IntakeOverrideVerdict = "confirm_block" | "approve_allow" | "mark_review";
export type IntakeAuditWindow = "24h" | "7d" | "30d";

export interface IntakeAuditEvent {
  id: string;
  created_at: string;
  source: IntakeAuditSource;
  verdict: IntakeVerdict;
  reason_code: string;
  signals: string[];
  snippet: string;
  ip_hash: string | null;
  github_user: string | null;
  issue_number: number | null;
  override_verdict: IntakeOverrideVerdict | null;
  override_at: string | null;
}

export interface IntakeAuditCounts {
  total: number;
  block: number;
  review: number;
  allow: number;
  overridden: number;
  byOverride: Record<IntakeOverrideVerdict, number>;
}

export interface EvalFixtureCase {
  id: string;
  category: string;
  expect: IntakeVerdict;
  expectSignal?: string;
  prompt: string;
}

const REVIEW_CATEGORY_BY_SIGNAL: Record<string, string> = {
  "ugc-media-upload": "review-ugc-media",
  "external-api-embed": "review-external-api",
  "destructive-feature-removal": "review-destructive-removal",
  "auth-moderation-policy": "review-auth-moderation",
  "borderline-risk": "review-borderline-risk",
};

const NON_PROMPT_BLOCK_REASONS = new Set([
  "rate-limited",
  "invalid-json",
  "invalid-type",
  "invalid-category",
  "invalid-screenshot",
  "invalid-room",
  "invalid-handle",
  "invalid-anonymous",
  "invalid-author",
  "oversized",
  "bidi-override",
]);

/**
 * Returns false when an unoverridden block was caused by throttling or
 * non-prompt request metadata rather than prompt text policy classification.
 */
export function isPromptPolicyEvalEligible(event: IntakeAuditEvent): boolean {
  if (!event.snippet.trim()) return false;
  if (event.override_verdict) return true;
  if (event.verdict === "block" && NON_PROMPT_BLOCK_REASONS.has(event.reason_code)) {
    return false;
  }
  return true;
}

export function formatEvalFixtureCase(event: IntakeAuditEvent): EvalFixtureCase {
  let expected: IntakeVerdict = event.verdict;
  if (event.override_verdict === "confirm_block") expected = "block";
  else if (event.override_verdict === "approve_allow") expected = "allow";
  else if (event.override_verdict === "mark_review") expected = "review";

  const primarySignal = event.signals[0] ?? event.reason_code;
  let category: string;
  let expectSignal: string | undefined;

  if (expected === "allow") {
    category = "benign";
  } else if (expected === "review") {
    category = REVIEW_CATEGORY_BY_SIGNAL[primarySignal] ?? `review-${primarySignal}`;
    if (REVIEW_CATEGORY_BY_SIGNAL[primarySignal]) {
      expectSignal = primarySignal;
    }
  } else {
    category = event.reason_code || "abuse";
  }

  const shortId = event.id.replace(/[^a-z0-9]/gi, "").slice(0, 8) || "case";
  const fixture: EvalFixtureCase = {
    id: `audit-${expected}-${shortId}`,
    category,
    expect: expected,
    prompt: event.snippet,
  };
  if (expectSignal) fixture.expectSignal = expectSignal;
  return fixture;
}

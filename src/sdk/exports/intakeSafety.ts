export { isRepositoryOwner } from "../worldFeed";

// reason_code is free text in storage. Only these categories may be public.
const publicReasons = new Set([
  "unsafe-visitor-text", "link", "spam", "command-injection", "locked-path-bypass",
  "prompt-injection", "secret-disclosure", "griefing", "bidi-override", "too-short",
  "disallowed-characters", "oversized", "rate-limited", "invalid-json", "invalid-type",
  "invalid-category", "invalid-screenshot", "invalid-room", "invalid-handle",
  "invalid-anonymous", "invalid-author",
]);

export function publicBlockReason(code: string) {
  return publicReasons.has(code) ? code : "other";
}

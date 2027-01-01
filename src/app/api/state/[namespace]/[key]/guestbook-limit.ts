import { createHash } from "node:crypto";
import { extractClientIp } from "@/app/api/github/intake/guard";
import { MAX_ENTRIES_PER_VISITOR, SIGN_COOLDOWN_MS } from "@/sdk/guestbook";

export const GUESTBOOK_WINDOW_MS = 10 * 60_000;
const MAX_VISITORS = 4096;

type Signature = { at: number };

/**
 * Per-IP guestbook signing budget. Page author IDs are chosen by the client, so
 * the cooldown and page limit are also enforced against the caller's address.
 */
export class GuestbookSigners {
  private visitors = new Map<string, Signature[]>();

  /** Reserve a signature, or return the seconds until the visitor may sign. */
  claim(visitor: string, now = Date.now()): { release(): void } | number {
    const signatures = (this.visitors.get(visitor) ?? []).filter(s => s.at > now - GUESTBOOK_WINDOW_MS);
    const last = signatures.at(-1);
    const retryAt = Math.max(
      last ? last.at + SIGN_COOLDOWN_MS : 0,
      signatures.length >= MAX_ENTRIES_PER_VISITOR ? signatures[0].at + GUESTBOOK_WINDOW_MS : 0,
    );
    if (retryAt > now) return Math.ceil((retryAt - now) / 1000);
    if (!this.visitors.has(visitor) && this.visitors.size >= MAX_VISITORS) {
      this.prune(now);
      if (this.visitors.size >= MAX_VISITORS) return Math.ceil(SIGN_COOLDOWN_MS / 1000);
    }
    const signature = { at: now };
    signatures.push(signature);
    this.visitors.set(visitor, signatures);
    return {
      release: () => {
        const kept = (this.visitors.get(visitor) ?? []).filter(s => s !== signature);
        if (kept.length) this.visitors.set(visitor, kept);
        else this.visitors.delete(visitor);
      },
    };
  }

  private prune(now: number) {
    for (const [visitor, signatures] of this.visitors) {
      if (!signatures.some(s => s.at > now - GUESTBOOK_WINDOW_MS)) this.visitors.delete(visitor);
    }
  }
}

/** The platform-provided client address, hashed so raw IPs are never kept. */
export function guestbookVisitor(headers: Headers) {
  return createHash("sha256").update("guestbook:" + extractClientIp(headers)).digest("hex");
}

import { createHmac, timingSafeEqual } from "node:crypto";
import { resolvePulseSecret } from "./auth";

// Intake and feed routes may run in different processes. Authenticate the
// cache refresh with a short-lived, issue-specific receipt shared via Party.
export function signPulse(number: number, time: number, secret: string) {
  const message = number + "." + time;
  const signature = createHmac("sha256", secret).update("cafe-intake-v1:" + message).digest("base64url");
  return message + "." + signature;
}

export function verifyPulse(receipt: string) {
  if (!/^\d{1,16}\.\d{13}\.[\w-]{43}$/.test(receipt)) return;
  const [number, time] = receipt.split(".").map(Number);
  const age = Date.now() - time;
  if (!Number.isSafeInteger(number) || number < 1 || age < -5000 || age > 30_000) return;
  const secret = resolvePulseSecret();
  if (!secret) return;
  const expected = signPulse(number, time, secret);
  if (receipt.length === expected.length && timingSafeEqual(Buffer.from(receipt), Buffer.from(expected))) return time;
}

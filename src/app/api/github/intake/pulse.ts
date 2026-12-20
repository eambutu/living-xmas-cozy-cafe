import { createHmac, timingSafeEqual } from "node:crypto";

// Intake and feed routes may run in different processes. Authenticate the
// cache refresh with a short-lived, issue-specific receipt shared via Party.
export function signPulse(number: number, time: number, token: string) {
  const message = number + "." + time;
  const signature = createHmac("sha256", token).update("cafe-intake-v1:" + message).digest("base64url");
  return message + "." + signature;
}

export function verifyPulse(receipt: string) {
  const token = process.env.GITHUB_TOKEN?.trim();
  if (!token || !/^\d{1,16}\.\d{13}\.[\w-]{43}$/.test(receipt)) return;
  const [number, time] = receipt.split(".").map(Number);
  const age = Date.now() - time;
  if (!Number.isSafeInteger(number) || number < 1 || age < -5000 || age > 30_000) return;
  const expected = signPulse(number, time, token);
  if (receipt.length === expected.length && timingSafeEqual(Buffer.from(receipt), Buffer.from(expected))) return time;
}

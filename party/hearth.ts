// One snapshot per accepted log. Sample it on the room clock, including
// after reconnects, without broadcasting ticks or accumulating frame drift.
export interface Hearth {
  stokedAt: number;
  fromLevel: number;
}

const BURN_MS = 5 * 60_000;
const COOLDOWN_MS = 8_000;
export const LANDING_MS = 480;

export function fireLevel(hearth: Hearth, now: number) {
  const age = now - hearth.stokedAt;
  const rise = Math.max(0, Math.min(1, (age - LANDING_MS) / 1500));
  const level = hearth.fromLevel + (1 - hearth.fromLevel) * rise * rise * (3 - 2 * rise);
  return Math.max(0, level - Math.max(0, age - LANDING_MS - 1500) / BURN_MS);
}

export function stoke(hearth: Hearth, now: number): Hearth | null {
  if (now - hearth.stokedAt < COOLDOWN_MS) return null;
  return { stokedAt: now, fromLevel: fireLevel(hearth, now) };
}

// A brand new room starts warm, with no toss or cooldown on first join.
export function initialHearth(): Hearth {
  return { stokedAt: Date.now() - COOLDOWN_MS, fromLevel: 1 };
}

export const names = {
  penguin: "Pip the penguin",
  bear: "Honey bear",
  snowman: "Snow puff",
  mug: "Cocoa cup",
};
export type Prize = keyof typeof names;
export type Shelf = Record<Prize, number>;
export const emptyShelf: Shelf = { penguin: 0, bear: 0, snowman: 0, mug: 0 };

export function isPrize(value: unknown): value is Prize {
  return typeof value === "string" && Object.hasOwn(names, value);
}

// Shared KV is public. Keep only known prizes and bounded integer counts.
export function shelfOf(value: unknown): Shelf {
  const shelf = { ...emptyShelf };
  if (value && typeof value === "object") {
    for (const key of Object.keys(names) as Prize[]) {
      const count = (value as Shelf)[key];
      if (Number.isSafeInteger(count) && count > 0) shelf[key] = count;
    }
  }
  return shelf;
}

export type Win = { prize: Prize; id: string; before?: Shelf };
const historySize = 64;

// After enough other deliveries the ID may have been evicted. Don't
// replay an ambiguous write unless the prize count proves it never landed.
export function expired(value: unknown, { before, prize }: Win) {
  if (!before) return false;
  const now = shelfOf(value);
  if (now[prize] <= before[prize]) return false;
  const keys = Object.keys(names) as Prize[];
  return keys.reduce((sum, key) => sum + (now[key] - before[key]), 0) > historySize;
}

// A dropped response can leave a successful write looking like a failure.
// Remember a bounded window of delivery IDs so retrying won't count twice.
export function collect(value: unknown, delivery: Win) {
  const { prize, id } = delivery;
  const shelf = shelfOf(value);
  const previous = (value as { recent?: unknown } | null)?.recent;
  const recent = Array.isArray(previous)
    ? previous.filter(entry => typeof entry === "string" && /^\d{1,10}-\d{1,10}$/.test(entry)).slice(-historySize)
    : [];
  if (!recent.includes(id)) {
    if (expired(shelf, delivery)) throw new Error("Delivery too old to retry safely");
    shelf[prize] = Math.min(Number.MAX_SAFE_INTEGER, shelf[prize] + 1);
    recent.push(id);
  }
  return { ...shelf, recent: recent.slice(-historySize) };
}

// One press moves one notch. Empty half-steps between toys are real misses.
export const toys: { x: number; z: number; prize: Prize }[] = [
  { x: -2, z: -2, prize: "snowman" },
  { x: 0, z: -2, prize: "mug" },
  { x: 2, z: -2, prize: "bear" },
  { x: -2, z: 0, prize: "bear" },
  { x: 0, z: 0, prize: "penguin" },
  { x: 2, z: 0, prize: "snowman" },
  { x: 0, z: 2, prize: "mug" },
  { x: 2, z: 2, prize: "penguin" },
];
export const chute = { x: -2, z: 2 };
export const stepX = 0.232;
export const stepZ = 0.17;
export const bed = 1.01;
export const high = 1.845;
const low = bed + 0.38;
const duration = { lower: 700, grab: 350, lift: 800, carry: 1000, release: 550 };
type Phase = "aim" | keyof typeof duration;

function ease(t: number) {
  return t * t * (3 - 2 * t);
}

export class Crane {
  x = 0;
  z = 0;
  phase: Phase = "aim";
  elapsed = 0;
  result: Prize | "miss" | null = null;

  get target() {
    return toys.find(toy => toy.x === this.x && toy.z === this.z);
  }

  steer(dx: number, dz: number) {
    if (this.phase !== "aim") return;
    this.result = null;
    this.x = Math.min(2, Math.max(-2, this.x + dx));
    this.z = Math.min(2, Math.max(-2, this.z + dz));
  }

  drop() {
    if (this.phase !== "aim") return false;
    this.result = null;
    this.phase = "lower";
    return true;
  }

  // Only the transition out of release can award a prize.
  advance(ms: number): Prize | undefined {
    if (this.phase === "aim") return;
    this.elapsed += ms;
    while (this.elapsed >= duration[this.phase]) {
      this.elapsed -= duration[this.phase];
      switch (this.phase) {
        case "lower": this.phase = "grab"; break;
        case "grab": this.phase = "lift"; break;
        case "lift":
          if (!this.target) {
            this.phase = "aim";
            this.elapsed = 0;
            this.result = "miss";
            return;
          }
          this.phase = "carry";
          break;
        case "carry": this.phase = "release"; break;
        case "release": {
          const prize = this.target!.prize;
          this.phase = "aim";
          this.elapsed = 0;
          this.x = chute.x;
          this.z = chute.z;
          this.result = prize;
          return prize;
        }
      }
    }
  }

  get progress() {
    return this.phase === "aim" ? 0 : ease(this.elapsed / duration[this.phase]);
  }

  get travel() {
    return this.phase === "release" ? 1 : this.phase === "carry" ? this.progress : 0;
  }

  get height() {
    const descent = this.phase === "lower" ? this.progress : this.phase === "grab" ? 1 :
      this.phase === "lift" ? 1 - this.progress : 0;
    return high - (high - low) * descent;
  }

  get grip() {
    if (this.phase === "grab") return this.progress;
    if (this.phase === "release") return 1 - this.progress;
    return this.phase === "lift" || this.phase === "carry" ? 1 : 0;
  }

  get toyHeight() {
    if (this.phase === "release") return bed + (high - low) - 1.15 * this.progress ** 2;
    return this.phase === "lift" || this.phase === "carry" ? bed + (this.height - low) : bed;
  }
}

// The room and the close-up view read the same local turn. Only wins are shared.
export const crane = new Crane();

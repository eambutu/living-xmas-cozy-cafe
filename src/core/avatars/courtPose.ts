import { MathUtils, Vector3 } from "three";
import { BEACH_HIT_COOLDOWN_MS, BEACH_HOP_MS, beachMoveStart } from "@/sdk/beachCourt";

type Gesture = { kind: "bump" | "set" | "spike" } | { kind: "dive"; yaw: number };
const { smoothstep } = MathUtils;
const DURATION = 490; // Finish before the next legal hit.

// One server-clock sample drives both paws, including on a late peer.
export class CourtPose {
  private gesture: Gesture = { kind: "bump" };
  private launchedAt = -Infinity;
  private start = -Infinity;
  private swingMs = 0;
  readonly left = new Vector3();
  readonly right = new Vector3();
  private readonly bend = new Vector3();
  weight = 0;
  rock = 0;

  play(payload: unknown, now: number, jumpedAt: number) {
    if (!payload || typeof payload !== "object") return;
    const { hit = "bump", diveYaw, bot, launchedAt } = payload as Record<string, unknown>;
    if (bot || (hit !== "bump" && hit !== "set" && hit !== "spike")) return;
    // Compare launches on the hitter's clock; receipt jitter can compress a legal pair.
    if (typeof launchedAt !== "number" || launchedAt - this.launchedAt < BEACH_HIT_COOLDOWN_MS) return;
    const start = beachMoveStart(launchedAt, now);
    if (start === null || now - start >= DURATION) return;
    if (hit === "spike") {
      const remaining = jumpedAt + BEACH_HOP_MS - start;
      if (start < jumpedAt || remaining <= 0) return;
      this.swingMs = Math.min(260, Math.max(100, remaining));
    }
    this.launchedAt = launchedAt;
    this.start = start;
    this.gesture = hit === "bump" && typeof diveYaw === "number" && Number.isFinite(diveYaw)
      ? { kind: "dive", yaw: diveYaw } : { kind: hit };
  }

  turn(facing: number) {
    if (this.gesture.kind !== "dive" || !this.weight) return 0;
    const angle = this.gesture.yaw - facing;
    return Math.atan2(Math.sin(angle), Math.cos(angle)) * this.weight;
  }

  update(now: number, playing: boolean) {
    if (!playing) this.start = -Infinity;
    const age = now - this.start;
    this.weight = 0;
    this.rock = 0;
    if (age <= 0 || age >= DURATION) return;
    const release = 1 - smoothstep(age, 290, DURATION);
    this.weight = smoothstep(age, 0, 90) * release;
    switch (this.gesture.kind) {
      case "bump": {
        const lift = smoothstep(age, 75, 215);
        this.right.set(0.155, 0.48 + lift * 0.54, 0.55 + 0.23 * lift);
        this.rock = 0.14 - 0.22 * lift;
        break;
      }
      case "set": {
        const push = smoothstep(age, 125, 265);
        const settle = smoothstep(age, 265, 350);
        this.weight = smoothstep(age, 0, 155) * release;
        this.right.set(0.72 - 0.19 * push, 1.48 + 0.55 * push - 0.13 * settle, 0.52);
        this.rock = -0.12 * push;
        break;
      }
      case "spike": {
        const t = age / this.swingMs;
        const swing = smoothstep(t, 0.35, 0.8);
        const snap = smoothstep(t, 0.62, 1);
        this.weight = smoothstep(t, 0, 0.35) * release;
        this.right.set(0.8 - 0.47 * snap, 1.78 + 0.31 * swing - 1.36 * snap, -0.32 + 1.21 * swing);
        this.left.set(-0.66, 1.03 - 0.52 * swing, 0.49 - 0.65 * swing);
        this.rock = -0.13 + 0.3 * snap;
        break;
      }
      case "dive": {
        const pop = smoothstep(age, 130, 305);
        this.right.set(0.6 - 0.11 * pop, 0.82 + 0.29 * pop, 1.05 - 0.18 * pop);
        this.rock = 0.42 - 0.46 * pop;
        break;
      }
    }
    this.rock *= this.weight;
    if (this.gesture.kind !== "spike") this.left.set(-this.right.x, this.right.y, this.right.z);
  }

  apply(side: number, hand: Vector3, elbow: Vector3) {
    if (!this.weight) return;
    const target = side < 0 ? this.left : this.right;
    // Stretch the plush sleeve around the cheek rather than through the head.
    const overhead = smoothstep(target.y, 1.1, 1.55);
    this.bend.set(
      side * (0.3 + 0.29 * Math.abs(target.x) + 0.32 * overhead),
      0.3 + target.y * 0.5,
      target.z * 0.53,
    );
    elbow.lerp(this.bend, this.weight);
    hand.lerp(target, this.weight);
  }
}

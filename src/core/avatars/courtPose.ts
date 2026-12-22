import { MathUtils, Vector3 } from "three";
import { BEACH_HIT_COOLDOWN_MS, BEACH_HOP_MS, beachMoveStart } from "@/sdk/beachCourt";

type Gesture =
  | { kind: "bump" | "set"; reach?: "miss" | "pending" }
  | { kind: "spike" | "spikeWindup" | "block" | "serveToss" | "serve" | "jumpServe" }
  | { kind: "dive"; yaw: number };
const { smoothstep } = MathUtils;
const DURATION = 490; // Finish before the next legal hit.

// One server-clock sample drives both paws, including on a late peer.
export class CourtPose {
  private gesture: Gesture = { kind: "bump" };
  private launchedAt = -Infinity;
  private start = -Infinity;
  private swingMs = 0;
  // Paw offsets in the torso frame, relative to each shoulder.
  private readonly left = new Vector3();
  private readonly right = new Vector3();
  weight = 0;
  rock = 0;

  // Switch between misses, but never let a miss interrupt a pending or confirmed hit.
  reach(kind: "bump" | "set", now: number, reason: "miss" | "pending") {
    if (now - this.start < DURATION) {
      if (!("reach" in this.gesture)) return;
      if (reason === "miss" && (this.gesture.reach === "pending" || this.gesture.kind === kind)) return;
    }
    this.start = now;
    this.gesture = { kind, reach: reason };
  }

  // Raising the shield isn't a ball contact and doesn't consume the hit cooldown.
  brace(at: unknown, now: number) {
    if (typeof at !== "number" || at < this.launchedAt) return;
    const start = beachMoveStart(at, now);
    if (start === null || now - start >= DURATION) return;
    if (this.gesture.kind === "block" && start - this.start < DURATION) return;
    this.start = start;
    this.gesture = { kind: "block" };
  }

  // Telegraph the spike wind-up while airborne without consuming the hit cooldown.
  windupSpike(at: unknown, now: number, jumpedAt: number) {
    if (typeof at !== "number" || at < this.launchedAt) return;
    const start = beachMoveStart(at, now);
    if (start === null || now - start >= DURATION) return;
    const remaining = jumpedAt + BEACH_HOP_MS - start;
    if (start < jumpedAt || remaining <= 0) return;
    if (this.gesture.kind === "spikeWindup" && start - this.start < DURATION) return;
    this.start = start;
    this.swingMs = Math.min(260, Math.max(100, remaining));
    this.gesture = { kind: "spikeWindup" };
  }

  // Toss the ball upward before a serve without consuming the hit cooldown.
  tossServe(at: unknown, now: number) {
    if (typeof at !== "number" || at < this.launchedAt) return;
    const start = beachMoveStart(at, now);
    if (start === null || now - start >= DURATION) return;
    if (this.gesture.kind === "serveToss" && start - this.start < DURATION) return;
    this.start = start;
    this.gesture = { kind: "serveToss" };
  }

  play(payload: unknown, now: number, jumpedAt: number) {
    if (!payload || typeof payload !== "object") return;
    const { hit = "bump", diveYaw, bot, launchedAt } = payload as Record<string, unknown>;
    if (bot || (hit !== "bump" && hit !== "set" && hit !== "spike" && hit !== "block" && hit !== "serve" && hit !== "jumpServe")) return;
    // Compare launches on the hitter's clock; receipt jitter can compress a legal pair.
    if (typeof launchedAt !== "number" || launchedAt - this.launchedAt < BEACH_HIT_COOLDOWN_MS) return;
    const start = beachMoveStart(launchedAt, now);
    if (start === null || now - start >= DURATION) return;
    if (hit === "spike" || hit === "jumpServe") {
      const remaining = jumpedAt + BEACH_HOP_MS - start;
      if (start < jumpedAt || remaining <= 0) return;
      this.swingMs = Math.min(260, Math.max(100, remaining));
    }
    this.launchedAt = launchedAt;
    // The interception counts as a hit but shouldn't restart an active brace.
    if (hit === "block" && this.gesture.kind === "block" && start - this.start < DURATION) return;
    // Only match replies carry hitterId. Keep the original swing even if it already ended.
    const confirming = "hitterId" in payload && this.start !== -Infinity &&
      "reach" in this.gesture && this.gesture.reach === "pending" && this.gesture.kind === hit;
    if (!confirming) this.start = start;
    this.gesture = hit === "bump" && typeof diveYaw === "number" && Number.isFinite(diveYaw)
      ? { kind: "dive", yaw: diveYaw } : { kind: hit };
  }

  turn(facing: number) {
    if (this.gesture.kind !== "dive" || !this.weight) return 0;
    const angle = this.gesture.yaw - facing;
    return Math.atan2(Math.sin(angle), Math.cos(angle)) * this.weight;
  }

  update(now: number, playing: boolean, firstPerson = false) {
    if (!playing || (!firstPerson && "reach" in this.gesture)) this.start = -Infinity;
    const age = now - this.start;
    this.weight = 0;
    this.rock = 0;
    if (age <= 0 || age >= DURATION) return;
    const release = 1 - smoothstep(age, 290, DURATION);
    this.weight = smoothstep(age, 0, 90) * release;
    switch (this.gesture.kind) {
      case "bump": {
        const lift = smoothstep(age, 75, 215);
        const inward = firstPerson ? 0.135 + 0.065 * lift : 0.135;
        this.right.set(-inward, -0.16 + 0.27 * lift, 0.27 + 0.04 * lift);
        this.rock = 0.18 - 0.3 * lift;
        break;
      }
      case "set": {
        const push = smoothstep(age, 125, 265);
        const settle = smoothstep(age, 265, 350);
        this.weight = smoothstep(age, 0, 155) * release;
        const gather = firstPerson ? 0.14 : 0.03;
        this.right.set(0.19 - gather * push, 0.08 + 0.17 * push - 0.06 * settle, 0.27 - 0.08 * push);
        this.rock = -0.2 * push;
        break;
      }
      case "spikeWindup": {
        const pull = smoothstep(age, 0, 140);
        const whiff = smoothstep(age, 220, 340);
        this.weight = pull * release;
        this.right.set(0.21 - 0.1 * whiff, 0.25 - 0.28 * whiff, -0.14 + 0.4 * whiff);
        this.left.set(-0.21, 0.07 - 0.22 * whiff, 0.25 - 0.34 * whiff);
        this.rock = -0.22 + 0.36 * whiff;
        break;
      }
      case "spike":
      case "jumpServe": {
        const t = age / this.swingMs;
        const swing = smoothstep(t, 0.35, 0.8);
        const snap = smoothstep(t, 0.62, 1);
        this.weight = smoothstep(t, 0, 0.35) * release;
        this.right.set(0.21 - 0.14 * snap, 0.25 - 0.36 * snap, -0.12 + 0.45 * swing);
        this.left.set(-0.21, 0.07 - 0.29 * swing, 0.25 - 0.4 * swing);
        this.rock = -0.18 + 0.46 * snap;
        break;
      }
      case "serveToss": {
        const lift = smoothstep(age, 40, 220);
        this.weight = smoothstep(age, 0, 80) * release;
        this.left.set(-0.14, -0.06 + 0.32 * lift, 0.22 + 0.06 * lift);
        this.right.set(0.18, 0.06 + 0.16 * lift, -0.08 - 0.06 * lift);
        this.rock = -0.14 * lift;
        break;
      }
      case "serve": {
        const swing = smoothstep(age, 60, 220);
        const follow = smoothstep(age, 180, 310);
        this.weight = smoothstep(age, 0, 75) * release;
        this.right.set(0.18 - 0.12 * follow, 0.24 - 0.32 * swing, -0.12 + 0.42 * swing);
        this.left.set(-0.18, 0.12 - 0.22 * swing, 0.2 - 0.24 * swing);
        this.rock = -0.16 + 0.34 * swing;
        break;
      }
      case "dive": {
        const pop = smoothstep(age, 130, 305);
        this.right.set(0.12 - 0.07 * pop, 0.02 + 0.16 * pop, 0.335 - 0.04 * pop);
        this.rock = 0.5 - 0.54 * pop;
        break;
      }
      case "block": {
        const brace = smoothstep(age, 60, 160);
        this.weight = smoothstep(age, 0, 60) * release;
        this.right.set(0.26, 0.23, 0.03 + 0.05 * brace);
        this.rock = -0.05 + 0.16 * brace;
        break;
      }
    }
    this.rock *= this.weight;
    if (
      this.gesture.kind !== "spike" &&
      this.gesture.kind !== "spikeWindup" &&
      this.gesture.kind !== "serveToss" &&
      this.gesture.kind !== "serve" &&
      this.gesture.kind !== "jumpServe"
    ) {
      this.left.set(-this.right.x, this.right.y, this.right.z);
    }
  }

  apply(side: number, hand: Vector3, shoulder: Vector3) {
    const target = side < 0 ? this.left : this.right;
    hand.sub(shoulder).lerp(target, this.weight);
    // Sweep around the hip when bringing a trailing paw in for a bump.
    if (this.gesture.kind === "bump") hand.x += side * 0.4 * this.weight * (1 - this.weight);
    hand.clampLength(0.31, 0.36).add(shoulder);
  }
}

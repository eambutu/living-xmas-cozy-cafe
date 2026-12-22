import { TRICK_MS, type EmoteId, type SkateTrick } from "../../../party/protocol/emotes";

type Expression = "wink" | "sparkle" | "smile" | "sleepy" | "heart" | "squint";

export const emotes: Record<EmoteId, { label: string; duration: number; expression: Expression }> = {
  wave: { label: "Wave", duration: 2100, expression: "wink" },
  cheer: { label: "Cheer", duration: 1800, expression: "sparkle" },
  dance: { label: "Dance", duration: 3400, expression: "smile" },
  spin: { label: "Spin", duration: 1500, expression: "sparkle" },
  yawn: { label: "Yawn", duration: 3200, expression: "sleepy" },
  heart: { label: "Heart", duration: 2600, expression: "heart" },
  party: { label: "Party", duration: 2300, expression: "sparkle" },
  laugh: { label: "Laugh", duration: 2400, expression: "squint" },
  clap: { label: "Clap", duration: 1800, expression: "smile" },
};

const rest = {
  leftUp: 0, leftOut: 0, rightUp: 0, rightOut: 0, leftForward: 0, rightForward: 0,
  tilt: 0, nod: 0, lean: 0, rock: 0, shrug: 0, tap: 0, hop: 0, spin: 0, spring: 0, mouth: 0,
  weight: 0, stretch: 0, toast: 0, blush: 0,
};
type Pose = typeof rest;
const channels = Object.keys(rest) as (keyof Pose)[];
const turn = 2 * Math.PI;

export const skateTricks = [
  { id: "spin", label: "Spin", key: "Z" },
  { id: "jump", label: "Jump", key: "X" },
  { id: "axel", label: "Axel", key: "G" },
] as const satisfies readonly { id: SkateTrick; label: string; key: string }[];

function ease(t: number) {
  const x = Math.max(0, Math.min(1, t));
  return x * x * (3 - 2 * x);
}

function skatePose(pose: Pose, trick: SkateTrick, t: number) {
  const weight = ease(t / 0.17) * ease((1 - t) / 0.2);
  pose.weight = weight;
  pose.mouth = 0.75 * weight;
  if (trick === "spin") {
    // Balance on one blade, drawing the paws in as the turn speeds up.
    const tuck = Math.sin(Math.PI * t) ** 2;
    pose.spin = 2 * turn * ease(t);
    pose.tap = 1.6 * weight;
    pose.lean = 0.14 * weight;
    pose.leftOut = pose.rightOut = (0.5 - 0.68 * tuck) * weight;
    pose.leftForward = pose.rightForward = 0.45 * tuck;
    pose.leftUp = pose.rightUp = (0.34 + 0.24 * tuck) * weight;
    pose.stretch = 0.08 * tuck;
    return;
  }

  // Crouch before takeoff and absorb the landing on the glide out.
  const flight = Math.min(1, Math.max(0, (t - 0.16) / 0.68));
  const lift = 4 * flight * (1 - flight);
  const axel = trick === "axel";
  pose.hop = (axel ? 1.05 : 0.86) * lift;
  pose.spin = axel ? turn * ease(flight) : 0;
  pose.stretch = 0.21 * lift - 0.1 * weight;
  pose.nod = -0.24 * lift;
  pose.tap = (axel ? -1.4 : 1.8) * lift;
  pose.leftUp = 0.3 * weight + 0.74 * lift;
  pose.rightUp = 0.3 * weight + (axel ? 0.2 : 0.74) * lift;
  pose.leftOut = pose.rightOut = 0.45 * weight - (axel ? 0.46 : 0.18) * lift;
  pose.rightForward = axel ? 0.48 * lift : 0;
}

function dancePose(pose: Pose, phase: number, weight: number) {
  const beat = Math.sin(phase);
  pose.weight = weight;
  pose.lean = 0.23 * beat * weight;
  pose.tilt = 0.21 * Math.sin(phase - 0.7) * weight;
  pose.leftUp = (0.53 - 0.48 * beat) * weight;
  pose.rightUp = (0.53 + 0.48 * beat) * weight;
  pose.leftOut = pose.rightOut = 0.35 * weight;
  pose.leftForward = pose.rightForward = 0.3 * weight;
  pose.stretch = (beat * beat - 0.5) * 0.14 * weight;
  pose.hop = 0.18 * beat * beat * weight;
  pose.tap = beat * weight;
  pose.spring = beat * weight;
}

// Additive offsets in the rig's local coordinates. Both paws share the
// same reach unless the gesture calls for a lead paw.
function poseAt(pose: Pose, id: EmoteId, t: number) {
  const weight = ease(t / 0.17) * ease((1 - t) / 0.2);
  pose.weight = weight;
  switch (id) {
    case "wave": {
      const wave = Math.sin(turn * 4 * t);
      const bounce = Math.sin(turn * t) ** 2 * weight;
      pose.leftOut = (0.31 + 0.24 * wave) * weight;
      pose.leftUp = (0.95 - 0.17 * wave) * weight;
      pose.leftForward = 0.4 * weight;
      pose.rightOut = 0.26 * weight;
      pose.rightUp = 0.32 * bounce;
      pose.tilt = (-0.26 + 0.08 * wave) * weight;
      pose.lean = (0.12 + 0.065 * wave) * weight;
      pose.hop = 0.15 * bounce;
      pose.spring = wave * weight;
      pose.stretch = 0.055 * bounce;
      break;
    }
    case "cheer": {
      const hop = Math.sin(Math.PI * ease((t % 0.5) * 2));
      pose.hop = 0.46 * hop;
      pose.leftUp = pose.rightUp = (0.64 + 0.42 * hop) * weight;
      pose.leftOut = pose.rightOut = (0.5 - 0.24 * hop) * weight;
      pose.leftForward = pose.rightForward = 0.32 * weight;
      pose.nod = -0.23 * hop;
      pose.toast = (0.56 + 0.44 * hop) * weight;
      pose.stretch = (0.16 * hop - 0.085) * weight;
      pose.spring = Math.sin(turn * 5 * t) * weight;
      pose.mouth = (0.48 + 0.52 * hop) * weight;
      break;
    }
    case "dance": {
      dancePose(pose, turn * 3 * t, weight);
      pose.spin = turn * ease((t - 0.46) / 0.36);
      break;
    }
    case "spin":
    case "party": {
      const party = id === "party";
      const whirl = ease(party ? (t - 0.09) / 0.49 : t);
      const jump = Math.sin(Math.PI * whirl);
      pose.spin = turn * whirl;
      pose.hop = (party ? 0.62 : 0.45) * jump;
      pose.leftUp = pose.rightUp = (party ? 0.73 + 0.32 * jump : 0.33 + 0.37 * jump) * weight;
      pose.leftOut = pose.rightOut = (party ? 0.36 : 0.58) * weight;
      pose.tilt = 0.22 * weight;
      pose.lean = 0.12 * Math.sin(turn * whirl);
      pose.spring = Math.sin(turn * 3 * t) * weight;
      pose.stretch = (0.15 * jump - 0.065) * weight;
      pose.mouth = (0.6 + 0.4 * jump) * weight;
      break;
    }
    case "yawn": {
      const stretch = ease(t / 0.43) * ease((1 - t) / 0.32);
      pose.leftUp = pose.rightUp = 1.13 * stretch;
      pose.leftOut = pose.rightOut = 0.23 * stretch;
      pose.leftForward = pose.rightForward = 0.26 * stretch;
      pose.nod = -0.35 * stretch + 0.55 * ease((t - 0.58) / 0.23) * weight;
      pose.tilt = 0.35 * Math.sin(Math.PI * t) * weight;
      pose.lean = -0.13 * stretch;
      pose.stretch = 0.14 * stretch - 0.055 * weight;
      pose.mouth = stretch;
      break;
    }
    case "heart": {
      const bloom = Math.sin(turn * t) ** 2 * weight;
      pose.leftOut = pose.rightOut = -0.31 * weight + 0.29 * bloom;
      pose.leftForward = pose.rightForward = 0.59 * weight;
      pose.leftUp = pose.rightUp = 0.47 * weight + 0.26 * bloom;
      pose.tilt = 0.29 * Math.sin(turn * t) * weight;
      pose.hop = 0.21 * bloom;
      pose.stretch = 0.11 * bloom - 0.046 * weight;
      pose.blush = weight;
      break;
    }
    case "laugh": {
      const chuckle = Math.sin(turn * 5 * t);
      const pulse = 0.5 - 0.5 * Math.cos(turn * 5 * t);
      pose.nod = (-0.42 + 0.14 * chuckle) * weight;
      pose.rock = (-0.18 + 0.06 * pulse) * weight;
      pose.shrug = 0.08 * pulse * weight;
      pose.lean = 0.11 * Math.sin(turn * 2.5 * t) * weight;
      pose.tilt = 0.16 * Math.sin(turn * 2.5 * t - 0.4) * weight;
      pose.leftOut = pose.rightOut = (-0.18 + 0.06 * pulse) * weight;
      pose.leftForward = pose.rightForward = 0.5 * weight;
      pose.leftUp = pose.rightUp = (0.34 + 0.2 * pulse) * weight;
      pose.hop = 0.09 * pulse * weight;
      pose.stretch = (0.09 * pulse - 0.045) * weight;
      pose.spring = chuckle * weight;
      pose.mouth = (0.35 + 0.65 * pulse) * weight;
      pose.blush = 0.85 * weight;
      break;
    }
    case "clap": {
      const clap = (0.5 - 0.5 * Math.cos(turn * 5 * t)) * weight;
      // Bring the paws together close to the chest, within the shorter seated reach.
      pose.leftOut = pose.rightOut = 0.16 * weight - 0.55 * clap;
      pose.leftForward = pose.rightForward = 0.24 * weight + 0.04 * clap;
      pose.leftUp = pose.rightUp = 0.32 * weight + 0.05 * clap;
      pose.nod = 0.15 * clap;
      pose.stretch = 0.06 * weight - 0.11 * clap;
      break;
    }
  }
}

// Keep two buffers per guest so even an interrupted spin can blend back
// along the shortest arc without allocating vectors or poses in a frame.
export class EmoteMotion {
  readonly pose = { ...rest };
  private readonly previous = { ...rest };
  private id: EmoteId | null = null;
  private trick: SkateTrick | null = null;
  private start = -Infinity;
  private dancing = false;
  progress = 0;

  get active() {
    return this.id;
  }

  expression(preview = false, tasting = 0): Expression | "idle" {
    if (preview) return "idle";
    if (this.dancing) return "smile";
    if (this.id) return this.pose.weight > 0.15 ? emotes[this.id].expression : "idle";
    return tasting >= 0.24 ? "smile" : "idle";
  }

  play(id: EmoteId | null, now: number) {
    this.trick = null;
    this.id = id;
    this.start = now;
    this.progress = 0;
    for (let i = 0; i < channels.length; i++) {
      const key = channels[i];
      this.previous[key] = this.pose[key];
    }
    this.previous.spin -= turn * Math.round(this.previous.spin / turn);
  }

  playTrick(payload: unknown, now: number, age: number) {
    const trick = skateTricks.find(({ id }) => id === payload);
    if (!trick || !Number.isFinite(age) || age >= TRICK_MS) return false;
    const start = now - Math.max(0, age);
    // The HUD and server enforce cooldowns. Estimated start times can be closer together.
    if (this.trick && start <= this.start) return false;
    // Reuse the spin's ice-blue star burst and sparkling expression.
    this.play("spin", start);
    this.trick = trick.id;
    return true;
  }

  update(now: number, moved: boolean, floorBeat?: number, skating = false) {
    // A floor loop is not a broadcast emote: no bursts, sound or cooldown.
    if (this.start === -Infinity && floorBeat !== undefined) {
      this.dancing = true;
      dancePose(this.pose, Math.PI * floorBeat, 0.9);
      return;
    }
    if (this.dancing) {
      this.dancing = false;
      if (this.start === -Infinity) this.play(null, now);
    }
    if (this.start === -Infinity) return;
    if (this.id && (this.trick ? !skating : moved)) this.play(null, now);
    const elapsed = now - this.start;
    const fade = 1 - ease(elapsed / 220);
    for (let i = 0; i < channels.length; i++) this.pose[channels[i]] = 0;
    const duration = this.trick ? TRICK_MS : this.id ? emotes[this.id].duration : 0;
    if (this.id && elapsed < duration) {
      this.progress = elapsed / duration;
      if (this.trick) skatePose(this.pose, this.trick, this.progress);
      else poseAt(this.pose, this.id, this.progress);
    } else if (!fade) {
      this.start = -Infinity;
      this.id = null;
      this.trick = null;
    }
    if (fade) {
      for (let i = 0; i < channels.length; i++) {
        const key = channels[i];
        this.pose[key] += this.previous[key] * fade;
      }
    }
  }
}

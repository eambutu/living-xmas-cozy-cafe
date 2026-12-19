// Shared with the room worker. Only the id travels over the wire.
export const EMOTE_NAMESPACE = "cafe-avatars";
export const EMOTE_EVENT = "emote";
export const EMOTE_COOLDOWN_MS = 600;

export const emotes = {
  wave: { label: "Wave", duration: 2100 },
  cheer: { label: "Cheer", duration: 1800 },
  dance: { label: "Dance", duration: 3400 },
  spin: { label: "Spin", duration: 1500 },
  yawn: { label: "Yawn", duration: 3200 },
};

export type EmoteId = keyof typeof emotes;
export const emoteIds = Object.keys(emotes) as EmoteId[];

export function isEmote(value: unknown): value is EmoteId {
  return typeof value === "string" && Object.hasOwn(emotes, value);
}

const rest = {
  leftUp: 0, leftOut: 0, rightUp: 0, rightOut: 0, leftForward: 0, rightForward: 0,
  tilt: 0, nod: 0, lean: 0, tap: 0, hop: 0, spin: 0, spring: 0, smile: 0,
};
type Pose = typeof rest;
const channels = Object.keys(rest) as (keyof Pose)[];
const turn = 2 * Math.PI;

function ease(t: number) {
  const x = Math.max(0, Math.min(1, t));
  return x * x * (3 - 2 * x);
}

// Additive offsets in the rig's local coordinates. Both paws share the
// same reach unless the gesture calls for a lead paw.
function poseAt(pose: Pose, id: EmoteId, t: number) {
  const weight = ease(t / 0.17) * ease((1 - t) / 0.2);
  switch (id) {
    case "wave": {
      const wave = Math.sin(turn * 3 * t);
      pose.leftOut = (0.35 + 0.16 * wave) * weight;
      pose.leftUp = (0.79 - 0.08 * wave) * weight;
      pose.leftForward = 0.32 * weight;
      pose.tilt = -0.21 * weight;
      pose.lean = 0.045 * weight;
      break;
    }
    case "cheer": {
      const hop = Math.sin(Math.PI * ease((t % 0.5) * 2));
      pose.hop = 0.32 * hop;
      pose.leftUp = pose.rightUp = (0.58 + 0.29 * hop) * weight;
      pose.leftOut = pose.rightOut = 0.37 * weight;
      pose.leftForward = pose.rightForward = 0.24 * weight;
      pose.nod = -0.13 * hop;
      pose.spring = Math.sin(turn * 5 * t) * weight;
      pose.smile = weight;
      break;
    }
    case "dance": {
      const beat = Math.sin(turn * 3 * t);
      pose.lean = 0.16 * beat * weight;
      pose.tilt = 0.13 * Math.sin(turn * 3 * t - 0.7) * weight;
      pose.leftUp = (0.36 - 0.27 * beat) * weight;
      pose.rightUp = (0.36 + 0.27 * beat) * weight;
      pose.leftOut = pose.rightOut = 0.24 * weight;
      pose.leftForward = pose.rightForward = 0.25 * weight;
      pose.tap = beat * weight;
      pose.spring = beat * weight;
      break;
    }
    case "spin":
      pose.spin = turn * ease(t);
      pose.hop = 0.27 * Math.sin(Math.PI * ease(t));
      pose.leftUp = pose.rightUp = 0.34 * weight;
      pose.leftOut = pose.rightOut = 0.43 * weight;
      pose.tilt = 0.14 * weight;
      pose.smile = weight;
      break;
    case "yawn": {
      const stretch = ease(t / 0.43) * ease((1 - t) / 0.32);
      pose.leftUp = pose.rightUp = 0.95 * stretch;
      pose.leftOut = pose.rightOut = 0.34 * stretch;
      pose.leftForward = pose.rightForward = 0.26 * stretch;
      pose.nod = -0.29 * stretch;
      pose.tilt = 0.26 * Math.sin(Math.PI * t) * weight;
      pose.smile = stretch;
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
  private start = -Infinity;

  play(id: EmoteId | null, now: number) {
    this.id = id;
    this.start = now;
    for (let i = 0; i < channels.length; i++) {
      const key = channels[i];
      this.previous[key] = this.pose[key];
    }
    if (this.previous.spin > Math.PI) this.previous.spin -= turn;
  }

  update(now: number, moved: boolean) {
    if (this.start === -Infinity) return;
    if (this.id && moved) this.play(null, now);
    const elapsed = now - this.start;
    const fade = 1 - ease(elapsed / 220);
    for (let i = 0; i < channels.length; i++) this.pose[channels[i]] = 0;
    if (this.id && elapsed < emotes[this.id].duration) {
      poseAt(this.pose, this.id, elapsed / emotes[this.id].duration);
    } else if (!fade) {
      this.start = -Infinity;
      this.id = null;
    }
    if (fade) {
      for (let i = 0; i < channels.length; i++) {
        const key = channels[i];
        this.pose[key] += this.previous[key] * fade;
      }
    }
  }
}

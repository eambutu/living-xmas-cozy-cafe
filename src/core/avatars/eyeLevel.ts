import type { AvatarId } from "./catalog";

export const HEAD_HEIGHT = 1.389;
export const RESTING_TILT = -0.285;
export const SEATED_GAZE_DEGREES = 8;
export const SKATE_LIFT = 0.1;

const standard = { height: 0.02, depth: 0.5 };
export const eyeOffsets = {
  "honey-bear": standard,
  "mochi-bunny": standard,
  "yuzu-shiba": standard,
  "matcha-calico": standard,
  "cinnamon-red-panda": { height: 0.02, depth: 0.524 },
  "snow-fox": { height: 0.02, depth: 0.486 },
  "mochi-penguin": { height: 0.02, depth: 0.545 },
  "hoot-owl": { height: 0.012, depth: 0.533 },
  "holly-reindeer": standard,
  "yuzu-capybara": { height: 0.046, depth: 0.48 },
  "kero-frog": { height: 0.298, depth: 0.452 },
  "polar-bear": { height: 0.02, depth: 0.51 },
} satisfies Record<AvatarId, { height: number; depth: number }>;

// Rotate the eye center around the resting head pivot, not the animated
// pose: blinking, breathing and looking around should never move the camera.
export function eyeLevel(id: AvatarId, seated = false) {
  const { height, depth } = eyeOffsets[id];
  const pitch = RESTING_TILT + (seated ? SEATED_GAZE_DEGREES * Math.PI / 180 : 0);
  return HEAD_HEIGHT + height * Math.cos(pitch) - depth * Math.sin(pitch);
}

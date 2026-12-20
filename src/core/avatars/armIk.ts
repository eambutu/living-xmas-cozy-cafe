import * as THREE from "three";

export const ARM_UPPER_RATIO = 0.48;
export const ARM_FOREARM_RATIO = 1 - ARM_UPPER_RATIO;

export interface ArmIkScratch {
  toHand: THREE.Vector3;
  pole: THREE.Vector3;
}

export function createArmIkScratch(): ArmIkScratch {
  return {
    toHand: new THREE.Vector3(),
    pole: new THREE.Vector3(),
  };
}

// Analytic two-bone IK for plush arms whose total reach scales smoothly across
// idle, walk, carry, emote, and tabletop poses while keeping elbows tucked down
// and outward near the torso.
export function solveArmIk(
  shoulder: THREE.Vector3,
  hand: THREE.Vector3,
  side: number,
  elbow: THREE.Vector3,
  scratch: ArmIkScratch = createArmIkScratch(),
): { upperLength: number; forearmLength: number } {
  const { toHand, pole } = scratch;
  toHand.subVectors(hand, shoulder);
  const distance = toHand.length();
  if (distance < 1e-4) {
    elbow.copy(shoulder);
    return { upperLength: 0, forearmLength: 0 };
  }

  toHand.multiplyScalar(1 / distance);
  const forward = Math.max(0, toHand.z);
  const overhead = THREE.MathUtils.smoothstep(toHand.y, 0.35, 0.85);
  const slack = 1.025 + 0.135 * forward * (1 - 0.65 * overhead);
  const total = distance * slack;
  const upperLength = total * ARM_UPPER_RATIO;
  const forearmLength = total * ARM_FOREARM_RATIO;

  const along = (upperLength * upperLength + distance * distance - forearmLength * forearmLength) / (2 * distance);
  const bend = Math.sqrt(Math.max(0, upperLength * upperLength - along * along));

  pole.set(side * 0.55, -0.82, -0.15);
  pole.addScaledVector(toHand, -pole.dot(toHand));
  if (pole.lengthSq() < 1e-6) {
    pole.set(side, 0, 0).addScaledVector(toHand, -side * toHand.x);
  }
  pole.normalize();

  elbow.copy(shoulder).addScaledVector(toHand, along).addScaledVector(pole, bend);
  return { upperLength, forearmLength };
}

import * as THREE from "three";

// The resting paw is 0.31 from the shoulder. Allow a little extra room
// for the arc, with enough standing reach for a wave or carrying a tray.
export const ARM_LENGTH = 0.49;
export const LAP_REACH = 0.41;

// Roll the shoulders forward with the torso and let the sleeves unfold
// enough to reach the front keys, even at the deeper window ledge.
export function tableReach(shoulder: THREE.Vector3, side: number, scootZ: number) {
  const lean = THREE.MathUtils.smoothstep(scootZ, 0, 0.17);
  shoulder.set(side * (0.3 - 0.04 * lean), 0.78 + 0.05 * lean, 0.19 * lean);
  return THREE.MathUtils.lerp(LAP_REACH, 0.61, lean);
}

const clearanceSamples = [0.25, 0.35, 0.5, 0.65, 0.75];
export const ARM_UPPER_RATIO = 0.48;
export const ARM_FOREARM_RATIO = 1 - ARM_UPPER_RATIO;
export const ARM_MIN_INTERIOR_RAD = THREE.MathUtils.degToRad(120);
export const ARM_MAX_INTERIOR_RAD = THREE.MathUtils.degToRad(168);
export const SEAT_BOOT_ROTATION_X = -0.92;
export const ARM_SLEEVE_BASE_RADIUS = 0.144;
export const FLIPPER_SLEEVE_BASE_RADIUS = 0.134;

export interface ArmIkScratch {
  toHand: THREE.Vector3;
  pole: THREE.Vector3;
  sample: THREE.Vector3;
}

export function createArmIkScratch(): ArmIkScratch {
  return {
    toHand: new THREE.Vector3(),
    pole: new THREE.Vector3(),
    sample: new THREE.Vector3(),
  };
}

export interface FootKeepOutVolume {
  cx: number;
  cy: number;
  cz: number;
  rx: number;
  ry: number;
  rz: number;
}

// Conservative ellipsoid keep-out volumes for the boot and upper leg of one
// side, interpolating cleanly between standing (sit = 0) and seated (sit = 1)
// including the seated foot-kick envelope.
export function getFootKeepOutVolumes(side: number, sit: number): [FootKeepOutVolume, FootKeepOutVolume] {
  const s = THREE.MathUtils.clamp(sit, 0, 1);
  // Seated boot center (at SEAT_BOOT_ROTATION_X + max upward kick): (side*0.16, 0.355, 0.343), radii (0.15, 0.185, 0.16)
  // Standing/walking boot envelope: (side*0.16, 0.19, 0.06), radii (0.15, 0.19, 0.24)
  const boot: FootKeepOutVolume = {
    cx: side * 0.16,
    cy: THREE.MathUtils.lerp(0.19, 0.355, s),
    cz: THREE.MathUtils.lerp(0.06, 0.343, s),
    rx: 0.15,
    ry: THREE.MathUtils.lerp(0.19, 0.185, s),
    rz: THREE.MathUtils.lerp(0.24, 0.16, s),
  };
  // Seated thigh/leg center: (side*0.16, 0.392, 0.18), radii (0.13, 0.145, 0.15)
  // Standing leg envelope: (side*0.16, 0.31, 0.0), radii (0.13, 0.16, 0.14)
  const leg: FootKeepOutVolume = {
    cx: side * 0.16,
    cy: THREE.MathUtils.lerp(0.31, 0.392, s),
    cz: THREE.MathUtils.lerp(0, 0.18, s),
    rx: 0.13,
    ry: THREE.MathUtils.lerp(0.16, 0.145, s),
    rz: THREE.MathUtils.lerp(0.14, 0.15, s),
  };
  return [boot, leg];
}

function ellipsoidNorm(
  px: number,
  py: number,
  pz: number,
  cx: number,
  cy: number,
  cz: number,
  rx: number,
  ry: number,
  rz: number,
): number {
  const dx = (px - cx) / rx;
  const dy = (py - cy) / ry;
  const dz = (pz - cz) / rz;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

// Minimum normalized distance from `point` to the boot/leg keep-out volumes
// expanded by `margin` (e.g. sleeve radius). Values >= 1 are completely clear.
export function footKeepOutClearance(
  point: THREE.Vector3,
  side: number,
  sit: number,
  margin: number,
): number {
  const s = THREE.MathUtils.clamp(sit, 0, 1);
  const bootCy = THREE.MathUtils.lerp(0.19, 0.355, s);
  const bootCz = THREE.MathUtils.lerp(0.06, 0.343, s);
  const bootRy = THREE.MathUtils.lerp(0.19, 0.185, s) + margin;
  const bootRz = THREE.MathUtils.lerp(0.24, 0.16, s) + margin;
  const bootDist = ellipsoidNorm(point.x, point.y, point.z, side * 0.16, bootCy, bootCz, 0.15 + margin, bootRy, bootRz);

  const legCy = THREE.MathUtils.lerp(0.31, 0.392, s);
  const legCz = THREE.MathUtils.lerp(0, 0.18, s);
  const legRy = THREE.MathUtils.lerp(0.16, 0.145, s) + margin;
  const legRz = THREE.MathUtils.lerp(0.14, 0.15, s) + margin;
  const legDist = ellipsoidNorm(point.x, point.y, point.z, side * 0.16, legCy, legCz, 0.13 + margin, legRy, legRz);

  return Math.min(bootDist, legDist);
}

function pushPointOutsideEllipsoid(
  point: THREE.Vector3,
  side: number,
  cx: number,
  cy: number,
  cz: number,
  rx: number,
  ry: number,
  rz: number,
): boolean {
  const nx = (point.x - cx) / rx;
  const ny = (point.y - cy) / ry;
  const nz = (point.z - cz) / rz;
  const lenSq = nx * nx + ny * ny + nz * nz;
  if (lenSq >= 1) return false;
  // Minimum-distance radial push biased away from the torso and floor so the
  // tucked arm clears the boot with minimal displacement.
  const outX = Math.max(0.35, side * nx) * side;
  const outY = Math.max(0.45, ny);
  const outZ = nz;
  const outLen = Math.sqrt(outX * outX + outY * outY + outZ * outZ) || 1;
  const scale = 1.02 / outLen;
  point.set(cx + outX * scale * rx, cy + outY * scale * ry, cz + outZ * scale * rz);
  return true;
}

export function pushOutsideFootKeepOut(
  point: THREE.Vector3,
  side: number,
  sit: number,
  margin: number,
): boolean {
  const s = THREE.MathUtils.clamp(sit, 0, 1);
  let moved = false;
  const bootCy = THREE.MathUtils.lerp(0.19, 0.355, s);
  const bootCz = THREE.MathUtils.lerp(0.06, 0.343, s);
  const bootRy = THREE.MathUtils.lerp(0.19, 0.185, s) + margin;
  const bootRz = THREE.MathUtils.lerp(0.24, 0.16, s) + margin;
  if (pushPointOutsideEllipsoid(point, side, side * 0.16, bootCy, bootCz, 0.15 + margin, bootRy, bootRz)) {
    moved = true;
  }
  const legCy = THREE.MathUtils.lerp(0.31, 0.392, s);
  const legCz = THREE.MathUtils.lerp(0, 0.18, s);
  const legRy = THREE.MathUtils.lerp(0.16, 0.145, s) + margin;
  const legRz = THREE.MathUtils.lerp(0.14, 0.15, s) + margin;
  if (pushPointOutsideEllipsoid(point, side, side * 0.16, legCy, legCz, 0.13 + margin, legRy, legRz)) {
    moved = true;
  }
  return moved;
}

// Updates both paw and elbow for a bounded reach and gentle bend
// (120°-168° interior angle), and foot/leg keep-out clearance. The pole points
// down, slightly outward, and slightly forward so elbows rest softly near the
// hips/front of the belly without intersecting the seated feet.
export function solveArmIk(
  shoulder: THREE.Vector3,
  hand: THREE.Vector3,
  side: number,
  elbow: THREE.Vector3,
  scratch: ArmIkScratch = createArmIkScratch(),
  sit = 0,
  margin = 0.125,
  seatedReach = LAP_REACH,
): void {
  const { toHand, pole, sample } = scratch;
  toHand.subVectors(hand, shoulder);
  // Bound the actual sleeve endpoint, including during pose transitions.
  const maxReach = THREE.MathUtils.lerp(ARM_LENGTH, seatedReach, THREE.MathUtils.clamp(sit, 0, 1));
  toHand.clampLength(0, maxReach);
  hand.addVectors(shoulder, toHand);
  pushOutsideFootKeepOut(hand, side, sit, margin);
  toHand.subVectors(hand, shoulder);
  const distance = toHand.length();
  if (distance < 1e-4) {
    elbow.copy(shoulder);
    return;
  }

  toHand.multiplyScalar(1 / distance);

  const length = Math.max(ARM_LENGTH, seatedReach);
  const upperLen = length * ARM_UPPER_RATIO;
  const forearmLen = length * ARM_FOREARM_RATIO;
  const cosRaw = THREE.MathUtils.clamp(
    (upperLen * upperLen + forearmLen * forearmLen - distance * distance) / (2 * upperLen * forearmLen),
    -1,
    1,
  );
  const rawInterior = Math.acos(cosRaw);

  // Keep idle/walk and overhead emotes almost straight-but-soft; let the plush
  // curve appear mainly in forward tabletop and handheld poses.
  const forward = THREE.MathUtils.smoothstep(toHand.z, 0.3, 0.82);
  const overhead = THREE.MathUtils.smoothstep(toHand.y, 0.35, 0.85);
  const curveWeight = forward * (1 - 0.75 * overhead);
  const clampedInterior = THREE.MathUtils.clamp(rawInterior, ARM_MIN_INTERIOR_RAD, ARM_MAX_INTERIOR_RAD);
  const interior = THREE.MathUtils.lerp(ARM_MAX_INTERIOR_RAD, clampedInterior, curveWeight);

  const halfDeflect = (Math.PI - interior) * 0.5;
  const bend = 0.5 * distance * Math.tan(halfDeflect);
  const along = distance * 0.46;

  // Down, slightly outward, and slightly forward (z > 0) so the bend sits near
  // the front of the belly/hips instead of kicking backward; widen slightly when
  // seated so the tucked sleeve hugs outside the thighs and boots.
  const s = THREE.MathUtils.clamp(sit, 0, 1);
  pole.set(side * (0.28 + 0.14 * s), -0.92 + 0.08 * s, 0.28);
  pole.addScaledVector(toHand, -pole.dot(toHand));
  if (pole.lengthSq() < 1e-6) {
    pole.set(side, 0, 0).addScaledVector(toHand, -side * toHand.x);
  }
  pole.normalize();

  elbow.copy(shoulder).addScaledVector(toHand, along).addScaledVector(pole, bend);

  // Keep the elbow and curve samples outside the foot/leg keep-out volumes.
  if (margin > 0) {
    pushOutsideFootKeepOut(elbow, side, s, margin);
    for (let pass = 0; pass < 3; pass++) {
      let adjusted = false;
      for (const t of clearanceSamples) {
        sampleArmCurve(shoulder, elbow, hand, t, sample);
        const beforeX = sample.x;
        const beforeY = sample.y;
        const beforeZ = sample.z;
        if (pushOutsideFootKeepOut(sample, side, s, margin)) {
          // Shift elbow proportionally to move the Bezier curve out of the volume
          const w = Math.max(0.45, 4 * t * (1 - t));
          elbow.x += (sample.x - beforeX) / w;
          elbow.y += (sample.y - beforeY) / w;
          elbow.z += (sample.z - beforeZ) / w;
          adjusted = true;
        }
      }
      if (!adjusted) break;
    }
  }
}

// Evaluate the quadratic Bezier curve from shoulder -> control -> hand that
// passes through `elbow` at t = 0.5 (control = 2*elbow - 0.5*(shoulder + hand)).
export function sampleArmCurve(
  shoulder: THREE.Vector3,
  elbow: THREE.Vector3,
  hand: THREE.Vector3,
  t: number,
  out: THREE.Vector3,
): THREE.Vector3 {
  const u = 1 - t;
  const w0 = u * u - u * t;
  const w1 = 4 * u * t;
  const w2 = t * t - u * t;
  return out.set(
    w0 * shoulder.x + w1 * elbow.x + w2 * hand.x,
    w0 * shoulder.y + w1 * elbow.y + w2 * hand.y,
    w0 * shoulder.z + w1 * elbow.z + w2 * hand.z,
  );
}

// Evaluate the tangent of the quadratic Bezier curve at parameter t.
export function sampleArmTangent(
  shoulder: THREE.Vector3,
  elbow: THREE.Vector3,
  hand: THREE.Vector3,
  t: number,
  out: THREE.Vector3,
): THREE.Vector3 {
  const d0 = 4 * t - 3;
  const d1 = 4 - 8 * t;
  const d2 = 4 * t - 1;
  return out.set(
    d0 * shoulder.x + d1 * elbow.x + d2 * hand.x,
    d0 * shoulder.y + d1 * elbow.y + d2 * hand.y,
    d0 * shoulder.z + d1 * elbow.z + d2 * hand.z,
  );
}

// Smooth tapered plush sleeve tube (rounded caps at both ends, updated in place
// with zero per-frame allocations).
const RADIAL_SEGMENTS = 12;
const BODY_STEPS = 8;
// Ring layout: 3 shoulder-cap rings (0..2) + BODY_STEPS+1 body rings + 3 tip-cap rings
const RING_COUNT = BODY_STEPS + 7;

const sleeveCenter = new THREE.Vector3();
const sleeveTangent = new THREE.Vector3();
const sleeveNormal = new THREE.Vector3();
const sleeveBinormal = new THREE.Vector3();
const sleevePrevTan = new THREE.Vector3();
const sleeveRotAxis = new THREE.Vector3();
const sleeveQuat = new THREE.Quaternion();
const sleeveTip = new THREE.Vector3();

export function createCurvedSleeveGeometry(referenceSleeve: THREE.BufferGeometry): THREE.BufferGeometry {
  const vertCount = RING_COUNT * RADIAL_SEGMENTS;
  const positions = new Float32Array(vertCount * 3);
  const normals = new Float32Array(vertCount * 3);
  const colors = new Float32Array(vertCount * 3);

  const refColor = referenceSleeve.getAttribute("color");
  const r = refColor ? refColor.getX(0) : 0.4;
  const g = refColor ? refColor.getY(0) : 0.4;
  const b = refColor ? refColor.getZ(0) : 0.4;
  for (let i = 0; i < vertCount; i++) {
    colors[i * 3] = r;
    colors[i * 3 + 1] = g;
    colors[i * 3 + 2] = b;
  }

  const indices: number[] = [];
  for (let ring = 0; ring < RING_COUNT - 1; ring++) {
    const a0 = ring * RADIAL_SEGMENTS;
    const b0 = (ring + 1) * RADIAL_SEGMENTS;
    for (let s = 0; s < RADIAL_SEGMENTS; s++) {
      const next = (s + 1) % RADIAL_SEGMENTS;
      indices.push(a0 + s, b0 + next, b0 + s);
      indices.push(a0 + s, a0 + next, b0 + next);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  return geometry;
}

export function updateCurvedSleeveGeometry(
  geometry: THREE.BufferGeometry,
  shoulder: THREE.Vector3,
  elbow: THREE.Vector3,
  hand: THREE.Vector3,
  flippers: boolean,
): void {
  const posAttr = geometry.getAttribute("position") as THREE.BufferAttribute;
  const normAttr = geometry.getAttribute("normal") as THREE.BufferAttribute;
  const pos = posAttr.array as Float32Array;
  const norm = normAttr.array as Float32Array;

  // Flippers extend past the paw center to form the rounded wing tip.
  sleeveTip.copy(hand);
  if (flippers) {
    sampleArmTangent(shoulder, elbow, hand, 1, sleeveTangent);
    if (sleeveTangent.lengthSq() > 1e-6) {
      sleeveTangent.normalize();
      sleeveTip.addScaledVector(sleeveTangent, 0.085);
    }
  }

  // Initial parallel-transport frame at t = 0
  sampleArmTangent(shoulder, elbow, sleeveTip, 0, sleevePrevTan);
  if (sleevePrevTan.lengthSq() < 1e-6) sleevePrevTan.set(0, -1, 0);
  else sleevePrevTan.normalize();

  // Pick a stable reference vector not collinear with the initial tangent
  if (Math.abs(sleevePrevTan.z) < 0.9) sleeveNormal.set(0, 0, 1);
  else sleeveNormal.set(1, 0, 0);
  sleeveBinormal.crossVectors(sleevePrevTan, sleeveNormal).normalize();
  sleeveNormal.crossVectors(sleeveBinormal, sleevePrevTan).normalize();

  const baseRadius = flippers ? 0.134 : 0.144;
  const endTaper = flippers ? 0.76 : 0.78;
  const capDepth = 0.095;

  for (let ring = 0; ring < RING_COUNT; ring++) {
    let t: number;
    let capOffset = 0;
    let capRadiusScale = 1;
    let capAxialNormal = 0;

    if (ring < 3) {
      // Shoulder hemisphere cap (ring 0 = pole, ring 1 = 35°, ring 2 = 65°)
      t = 0;
      const angle = ring === 0 ? 0.05 : ring === 1 ? 0.62 : 1.15;
      capOffset = -Math.cos(angle) * capDepth;
      capRadiusScale = Math.sin(angle);
      capAxialNormal = -Math.cos(angle);
    } else if (ring > RING_COUNT - 4) {
      // Paw / flipper hemisphere cap
      t = 1;
      const step = ring - (RING_COUNT - 3); // 0, 1, 2
      const angle = step === 0 ? 1.15 : step === 1 ? 0.62 : 0.05;
      capOffset = Math.cos(angle) * (flippers ? capDepth * 1.15 : capDepth * 0.85);
      capRadiusScale = Math.sin(angle);
      capAxialNormal = Math.cos(angle);
    } else {
      t = (ring - 3) / BODY_STEPS;
    }

    sampleArmCurve(shoulder, elbow, sleeveTip, t, sleeveCenter);
    sampleArmTangent(shoulder, elbow, sleeveTip, t, sleeveTangent);
    if (sleeveTangent.lengthSq() > 1e-6) sleeveTangent.normalize();
    else sleeveTangent.copy(sleevePrevTan);

    // Parallel-transport the normal frame so the sleeve never twists
    const dot = THREE.MathUtils.clamp(sleevePrevTan.dot(sleeveTangent), -1, 1);
    if (dot < 0.999999) {
      sleeveRotAxis.crossVectors(sleevePrevTan, sleeveTangent);
      const axisLen = sleeveRotAxis.length();
      if (axisLen > 1e-6) {
        sleeveQuat.setFromAxisAngle(sleeveRotAxis.multiplyScalar(1 / axisLen), Math.acos(dot));
        sleeveNormal.applyQuaternion(sleeveQuat).normalize();
        sleeveBinormal.crossVectors(sleeveTangent, sleeveNormal).normalize();
      }
    }
    sleevePrevTan.copy(sleeveTangent);

    // Gentle taper toward the paw (~19% narrower at cuff, subtle plumpness at mid-sleeve)
    const taper = THREE.MathUtils.lerp(1, endTaper, t) + Math.sin(t * Math.PI) * 0.03;
    const radius = baseRadius * taper * capRadiusScale;
    const radialNormalWeight = Math.sqrt(Math.max(0, 1 - capAxialNormal * capAxialNormal));

    const cx = sleeveCenter.x + sleeveTangent.x * capOffset;
    const cy = sleeveCenter.y + sleeveTangent.y * capOffset;
    const cz = sleeveCenter.z + sleeveTangent.z * capOffset;

    for (let s = 0; s < RADIAL_SEGMENTS; s++) {
      const phi = (s / RADIAL_SEGMENTS) * Math.PI * 2;
      const c = Math.cos(phi);
      const sn = Math.sin(phi);
      const rx = c * sleeveNormal.x + sn * sleeveBinormal.x;
      const ry = c * sleeveNormal.y + sn * sleeveBinormal.y;
      const rz = c * sleeveNormal.z + sn * sleeveBinormal.z;

      const idx = (ring * RADIAL_SEGMENTS + s) * 3;
      pos[idx] = cx + rx * radius;
      pos[idx + 1] = cy + ry * radius;
      pos[idx + 2] = cz + rz * radius;

      norm[idx] = rx * radialNormalWeight + sleeveTangent.x * capAxialNormal;
      norm[idx + 1] = ry * radialNormalWeight + sleeveTangent.y * capAxialNormal;
      norm[idx + 2] = rz * radialNormalWeight + sleeveTangent.z * capAxialNormal;
    }
  }

  posAttr.needsUpdate = true;
  normAttr.needsUpdate = true;
  geometry.computeBoundingSphere();
}

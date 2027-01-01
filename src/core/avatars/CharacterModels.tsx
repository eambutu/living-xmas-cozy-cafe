"use client";

import { memo, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { createPortal, useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import type { Consumable, PlayerState } from "@/sdk/types";
import type { ReactNode } from "react";
import { ModuleErrorBoundary } from "../ModuleErrorBoundary";
import { TASTE_MS } from "../features/presence/useLocalPlayer";
import { resolveAvatar } from "./catalog";
import { HEAD_HEIGHT, RESTING_TILT } from "./eyeLevel";
import { Headphones, Laptop } from "./StudyKit";
import type { EmoteMotion } from "./emotes";
import { OverheadPower } from "@/sdk/style";
import type { ActivityPose } from "./activityPose";
import type { CourtPose } from "./courtPose";
import type { FirewoodPose } from "../features/tavern-props/firewoodPose";
import { ActivityProps } from "./ActivityProps";
import { HeldSnowball } from "./SnowballToss";
import {
  ARM_LENGTH,
  ARM_SLEEVE_BASE_RADIUS,
  createArmIkScratch,
  createCurvedSleeveGeometry,
  FLIPPER_SLEEVE_BASE_RADIUS,
  pushOutsideFootKeepOut,
  SEAT_BOOT_ROTATION_X,
  solveArmIk,
  tableReach,
  updateCurvedSleeveGeometry,
} from "./armIk";
import { createCharacter, disposeCharacter } from "./cast";

export interface Motion {
  phase: number;
  typing: number;
  walk: number;
  sprint?: number;
  skate: number;
  push: number;
  bank: number;
  sit: number;
  scootZ: number;
  headYaw: number;
  headPitch: number;
  offer?: number;
  emote: EmoteMotion;
  court?: CourtPose;
  firewood?: FirewoodPose;
  emoteOrigin?: PlayerState["position"];
}

// Give the tips of ears, hats and tails some spring without unbatching
// the stitched details. Only the morph influence changes during a frame.
function addSpring(geometry: THREE.BufferGeometry, head: boolean) {
  const vertices = geometry.getAttribute("position");
  const offsets = new THREE.BufferAttribute(new Float32Array(vertices.count * 3), 3);
  for (let i = 0; i < vertices.count; i++) {
    const x = vertices.getX(i);
    const y = vertices.getY(i);
    const z = vertices.getZ(i);
    if (head) {
      const tip = THREE.MathUtils.smoothstep(y + 0.32 * Math.abs(x), 0.5, 1.06);
      offsets.setXYZ(i, x * 0.08 * tip, -0.038 * tip, -0.075 * tip);
    } else {
      const tail = THREE.MathUtils.smoothstep(Math.max(-z, Math.abs(x) - 0.15), 0.36, 0.59);
      offsets.setXYZ(i, 0.045 * tail, 0.085 * tail, 0);
    }
  }
  geometry.morphTargetsRelative = true;
  geometry.morphAttributes.position = [offsets];
}

function rigCharacter(model: ReturnType<typeof createCharacter>) {
  // All pairs are symmetric, with the boots wholly on either side of x=0.
  // Keep one boot and share it between two independent hip pivots.
  const { feet } = model;
  const vertices = feet.getAttribute("position");
  const indices = feet.getIndex()!.array.filter((index) => vertices.getX(index) > 0);
  feet.setIndex(new THREE.BufferAttribute(indices, 1));
  feet.translate(-0.16, -0.38, 0);
  addSpring(model.head, true);
  addSpring(model.body, false);
  return model;
}

function Plush({ geometry, meshRef, castShadow = true }: {
  castShadow?: boolean;
  geometry: THREE.BufferGeometry;
  meshRef?: RefObject<THREE.Mesh | null>;
}) {
  return (
    <mesh ref={meshRef} args={[geometry]} castShadow={castShadow}>
      <meshStandardMaterial vertexColors roughness={0.93} />
    </mesh>
  );
}

function SkateBlade() {
  return (
    <group name="skate-blade" position={[0, -0.454, 0.05]}>
      <mesh>
        <boxGeometry args={[0.042, 0.052, 0.43]} />
        <meshStandardMaterial color="#d5efff" metalness={0.25} roughness={0.28} />
      </mesh>
      <mesh position={[0, 0.024, 0.23]} rotation-x={-0.65}>
        <boxGeometry args={[0.042, 0.05, 0.08]} />
        <meshStandardMaterial color="#d5efff" metalness={0.25} roughness={0.28} />
      </mesh>
      {[-0.1, 0.1].map(z => (
        <mesh key={z} position={[0, 0.065, z]}>
          <boxGeometry args={[0.068, 0.105, 0.065]} />
          <meshStandardMaterial color="#536580" />
        </mesh>
      ))}
    </group>
  );
}

function Boot({ side, geometry, motion, skates }: { side: number; geometry: THREE.BufferGeometry; motion: Motion; skates: boolean }) {
  const hip = useRef<THREE.Group>(null);
  useFrame(({ clock }) => {
    if (!hip.current) return;
    const { phase, walk, sit } = motion;
    const swing = side * Math.cos(phase) * walk;
    const lift = Math.max(0, -side * Math.sin(phase)) * walk;
    const push = Math.max(0, side * Math.sin(phase)) * motion.push;
    const tap = Math.max(0, side * motion.emote.pose.tap) * (1 - sit);
    const kick = Math.sin(clock.elapsedTime * 2.7) * sit * 0.085 * side;
    hip.current.position.set(
      side * (0.16 + push * 0.23),
      0.38 + sit * 0.058 + lift * 0.15 + tap * 0.11 + push * 0.065,
      // Leave the boots at the chair as the guest leans over their knees.
      sit * 0.108 + swing * 0.15 + tap * 0.14 - push * 0.17 - motion.scootZ,
    );
    hip.current.rotation.y = side * push * 0.55;
    hip.current.rotation.x = sit * SEAT_BOOT_ROTATION_X + kick - swing * 0.42 + lift * 0.22 - tap * 0.28;
  });
  return (
    <group ref={hip} name={side < 0 ? "left-boot" : "right-boot"}>
      <Plush geometry={geometry} />
      {skates && <SkateBlade />}
    </group>
  );
}

function FirstPersonSip({ lift, children }: { lift: RefObject<number>; children: ReactNode }) {
  const scene = useThree((state) => state.scene);
  const cup = useRef<THREE.Group>(null);
  useLayoutEffect(() => {
    // A camera-relative prop shouldn't cast moving shadows on the room.
    cup.current?.traverse(part => { part.castShadow = part.receiveShadow = false; });
  }, [children]);
  useFrame(({ camera }) => {
    const prop = cup.current;
    if (!prop) return;
    const raised = lift.current;
    prop.visible = raised > 0;
    if (!raised) return;

    // Approach from below the frame, keeping the rim in view at any zoom or aspect.
    const projection = camera.projectionMatrix.elements;
    const depth = 0.2;
    const scale = depth / Math.max(1, 0.6 * projection[5], 0.46 * projection[0]);
    prop.position.set(
      0.22 * (1 - raised) * scale,
      (-1.65 + 1.32 * raised) * depth / projection[5],
      -depth,
    ).applyQuaternion(camera.quaternion).add(camera.position);
    prop.quaternion.copy(camera.quaternion);
    prop.rotateX(0.44 * raised);
    prop.scale.setScalar(scale * (0.65 + 0.35 * raised));
  });
  return createPortal(
    <group ref={cup} name="first-person-sip" visible={false} raycast={() => false}>{children}</group>,
    scene,
  );
}

export function PlainCup() {
  return (
    <mesh name="plain-cup" castShadow>
      <cylinderGeometry args={[0.144, 0.115, 0.223, 20]} />
      <meshStandardMaterial color="#fff0cb" />
    </mesh>
  );
}

function HeldItem({ item, count, sipLift }: { item?: Consumable; count: number; sipLift?: RefObject<number> }) {
  const [visible, setVisible] = useState(count);
  // Change the model as it touches the snout, not at the start of the lift.
  useEffect(() => {
    if (count === visible) return;
    const timer = window.setTimeout(() => setVisible(count), TASTE_MS * 0.45);
    return () => window.clearTimeout(timer);
  }, [count, visible]);

  if (!item) return <PlainCup />;
  if (!visible && item.kind === "food") return null;
  const model = (
    <ModuleErrorBoundary mode="3d" moduleSlug={item.name}>
      <item.Component remaining={visible} />
    </ModuleErrorBoundary>
  );
  return sipLift ? <FirstPersonSip lift={sipLift}>{model}</FirstPersonSip> : model;
}

const up = new THREE.Vector3(0, 1, 0);
const elbowPoint = new THREE.Vector3();
const segmentDir = new THREE.Vector3();
const ikScratch = createArmIkScratch();

function Arm({ side, activity, model, lift, carrying, drink, motion, lighter, snowball, snowballMeltsAt, firstPersonCourt }: {
  firstPersonCourt?: boolean;
  snowball?: PlayerState["snowball"];
  snowballMeltsAt?: number;
  activity?: ActivityPose;
  lighter?: ReactNode;
  side: number;
  model: ReturnType<typeof createCharacter>;
  lift: RefObject<number>;
  carrying: boolean;
  drink?: boolean;
  motion: Motion;
}) {
  const upperMarker = useRef<THREE.Group>(null);
  const forearmMarker = useRef<THREE.Group>(null);
  const paw = useRef<THREE.Group>(null);
  const direction = useRef(new THREE.Vector3());
  const restingHand = useRef(new THREE.Vector3(side * 0.446, 0.517, 0.083));
  const shoulder = useRef(new THREE.Vector3(side * 0.3, 0.78, 0));
  const sleeveGeometry = useMemo(() => createCurvedSleeveGeometry(model.sleeve), [model.sleeve]);
  useEffect(() => () => sleeveGeometry.dispose(), [sleeveGeometry]);

  useFrame(({ clock }, delta) => {
    if (!paw.current) return;
    const t = lift.current;
    const hold = carrying && side > 0 ? 1 : t;
    const swing = -side * Math.cos(motion.phase) * motion.walk * (1 + 0.35 * (motion.sprint ?? 0)) * (1 - hold);
    const hand = restingHand.current;
    const reach = direction.current;
    reach.set(
      side * (0.446 - 0.18 * t) + (side > 0 ? (0.08 - 0.04 * motion.sit) * hold : 0),
      0.517 + 0.19 * hold + 0.4 * t + swing * swing * 0.12,
      0.083 + (0.34 - 0.08 * motion.sit) * hold + 0.18 * t + swing * 0.29,
    );
    const balance = motion.skate * (1 - hold);
    reach.x += side * 0.29 * balance;
    reach.y += 0.24 * balance;
    reach.z += side * Math.sin(motion.phase) * motion.push * 0.13 * (1 - hold);
    const pose = motion.emote.pose;
    if (activity) reach.lerp(side < 0 ? activity.left : activity.right, 1 - pose.weight);
    if (lighter !== undefined) reach.set(-0.56, 0.84, 0.44);
    if (side < 0) {
      reach.x -= pose.leftOut * (1 - t);
      reach.y += pose.leftUp * (1 - t);
      reach.z += pose.leftForward * (1 - t);
    } else if (carrying) {
      const toast = drink ? pose.toast * (1 - t) : 0;
      // Draw the drink in as it rises so the paw stays within seated reach.
      reach.x += 0.03 * toast;
      reach.y += 0.34 * toast;
      reach.z -= 0.13 * toast;
    } else {
      reach.x += pose.rightOut;
      reach.y += pose.rightUp;
      reach.z += pose.rightForward;
    }
    if (motion.typing && lighter === undefined) {
      const stroke = side * Math.sin(clock.elapsedTime * 10);
      const typing = motion.typing * (1 - pose.weight);
      reach.x = THREE.MathUtils.lerp(reach.x, side * 0.237, typing);
      reach.y = THREE.MathUtils.lerp(reach.y, 0.756 + stroke * 0.035, typing);
      reach.z = THREE.MathUtils.lerp(reach.z, 0.47, typing);
    }
    if (snowball) reach.set(side * 0.52, snowball === "aiming" ? 1.08 : 0.72, 0.38);
    if (side > 0 && motion.offer) {
      reach.x = THREE.MathUtils.lerp(reach.x, 0.46, motion.offer);
      reach.y = THREE.MathUtils.lerp(reach.y, 1.19, motion.offer);
      reach.z = THREE.MathUtils.lerp(reach.z, 0.3, motion.offer);
    }
    const sleeveMargin = (model.flippers ? FLIPPER_SLEEVE_BASE_RADIUS : ARM_SLEEVE_BASE_RADIUS) * 0.88;
    pushOutsideFootKeepOut(reach, side, motion.sit, sleeveMargin);
    hand.lerp(reach, 1 - Math.exp(-delta * 24));
    const reachLimit = tableReach(shoulder.current, side, motion.scootZ);
    shoulder.current.y += pose.shrug;
    if (motion.firewood) shoulder.current.z += 0.15 * motion.firewood.weight;
    // Keep the stride in phase while IK solves the visible gesture.
    const target = motion.court || motion.firewood ? reach.copy(hand) : hand;
    motion.court?.apply(side, target, shoulder.current);
    motion.firewood?.apply(side, target);
    solveArmIk(shoulder.current, target, side, elbowPoint, ikScratch, motion.sit, sleeveMargin,
      activity?.ideaPhone ? ARM_LENGTH : reachLimit);
    const tip = paw.current.position.copy(target);
    updateCurvedSleeveGeometry(sleeveGeometry, shoulder.current, elbowPoint, tip, model.flippers);

    if (upperMarker.current) {
      segmentDir.subVectors(elbowPoint, shoulder.current);
      const len = segmentDir.length();
      upperMarker.current.position.lerpVectors(shoulder.current, elbowPoint, 0.5);
      if (len > 1e-4) upperMarker.current.quaternion.setFromUnitVectors(up, segmentDir.multiplyScalar(1 / len));
    }
    if (forearmMarker.current) {
      segmentDir.subVectors(tip, elbowPoint);
      const len = segmentDir.length();
      forearmMarker.current.position.lerpVectors(elbowPoint, tip, 0.5);
      if (len > 1e-4) forearmMarker.current.quaternion.setFromUnitVectors(up, segmentDir.multiplyScalar(1 / len));
    }
  });
  const prefix = side < 0 ? "left" : "right";
  return (
    <>
      <Plush geometry={sleeveGeometry} castShadow={!firstPersonCourt} />
      <group ref={upperMarker} name={`${prefix}-upper-arm`} />
      <group ref={forearmMarker} name={`${prefix}-forearm`} />
      <group ref={paw} name={`${prefix}-paw`} position={[side * 0.446, 0.517, 0.083]}>
        {snowball && <HeldSnowball meltsAt={snowballMeltsAt} />}
        {!model.flippers && <Plush geometry={model.paw} castShadow={!firstPersonCourt} />}
        {!model.flippers && side > 0 && activity?.activity === "phone" && (
          <group position={[-0.102, 0.035, -0.018]} scale={[0.63, 0.39, 0.41]}>
            <Plush geometry={model.paw} />
          </group>
        )}
        {lighter !== undefined && (
          <group rotation={[0, 0, 0.47]}>
            {lighter}
          </group>
        )}
      </group>
    </>
  );
}

function CourtArms({ motion, children }: { motion: Motion; children: ReactNode }) {
  const scene = useThree((state) => state.scene);
  const view = useRef<THREE.Group>(null);
  const arms = useRef<THREE.Group>(null);
  useFrame(({ camera }) => {
    if (!view.current || !arms.current) return;
    const weight = motion.court?.weight ?? 0;
    view.current.visible = weight > 0;
    if (!weight) return;
    view.current.position.copy(camera.position);
    view.current.quaternion.copy(camera.quaternion);
    // Fit the full arm span on narrow phones by backing up, not stretching the paws.
    const depth = Math.max(1, 0.72 * camera.projectionMatrix.elements[0]);
    arms.current.position.set(0, -0.24 - (1 - weight) * depth, depth);
  });
  return createPortal(
    <group ref={view} name="first-person-court-arms" scale={[0.4, 0.4, -0.4]} visible={false} raycast={() => false}>
      <group ref={arms} rotation-x={-0.55}>
        <group position-y={-0.78}>{children}</group>
      </group>
    </group>,
    scene,
  );
}

type CharacterProps = Pick<PlayerState, "avatarId" | "color" | "hatColor" | "outfit" | "heldItem" | "portionsLeft" | "gait" | "snowball" | "snowballMeltsAt"> & {
  firstPersonCourt?: boolean;
  firstPersonLaptop?: boolean;
  firstPersonDrink?: boolean;
  servingDrink?: boolean;
  motion: Motion;
  item?: Consumable;
  preview?: boolean;
  lighter?: ReactNode;
  activity?: ActivityPose;
  studying?: boolean;
};

// Character selection can change the model without restarting an in-progress sip.
export const CharacterModel = memo(function CharacterModel({
  motion, gait, activity, studying, avatarId, color, hatColor, outfit, heldItem, snowball, snowballMeltsAt, portionsLeft, item,
  preview, lighter, firstPersonCourt, firstPersonLaptop, firstPersonDrink, servingDrink,
}: CharacterProps) {
  const power = useContext(OverheadPower);
  const [kitVisible, setKitVisible] = useState(false);
  const [blinkOffset] = useState(() => Math.random() * 5.7);
  // A remote move delivers a fresh outfit object with the same slot IDs.
  const { hat, top, accessory } = outfit ?? {};
  const model = useMemo(
    () => rigCharacter(createCharacter(resolveAvatar(avatarId), color, hatColor, { hat, top, accessory })),
    [avatarId, color, hatColor, hat, top, accessory],
  );
  useEffect(() => () => disposeCharacter(model), [model]);

  const body = useRef<THREE.Group>(null);
  const headMesh = useRef<THREE.Mesh>(null);
  const bodyMesh = useRef<THREE.Mesh>(null);
  const eyes = useRef<THREE.Mesh>(null);
  const mouth = useRef<THREE.Mesh>(null);
  const head = useRef<THREE.Group>(null);
  const expression = useRef<THREE.Group>(null);
  const held = useRef<THREE.Group>(null);
  const handheld = useRef<THREE.Group>(null);
  const sparks = useRef<THREE.Group>(null);
  const lift = useRef(0);
  const sip = item?.kind === "drink";
  const count = item ? Math.min(item.portions, portionsLeft ?? item.portions) : 1;
  const last = useRef({ name: heldItem, count });
  const started = useRef(-Infinity);

  useEffect(() => {
    if (last.current.name !== heldItem) started.current = -Infinity;
    else if (count < last.current.count) started.current = performance.now();
    last.current = { name: heldItem, count };
  }, [count, heldItem]);

  useFrame(({ clock }, delta) => {
    if (!eyes.current || !head.current || !expression.current || !mouth.current || !body.current) return;
    motion.typing = activity ? 0 : THREE.MathUtils.damp(motion.typing, studying ? 1 : 0, 10, delta);
    if (motion.typing < 0.01 && !studying) motion.typing = 0;
    if (!!motion.typing !== kitVisible) setKitVisible(!!motion.typing);
    const t = Math.min(1, (performance.now() - started.current) / TASTE_MS);
    const rise = THREE.MathUtils.smoothstep(t, 0, 0.36);
    const lower = THREE.MathUtils.smoothstep(t, 0.57, 0.97);
    lift.current = rise - lower;
    const happy = Math.sin(Math.PI * THREE.MathUtils.smoothstep(t, 0.3, 1));
    const { phase, walk, sit, bank } = motion;
    const pose = motion.emote.pose;
    // An on-demand portrait should never freeze in the middle of a blink.
    const time = preview ? 0 : clock.elapsedTime + blinkOffset;
    const idle = (1 - walk - motion.skate) * (1 - lift.current);
    const breath = Math.sin(time * 2.3) * idle;
    const glance = Math.sin(time * 0.85) * THREE.MathUtils.smoothstep(Math.sin(time * 1.36), 0, 0.85) * idle;
    const sway = Math.sin(phase) * walk;
    const shift = Math.sin(phase) * motion.push;
    // Two hops per cycle. Compress at contact and relax at the apex.
    const bounce = -Math.cos(phase * 2) * walk;
    const squash = 0.024 * bounce + 0.009 * breath + pose.stretch;
    handheld.current?.scale.setScalar(1 - pose.weight);
    body.current.scale.set(1 - squash * 0.5, 1 + squash, 1 - squash * 0.5);
    body.current.position.x = -0.065 * shift;
    body.current.position.y = 0.009 * breath + 0.043 * (walk + bounce) + sit * 0.17 * pose.hop;
    body.current.rotation.set(
      0.085 * walk + 0.14 * (motion.sprint ?? 0) + 0.21 * motion.skate + pose.rock +
        (motion.court?.rock ?? 0) + (motion.firewood?.lean ?? 0),
      Math.cos(phase) * walk * (heldItem ? 0.035 : 0.09) + sit * Math.sin(pose.spin) * 0.54,
      -0.053 * sway + 0.09 * shift - 0.18 * bank + Math.sin(time * 1.96) * sit * 0.024 + pose.lean,
    );
    if (motion.firewood?.gripping) motion.firewood.positionLog(body.current);
    const lag = Math.cos(phase * 2 - 1.1) * walk;
    if (headMesh.current?.morphTargetInfluences) headMesh.current.morphTargetInfluences[0] = lag + 0.2 * breath + pose.spring;
    if (bodyMesh.current?.morphTargetInfluences) bodyMesh.current.morphTargetInfluences[0] = 0.8 * sway + 0.24 * breath + pose.spring;

    const face = motion.emote.expression(preview, happy);
    eyes.current.geometry = model.eyes[face];
    eyes.current.scale.y = face === "idle"
      ? 0.1 + 0.9 * THREE.MathUtils.smoothstep(Math.abs(time % 5.7 - 5.57), 0.04, 0.125) : 1;
    const open = face === "sleepy" || face === "squint" || face === "sparkle";
    mouth.current.visible = open || !!model.lips;
    if (open) {
      const amount = Math.min(1, pose.mouth);
      mouth.current.geometry = model.mouth;
      mouth.current.position.set(0, model.mouthHeight, model.mouthDepth);
      mouth.current.scale.set(face === "sleepy" ? 0.68 * Math.sqrt(amount) : 1, amount, 1);
    } else if (model.lips) {
      mouth.current.geometry = model.lips;
      mouth.current.position.set(0, 0, 0);
      mouth.current.scale.setScalar(1);
    }
    if (headMesh.current) {
      const material = headMesh.current.material as THREE.MeshStandardMaterial;
      const blush = preview ? 0 : pose.blush;
      material.emissive.setRGB(0.44 + blush * 0.56, 0.8 - blush * 0.72, 1 - blush * 0.84);
      material.emissiveIntensity = (activity?.glow ?? 0) * (0.13 - 0.09 * power.current) + 0.04 * blush;
    }
    head.current.position.y = HEAD_HEIGHT - 0.021 * lag;
    // Keep the model's resting tilt, sip and emotes local to the gaze pivot.
    const nod = 0.47 + 0.052 * Math.sin(time * 3.5);
    head.current.rotation.set(
      THREE.MathUtils.lerp(motion.headPitch, nod, motion.typing),
      motion.headYaw * (1 - motion.typing), 0, "YXZ",
    );
    expression.current.rotation.set(
      (activity?.pitch ?? 0) * (1 - pose.weight) + RESTING_TILT - 0.052 * walk + 0.032 * lag + 0.018 * breath + lift.current * 0.18 - happy * (sip ? 0.21 : 0.08) + pose.nod,
      0.19 * glance * (1 - THREE.MathUtils.smoothstep(Math.abs(motion.headYaw), 0, 0.4)) + 0.12 * bank,
      0.07 * glance + 0.026 * sway + happy * 0.095 + pose.tilt,
    );
    if (held.current) {
      const toast = sip ? pose.toast * (1 - lift.current) : 0;
      held.current.position.set(
        0.325 - 0.27 * lift.current + 0.145 * toast,
        0.77 + 0.45 * lift.current + 0.34 * toast,
        0.52 - 0.08 * sit * (1 - lift.current) + 0.19 * lift.current - 0.085 * toast,
      );
      // Level the cup through the lean, then layer the tasting gesture on top.
      held.current.quaternion.copy(body.current.quaternion).invert();
      held.current.rotateX(sip ? -0.44 * lift.current : 0.25 + lift.current * 0.28);
      held.current.scale.setScalar((count === 0 ? 1 - lower : 1) * (1 - motion.typing) * (1 - (motion.firewood?.weight ?? 0)));
    }
    if (sparks.current) {
      sparks.current.visible = happy > 0.01;
      sparks.current.scale.setScalar(happy);
      sparks.current.position.y = 1.42 + (t - 0.3) * 1.05;
      sparks.current.rotation.z = 0.32 - t * 0.55;
    }
  }, -0.25);

  const rightPawBusy = heldItem || servingDrink;
  const arms = (
    <>
      <Arm firstPersonCourt={firstPersonCourt} activity={activity} side={-1} lighter={lighter} model={model} carrying={!!heldItem} lift={lift} motion={motion}
        snowball={rightPawBusy ? snowball : undefined} snowballMeltsAt={rightPawBusy ? snowballMeltsAt : undefined} />
      <Arm firstPersonCourt={firstPersonCourt} activity={activity} side={1} model={model} carrying={!!heldItem} drink={sip} lift={lift} motion={motion}
        snowball={rightPawBusy ? undefined : snowball} snowballMeltsAt={rightPawBusy ? undefined : snowballMeltsAt} />
    </>
  );

  return (
    <>
      <Boot side={-1} geometry={model.feet} motion={motion} skates={gait === "skate"} />
      <Boot side={1} geometry={model.feet} motion={motion} skates={gait === "skate"} />
      {activity && (
        <group key={activity.activity} ref={activity.activity === "book" || activity.activity === "phone" ? handheld : undefined}>
          <ActivityProps pose={activity} firstPersonLaptop={firstPersonLaptop} />
        </group>
      )}
      {!activity && (studying || kitVisible) && <Laptop motion={motion} />}
      <group ref={body} name="torso">
        <Plush geometry={model.body} meshRef={bodyMesh} />
        {firstPersonCourt ? <CourtArms motion={motion}>{arms}</CourtArms> : arms}
        <group ref={head} name="head" position={[0, HEAD_HEIGHT, 0]}>
          <group ref={expression} rotation={[RESTING_TILT, 0, 0]}>
            {!activity && (studying || kitVisible) && <Headphones motion={motion} />}
            <Plush geometry={model.head} meshRef={headMesh} />
            <group name="eyes" position={[0, model.eyeHeight, 0]}>
              <Plush geometry={model.eyes.idle} meshRef={eyes} />
            </group>
            <Plush geometry={model.lips ?? model.mouth} meshRef={mouth} />
          </group>
        </group>
        {heldItem && (
          <>
            <group ref={held}>
              <HeldItem key={heldItem} item={item} count={count} sipLift={firstPersonDrink ? lift : undefined} />
            </group>
            <group ref={sparks} position={[0.77, 1.55, 0]}>
              <mesh scale={[0.07, 0.14, 0.07]}>
                <octahedronGeometry />
                <meshBasicMaterial color="#ffe38b" />
              </mesh>
              <mesh position={[0.16, 0.14, 0]} scale={[0.04, 0.074, 0.04]}>
                <octahedronGeometry />
                <meshBasicMaterial color="#fff5cd" />
              </mesh>
            </group>
          </>
        )}
      </group>
    </>
  );
});

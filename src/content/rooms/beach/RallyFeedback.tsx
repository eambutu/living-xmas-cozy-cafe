"use client";

import { useEffect, useMemo, useRef, type RefObject } from "react";
import * as THREE from "three";
import { GRAVITY, NET_X, isNetTapeGraze, netImpact, paint, useCozySfx, usePainting, volleyContact, type BeachMatch } from "@sdk";
import type { VolleyballState } from "./Volleyball";
import { createCrowdTexture, createSpikeTexture } from "./textures";

const STEPS = 14;
const GRAINS = 16;
export const CONTACT_COOLDOWN_MS = 250;
const NO_PICK = () => {};

interface ContactCues {
  launch: number;
  hit: boolean;
  sand: boolean;
  impact?: { at: number; rally: number; landing: THREE.Vector3; power: number };
}

function landingTexture() {
  return paint(256, 256, (ctx) => {
    ctx.translate(128, 128);
    const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, 128);
    glow.addColorStop(0, "#fff0ad00");
    glow.addColorStop(0.58, "#ffb05327");
    glow.addColorStop(0.75, "#ffdf80dd");
    glow.addColorStop(1, "#ffbd5900");
    ctx.fillStyle = glow;
    ctx.fillRect(-128, -128, 256, 256);
    ctx.beginPath();
    ctx.arc(0, 0, 96, 0, Math.PI * 2);
    ctx.strokeStyle = "#a54422";
    ctx.lineWidth = 15;
    ctx.stroke();
    ctx.strokeStyle = "#fff9ce";
    ctx.lineWidth = 8;
    ctx.stroke();
    ctx.fillStyle = "#fff9ce";
    for (let i = 0; i < 4; i++) {
      ctx.rotate(Math.PI / 2);
      ctx.fillRect(-4, 68, 8, 18);
    }
  });
}

function ribbonTexture() {
  return paint(128, 32, (ctx) => {
    const light = ctx.createLinearGradient(0, 0, 0, 32);
    light.addColorStop(0, "#ffad4500");
    light.addColorStop(0.3, "#ff9239ad");
    light.addColorStop(0.5, "#fffbd2");
    light.addColorStop(0.7, "#ff9239ad");
    light.addColorStop(1, "#ffad4500");
    ctx.fillStyle = light;
    ctx.fillRect(0, 0, 128, 32);
    const fade = ctx.createLinearGradient(0, 0, 128, 0);
    fade.addColorStop(0, "#ffffff");
    fade.addColorStop(1, "#ffffff00");
    ctx.globalCompositeOperation = "destination-in";
    ctx.fillStyle = fade;
    ctx.fillRect(0, 0, 128, 32);
  });
}

// The net's local X runs along world -Z. Keep the tape and both ends pinned.
function ripple(net: THREE.PlaneGeometry, age: number, z: number, force: number) {
  const points = net.attributes.position;
  for (let i = 0; i < points.count; i++) {
    const x = points.getX(i);
    const distance = Math.abs(x + z);
    const pin = Math.max(0, 1 - (points.getY(i) / 0.48) ** 2) * Math.max(0, 1 - (x / 3.44) ** 2);
    const wave = Math.sin(age * 25 - distance * 2.4) * Math.exp(-distance);
    points.setZ(i, force * pin * wave);
  }
  points.needsUpdate = true;
}

export function useRallyFeedback(
  ball: Readonly<VolleyballState>,
  landing: THREE.Vector3,
  mesh: RefObject<THREE.Mesh | null>,
  net: RefObject<THREE.PlaneGeometry | null>,
  match: BeachMatch | null,
  serverNow: () => number,
) {
  const ring = useRef<THREE.Mesh>(null);
  const ribbon = useRef<THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>>(null);
  const cheer = useRef<THREE.Sprite>(null);
  const burst = useRef<THREE.InstancedMesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>>(null);
  const marker = usePainting(landingTexture);
  const streak = usePainting(ribbonTexture);
  const flame = usePainting(createSpikeTexture);
  const crowd = usePainting(createCrowdTexture);
  const { playCourtSound } = useCozySfx();
  const reduced = useRef(false);
  const flexed = useRef(false);
  const sounded = useRef({
    recent: [] as ContactCues[],
    nextHit: 0, nextSand: 0,
  });
  const scratch = useMemo(() => ({
    tangent: new THREE.Vector3(), eye: new THREE.Vector3(), grain: new THREE.Matrix4(),
  }), []);

  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => { reduced.current = media.matches; };
    sync();
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, []);

  const { origin, velocity, flightDuration: duration, launchedAt, rally, hit = "bump" } = ball;
  const contact = match?.ball && rally ? volleyContact(ball) : null;
  const impact = rally ? netImpact(ball) : null;
  const tapeGraze = rally ? isNetTapeGraze(ball) : false;
  const reachesSand = !contact || (contact.reason !== "net" && contact.time === duration);
  const outLanding = !!contact && contact.reason === "out" && contact.time === duration;
  const [x, y, z] = origin;
  const [vx, vy, vz] = velocity;
  const speed = Math.hypot(vx, vy, vz);
  const spike = hit === "spike";
  const power = hit === "spike" || hit === "block" ? 1 : Math.min(1, speed / 15 + rally * 0.04);
  const blockNet = hit === "block" && Math.abs(z) <= 3.44;
  const spikeNetFault = spike && (x < NET_X) === (ball.target[0] < NET_X) &&
    Math.abs(ball.target[0] - NET_X) <= 0.75 && Math.abs(ball.target[2]) <= 3.44;
  const crossing = blockNet ? 0 : spikeNetFault ? duration * 0.45 : vx ? (NET_X - x) / vx : -1;
  const crossZ = blockNet ? z : spikeNetFault ? ball.target[2] : z + vz * crossing;
  const crossY = blockNet ? y : y + vy * crossing - 0.5 * GRAVITY * crossing ** 2;
  const nearNet = blockNet || spikeNetFault || (crossing >= 0 && crossing <= duration && Math.abs(crossZ) <= 3.44 &&
    crossY >= 0.95 && crossY <= 3.5);
  const netHitStrength = impact?.kind === "mesh" ? 1.65 : tapeGraze ? 1.35 : 1;

  // Reconstruct only this arc, even on a slow frame or a mid-air return.
  function drawRibbon(elapsed: number, camera: THREE.Camera) {
    const trail = ribbon.current!;
    const points = trail.geometry.attributes.position;
    const { tangent, eye } = scratch;
    const length = Math.min(elapsed, 0.29 + power * 0.16);
    for (let i = 0; i <= STEPS; i++) {
      const u = i / STEPS;
      const t = elapsed - length * u;
      const px = x + vx * t;
      const py = y + t * (vy - 0.5 * GRAVITY * t);
      const pz = z + vz * t;
      eye.set(px, py, pz).sub(camera.position);
      const width = spike
        ? (0.4 + 0.035 * Math.sin(u * 12 - elapsed * 18)) * (1 - 0.55 * u)
        : (0.13 + power * 0.09) * (1 - u);
      tangent.set(vx, vy - GRAVITY * t, vz).cross(eye).setLength(width);
      points.setXYZ(i, px + tangent.x, py + tangent.y, pz + tangent.z);
      points.setXYZ(i + STEPS + 1, px - tangent.x, py - tangent.y, pz - tangent.z);
    }
    points.needsUpdate = true;
    trail.material.opacity = (spike ? 1 : 0.28 + 0.55 * power) * Math.min(1, (duration - elapsed) * 10);
  }

  function drawBurst(age: number, sand: boolean, spot: THREE.Vector3) {
    const particles = burst.current!;
    if (sand) particles.position.set(spot.x, 0.035, spot.z);
    else particles.position.set(x, y, z);
    particles.material.color.set(sand ? "#d18d49" : "#ffec9b");
    particles.material.opacity = 1 - age;
    for (let i = 0; i < GRAINS; i++) {
      const theta = i * 2.4;
      const r = (sand ? 0.15 : 0.24) + age * (0.36 + (i % 5) * 0.12);
      const h = sand ? age * (1 - age) * (0.8 + i % 3 * 0.5) : Math.sin(i * 5) * r;
      const size = (sand ? 0.115 : 0.055) * (1 - age);
      scratch.grain.makeScale(size, size * (sand ? 0.75 : 1.4), size);
      scratch.grain.setPosition(Math.cos(theta) * r, h, Math.sin(theta) * r);
      particles.setMatrixAt(i, scratch.grain);
    }
    particles.instanceMatrix.needsUpdate = true;
  }

  function update(elapsed: number, camera: THREE.Camera, liveHit: boolean) {
    if (!mesh.current || !ring.current || !ribbon.current || !burst.current || !cheer.current) return;
    const active = launchedAt > 0 && duration > 0.01;
    const flying = active && elapsed < (contact?.time ?? duration);
    const sandAge = elapsed - duration;
    const impactAge = flying ? elapsed : sandAge;
    const animate = active && !reduced.current;

    // Another guest's hit can render between an optimistic return and its echo.
    const audio = sounded.current;
    const { recent } = audio;
    // Scoring swaps in a stationary serve, sometimes before the first sand frame.
    const last = recent.at(-1);
    const finish = match?.point && !active && match.point.reason !== "net" &&
      match.point.rally === last?.impact?.rally ? last.impact : null;
    const ageOnSand = finish ? (serverNow() - finish.at) / 1000 : sandAge;
    const onSand = (active && reachesSand || !!finish) && ageOnSand >= 0;
    if ((flying && (contact || liveHit || elapsed < 0.35)) || (onSand && ageOnSand < 0.35)) {
      let cues = finish ? last : recent.find(item => item.launch === launchedAt);
      if (!cues) {
        cues = { launch: launchedAt, hit: false, sand: false };
        if (contact && reachesSand) {
          cues.impact = { at: launchedAt + duration * 1000, rally, landing, power };
        }
        if (recent.length === 8) recent.shift();
        recent.push(cues);
      }
      if (flying && !cues.hit) {
        cues.hit = true;
        const now = performance.now();
        if (now >= audio.nextHit) {
          audio.nextHit = now + CONTACT_COOLDOWN_MS;
          playCourtSound(hit, 0.9 + power * 0.3);
          if (rally > 0 && rally % 5 === 0) playCourtSound("rally", 1 + Math.min(0.25, rally / 100));
        }
      }
      if (!flying && !cues.sand) {
        cues.sand = true;
        const now = performance.now();
        if (now >= audio.nextSand) {
          audio.nextSand = now + CONTACT_COOLDOWN_MS;
          playCourtSound("sand", 0.85 + (finish?.power ?? power) * 0.25);
        }
      }
    }

    ring.current.visible = flying && reachesSand;
    if (flying) {
      const remaining = 1 - elapsed / duration;
      ring.current.scale.setScalar(animate ? 0.92 + remaining + 0.05 * Math.sin(remaining * 15) : 1.46);
    }

    const spin = animate ? Math.min(elapsed, duration) * 1.55 : 0;
    mesh.current.rotation.set(vz * spin, (hit === "set" ? 2 : 0.6) * spin, -vx * spin);
    const squash = animate && (flying || onSand) && impactAge < 0.22
      ? 0.22 * Math.cos(impactAge * 25) * (1 - impactAge / 0.22) : 0;
    mesh.current.scale.set(1 + squash * 0.6, 1 - squash, 1 + squash * 0.6);

    ribbon.current.visible = animate && flying && (spike || hit === "block" || speed > 4);
    if (ribbon.current.visible) drawRibbon(elapsed, camera);

    // Anchor to first contact, not the subsequent bounces or a delayed hit event.
    const cleanSpike = spike && !spikeNetFault && ball.target[0] >= -4.6 && ball.target[0] <= 6.6;
    cheer.current.visible = animate && cleanSpike && onSand && sandAge < 1;
    if (cheer.current.visible) {
      cheer.current.position.set(landing.x, 1.45 + 0.55 * sandAge, landing.z);
      cheer.current.material.opacity = Math.min(1, sandAge * 12, (1 - sandAge) * 3);
    }
    const fraction = flying ? elapsed / 0.28 : ageOnSand / 0.42;
    burst.current.visible = !reduced.current && (flying || onSand) && fraction < 1;
    if (burst.current.visible) drawBurst(fraction, !flying, finish?.landing ?? landing);

    const age = elapsed - crossing;
    const moving = animate && nearNet && age >= 0 && age < 0.62;
    if (net.current && (moving || flexed.current)) {
      const netDir = spikeNetFault ? (x < NET_X ? 1 : -1) : Math.sign(vx);
      const force = moving ? netDir * 0.14 * (spikeNetFault ? 1.65 : netHitStrength) * (1 - age / 0.62) ** 2 : 0;
      ripple(net.current, age, crossZ, force);
      flexed.current = moving;
    }
  }

  const effects = <>
    <mesh name="landing-ring" ref={ring} position={[landing.x, 0.032, landing.z]}
      rotation={[-Math.PI / 2, 0, 0]} raycast={NO_PICK} visible={false}>
      <planeGeometry />
      <meshBasicMaterial transparent map={marker} color={outLanding ? "#ff8a73" : "#ffffff"} depthWrite={false} toneMapped={false} />
    </mesh>
    <mesh name="hit-trail" ref={ribbon} raycast={NO_PICK} frustumCulled={false} visible={false}>
      <planeGeometry args={[1, 1, STEPS, 1]} />
      <meshBasicMaterial transparent map={spike ? flame : streak} depthWrite={false} side={THREE.DoubleSide} toneMapped={false} />
    </mesh>
    <sprite name="spike-cheer" ref={cheer} raycast={NO_PICK} visible={false} scale={[1.92, 1.12, 1]}>
      <spriteMaterial transparent map={crowd} depthWrite={false} toneMapped={false} />
    </sprite>
    <instancedMesh name="impact-burst" ref={burst} args={[undefined, undefined, GRAINS]}
      raycast={NO_PICK} frustumCulled={false} visible={false}>
      <icosahedronGeometry args={[1, 0]} />
      <meshBasicMaterial transparent depthWrite={false} toneMapped={false} />
    </instancedMesh>
  </>;

  return { update, effects };
}

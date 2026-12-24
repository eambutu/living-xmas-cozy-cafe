import { useFrame } from "@react-three/fiber";
import { useMemo, useRef, type RefObject } from "react";
import * as THREE from "three";
import { falloff } from "@/sdk/model";
import { usePainting } from "@/sdk/painting";
import type { Vec3 } from "@/sdk/types";
import { canStand, type Floor } from "../floor";
import { star } from "./shapes";

const lift = 0.16;
const takeoff = lift + 0.14;
const snap = takeoff + 0.76;
const hit = snap + 0.32;
const finish = hit + 0.56;
const sparks = 32;
const { smoothstep } = THREE.MathUtils;

function aim(actor: THREE.Group, floor: Floor, origin: THREE.Vector3, landing: THREE.Vector3) {
  const { x, y, z } = actor.position;
  const side = origin.x < x - 0.1 ? -1 : 1;
  // Prefer open floor beside the sender, not the table or terminal in front.
  for (const dx of [side, -side]) {
    landing.set(x + dx * 1.08, y + 0.045, z + 0.22);
    if (canStand(landing.toArray(), floor)) return;
  }
  landing.set(x, y + 0.045, z);
}

// Sample the same arc for the light and its tapered tail, even at low frame rates.
function trace(out: THREE.Vector3, from: THREE.Vector3, to: THREE.Vector3, time: number, disco: boolean) {
  const rise = smoothstep(time, takeoff, snap);
  const dash = THREE.MathUtils.clamp((time - snap) / (hit - snap), 0, 1) ** 2;
  const curl = Math.sin(rise * Math.PI);
  // Stay close to the phone until the final dash across the basement.
  out.lerpVectors(from, to, disco ? 0 : rise);
  out.x += 0.53 * curl * Math.sin(2 * Math.PI * rise);
  out.z += 0.4 * curl;
  out.y = from.y + (disco ? 0.94 : 1.85) * rise + 0.4 * curl;
  out.lerp(to, dash);
}

export function IdeaWisp({ actor, floor, basement, onDone, restingSpot }: {
  actor: RefObject<THREE.Group | null>;
  floor: Floor;
  basement: boolean;
  onDone: () => void;
  restingSpot?: Vec3;
}) {
  const light = useRef<THREE.Group>(null);
  const trail = useRef<THREE.InstancedMesh>(null);
  const ripple = useRef<THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>>(null);
  const age = useRef(0);
  const launched = useRef(false);
  const globe = useRef<THREE.Object3D | null>(null);
  const origin = useMemo(() => new THREE.Vector3(), []);
  const landing = useMemo(() => new THREE.Vector3(), []);
  const stamp = useMemo(() => new THREE.Object3D(), []);
  const glint = useMemo(() => star(4, 0.15), []);
  const glow = usePainting(falloff);
  const reduced = useMemo(() => window.matchMedia("(prefers-reduced-motion: reduce)").matches, []);

  useFrame(({ camera, scene }, delta) => {
    const head = light.current;
    const dust = trail.current;
    const ring = ripple.current;
    if (!actor.current || !head || !dust || !ring) return;
    const t = age.current;
    age.current += Math.min(delta, 0.16);
    if (t >= (reduced ? 1.4 : finish)) return onDone();
    if (t < lift) return;
    // The glow stays on the phone; only a flying wisp detaches into room space.
    if (reduced || !launched.current) {
      const screen = actor.current.getObjectByName("activity:phone")?.getObjectByName("screen");
      head.visible = !!screen;
      if (!screen) return;
      screen.localToWorld(origin.set(0, 0.19, 0));
      if (!reduced) {
        if (basement) globe.current = scene.getObjectByName("basement-disco-ball") ?? null;
        if (globe.current) globe.current.getWorldPosition(landing);
        else if (restingSpot) landing.fromArray(restingSpot);
        else aim(actor.current, floor, origin, landing);
        launched.current = true;
      }
    }
    head.quaternion.copy(camera.quaternion);
    if (reduced) {
      head.position.copy(origin);
      head.scale.setScalar(0.6 * Math.sin(Math.PI * (t - lift) / (1.4 - lift)));
      return;
    }
    const disco = !!globe.current;
    const globeRadius = globe.current?.scale.x ?? 0;
    trace(head.position, origin, landing, t, disco);
    const impact = smoothstep(t, hit, finish);
    const squash = smoothstep(t, snap - 0.24, snap) * (1 - smoothstep(t, snap, snap + 0.12));
    const stretch = disco ? 0 : smoothstep(t, snap, hit) * (1 - smoothstep(impact, 0, 0.22));
    const size = smoothstep(t, lift, takeoff) * (1 - smoothstep(impact, 0, 0.52));
    head.rotateZ(Math.PI * smoothstep(t, takeoff, snap));
    head.scale.set(size * (1 + 0.42 * squash), size * (1 - 0.3 * squash + 1.4 * stretch), size);
    ring.visible = t >= hit;
    ring.position.copy(landing);
    if (disco) ring.quaternion.copy(camera.quaternion);
    ring.scale.setScalar(globeRadius + 0.12 + 0.61 * Math.sqrt(impact));
    ring.material.opacity = 0.88 * (1 - impact);

    dust.visible = true;
    for (let i = 0; i < sparks; i++) {
      const f = i / sparks;
      if (t < hit) {
        const sample = t - f * 0.31;
        trace(stamp.position, origin, landing, sample, disco);
        const radius = 0.086 * (1 - f) * smoothstep(sample, lift, takeoff);
        stamp.scale.set(radius, disco ? radius : radius * (1 + 2 * smoothstep(sample, snap, hit)), radius);
      } else {
        const angle = i * 2.4;
        const distance = globeRadius + (0.35 + 0.52 * f) * Math.sqrt(impact);
        stamp.position.set(distance * Math.cos(angle), distance * Math.sin(angle), 0);
        stamp.position.applyQuaternion(ring.quaternion).add(landing);
        if (disco) stamp.position.y -= 0.42 * impact * impact;
        else stamp.position.y += (0.29 + 0.18 * (i % 3)) * Math.sin(Math.PI * Math.sqrt(impact));
        const spark = 0.06 * (1 - impact);
        stamp.scale.set(spark, spark * 2, spark);
      }
      stamp.updateMatrix();
      dust.setMatrixAt(i, stamp.matrix);
    }
    dust.instanceMatrix.needsUpdate = true;
  });

  return (
    <group name="idea-wisp">
      <group name="idea-light" ref={light} visible={false}>
        <sprite scale={1.18}>
          <spriteMaterial map={glow} color="#ffaf46" blending={THREE.AdditiveBlending} depthWrite={false} toneMapped={false} />
        </sprite>
        <mesh scale={0.49}>
          <shapeGeometry args={[glint]} />
          <meshBasicMaterial color="#fffbe1" toneMapped={false} />
        </mesh>
      </group>
      <instancedMesh ref={trail} args={[undefined, undefined, sparks]} visible={false} frustumCulled={false}>
        <octahedronGeometry />
        <meshBasicMaterial color="#ffdc91" toneMapped={false} />
      </instancedMesh>
      <mesh name="idea-impact" ref={ripple} visible={false} rotation-x={-Math.PI / 2}>
        <ringGeometry args={[0.9, 1, 48]} />
        <meshBasicMaterial color="#ffd781" transparent depthWrite={false} toneMapped={false} />
      </mesh>
    </group>
  );
}

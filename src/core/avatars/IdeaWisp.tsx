import { useFrame } from "@react-three/fiber";
import { useMemo, useRef, type RefObject } from "react";
import * as THREE from "three";
import { falloff } from "@/sdk/model";
import { usePainting } from "@/sdk/painting";
import { canStand, type Floor } from "../floor";
import { star } from "./shapes";

const lift = 0.34;
const dive = lift + 1.42;
const hit = dive + 0.36;
const finish = hit + 0.74;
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
function trace(out: THREE.Vector3, from: THREE.Vector3, to: THREE.Vector3, time: number) {
  const rise = smoothstep(time, lift, dive);
  const drop = THREE.MathUtils.clamp((time - dive) / (hit - dive), 0, 1) ** 2;
  const curl = Math.sin(rise * Math.PI);
  out.lerpVectors(from, to, rise);
  out.x += 0.36 * curl * Math.sin(3 * Math.PI * rise);
  out.z += 0.45 * curl;
  out.y = THREE.MathUtils.lerp(from.y + 1.85 * rise, to.y, drop);
}

export function IdeaWisp({ actor, floor, onDone }: {
  actor: RefObject<THREE.Group | null>;
  floor: Floor;
  onDone: () => void;
}) {
  const light = useRef<THREE.Group>(null);
  const trail = useRef<THREE.InstancedMesh>(null);
  const ripple = useRef<THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>>(null);
  const age = useRef(0);
  const launched = useRef(false);
  const origin = useMemo(() => new THREE.Vector3(), []);
  const landing = useMemo(() => new THREE.Vector3(), []);
  const stamp = useMemo(() => new THREE.Object3D(), []);
  const glint = useMemo(() => star(4, 0.15), []);
  const glow = usePainting(falloff);
  const reduced = useMemo(() => window.matchMedia("(prefers-reduced-motion: reduce)").matches, []);

  useFrame(({ camera }, delta) => {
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
        aim(actor.current, floor, origin, landing);
        launched.current = true;
      }
    }
    head.quaternion.copy(camera.quaternion);
    if (reduced) {
      head.position.copy(origin);
      head.scale.setScalar(0.6 * Math.sin(Math.PI * (t - lift) / (1.4 - lift)));
      return;
    }
    trace(head.position, origin, landing, t);
    const impact = smoothstep(t, hit, finish);
    const size = smoothstep(t, lift, lift + 0.26) * (1 - smoothstep(impact, 0, 0.48));
    head.scale.set(size, size * (1 + 1.6 * smoothstep(t, dive, hit)), size);
    ring.visible = t >= hit;
    ring.position.copy(landing);
    ring.scale.setScalar(0.12 + 0.61 * Math.sqrt(impact));
    ring.material.opacity = 0.88 * (1 - impact);

    dust.visible = true;
    for (let i = 0; i < sparks; i++) {
      const f = i / sparks;
      if (t < hit) {
        const sample = t - f * 0.4;
        trace(stamp.position, origin, landing, sample);
        const radius = 0.078 * (1 - f) * smoothstep(sample, lift, lift + 0.18);
        stamp.scale.set(radius, radius * (1 + 2 * smoothstep(sample, dive, hit)), radius);
      } else {
        const angle = i * 2.4;
        const distance = (0.35 + 0.52 * f) * Math.sqrt(impact);
        stamp.position.copy(landing);
        stamp.position.x += distance * Math.cos(angle);
        stamp.position.z += distance * Math.sin(angle);
        stamp.position.y += (0.25 + 0.15 * (i % 3)) * Math.sin(Math.PI * impact);
        const radius = 0.06 * (1 - impact);
        stamp.scale.set(radius, radius * 2, radius);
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

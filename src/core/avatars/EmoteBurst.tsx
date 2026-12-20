import { useLayoutEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import type { EmoteId } from "../../../party/protocol";
import type { EmoteMotion } from "./emotes";

const gold = ["#ffe277", "#fff6c9", "#ffad42"];
const palettes: Record<EmoteId, string[]> = {
  wave: gold,
  cheer: ["#ffbd44", "#fffbe1", "#ffe677"],
  dance: ["#7affdc", "#ff86ae", "#ffdb57"],
  spin: ["#9ceaff", "#f2ffff", "#aba6ff"],
  yawn: ["#afccff", "#fff4c4", "#e3d2ff"],
  heart: ["#ff507a", "#ff9eaa", "#ff6c96"],
  party: ["#ffc52f", "#59ffdf", "#ff615b", "#fff9bc"],
  laugh: ["#ffd966", "#ff9e6d", "#fff2a8"],
  clap: gold,
};

const turn = Math.PI * 2;
const bevel = { depth: 0.14, bevelSegments: 1, bevelThickness: 0.045, bevelSize: 0.035, curveSegments: 5 };

function star(points: number, waist: number) {
  const shape = new THREE.Shape();
  for (let i = 0; i < points * 2; i++) {
    const angle = i * Math.PI / points;
    const radius = i % 2 ? waist : 0.5;
    if (i === 0) shape.moveTo(0, radius);
    else shape.lineTo(Math.sin(angle) * radius, Math.cos(angle) * radius);
  }
  shape.closePath();
  return shape;
}

function silhouette(id: EmoteId) {
  const shape = new THREE.Shape();
  switch (id) {
    case "heart":
      shape.moveTo(0, -0.45);
      shape.bezierCurveTo(-1, 0.17, -0.33, 0.69, 0, 0.29);
      shape.bezierCurveTo(0.33, 0.69, 1, 0.17, 0, -0.45);
      break;
    case "dance":
      shape.moveTo(0.08, -0.25);
      shape.bezierCurveTo(0.09, -0.56, -0.55, -0.56, -0.39, -0.23);
      shape.quadraticCurveTo(-0.31, -0.08, -0.05, -0.12);
      shape.lineTo(-0.05, 0.47);
      shape.bezierCurveTo(0.12, 0.3, 0.53, 0.32, 0.35, -0.03);
      shape.quadraticCurveTo(0.29, 0.12, 0.08, 0.14);
      break;
    case "yawn":
      shape.moveTo(-0.35, 0.4);
      shape.lineTo(0.35, 0.4);
      shape.lineTo(0.35, 0.28);
      shape.lineTo(-0.14, -0.24);
      shape.lineTo(0.35, -0.24);
      shape.lineTo(0.35, -0.4);
      shape.lineTo(-0.35, -0.4);
      shape.lineTo(-0.35, -0.28);
      shape.lineTo(0.14, 0.24);
      shape.lineTo(-0.35, 0.24);
      break;
    case "laugh": {
      const h = new THREE.Shape();
      h.moveTo(-0.46, -0.36);
      h.lineTo(-0.46, 0.44);
      h.lineTo(-0.3, 0.44);
      h.lineTo(-0.3, 0.08);
      h.quadraticCurveTo(-0.14, 0.24, -0.02, 0.04);
      h.lineTo(-0.02, -0.36);
      h.lineTo(-0.18, -0.36);
      h.lineTo(-0.18, -0.02);
      h.quadraticCurveTo(-0.23, 0.07, -0.3, -0.03);
      h.lineTo(-0.3, -0.36);
      h.closePath();

      const a = new THREE.Shape();
      a.moveTo(0.5, -0.36);
      a.lineTo(0.5, 0.14);
      a.lineTo(0.36, 0.14);
      a.lineTo(0.36, 0.08);
      a.quadraticCurveTo(0.2, 0.18, 0.08, 0.02);
      a.quadraticCurveTo(0.02, -0.12, 0.1, -0.27);
      a.quadraticCurveTo(0.22, -0.4, 0.36, -0.28);
      a.lineTo(0.36, -0.36);
      a.closePath();
      const hole = new THREE.Path();
      hole.absellipse(0.25, -0.11, 0.09, 0.12, 0, turn, false, 0);
      a.holes.push(hole);
      return [h, a];
    }
    case "party":
      shape.moveTo(-0.21, -0.5);
      shape.lineTo(0.21, -0.5);
      shape.lineTo(0.21, 0.5);
      shape.lineTo(-0.21, 0.5);
      break;
    case "cheer": return star(5, 0.25);
    case "spin": return star(6, 0.18);
    default: return star(4, 0.15);
  }
  shape.closePath();
  return shape;
}

// One batch of beveled shapes, one of glints and one of soft additive halos.
// Work in a camera-facing plane so notes and letters stay legible mid-spin.
export function EmoteBurst({ id, motion }: { id: EmoteId; motion: EmoteMotion }) {
  const root = useRef<THREE.Group>(null);
  const icons = useRef<THREE.InstancedMesh>(null);
  const stars = useRef<THREE.InstancedMesh>(null);
  const halos = useRef<THREE.InstancedMesh>(null);
  const stamp = useMemo(() => new THREE.Object3D(), []);
  const shape = useMemo(() => silhouette(id), [id]);
  const glint = useMemo(() => star(4, 0.12), []);
  const count = id === "party" ? 28 : id === "yawn" ? 4 : id === "laugh" ? 5 : 10;
  const sparks = 14;

  useLayoutEffect(() => {
    const palette = palettes[id];
    const color = new THREE.Color();
    for (let i = 0; i < count; i++) {
      color.set(palette[i % palette.length]);
      icons.current!.setColorAt(i, color);
      halos.current!.setColorAt(i, color);
    }
    // Darker facets around a bright cap give the unlit shapes depth.
    const geometry = icons.current!.geometry;
    const normals = geometry.getAttribute("normal");
    const shades = [];
    for (let i = 0; i < normals.count; i++) {
      const light = 0.59 + 0.41 * Math.abs(normals.getZ(i)) + 0.22 * normals.getY(i);
      shades.push(light, light, light);
    }
    geometry.setAttribute("color", new THREE.Float32BufferAttribute(shades, 3));
    const halo = halos.current!.geometry;
    const gradient = new Float32Array(halo.getAttribute("position").count * 3);
    gradient.fill(1, 0, 3);
    halo.setAttribute("color", new THREE.BufferAttribute(gradient, 3));
  }, [count, id]);

  useFrame(({ camera }) => {
    const group = root.current;
    if (!group?.parent || !icons.current || !stars.current || !halos.current) return;
    group.parent.getWorldQuaternion(group.quaternion);
    group.quaternion.invert().multiply(camera.quaternion);
    const t = motion.progress;
    const fade = THREE.MathUtils.smoothstep(1 - t, 0, 0.16);
    for (let i = 0; i < count; i++) {
      const side = i % 2 ? 1 : -1;
      const phase = i / count;
      const angle = turn * phase;
      let age = (t - phase * 0.54) / 0.46;
      let size = 0.32 + 0.08 * Math.cos(i * 4);
      let roll = 0.34 * Math.sin(angle + t * 7);
      let depth = 0.22 * Math.sin(angle);
      let x = side * (0.69 + 0.48 * age + 0.14 * Math.sin(angle + 6 * t));
      let y = -0.25 + 1.95 * age;
      switch (id) {
        case "wave":
          age = (t * 2) % 1;
          x = side * (0.65 + 0.7 * Math.sin(Math.PI * phase));
          y = -0.2 + phase * 1.5 + 0.3 * age;
          size = 0.24 + 0.12 * Math.cos(angle - turn * age);
          break;
        case "cheer":
        case "clap": {
          const clap = id === "clap";
          age = (t * (clap ? 5 : 2) + 0.55) % 1;
          x = side * (0.52 + age * 0.83) + 0.28 * Math.cos(angle);
          y = (clap ? -0.42 : 0.16) + age + (0.16 + age * 0.54) * Math.sin(angle);
          size = clap ? 0.19 : 0.32;
          break;
        }
        case "spin":
          age = t;
          x = 1.24 * Math.cos(angle + turn * t);
          depth = 0.84 * Math.sin(angle + turn * t);
          y = -1 + 2.45 * t + Math.sin(angle * 2) * 0.3;
          roll = angle + turn * t;
          break;
        case "yawn":
          x = 0.69 + 0.53 * age + 0.12 * Math.cos(6 * age);
          y = 0.06 + 1.4 * age;
          size = 0.24 + 0.22 * age;
          break;
        case "party":
          age = (t - 0.115 - (i % 4) * 0.04) / 0.76;
          x = (0.19 + 1.63 * Math.sqrt(Math.max(0, age))) * Math.cos(angle);
          y = -0.26 + (4.8 + 1.8 * Math.sin(angle)) * age - 5.3 * age * age;
          depth = 0.55 * Math.sin(i * 7);
          size = 0.21;
          roll = i + age * 11;
          break;
        case "laugh":
          age = (t - phase * 0.48) / 0.52;
          x = side * (0.48 + 0.58 * age) + 0.09 * Math.sin(age * 9);
          y = 0.16 + 1.38 * age + 0.08 * Math.abs(Math.sin(age * 10));
          size = 0.36 + 0.08 * Math.sin(phase * Math.PI);
          roll = -side * (0.12 + 0.1 * Math.sin(age * 7));
          break;
      }
      const pop = THREE.MathUtils.smoothstep(age, 0, 0.18) * THREE.MathUtils.smoothstep(1 - age, 0, 0.33);
      const scale = size * pop * fade * THREE.MathUtils.smoothstep(t, 0, 0.1);
      stamp.position.set(x, y, depth);
      stamp.rotation.set(0, Math.sin(angle + 8 * t) * (id === "party" ? 1.44 : id === "laugh" ? 0.18 : 0.42), roll);
      stamp.scale.setScalar(scale);
      stamp.updateMatrix();
      icons.current.setMatrixAt(i, stamp.matrix);
      stamp.scale.setScalar(scale * 2.1);
      stamp.updateMatrix();
      halos.current.setMatrixAt(i, stamp.matrix);
    }
    for (let i = 0; i < sparks; i++) {
      const age = (2 * t + i / sparks) % 1;
      const angle = i * 2.4 + 1.6 * t;
      const radius = 0.71 + 0.87 * age;
      stamp.position.set(radius * Math.cos(angle), radius * Math.sin(angle) + 0.15, 0.42);
      stamp.rotation.set(0, 0, 0.4 * Math.sin(angle));
      const size = 0.19 * Math.sin(Math.PI * age) * fade * THREE.MathUtils.smoothstep(t, 0, 0.13);
      stamp.scale.set(size * 0.72, size * 1.3, size);
      stamp.updateMatrix();
      stars.current.setMatrixAt(i, stamp.matrix);
    }
    icons.current.instanceMatrix.needsUpdate = true;
    stars.current.instanceMatrix.needsUpdate = true;
    halos.current.instanceMatrix.needsUpdate = true;
  });

  return (
    <group ref={root} name={"emote:" + id} position-y={1.58}>
      <instancedMesh ref={icons} args={[undefined, undefined, count]} frustumCulled={false} raycast={() => null}>
        <extrudeGeometry args={[shape, bevel]} />
        <meshBasicMaterial vertexColors toneMapped={false} />
      </instancedMesh>
      <instancedMesh ref={stars} args={[undefined, undefined, sparks]} frustumCulled={false} raycast={() => null}>
        <shapeGeometry args={[glint]} />
        <meshBasicMaterial color="#fff5bb" toneMapped={false} />
      </instancedMesh>
      <instancedMesh ref={halos} args={[undefined, undefined, count]} frustumCulled={false} raycast={() => null}>
        <circleGeometry args={[0.5, 12]} />
        <meshBasicMaterial vertexColors transparent opacity={0.32} blending={THREE.AdditiveBlending} depthWrite={false} toneMapped={false} />
      </instancedMesh>
    </group>
  );
}

import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { RoundedBox } from "@react-three/drei";
import type { Group } from "three";
import type { Motion } from "./CharacterModels";
import { Shapes } from "./shapes";

function headset() {
  const cups = new Shapes();
  const ivory = "#fff7db";
  cups.curve(ivory, 0.057, [
    [-0.69, 0, 0], [-0.58, 0.4, 0], [-0.31, 0.61, 0], [0, 0.67, 0],
    [0.31, 0.61, 0], [0.58, 0.4, 0], [0.69, 0, 0],
  ]);
  for (const side of [-1, 1]) {
    cups.oval("#354540", [side * 0.61, -0.03, 0.06], [0.12, 0.254, 0.225]);
    cups.oval(ivory, [side * 0.705, -0.03, 0.06], [0.115, 0.23, 0.212]);
    cups.ring("#cc9048", [side * 0.782, -0.03, 0.06], 0.142, 0.016, 0, Math.PI / 2);
    cups.bead("#d69d56", [side * 0.819, -0.03, 0.06], 0.046);
  }
  return cups.build();
}

export function Headphones({ motion }: { motion: Motion }) {
  const geometry = useMemo(headset, []);
  useEffect(() => () => geometry.dispose(), [geometry]);
  const ref = useRef<Group>(null);
  useFrame(() => ref.current?.scale.setScalar(motion.typing));
  return (
    <group name="headphones" ref={ref}>
      <mesh geometry={geometry}>
        <meshStandardMaterial vertexColors roughness={0.77} />
      </mesh>
    </group>
  );
}

export function Laptop({ motion }: { motion: Motion }) {
  const base = useRef<Group>(null);
  const lid = useRef<Group>(null);
  useFrame(() => {
    base.current?.scale.setScalar(motion.typing);
    if (lid.current) lid.current.rotation.x = -Math.PI / 2 + 1.84 * motion.typing;
  });
  return (
    <group name="laptop" ref={base} position={[0, 0.645, 0.615]}>
      <RoundedBox args={[1, 0.055, 0.59]} radius={0.027} smoothness={2}>
        <meshStandardMaterial color="#bbd3cb" />
      </RoundedBox>
      <mesh position={[0, 0.028, 0.07]}>
        <boxGeometry args={[0.88, 0.01, 0.29]} />
        <meshStandardMaterial color="#344e4d" />
      </mesh>
      <mesh position={[0, 0.028, -0.17]}>
        <boxGeometry args={[0.28, 0.008, 0.16]} />
        <meshStandardMaterial color="#90aaa6" />
      </mesh>
      <group ref={lid} position={[0, 0.025, 0.265]}>
        <RoundedBox args={[1, 0.61, 0.053]} position={[0, 0.3, 0]} radius={0.026} smoothness={2}>
          <meshStandardMaterial color="#426864" metalness={0.16} roughness={0.44} />
        </RoundedBox>
        {/* A little luminous paw on the back of the lid. */}
        <mesh position={[0, 0.282, 0.027]} scale={[0.074, 0.056, 0.009]}>
          <sphereGeometry args={[1, 12, 8]} />
          <meshBasicMaterial color="#ffe0a4" />
        </mesh>
        {[-1, 0, 1].map((i) => (
          <mesh key={i} position={[i * 0.067, 0.38 - Math.abs(i) * 0.023, 0.027]}>
            <sphereGeometry args={[0.027, 8, 6]} />
            <meshBasicMaterial color="#ffe0a4" />
          </mesh>
        ))}
        <mesh position={[0, 0.31, -0.028]} rotation-y={Math.PI}>
          <planeGeometry args={[0.91, 0.51]} />
          <meshBasicMaterial color="#a0e5da" toneMapped={false} />
        </mesh>
        {[0.48, 0.65, 0.39, 0.54].map((width, i) => (
          <mesh key={i} position={[0.36 - width / 2, 0.45 - i * 0.09, -0.03]} rotation-y={Math.PI}>
            <planeGeometry args={[width, 0.034]} />
            <meshBasicMaterial color="#fff8df" />
          </mesh>
        ))}
      </group>
    </group>
  );
}

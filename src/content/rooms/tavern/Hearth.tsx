import { createContext, useContext, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { alcove } from "./layout";
import { falloff, Scenery, usePainting, type Model } from "./model";

export const HearthContext = createContext(() => ({ level: 1, flight: 1, sinceLanding: 10 }));

function flames(m: Model) {
  for (let i = -3; i <= 3; i++) {
    const h = 0.51 - Math.abs(i) * 0.056 + Math.cos(i * 5) * 0.101;
    m.add("flame", "#ff7723", [i * 0.179, h, 0.58], [0.156, h, 0.13], [0, 0, i * 0.14]);
    m.add("flame", "#ffeb7c", [i * 0.179, h * 0.66, 0.7], [0.13, h * 0.67, 0.11]);
  }
}

export function Hearth() {
  const readFire = useContext(HearthContext);
  const fire = useRef<THREE.Group>(null!);
  const log = useRef<THREE.Mesh<THREE.CylinderGeometry, THREE.MeshStandardMaterial>>(null!);
  const glow = useRef<THREE.MeshBasicMaterial>(null!);
  const sparks = useRef<THREE.InstancedMesh>(null!);
  const matrix = useMemo(() => new THREE.Matrix4(), []);
  const fade = usePainting(falloff);

  useFrame(({ clock }) => {
    const { level, flight, sinceLanding } = readFire();
    const time = clock.elapsedTime;
    const burst = sinceLanding > 0 && sinceLanding < 1.8 ? Math.sin(Math.PI * sinceLanding / 1.8) : 0;
    const energy = level + 0.36 * burst;
    fire.current.visible = energy > 0;
    fire.current.scale.y = 1.03 * energy;
    glow.current.opacity = 0.23 + (0.34 + 0.04 * Math.sin(time * 5)) * energy;

    // Toss from the stack, then settle diagonally across the grate.
    const wood = log.current;
    wood.position.set(1.09 * (1 - flight), 0.86 - 0.34 * flight + 0.57 * Math.sin(Math.PI * flight), 0.89);
    wood.rotation.set(Math.PI / 2, 0, 1.37 * flight);
    wood.scale.y = 0.64 + 0.36 * flight;
    wood.material.emissiveIntensity = 0.1 + 0.55 * burst + 0.18 * level;

    const embers = sparks.current;
    for (let i = 0; i < embers.count; i++) {
      const flare = i >= 14;
      const rise = flare
        ? THREE.MathUtils.clamp((sinceLanding - (i % 5) * 0.08) / 1.52, 0, 1)
        : (time * (0.48 + (i % 4) * 0.11) + i * 0.37) % 1;
      const size = Math.sin(Math.PI * rise) * (flare ? 0.026 : 0.006 + 0.012 * level);
      const height = flare ? 1.65 : 0.38 + level * 1.13;
      matrix.makeScale(size, size * 1.65, size);
      matrix.setPosition(
        0.61 * Math.sin(i * 12 + rise * 2), 0.48 + height * rise, 0.86 + 0.17 * Math.cos(i * 3),
      );
      embers.setMatrixAt(i, matrix);
    }
    embers.instanceMatrix.needsUpdate = true;
  });

  return (
    <group rotation-y={alcove.rotationY}>
      <group position={[0, 0.22, -0.21]} scale={0.85}>
        {/* The brickwork and rack are batched with the lounge. */}
        <mesh position={[0.23, 1.05, 0.79]}>
          <boxGeometry args={[2.46, 1.75, 0.94]} />
          <meshBasicMaterial visible={false} />
        </mesh>
        <group name="hearth-flames" ref={fire} position-y={0.49}>
          <Scenery build={flames} />
        </group>
        <mesh name="hearth-log" ref={log}>
          <cylinderGeometry args={[0.105, 0.121, 1.19, 9]} />
          <meshStandardMaterial color="#71311d" emissive="#ff4d11" />
        </mesh>
        <instancedMesh ref={sparks} args={[undefined, undefined, 36]} frustumCulled={false}>
          <octahedronGeometry />
          <meshBasicMaterial color="#ffde75" />
        </instancedMesh>
        <mesh position={[0, 0.85, 1.16]} rotation-x={-0.395} raycast={() => null}>
          <planeGeometry args={[3.6, 3.3]} />
          <meshBasicMaterial ref={glow} map={fade} color="#ff7319" transparent depthWrite={false}
            blending={THREE.AdditiveBlending} />
        </mesh>
      </group>
    </group>
  );
}

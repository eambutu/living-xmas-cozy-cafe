import { useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { falloff, Scenery, usePainting, type Model } from "@/content/rooms/tavern/model";
import { RoomPropTarget } from "@/core/WorldTargets";
import { useRoomLighting } from "./RoomLighting";
import type { Vec3 } from "./types";

function plate(m: Model) {
  m.add("cushion", "#572918", [0, 0, 0.04], [0.49, 0.72, 0.11]);
  m.add("cushion", "#ffe28e", [0, 0, 0.096], [0.43, 0.65, 0.048]);
  m.add("cushion", "#c78b44", [0, 0, 0.12], [0.38, 0.6, 0.032]);
  for (const x of [-0.14, 0.14]) {
    for (const y of [-0.24, 0.24]) {
      m.add("ball", "#ffde87", [x, y, 0.14], [0.025, 0.025, 0.014]);
      m.add("box", "#663313", [x, y, 0.153], [0.034, 0.008, 0.005], [0, 0, x * 4]);
    }
  }
  m.add("drum", "#38231c", [0, 0, 0.153], [0.14, 0.052, 0.14], [Math.PI / 2, 0, 0]);
  m.add("ring", "#ffcf64", [0, 0, 0.186], [0.119, 0.119, 0.119]);
  m.add("ball", "#865128", [0, 0, 0.19], [0.077, 0.077, 0.077]);
}

/** Mount on a wall with local +Z facing into the room. */
export function WallLightSwitch({ position, rotationY, id = "light-switch" }: {
  position: Vec3;
  rotationY?: number;
  id?: string;
}) {
  const { on, toggle } = useRoomLighting();
  return (
    <RoomPropTarget
      id={id} position={position} rotationY={rotationY}
      label={on ? "Turn off overhead lights" : "Turn on overhead lights"}
      cue={{ anchor: [0, 0.79, 0.14], radii: [0.36, 0.47], vertical: true }}
      onInteract={toggle}
    >
      <SwitchModel on={on} />
    </RoomPropTarget>
  );
}

function SwitchModel({ on }: { on: boolean }) {
  const lever = useRef<THREE.Group>(null!);
  const indicator = useRef<THREE.Sprite>(null!);
  const fade = usePainting(falloff);
  const angle = on ? -0.98 : 0.98;
  const initial = useRef(angle);
  useFrame((_, delta) => {
    const pivot = lever.current.rotation;
    pivot.x = THREE.MathUtils.damp(pivot.x, angle, 32, delta);
    indicator.current.material.opacity = 0.38 * (1 + pivot.x);
  });

  return (
    <>
      <Scenery build={plate} />
      <group name="switch-lever" ref={lever} position-z={0.2} rotation-x={initial.current}>
        <mesh rotation-x={Math.PI / 2} position-z={0.115}>
          <cylinderGeometry args={[0.047, 0.04, 0.23, 12]} />
          <meshStandardMaterial color="#ffcf61" metalness={0.3} roughness={0.34} />
        </mesh>
        <mesh position-z={0.238} scale={[0.076, 0.076, 0.108]}>
          <sphereGeometry args={[1, 16, 10]} />
          <meshStandardMaterial color="#fff7d3" emissive="#75421a" roughness={0.27} />
        </mesh>
      </group>
      <mesh position={[0, 0.245, 0.14]}>
        <sphereGeometry args={[0.035, 12, 8]} />
        <meshBasicMaterial color={on ? "#704028" : "#ffed99"} />
      </mesh>
      <sprite ref={indicator} position={[0, 0.245, 0.19]} scale={0.52} raycast={() => null}>
        <spriteMaterial map={fade} color="#ff9b28" transparent blending={THREE.AdditiveBlending} depthWrite={false} />
      </sprite>
      <mesh position-z={0.18}>
        <boxGeometry args={[0.52, 0.86, 0.39]} />
        <meshBasicMaterial visible={false} />
      </mesh>
    </>
  );
}

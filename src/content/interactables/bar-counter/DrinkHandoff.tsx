import { useLayoutEffect, useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { MathUtils, Vector3, type Group, type Object3D } from "three";
import { useWorld, type ServingHandoff } from "@sdk";
import { machineAngle, machinePosition, position } from "./layout";
import { Saucer, type Recipe } from "./Treats";

export const liftedAt = 1350;
export const placedAt = 2750;

// The left spout is on the barista's right when facing the machine.
const spout = new Vector3(-0.405, 0.328, 0.56)
  .applyAxisAngle(new Vector3(0, 1, 0), machineAngle)
  .add(new Vector3(...machinePosition)).add(new Vector3(...position));

export function DrinkHandoff({ recipe, handoff }: { recipe: Recipe; handoff: ServingHandoff }) {
  const { selfId, serverNow } = useWorld();
  const scene = useThree(state => state.scene);
  const paw = useRef<Object3D | undefined>(undefined);
  const cup = useRef<Group>(null);
  const stream = useRef<Group>(null);
  const hand = useMemo(() => spout.clone(), []);
  useLayoutEffect(() => {
    if (!handoff.baristaId) {
      paw.current = undefined;
      return;
    }
    const actor = scene.getObjectByName(handoff.baristaId === selfId ? "local-player" : handoff.baristaId);
    paw.current = actor?.getObjectByName("right-paw");
  }, [scene, selfId, handoff.baristaId]);

  useFrame(() => {
    const mug = cup.current;
    if (!mug?.parent || !stream.current) return;
    const ms = serverNow() - handoff.startedAt;
    const smooth = MathUtils.smoothstep;
    const lift = smooth(ms, 1050, liftedAt);
    const place = smooth(ms, 2140, placedAt);
    const scale = MathUtils.lerp(0.76, 1, lift);
    stream.current.visible = ms < 1050;
    mug.scale.setScalar(scale);
    // Finish from the last grip (or the spout) if the barista leaves.
    if (paw.current && lift > 0) {
      paw.current.getWorldPosition(hand);
      hand.y += 0.31;
    }
    mug.position.lerpVectors(spout, hand, lift);
    mug.parent.worldToLocal(mug.position);
    mug.position.y -= (0.04 + recipe.height) * scale;
    mug.position.multiplyScalar(1 - place);
    mug.position.y += Math.sin(place * Math.PI) * 0.12;
  });

  return (
    <group name="barista-handoff" ref={cup}>
      <Saucer />
      <group position-y={0.04 + recipe.height}>
        <recipe.Treat remaining={recipe.portions} />
        <group ref={stream} name="espresso-stream">
          <mesh position-y={0.26}>
            <cylinderGeometry args={[0.025, 0.032, 0.24, 8]} />
            <meshStandardMaterial color={recipe.liquid} />
          </mesh>
        </group>
      </group>
    </group>
  );
}

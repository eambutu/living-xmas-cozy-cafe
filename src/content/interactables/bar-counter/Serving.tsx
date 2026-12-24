import { useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { Scenery, type Model } from "../../rooms/tavern/model";
import { brass, cream, pine, walnut } from "../../rooms/tavern/props";
import { pastryPrepMs } from "./PastryPickup";
import { glassBottom, glassFill, icedTop, Saucer, Steam, type Recipe } from "./Treats";

export function prepTime(recipe: Recipe) {
  return recipe.kind === "drink" ? 3200 : pastryPrepMs;
}

// Pivot at the lip of the spout to keep the pour over the cup as it tips.
function kettle(m: Model) {
  m.add("ball", pine, [-0.52, -0.132, 0], [0.287, 0.252, 0.236]);
  m.add("drum", brass, [-0.52, -0.355, 0], [0.151, 0.031, 0.151]);
  m.add("ring", walnut, [-0.52, 0.099, 0], [0.195, 0.225, 0.301]);
  m.add("ball", brass, [-0.52, 0.066, 0], [0.192, 0.056, 0.184]);
  m.add("ball", walnut, [-0.52, 0.147, 0], [0.056, 0.056, 0.056]);
  m.rod(pine, [-0.36, -0.18, 0], [-0.193, -0.122, 0], 0.073);
  m.rod(pine, [-0.213, -0.145, 0], [-0.07, 0.018, 0], 0.055);
  m.rod(brass, [-0.112, 0.011, 0], [0, 0, 0], 0.042);
}

function mokaPot(m: Model) {
  const steel = "#d7d6c7";
  m.add("pot", steel, [-0.27, -0.153, 0], [0.184, 0.29, 0.184]);
  m.add("pot", steel, [-0.27, -0.42, 0], [0.179, 0.214, 0.179], [Math.PI, 0, 0]);
  m.add("drum", walnut, [-0.27, -0.3, 0], [0.15, 0.045, 0.15]);
  m.add("cone", steel, [-0.27, 0.02, 0], [0.19, 0.066, 0.19]);
  m.add("ball", walnut, [-0.27, 0.062, 0], [0.043, 0.043, 0.043]);
  m.rod(walnut, [-0.4, -0.067, 0], [-0.54, -0.067, 0], 0.034);
  m.rod(walnut, [-0.54, -0.067, 0], [-0.57, -0.31, 0], 0.04);
  m.rod(steel, [-0.17, -0.12, 0], [0, 0, 0], 0.044);
}

function whisk(m: Model) {
  m.rod(walnut, [0, 0.23, 0], [0, 0.63, 0], 0.05);
  m.add("drum", brass, [0, 0.26, 0], [0.054, 0.08, 0.054]);
  for (let i = 0; i < 4; i++) {
    m.add("ring", cream, [0, 0.108, 0], [0.087, 0.146, 0.085], [0, i * Math.PI / 4, 0]);
  }
}

function Pour({ recipe }: { recipe: Recipe }) {
  const cocoa = recipe.name === "Hot Cocoa";
  const tool = cocoa ? whisk : recipe.iced || recipe.name === "Espresso" ? mokaPot : kettle;
  const pot = useRef<THREE.Group>(null);
  const stream = useRef<THREE.Mesh>(null);
  const liquid = useRef<THREE.Mesh>(null);
  const surface = useRef<THREE.Group>(null);
  const start = useRef<number | null>(null);
  useFrame(({ clock }) => {
    if (!pot.current || !stream.current || !liquid.current || !surface.current) return;
    start.current ??= clock.elapsedTime;
    const t = Math.min(1, (clock.elapsedTime - start.current) * 1000 / prepTime(recipe));
    const smooth = THREE.MathUtils.smoothstep;
    const tilt = smooth(t, 0, 0.25) - smooth(t, 0.76, 0.98);
    const flow = smooth(t, 0.18, 0.28) - smooth(t, 0.74, 0.84);
    const fill = cocoa ? smooth(t, 0, 0.34) : smooth(t, 0.2, 0.84);
    const level = recipe.iced ? glassBottom + glassFill * fill : -0.113 + fill * 0.25;
    if (cocoa) {
      const angle = t * 42;
      pot.current.position.set(Math.sin(angle) * 0.051, level + 0.2 * (1 - tilt), Math.cos(angle) * 0.051);
      pot.current.rotation.set(Math.sin(angle) * 0.24, angle, Math.cos(angle) * 0.21);
    } else {
      const spout = 0.73 + Math.sin(t * 13) * 0.035;
      pot.current.position.y = spout;
      pot.current.rotation.z = 0.14 - tilt * 0.78;
      stream.current.scale.set(flow, spout - level, flow);
      stream.current.position.y = (spout + level) / 2;
    }
    pot.current.scale.setScalar(smooth(t, 0, 0.16) - smooth(t, 0.85, 1));
    if (recipe.iced) {
      // The clear tumbler needs a full column of milk, not just the mug's surface.
      liquid.current.position.y = (glassBottom + level) / 2;
      liquid.current.scale.y = level - glassBottom;
      surface.current.position.y = Math.max(glassBottom + 0.03, level);
    } else {
      liquid.current.position.y = level;
      surface.current.scale.setScalar(fill);
    }
  });

  return (
    <>
      <recipe.Treat remaining={0} />
      <group ref={pot}><Scenery build={tool} /></group>
      <mesh ref={stream} visible={!cocoa}>
        <cylinderGeometry args={[0.024, 0.035, 1, 8]} />
        <meshStandardMaterial color={recipe.liquid} roughness={0.3} />
      </mesh>
      <mesh ref={liquid}>
        <cylinderGeometry args={[0.168, 0.168, recipe.iced ? 1 : 0.014, 24]} />
        <meshStandardMaterial color={recipe.liquid} />
      </mesh>
      <group ref={surface}>{recipe.iced ? <Scenery build={icedTop} /> : <Steam />}</group>
    </>
  );
}

export function Serving({ recipe, ready, remaining = recipe.portions }: {
  remaining?: number;
  recipe: Recipe;
  ready: boolean;
}) {
  const plate = useRef<THREE.Group>(null);
  const start = useRef<number | null>(null);
  useFrame(({ clock }) => {
    if (!plate.current) return;
    start.current ??= clock.elapsedTime;
    const elapsed = (clock.elapsedTime - start.current) * 1000;
    const t = ready ? 1 : THREE.MathUtils.smoothstep(elapsed, 0, 550);
    plate.current.position.set((1 - t) * 0.55, Math.sin(t * Math.PI) * 0.17, 0);
    plate.current.scale.setScalar(t + Math.sin(t * Math.PI) * 0.22);
  });
  // The cupboard carries the saucer to this spot during preparation.
  if (!ready && recipe.kind === "food") return null;
  return (
    <group ref={plate}>
      <Saucer />
      <group position={[0, 0.04 + recipe.height, 0]}>
        {ready ? (
          <recipe.Treat remaining={remaining} />
        ) : (
          <Pour recipe={recipe} />
        )}
      </group>
    </group>
  );
}

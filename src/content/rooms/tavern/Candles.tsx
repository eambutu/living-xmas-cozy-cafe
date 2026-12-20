import { createContext, memo, useContext, useMemo, useRef, type ReactNode } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { falloff, paint, Scenery, usePainting, type Model } from "./model";
import { brass, walnut } from "./props";
import { OverheadPower } from "./style";

function smokeTexture() {
  return paint(128, 256, (ctx) => {
    // Overlapping soft dabs trace a widening, translucent curl.
    for (let i = 0; i <= 90; i++) {
      const t = i / 90;
      const x = 64 + (9 + 29 * t) * Math.sin(t * 11);
      const y = 251 - 214 * t;
      const r = 5 + 36 * t;
      const haze = ctx.createRadialGradient(x, y, 0, x, y, r);
      haze.addColorStop(0, "#fffdfa");
      haze.addColorStop(0.45, "#edeae7aa");
      haze.addColorStop(1, "#d6d3d500");
      ctx.globalAlpha = 0.56 - 0.47 * t;
      ctx.fillStyle = haze;
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
    }
  });
}

const Textures = createContext<{ fade: THREE.Texture; wisp: THREE.Texture } | null>(null);

export function CandleTextures({ children }: { children: ReactNode }) {
  const fade = usePainting(falloff);
  const wisp = usePainting(smokeTexture);
  const textures = useMemo(() => ({ fade, wisp }), [fade, wisp]);
  return <Textures.Provider value={textures}>{children}</Textures.Provider>;
}

function Flame({ burning, changedAt = -Infinity, tip = false }: {
  burning: boolean;
  changedAt?: number;
  tip?: boolean;
}) {
  const flame = useRef<THREE.Group>(null);
  const glow = useRef<THREE.Sprite>(null!);
  const power = useContext(OverheadPower);
  const smoke = useRef<THREE.Sprite>(null);
  const { fade, wisp } = useContext(Textures)!;
  useFrame(({ clock }) => {
    if (!flame.current) return;
    const age = (performance.now() - changedAt) / 1000;
    const size = tip
      ? THREE.MathUtils.smoothstep(age, 0, 0.12) * (1 - THREE.MathUtils.smoothstep(age, 0.75, 1.25))
      : burning ? THREE.MathUtils.smoothstep(age, 0.06, 0.31) : 1 - THREE.MathUtils.smoothstep(age, 0, 0.19);
    const t = clock.elapsedTime;
    flame.current.visible = size > 0;
    flame.current.scale.set(size, size * (1 + 0.09 * Math.sin(9 * t) + 0.06 * Math.sin(13 * t)), size);
    flame.current.rotation.z = 0.09 * Math.sin(6 * t);
    const spread = tip ? 1 : 1 + 0.48 * (1 - power.current);
    glow.current.scale.set(0.98 * spread, 1.1 * spread, 1);
    if (!smoke.current) return;
    const puff = smoke.current;
    puff.visible = !burning && age < 2.35;
    if (!puff.visible) return;
    const rise = THREE.MathUtils.smoothstep(age, 0.04, 1.35);
    puff.position.set(0.055 * Math.sin(age * 4), 0.08 * age * age, 0);
    puff.scale.set(0.31 + 0.34 * rise, 0.22 + 0.96 * rise, 1);
    puff.material.rotation = 0.12 * Math.sin(age * 4);
    puff.material.opacity = THREE.MathUtils.smoothstep(age, 0, 0.18) * (1 - THREE.MathUtils.smoothstep(age, 0.88, 2.35));
  });

  return (
    <>
      <group ref={flame} name={tip ? "lighter-flame" : "candle-flame"}>
        <mesh position={[0, 0.104, 0]} scale={[0.057, 0.114, 0.057]}>
          <sphereGeometry args={[1, 10, 8]} />
          <meshBasicMaterial color="#fff6ae" />
        </mesh>
        <mesh position={[0.009, 0.197, 0]} rotation={[0, 0, -0.16]}>
          <coneGeometry args={[0.05, 0.16, 10]} />
          <meshBasicMaterial color="#ffcb59" />
        </mesh>
        <sprite ref={glow} position={[0, 0.12, 0.05]} raycast={() => null}>
          <spriteMaterial map={fade} color="#ff922e" transparent opacity={0.62} blending={THREE.AdditiveBlending} depthWrite={false} />
        </sprite>
      </group>
      {!tip && (
        <sprite ref={smoke} name="wick-smoke" center={[0.5, 0]} visible={false} raycast={() => null}>
          <spriteMaterial map={wisp} transparent depthWrite={false} />
        </sprite>
      )}
    </>
  );
}

export const Candle = memo(function Candle({ height, burning, changedAt }: {
  height: number;
  burning: boolean;
  changedAt?: number;
}) {
  return (
    <>
      <mesh position={[0, 0.023, 0]}>
        <cylinderGeometry args={[0.156, 0.121, 0.046, 16]} />
        <meshLambertMaterial color={brass} />
      </mesh>
      <mesh position={[0, height / 2 + 0.02, 0]} castShadow>
        <cylinderGeometry args={[0.094, 0.108, height - 0.04, 16]} />
        <meshLambertMaterial color="#fff1cd" emissive={burning ? "#713505" : "#000000"} />
      </mesh>
      <mesh position={[0, height + 0.023, 0]}>
        <cylinderGeometry args={[0.012, 0.014, 0.065, 6]} />
        <meshLambertMaterial color="#352019" />
      </mesh>
      <group position={[0, height + 0.035, 0]}>
        <Flame burning={burning} changedAt={changedAt} />
      </group>
      <mesh position={[0, height / 2 + 0.13, 0]}>
        <cylinderGeometry args={[0.18, 0.18, height + 0.26, 10]} />
        <meshBasicMaterial visible={false} />
      </mesh>
    </>
  );
});

function lighter(m: Model) {
  // Turned walnut grip, brass finger loop, flint wheel and raised nozzle.
  m.add("drum", walnut, [0, 0, 0], [0.08, 0.39, 0.08]);
  for (const y of [-0.2, 0.16, 0.22]) m.add("drum", "#ffca60", [0, y, 0], [0.096, 0.05, 0.096]);
  m.add("ring", brass, [0.105, 0.066, 0], [0.114, 0.122, 0.16]);
  m.add("drum", brass, [0, 0.439, 0], [0.046, 0.41, 0.046]);
  m.add("drum", "#ffcf64", [0, 0.61, 0], [0.072, 0.082, 0.072]);
  m.add("pot", brass, [0, 0.691, 0], [0.086, 0.097, 0.086]);
  m.add("drum", "#674035", [0, 0.733, 0], [0.052, 0.026, 0.052]);
  m.add("drum", "#a46839", [0.076, 0.686, 0], [0.058, 0.078, 0.058], [Math.PI / 2, 0, 0]);
}

export function BrassLighter({ spark }: { spark?: number }) {
  return (
    <group name="brass-lighter">
      <Scenery build={lighter} />
      {spark !== undefined && (
        <group position={[0, 0.751, 0]}>
          <Flame burning tip changedAt={spark} />
        </group>
      )}
    </group>
  );
}

export function LighterStand({ available }: { available: boolean }) {
  return (
    <>
      <mesh position={[0, 0.04, 0]} castShadow>
        <cylinderGeometry args={[0.158, 0.21, 0.08, 16]} />
        <meshLambertMaterial color={walnut} />
      </mesh>
      <mesh position={[0, 0.105, 0]}>
        <cylinderGeometry args={[0.109, 0.163, 0.075, 16]} />
        <meshLambertMaterial color={brass} />
      </mesh>
      {available && (
        <group position={[0, 0.319, 0]} rotation={[0, 0, -0.21]}>
          <BrassLighter />
          <mesh position={[0, 0.29, 0]}>
            <cylinderGeometry args={[0.18, 0.18, 0.94, 10]} />
            <meshBasicMaterial visible={false} />
          </mesh>
        </group>
      )}
    </>
  );
}

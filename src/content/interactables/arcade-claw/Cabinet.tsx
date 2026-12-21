import { useRef, useState } from "react";
import { useFrame } from "@react-three/fiber";
import type { Group, Mesh, MeshBasicMaterial } from "three";
import { Scenery, useCozySfx, usePainting, useRoomEvent, type InteractableComponentProps, type Model } from "@sdk";
import { bed, chute, crane, isPrize, stepX, stepZ, toys } from "./game";
import { cabinet, display, marquee, plush } from "./model";

export const angle = -Math.PI / 5;
const plushies = toys.map(toy => plush(toy.prize));

function jaw(m: Model) {
  m.rod("#ffda89", [0, 0, 0], [.109, -.073, 0], .016);
  m.rod("#ffda89", [.109, -.073, 0], [.104, -.173, 0], .016);
  m.rod("#f68576", [.104, -.173, 0], [.044, -.214, 0], .017);
  m.add("ball", "#ffb65c", [.109, -.073, 0], [.023, .023, .023]);
}

function trolley(m: Model) {
  m.add("cushion", "#225f62", [0, 0, 0], [.224, .079, .146]);
  m.add("glow", "#ffe9b3", [0, 0, .073], [.131, .022, .008]);
  m.add("drum", "#edaa55", [0, -.041, 0], [.052, .055, .052]);
}

function head(m: Model) {
  m.add("drum", "#d75558", [0, .023, 0], [.077, .08, .077]);
  m.add("drum", "#ffc868", [0, .068, 0], [.061, .02, .061]);
  m.add("drum", "#ffecbd", [0, -.012, 0], [.083, .032, .083]);
}

export function PrizeBay({ playing }: { playing: boolean }) {
  const bridge = useRef<Group>(null!);
  const carriage = useRef<Group>(null!);
  const wire = useRef<Mesh>(null!);
  const claw = useRef<Group>(null!);
  const prongs = useRef<Group[]>([]);
  const prizes = useRef<Group[]>([]);
  const aim = useRef<Mesh>(null!);
  const ring = useRef<MeshBasicMaterial>(null!);

  useFrame(({ clock }, delta) => {
    const { travel, height, grip, target } = crane;
    const t = clock.elapsedTime;
    const x = playing ? stepX * (crane.x + travel * (chute.x - crane.x)) : .39 * Math.sin(t * .62);
    const z = playing ? stepZ * (crane.z + travel * (chute.z - crane.z)) : .23 * Math.cos(t * .47);
    const blend = crane.phase === "aim" ? 1 - Math.exp(-22 * delta) : 1;
    carriage.current.position.x += (x - carriage.current.position.x) * blend;
    bridge.current.position.z += (z - bridge.current.position.z) * blend;
    wire.current.scale.y = 2 - height;
    wire.current.position.y = (2 + height) / 2;
    claw.current.position.y = height;
    for (const prong of prongs.current) prong.rotation.z = .36 - grip * .45;
    aim.current.visible = playing && crane.phase === "aim";
    aim.current.position.set(x, bed + .022, z);
    ring.current.color.set(target ? "#fff787" : "#ff6345");
    prizes.current.forEach((group, i) => {
      const toy = toys[i];
      if (toy === target && crane.phase !== "aim") {
        group.position.set(x, crane.toyHeight, z);
      } else {
        group.position.set(toy.x * stepX, bed, toy.z * stepZ);
      }
    });
  });

  return (
    <>
      <Scenery build={display} shadows={false} />
      {toys.map((toy, i) => (
        <group key={i} ref={el => { if (el) prizes.current[i] = el; }}
          rotation={[0, -toy.x * .1, 0]}>
          <Scenery build={plushies[i]} shadows={false} />
        </group>
      ))}
      <mesh ref={aim} rotation-x={-Math.PI / 2}>
        <ringGeometry args={[.155, .177, 40]} />
        <meshBasicMaterial ref={ring} />
      </mesh>
      <group ref={bridge}>
        <mesh position-y={2.015}>
          <boxGeometry args={[1.36, .033, .042]} />
          <meshLambertMaterial color="#a86e47" />
        </mesh>
        <group ref={carriage}>
          <group position-y={2}><Scenery build={trolley} shadows={false} /></group>
          <mesh ref={wire}>
            <cylinderGeometry args={[.011, .011, 1, 8]} />
            <meshLambertMaterial color="#312436" />
          </mesh>
          <group ref={claw}>
            <Scenery build={head} shadows={false} />
            {[0, 1, 2].map(i => (
              <group key={i} rotation-y={(i * 2 / 3 + .5) * Math.PI}>
                <group position-x={.056} ref={el => { if (el) prongs.current[i] = el; }}>
                  <Scenery build={jaw} shadows={false} />
                </group>
              </group>
            ))}
          </group>
        </group>
      </group>
    </>
  );
}

function sparkles(m: Model) {
  for (let i = 0; i < 9; i++) {
    const x = (i - 4) * .23;
    const y = .16 * Math.sin(i * 4);
    m.add("glow", "#fff3a8", [x, y, 0], [.024, .146, .018]);
    m.add("glow", "#ffdd86", [x, y, 0], [.11, .024, .018]);
  }
}

export function Cabinet({ isOpen }: InteractableComponentProps) {
  const sign = usePainting(marquee);
  const burst = useRef<Group>(null!);
  const remaining = useRef(0);
  const { playSoftChime } = useCozySfx();
  const [celebrating, setCelebrating] = useState(false);
  useRoomEvent("arcade-claw", "win", prize => {
    if (!isPrize(prize) || remaining.current > 0) return;
    playSoftChime();
    remaining.current = 2.2;
    setCelebrating(true);
  });
  useFrame((_, dt) => {
    if (remaining.current <= 0 || !burst.current) return;
    remaining.current = Math.max(0, remaining.current - dt);
    burst.current.position.y = 3.28 - remaining.current * .35;
    burst.current.scale.setScalar(Math.sin(Math.PI * remaining.current / 2.2));
    if (!remaining.current) setCelebrating(false);
  });
  return (
    <group rotation-y={angle}>
      <Scenery build={cabinet} shadows={false} />
      <mesh position={[0, 2.29, .54]}>
        <planeGeometry args={[1.48, .222]} />
        <meshBasicMaterial map={sign} />
      </mesh>
      <PrizeBay playing={isOpen} />
      <mesh position={[0, 1.54, -.045]}>
        <boxGeometry args={[1.5, 1.1, 1.12]} />
        <meshBasicMaterial transparent opacity={.075} depthWrite={false} color="#d1ffff" />
      </mesh>
      {celebrating && <group ref={burst} scale={0}><Scenery build={sparkles} shadows={false} /></group>}
    </group>
  );
}

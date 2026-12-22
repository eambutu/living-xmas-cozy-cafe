import { useCallback, useRef, type RefObject } from "react";
import { useFrame } from "@react-three/fiber";
import type { Group } from "three";
import { Scenery, useDeploymentRevision, type Model } from "@sdk";
import type { Stop } from "./mail";
import { blueprint, inspectionSlots, robotHead } from "./workshop";
import { hologram } from "./hologram";

const brass = "#e9ab52";
const dark = "#25384e";
const mint = "#85fff4";
const cream = "#ffefcb";
const berry = "#ca3942";

function orb(m: Model) {
  m.add("bulb", "#ffb630", [0, 0, 0], [0.29, 0.29, 0.29]);
  m.add("bulb", "#ffffe9", [-0.11, 0.12, 0.22], [0.074, 0.074, 0.074]);
  m.add("haze", "#ffb630", [0, 0, 0.14], [1.42, 1.42, 1]);
  for (let i = 0; i < 9; i++) {
    const a = i * 0.44;
    const r = 0.065 - i * 0.005;
    m.add("bulb", i < 3 ? cream : "#26ffff", [0.398 * Math.cos(a), 0.21 * Math.sin(a), 0.398 * Math.sin(a)], [r, r, r]);
  }
}

function geometry(id: Stop) {
  return (m: Model) => hologram(m, id);
}
const projections = {
  intake: orb, triage: orb, ready: blueprint,
  building: geometry("building"), review: geometry("review"), merged: geometry("merged"), declined: geometry("declined"),
};

export function Projection({ id }: { id: Stop }) {
  const globe = id === "intake" || id === "triage";
  return (
    <group position-y={globe ? 0.56 : 0}>
      <Scenery build={projections[id]} shadows={false} />
      {!globe && id !== "merged" && id !== "ready" && (
        <mesh position-y={0.48}>
          <boxGeometry args={[1.05, 0.62, 0.72]} />
          <meshBasicMaterial color={id === "declined" ? "#ce96ff" : "#46efff"}
            transparent depthWrite={false} opacity={0.15} />
        </mesh>
      )}
    </group>
  );
}

function welder(m: Model) {
  m.add("drum", dark, [0, 0, 0], [0.21, 0.19, 0.21]);
  m.rod("#ffb138", [0, 0, 0], [0, 0.92, -0.24], 0.127);
  m.rod(dark, [-0.16, 0.92, -0.24], [0.16, 0.92, -0.24], 0.2);
  m.rod(brass, [0, 0.92, -0.24], [0, 1.39, 0.53], 0.108);
  m.add("drum", dark, [0, 1.26, 0.53], [0.13, 0.36, 0.13]);
  m.add("glow", mint, [0, 1.03, 0.53], [0.09, 0.16, 0.09]);
}

function scanner(m: Model) {
  m.add("ring", mint, [0, 0, 0.33], [0.72, 0.72, 0.26], [Math.PI / 2, 0, 0]);
  m.add("haze", "#36faff", [0, 0, 0.33], [1.92, 1.92, 1], [-Math.PI / 2, 0, 0]);
}
function lens(m: Model) {
  m.add("cushion", dark, [0, 0, -0.71], [1.61, 0.67, 0.54]);
  m.add("ring", brass, [0, 0, -0.4], [0.3, 0.3, 0.45]);
  m.add("bulb", mint, [0, 0, -0.4], [0.23, 0.23, 0.1]);
  for (const s of [-1, 1]) m.rod(brass, [s * 0.67, 0, -0.67], [s * 0.67, 0, 0.33], 0.072);
}
function wand(m: Model) {
  m.add("cushion", dark, [0.94, 0, 0.35], [0.23, 0.34, 0.54]);
  m.add("box", brass, [0.94, 0, 0.74], [0.12, 0.13, 0.92]);
  m.add("glow", mint, [0.08, 0, 1.17], [1.76, 0.033, 0.046]);
  m.add("haze", mint, [0, 0, 1.17], [2.1, 0.25, 1]);
}

function rocket(m: Model) {
  m.add("pot", dark, [0, 0.36, 0], [0.52, 0.53, 0.52], [Math.PI, 0, 0]);
  m.add("drum", cream, [0, 1.45, 0], [0.67, 1.91, 0.67]);
  m.add("cone", berry, [0, 2.97, 0], [0.69, 1.18, 0.69]);
  for (const y of [0.57, 2.33]) m.add("drum", brass, [0, y, 0], [0.7, 0.13, 0.7]);
  m.add("ring", brass, [0, 1.86, 0.64], [0.33, 0.33, 0.5]);
  m.add("ball", dark, [0, 1.86, 0.64], [0.32, 0.32, 0.085]);
  m.add("bulb", mint, [-0.09, 1.94, 0.72], [0.09, 0.09, 0.02]);
  m.add("cushion", dark, [0, 1, 0.63], [0.89, 0.73, 0.16]);
  for (const s of [-1, 1]) {
    m.add("cushion", berry, [s * 0.76, 0.69, 0], [0.4, 1.42, 0.41], [0, 0, s * 0.31]);
    m.add("drum", dark, [s * 0.94, 0.13, 0], [0.21, 0.22, 0.21]);
  }
}

function exhaust(m: Model) {
  m.add("cone", "#ffab43", [0, -0.85, 0], [0.49, 1.81, 0.49], [Math.PI, 0, 0]);
  m.add("haze", "#ffb630", [0, -0.45, 0.32], [2.6, 3.2, 1]);
  for (const s of [-1, 1]) m.add("bulb", cream, [s * 0.94, -0.23, 0], [0.16, 0.52, 0.16]);
}

type MachineCycle = { work: RefObject<number>; loader: RefObject<Group | null>; reduced: boolean };

function Launch({ reduced, loader, work }: MachineCycle) {
  const revision = useDeploymentRevision();
  const seen = useRef(revision);
  const start = useRef(-Infinity);
  const ship = useRef<Group>(null!);
  const cargo = useRef<Group>(null!);
  const jet = useRef<Group>(null!);
  useFrame(({ clock }) => {
    const now = clock.elapsedTime;
    // Dock mounts the parcel at dispatch, before it reaches the hatch.
    const load = Math.min(1, Math.max(0, (work.current % 4.5 - 0.4) / 1.4));
    const loaded = !!loader.current && (reduced || load === 1);
    const launch = seen.current !== revision && (!loader.current || loaded);
    if (launch) {
      seen.current = revision;
      start.current = now;
    }
    if (reduced) start.current = -Infinity;
    const elapsed = now - start.current;
    const ascent = Math.min(1, Math.max(0, (elapsed - 0.55) / 2.6));
    const flying = elapsed < 3.15;
    ship.current.position.y = 1.4 + (flying ? 8 * ascent ** 2 : 0);
    ship.current.scale.setScalar(flying ? 1 - ascent ** 5 : Math.min(1, Math.max(0, (elapsed - 4) / 1.4)));
    ship.current.visible = ship.current.scale.x > 0;
    jet.current.visible = flying;
    jet.current.scale.y = 0.33 + ascent + Math.sin(now * 12) * 0.07;
    // A new ticket on the pad cannot change the cargo already in flight.
    if (launch || !flying) cargo.current.visible = loaded;
    if (loader.current) {
      const parcel = loader.current;
      parcel.position.set(-0.94 + load * 1.98, 0.12 + load * 0.76, load * 0.62);
      parcel.scale.setScalar(parcel.scale.y * (0.91 - 0.45 * load));
      parcel.visible = parcel.visible && load < 1 && elapsed >= 5.4;
    }
  });
  return (
    <group name="deploy-rocket" ref={ship} position={[1.04, 1.4, 0.1]}>
      <Scenery build={rocket} shadows={false} />
      <group ref={jet} name="exhaust" visible={false}><Scenery build={exhaust} shadows={false} /></group>
      <group ref={cargo} name="cargo" position={[0, 0.7, 0.85]} scale={0.46}><Projection id="merged" /></group>
    </group>
  );
}

const arms = [-1, 1].flatMap(side => [-1, 1].flatMap(row => [1.14, 2.18].map(distance => ({
  x: side * distance, z: row * 0.82, yaw: (row < 0 ? 0 : Math.PI) - side * 0.56,
}))));

export function Machinery({ id, waiting, reduced, loader, work }: MachineCycle & { id: Stop; waiting: number }) {
  const head = useCallback((m: Model) => robotHead(m, id), [id]);
  const stock = useCallback((m: Model) => {
    if (id === "review") {
      for (const [x, y, z] of inspectionSlots.slice(0, waiting)) {
        m.group([x, y + 0.015, z], 0, () => hologram(m, "review"), 0.59);
      }
    }
    if (id === "triage") {
      for (const x of [-1.08, 1.08].slice(0, waiting)) m.group([x, 1.59, -0.24], 0, () => orb(m), 0.72);
    }
  }, [id, waiting]);
  const rig = useRef<Group>(null!);
  const scan = useRef<Group>(null);
  const robot = useRef<Group>(null);
  useFrame(() => {
    const phase = work.current * 2.2;
    const stroke = (1 - Math.cos(phase)) / 2;
    if (robot.current) robot.current.rotation.x = 0.16 + stroke * 0.34;
    if (scan.current) scan.current.position.y = id === "triage" ? 1.38 + stroke * 0.93 : 1.26 + stroke * 1.09;
    if (id === "building") {
      const tools = rig.current.children;
      for (let i = 0; i < tools.length; i++) {
        tools[i].rotation.x = phase ? Math.sin(phase + i * 1.68) * 0.32 : 0;
      }
    }
  });
  return (
    <>
      {id === "intake" && <mesh position={[0, 1.87, 0.33]}>
        <torusGeometry args={[0.59, 0.057, 6, 24]} />
        <meshLambertMaterial color={brass} />
      </mesh>}
      {id === "triage" && [-1, 0, 1].map(s => (
        <mesh key={s} name="canister" position={[s * 1.08, s ? 1.59 : 1.78, s ? -0.24 : 0.33]} scale={s ? 0.72 : 1}>
          <cylinderGeometry args={[0.49, 0.49, 1.05, 16]} />
          <meshBasicMaterial color={mint} transparent depthWrite={false} opacity={0.2} />
        </mesh>
      ))}
      {id === "building" && <group ref={rig} name="welders">
        {arms.map(({ x, z, yaw }, i) => (
          <group key={i} name="welding-arm" position={[x, 1.22, z]} rotation={[0, yaw, 0, "YXZ"]}>
            <Scenery build={welder} shadows={false} />
          </group>
        ))}
      </group>}
      {(id === "triage" || id === "building" || id === "review") && (
        <group ref={scan} name={"scanner:" + id}>
          <Scenery build={scanner} shadows={false} />
          {id === "triage" && <Scenery build={lens} shadows={false} />}
          {id === "review" && <Scenery build={wand} shadows={false} />}
        </group>
      )}
      {(id === "review" || id === "declined") && (
        <group ref={robot} name={"robot:" + id} position={id === "review" ? [0, 2.54, -0.72] : [-0.54, 2.38, -0.55]}>
          <Scenery build={head} shadows={false} />
        </group>
      )}
      {waiting > 0 && (id === "review" || id === "triage") && <Scenery build={stock} shadows={false} />}
      {id === "merged" && <Launch reduced={reduced} loader={loader} work={work} />}
    </>
  );
}

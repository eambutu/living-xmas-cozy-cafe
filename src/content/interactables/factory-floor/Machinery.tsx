import { useCallback, useRef, type RefObject } from "react";
import { useFrame } from "@react-three/fiber";
import { MathUtils, type Group, type Mesh, type Object3D } from "three";
import { paint, Scenery, usePainting, type Model, type Vec3 } from "@sdk";
import { bays, type Stop, type Ticket } from "./mail";
import { blueprint, robotHead, slots } from "./workshop";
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

// Three traverses invisible branches unless their group raycast returns false.
function visibleInScene(group: Object3D | null) {
  for (let node = group; node; node = node.parent) {
    if (!node.visible) return false;
  }
  return Boolean(group);
}

function ChangeLabel({ ticket: { kind, item } }: { ticket: Ticket }) {
  const face = usePainting(useCallback(() => paint(320, 72, c => {
    c.fillStyle = "#caffff";
    c.textAlign = "center";
    c.font = "bold 62px monospace";
    c.fillText(kind + " #" + item.number, 160, 57, 315);
  }), [kind, item.number]));
  return (
    <mesh position={[0, 0.83, 0.09]}>
      <planeGeometry args={[1.1, 0.25]} />
      <meshBasicMaterial map={face} alphaTest={0.5} />
    </mesh>
  );
}

export function Projection({ id, ticket }: { id: Stop; ticket?: Ticket }) {
  const globe = id === "intake" || id === "triage";
  const change = id === "review" || id === "merged";
  const projection = useRef<Group>(null);
  const raycast = useCallback(() => visibleInScene(projection.current), []);
  return (
    <group ref={projection} position-y={globe ? 0.56 : 0} raycast={raycast}>
      <Scenery build={projections[id]} shadows={false} />
      {change && ticket && <ChangeLabel ticket={ticket} />}
      {!globe && !change && id !== "ready" && (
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
  m.rod("#ffb138", [0, 0, 0], [0, 1.07, 0], 0.127);
  m.rod(dark, [0, 1.07, -0.16], [0, 1.07, 0.16], 0.18);
  m.rod(brass, [0, 1.07, 0], [0.58, 1.43, 0.36], 0.108);
  m.add("drum", dark, [0.58, 1.34, 0.36], [0.13, 0.26, 0.13]);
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
  m.add("bulb", "#fff2ab", [0, -0.45, 0.19], [0.31, 0.74, 0.31]);
  m.add("haze", "#ffb630", [0, -0.45, 0.56], [2.6, 3.2, 1]);
  for (const s of [-1, 1]) m.add("bulb", cream, [s * 0.94, -0.23, 0], [0.16, 0.52, 0.16]);
}

function ignition(m: Model) {
  m.add("haze", "#ffbd67", [0, 0.08, 0.58], [3.5, 1.42, 1]);
  m.add("haze", "#ffda85", [0, 0.06, 0], [3.7, 3.7, 1], [-Math.PI / 2, 0, 0]);
}

const pad = [1.04, 1.4, 0.1] as const;
const hatch = [0.7, 0.86] as const;
const flightHeight = 2.95;
const flightScale = 0.52;
const cargoScale = 0.56;
const smooth = MathUtils.smoothstep;
const lerp = MathUtils.lerp;

export function Launch({ ticket, destination, onDelivered }: {
  ticket?: Ticket; destination: Vec3; onDelivered: () => void;
}) {
  const start = useRef<number | null>(null);
  const ship = useRef<Group>(null!);
  const cargo = useRef<Group>(null);
  const jet = useRef<Group>(null!);
  const glow = useRef<Group>(null!);
  useFrame(({ clock }) => {
    const parcel = cargo.current;
    if (!parcel) return;
    start.current ??= clock.elapsedTime;
    const t = clock.elapsedTime - start.current;
    if (t >= 6.4) return onDelivered();

    // Lift off only after the change has docked. Swing over the archive,
    // release above its drawer, then set the empty ship back on the pad.
    const lift = smooth(t, 2.8, 4.5) - smooth(t, 5.15, 6.4);
    const swing = smooth(t, 3.55, 4.7) - smooth(t, 4.9, 5.85);
    const size = lerp(1, flightScale, lift);
    const x = lerp(pad[0], destination[0], swing);
    const y = pad[1] + flightHeight * lift;
    ship.current.position.set(x, y, pad[2]);
    ship.current.scale.setScalar(size);
    const burn = smooth(t, 2.4, 2.85) - smooth(t, 3.65, 4.5);
    glow.current.visible = t >= 2.4 && t < 3.6;
    glow.current.scale.setScalar(burn * (1 - smooth(t, 2.85, 3.6)));
    jet.current.visible = burn > 0;
    jet.current.scale.y = burn * (0.15 + smooth(t, 2.95, 3.9));

    // One numbered parcel, from the inspection bench to the hatch and
    // finally down the front of the cabinet into its reserved opening.
    const dock = smooth(t, 0.35, 2.15);
    const cross = smooth(t, 0.35, 1.55);
    const drop = smooth(t, 4.7, 6.4);
    const review = bays.review;
    const bay = bays.merged;
    const [rx, ry, rz] = slots.review[0].position;
    const scale = lerp(1 / bay.scale, cargoScale, dock);
    if (t < 4.7) {
      parcel.position.set(
        lerp((review.x - bay.x + rx) / bay.scale, x, dock),
        lerp(ry / bay.scale, y + hatch[0] * size, dock) + 3.6 * Math.sin(Math.PI * dock),
        lerp((review.z - bay.z + rz + 1.05) / bay.scale, pad[2] + hatch[1] * size, cross) + Math.sin(Math.PI * dock),
      );
      parcel.scale.setScalar(scale * size);
    } else {
      parcel.position.set(
        destination[0],
        lerp(pad[1] + flightHeight + hatch[0] * flightScale, destination[1], drop),
        lerp(pad[2] + hatch[1] * flightScale, destination[2], drop) + 0.78 * Math.sin(Math.PI * drop),
      );
      parcel.scale.setScalar((cargoScale * flightScale + 0.51 * Math.sin(Math.PI * drop)) * (1 - smooth(drop, 0.72, 1)));
    }
  });
  return (
    <group name="dock:merged">
      <group ref={glow} name="ignition" position={pad} visible={false}><Scenery build={ignition} shadows={false} /></group>
      <group name="deploy-rocket" ref={ship} position={pad}>
        <Scenery build={rocket} shadows={false} />
        <group ref={jet} name="exhaust" visible={false}><Scenery build={exhaust} shadows={false} /></group>
      </group>
      {ticket && (
        <group name="cargo" ref={cargo}>
          <group name={"parcel:" + ticket.key}>
            <Projection id="merged" ticket={ticket} />
          </group>
        </group>
      )}
    </group>
  );
}

function Workstation({ id, index, active, work, receiving }: {
  id: "building" | "review"; index: number; active: boolean; work: RefObject<number>; receiving: boolean;
}) {
  const { position, scale } = slots[id][index];
  const arm = useRef<Group>(null);
  const tip = useRef<Mesh>(null);
  const scan = useRef<Group>(null);
  useFrame(() => {
    const landed = !receiving || work.current > 0;
    if (tip.current) tip.current.visible = landed;
    if (scan.current) scan.current.visible = landed;
    const phase = active && work.current ? work.current * 2.2 + index * 1.68 : 0;
    if (arm.current) arm.current.rotation.x = Math.sin(phase) * 0.19;
    if (scan.current) scan.current.position.y = 0.08 + (1 - Math.cos(phase)) * 0.52;
  });
  return (
    <group name={id + "-slot:" + index} position={position} scale={scale}>
      {id === "building" && (
        <group ref={arm} name="welding-arm" position={[-0.86, 0, -0.36]}>
          <Scenery build={welder} shadows={false} />
          {active && (
            <mesh ref={tip} name="welding-tip" position={[0.58, 1.14, 0.36]}>
              <boxGeometry args={[0.08, 0.15, 0.08]} />
              <meshBasicMaterial color={mint} />
            </mesh>
          )}
        </group>
      )}
      {active && (
        <group ref={scan} name={"scanner:" + id} raycast={() => visibleInScene(scan.current)}>
          <mesh rotation-x={Math.PI / 2}>
            <torusGeometry args={[0.74, 0.018, 5, 24]} />
            <meshBasicMaterial color={mint} />
          </mesh>
          {id === "review" && index === 0 && <group position-z={-0.33}><Scenery build={wand} shadows={false} /></group>}
        </group>
      )}
    </group>
  );
}

export function Machinery({ id, occupied, receiving, work }: {
  id: Stop; occupied: number; receiving: boolean; work: RefObject<number>;
}) {
  const head = useCallback((m: Model) => robotHead(m, id), [id]);
  const scan = useRef<Group>(null);
  const robot = useRef<Group>(null);
  useFrame(() => {
    const phase = work.current * 2.2;
    const stroke = (1 - Math.cos(phase)) / 2;
    if (robot.current) robot.current.rotation.x = 0.16 + stroke * 0.34;
    if (scan.current) scan.current.position.y = 1.38 + stroke * 0.93;
  });
  return (
    <>
      {id === "intake" && <mesh position={[0, 1.87, 0.33]}>
        <torusGeometry args={[0.59, 0.057, 6, 24]} />
        <meshLambertMaterial color={brass} />
      </mesh>}
      {id === "triage" && slots.triage.map(({ position: [x, y, z], scale }, index) => (
        <mesh key={x} name="canister" position={[x, y + 0.56 * scale, z]} scale={scale} userData={{ factorySlot: index }}>
          <cylinderGeometry args={[0.49, 0.49, 1.05, 16]} />
          <meshBasicMaterial color={mint} transparent depthWrite={false} opacity={0.2} />
        </mesh>
      ))}
      {(id === "building" || id === "review") && slots[id].map((_, i) => (
        <Workstation key={i} id={id} index={i} active={i < occupied} work={work} receiving={i === 0 && receiving} />
      ))}
      {id === "triage" && (
        <group ref={scan} name={"scanner:" + id}>
          <Scenery build={scanner} shadows={false} />
          <Scenery build={lens} shadows={false} />
        </group>
      )}
      {(id === "review" || id === "declined") && (
        <group ref={robot} name={"robot:" + id} position={id === "review" ? [0, 2.54, -0.72] : [-0.54, 2.38, -0.55]}>
          <Scenery build={head} shadows={false} />
        </group>
      )}
    </>
  );
}

"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useFrame } from "@react-three/fiber";
import type { Group } from "three";
import {
  defineInteractable, MenuRule, MenuSheet, paint, Scenery, usePainting, useWorldFeed,
  type InteractableOverlayProps, type Model, type Station,
} from "@sdk";
import { feedSource } from "../world-feed/factory";
import { dockStock, origin, lineZ, sortMail, span, stationX, stops, transfers, type Ticket } from "./mail";
import { bench, boxColor, rack, robotArm, robotHead, signpost } from "./workshop";

function Plaque({ label, count }: { label: string; count?: number }) {
  const face = usePainting(useCallback(() => paint(512, 144, c => {
    c.fillStyle = "#153938";
    c.fillRect(0, 0, 512, 144);
    c.strokeStyle = "#d39249";
    c.lineWidth = 3;
    c.strokeRect(9, 9, 494, 126);
    c.fillStyle = "#fff0be";
    c.textAlign = "center";
    c.font = "bold 72px Georgia, serif";
    c.fillText(label, count === undefined ? 256 : 211, 96, count === undefined ? 458 : 360);
    if (count !== undefined) {
      c.fillStyle = count ? "#ffdb89" : "#66887d";
      c.beginPath();
      c.arc(448, 72, 41, 0, 2 * Math.PI);
      c.fill();
      c.fillStyle = "#132d32";
      c.font = "bold 56px sans-serif";
      c.fillText(String(count), 448, 92, 70);
    }
  }), [label, count]));
  return (
    <mesh>
      <planeGeometry args={count === undefined ? [2.31, 0.7] : [1.92, 0.54]} />
      <meshBasicMaterial map={face} />
    </mesh>
  );
}

function Parcel({ ticket }: { ticket: Ticket }) {
  const { item, kind } = ticket;
  const face = usePainting(useCallback(() => paint(384, 156, c => {
    c.fillStyle = "#fff0c9";
    c.fillRect(0, 0, 384, 156);
    c.fillStyle = kind === "PR" ? "#20635d" : "#95312d";
    c.font = "bold 58px monospace";
    c.textAlign = "center";
    c.fillText(kind + " #" + item.number, 192, 71, 354);
    c.font = "bold 38px sans-serif";
    c.fillStyle = "#392524";
    const title = Array.from(item.title);
    c.fillText(title.length > 18 ? title.slice(0, 17).join("") + "…" : item.title, 192, 128, 358);
  }), [item.title, item.number, kind]));
  return (
    <group name={"parcel:" + ticket.key}>
      <mesh>
        <boxGeometry args={[1.62, 0.68, 0.62]} />
        <meshLambertMaterial color={boxColor(ticket)} />
      </mesh>
      <mesh position-y={0.318}>
        <boxGeometry args={[1.67, 0.07, 0.65]} />
        <meshLambertMaterial color="#f4ae52" />
      </mesh>
      <mesh position-y={0.357}>
        <boxGeometry args={[0.16, 0.018, 0.65]} />
        <meshLambertMaterial color="#fff0bc" />
      </mesh>
      <mesh position={[0, -0.025, 0.315]}>
        <planeGeometry args={[1.46, 0.54]} />
        <meshBasicMaterial map={face} />
      </mesh>
    </group>
  );
}

function Dock({ index, ticket, offset, reduced }: {
  index: number; ticket?: Ticket; offset: number; reduced: boolean;
}) {
  const { id } = stops[index];
  const head = useRef<Group>(null!);
  const arm = useRef<Group>(null!);
  const carrier = useRef<Group>(null!);
  const start = useRef<number | null>(null);
  const buildHead = useCallback((m: Model) => robotHead(m, id), [id]);
  const buildArm = useCallback((m: Model) => robotArm(m, id), [id]);
  useLayoutEffect(() => { start.current = null; }, [ticket?.key, offset]);

  useFrame(({ clock }) => {
    const now = clock.elapsedTime;
    start.current ??= now;
    const elapsed = now - start.current;
    // Depart on the front rollers: the origin may already have a replacement.
    const travel = offset && !reduced ? 2.8 : 0;
    const t = travel ? Math.min(1, elapsed / travel) : 1;
    const slide = Math.min(1, t / 0.82);
    const out = Math.min(1, (1 - t) / 0.18);
    carrier.current.position.set(offset * (1 - slide), 1.49, 0.78 + out * 0.69);

    // Keep the gripper clear until the numbered box is in its bay.
    const working = ticket && !reduced && t === 1;
    const phase = working ? (elapsed - travel) * 2.2 + (travel ? 0 : index * 1.3) : 0;
    const stroke = (1 - Math.cos(phase)) * 0.5;
    const sweep = Math.sin(phase);
    const idle = reduced ? 0 : Math.sin(now * 1.3 + index);
    head.current.rotation.set(0.12 + stroke * 0.15, 0.1 + idle * 0.09, idle * 0.055);
    arm.current.rotation.set(stroke * 0.3, 0, 0);
    switch (id) {
      case "triage": arm.current.rotation.z = sweep * 0.18; break;
      case "ready": arm.current.rotation.y = -stroke * 0.32; break;
      case "building": arm.current.rotation.x = 0.3 * sweep ** 4; break;
      case "review": arm.current.rotation.y = -stroke * 0.88; break;
      case "merged": arm.current.rotation.y = -stroke * 0.5; break;
      case "declined": arm.current.rotation.y = -stroke * 0.68; break;
    }
  });

  return (
    <group name={"dock:" + id}>
      <group ref={head} name={"robot:" + id} position={[-0.18, 2.48, -0.08]}>
        <Scenery build={buildHead} shadows={false} />
      </group>
      <group ref={arm} name={"arm:" + id} position={[0.27, 1.91, -0.08]}>
        <Scenery build={buildArm} shadows={false} />
      </group>
      <group ref={carrier}>
        {ticket && <Parcel ticket={ticket} />}
      </group>
    </group>
  );
}

// One conveyor clock for the seven Fiber stations and the DOM manifest.
let queue: ReturnType<typeof transfers> = [];
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
function setQueue(next: typeof queue) {
  queue = next;
  listeners.forEach(update => update());
}
function useQueue() {
  return useSyncExternalStore(subscribe, () => queue);
}

function useReducedMotion() {
  const [media] = useState(() => window.matchMedia("(prefers-reduced-motion: reduce)"));
  const [reduced, setReduced] = useState(media.matches);
  useEffect(() => {
    const change = () => setReduced(media.matches);
    media.addEventListener("change", change);
    return () => media.removeEventListener("change", change);
  }, [media]);

  return reduced;
}

function Counter({ index }: { index: number }) {
  const { id, name } = stops[index];
  const feed = useWorldFeed();
  const line = useMemo(() => sortMail(feed), [feed]);
  const build = useCallback((m: Model) => bench(m, id), [id]);
  const reduced = useReducedMotion();
  const arrivals = useQueue();
  const [page, setPage] = useState(0);

  const { mail, outbound, arrival } = useMemo(() => dockStock(line, index, arrivals), [line, index, arrivals]);
  const rotate = !reduced && !arrival && mail.length > 1;
  useEffect(() => {
    if (!rotate) return;
    const timer = window.setInterval(() => setPage(value => value + 1), 4700 + index * 180);
    return () => window.clearInterval(timer);
  }, [index, rotate]);

  const ticket = arrival?.ticket ?? (mail.length ? mail[page % mail.length] : undefined);
  const storage = useCallback((m: Model) => {
    rack(m, mail.filter(item => item.key !== ticket?.key).concat(outbound));
  }, [mail, ticket, outbound]);
  return (
    <>
      <Scenery build={build} shadows={false} />
      {(mail.length > 1 || outbound.length > 0) && <Scenery build={storage} shadows={false} />}
      <group position={[0, 3.56, -0.275]}>
        <Plaque label={name} count={mail.length + outbound.length} />
      </group>
      <Dock index={index} ticket={ticket} reduced={reduced}
        offset={arrival ? stationX(arrival.from) - stationX(index) : 0} />
    </>
  );
}

function Dispatch() {
  const feed = useWorldFeed();
  const line = useMemo(() => sortMail(feed), [feed]);
  const previous = useRef(line);
  const reduced = useReducedMotion();
  const active = useQueue()[0];
  const activeKey = active && active.ticket.key + ":" + active.from + ":" + active.to;

  useLayoutEffect(() => {
    setQueue(reduced ? [] : transfers(previous.current, line, queue));
    previous.current = line;
  }, [line, reduced]);
  useLayoutEffect(() => () => setQueue([]), []);
  useEffect(() => {
    if (!activeKey) return;
    const timer = window.setTimeout(() => setQueue(queue.slice(1)), 4700);
    return () => window.clearTimeout(timer);
  }, [activeKey]);

  return (
    <>
      <Scenery build={signpost} shadows={false} />
      <group position={[0, 1.76, 0.16]}><Plaque label="Factory →" /></group>
    </>
  );
}

function Manifest({ section, onClose }: InteractableOverlayProps) {
  const feed = useWorldFeed();
  const line = useMemo(() => sortMail(feed), [feed]);
  const [selected, setSelected] = useState(() => stops.find(stop => stop.id === section) ?? stops[0]);
  const arrivals = useQueue();
  const stock = stops.map((_, index) => {
    const { mail, outbound } = dockStock(line, index, arrivals);
    return mail.concat(outbound);
  });
  const mail = stock[stops.indexOf(selected)];
  return (
    <MenuSheet title="Tavern Factory" eyebrow={feedSource(feed)} onClose={onClose}>
      <label className="menu-caption" htmlFor="mail-stop">Loading dock</label>
      <select id="mail-stop" className="mt-1 mb-2 min-h-11 w-full rounded border border-[#a17b53] bg-[#fff8e7] px-2 font-bold"
        value={selected.id} onChange={event => setSelected(stops.find(stop => stop.id === event.target.value)!)}>
        {stops.map((stop, index) => <option key={stop.id} value={stop.id}>{stop.name} · {stock[index].length}</option>)}
      </select>
      <p className="menu-note">{selected.note}</p>
      <MenuRule>{selected.prop} · {mail.length}</MenuRule>
      {!mail.length && <p className="menu-note">No deliveries at this station right now.</p>}
      {mail.map(({ item, key, kind, detail }) => {
        const label = (
          <>
            <span className="menu-caption">{kind} #{item.number} · {detail}</span>
            <strong className="block [overflow-wrap:anywhere]">{item.title}</strong>
          </>
        );
        return kind === "Idea" && feed.sampleIssues
          ? <div key={key} className="py-2">{label}</div>
          : <a key={key} className="block border-b border-[#c6af89] py-3 hover:underline" href={item.url}
              target="_blank" rel="noopener noreferrer">{label}</a>;
      })}
    </MenuSheet>
  );
}

const stations: Station[] = stops.map(({ id, name }, index) => ({
  id, section: id, label: "Inspect " + name,
  position: [stationX(index), 0, lineZ],
  approach: [stationX(index), 0, lineZ + 2.4],
  interactionRadius: 2.85,
  cue: { anchor: [0, 4.16, -0.5], radii: [1.04, 1.4] },
  Component: () => <Counter index={index} />,
}));

export default defineInteractable({
  slug: "factory-floor",
  roomSlug: "basement",
  title: "Tavern Factory",
  promptLabel: "Browse factory",
  hint: "Tap a robot or box to inspect its loading dock.",
  position: origin,
  interactionRadius: 2.1,
  cue: { anchor: [0, 2.65, 0], radii: [1.14, 0.52] },
  colliders: [
    { x: 0, z: 0, radius: 0.45 },
    { x: stationX(3), z: lineZ - 0.7, width: span, depth: 4.44 },
  ],
  Component: Dispatch,
  stations,
  Overlay: Manifest,
});

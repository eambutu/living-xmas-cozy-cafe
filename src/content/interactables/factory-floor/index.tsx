"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useFrame } from "@react-three/fiber";
import type { Group } from "three";
import {
  defineInteractable, MenuRule, MenuSheet, paint, Scenery, usePainting, useWorldFeed,
  type InteractableOverlayProps, type Model, type Station,
} from "@sdk";
import { feedSource } from "../world-feed/factory";
import { bays, dockStock, origin, padSize, sortMail, stops, transfers, type Stop, type Ticket } from "./mail";
import { bench, boxColor, rack, robotArm, robotHead, scanner } from "./workshop";
import { hologram } from "./hologram";

function Plaque({ index, count }: { index: number; count: number }) {
  const { id, name } = stops[index];
  const face = usePainting(useCallback(() => paint(512, 144, c => {
    c.fillStyle = "#153938";
    c.fillRect(0, 0, 512, 144);
    c.strokeStyle = "#d39249";
    c.lineWidth = 3;
    c.strokeRect(9, 9, 494, 126);
    c.fillStyle = "#fff0be";
    c.textAlign = "center";
    c.font = "bold 72px Georgia, serif";
    c.fillText(name, 211, 88, 360);
    for (let i = 0; i < 6; i++) {
      c.fillStyle = id === "declined" ? "#b997ce" : i <= index ? "#ffcd74" : "#406262";
      c.fillRect(83 + i * 44, 108, 36, 8);
    }
    c.fillStyle = count ? "#ffdb89" : "#66887d";
    c.beginPath();
    c.arc(448, 72, 41, 0, 2 * Math.PI);
    c.fill();
    c.fillStyle = "#132d32";
    c.font = "bold 56px sans-serif";
    c.fillText(String(count), 448, 92, 70);
  }), [name, id, index, count]));
  return (
    <mesh>
      <planeGeometry args={[2.31, 0.54]} />
      <meshBasicMaterial map={face} />
    </mesh>
  );
}

function TicketPlate({ ticket }: { ticket: Ticket }) {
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
    <group position={[0, -0.29, 0.805]} rotation-x={-0.21}>
      <mesh>
        <boxGeometry args={[1.8, 0.49, 0.075]} />
        <meshLambertMaterial color={boxColor(ticket)} />
      </mesh>
      <mesh position-z={0.04}>
        <planeGeometry args={[1.61, 0.425]} />
        <meshBasicMaterial map={face} />
      </mesh>
    </group>
  );
}

function Projection({ id }: { id: Stop }) {
  const project = useCallback((m: Model) => hologram(m, id), [id]);
  return (
    <>
      <Scenery build={project} shadows={false} />
      {id !== "merged" && (
        <mesh position-y={0.48}>
          <boxGeometry args={[1.05, 0.62, 0.72]} />
          <meshBasicMaterial color={id === "declined" ? "#ce96ff" : "#46efff"}
            transparent depthWrite={false} opacity={0.15} />
        </mesh>
      )}
    </>
  );
}

function Dock({ index, ticket, from, reduced }: {
  index: number; ticket?: Ticket; from?: Stop; reduced: boolean;
}) {
  const { id } = stops[index];
  const bay = bays[id];
  const source = from ? bays[from] : bay;
  const head = useRef<Group>(null!);
  const arm = useRef<Group>(null!);
  const scan = useRef<Group>(null!);
  const carrier = useRef<Group>(null!);
  const incoming = useRef<Group>(null);
  const projected = useRef<Group>(null);
  const start = useRef<number | null>(null);
  const buildHead = useCallback((m: Model) => robotHead(m, id), [id]);
  const buildArm = useCallback((m: Model) => robotArm(m, id), [id]);
  useLayoutEffect(() => { start.current = null; }, [ticket?.key, from]);

  useFrame(({ clock }) => {
    const now = clock.elapsedTime;
    start.current ??= now;
    const elapsed = now - start.current;
    // Launch in front of the old pad (which may already have a new ticket),
    // clear the gantries, then settle into the destination's orientation.
    const travel = from && !reduced ? 2.8 : 0;
    const t = travel ? Math.min(1, elapsed / travel) : 1;
    const slide = Math.max(0, Math.min(1, (t - 0.2) / 0.6));
    const remaining = 1 - slide * slide * (3 - 2 * slide);
    const lift = Math.min(1, t * 5, (1 - t) * 5);
    carrier.current.position.set(
      (source.x - bay.x) * remaining,
      3.42 * Math.sin(Math.PI * lift / 2),
      (source.z - bay.z + 1.05) * remaining,
    );
    carrier.current.scale.setScalar(bay.scale + (source.scale - bay.scale) * remaining);
    carrier.current.rotation.y = bay.yaw + (source.yaw - bay.yaw) * remaining;

    // Fold the outgoing plan into the projector, then print the next layer on landing.
    if (incoming.current) {
      incoming.current.visible = t < 0.8;
      incoming.current.scale.y = Math.max(0.01, Math.min(1, (0.8 - t) * 5));
    }
    if (projected.current) {
      projected.current.visible = t >= 0.8;
      projected.current.scale.y = Math.max(0.01, 1 - lift);
    }

    const working = ticket && !reduced && t === 1;
    const phase = working ? (elapsed - travel) * 2.2 + (travel ? 0 : index * 1.3) : 0;
    const stroke = (1 - Math.cos(phase)) * 0.5;
    const sweep = Math.sin(phase);
    const idle = reduced ? 0 : Math.sin(now * 1.3 + index);
    head.current.rotation.set(0.12 + stroke * 0.15, 0.28 + idle * 0.09, idle * 0.055);
    scan.current.position.y = 1.22 + stroke * 1.22;
    arm.current.rotation.set(stroke * 0.3, 0, 0);
    switch (id) {
      case "triage": arm.current.rotation.z = sweep * 0.13; break;
      case "ready": arm.current.rotation.y = -stroke * 0.26; break;
      case "building": arm.current.rotation.x = 0.41 * sweep ** 4; break;
      case "review": arm.current.rotation.y = -stroke * 0.48; break;
      case "merged": arm.current.rotation.y = -stroke * 0.34; break;
      case "declined": arm.current.rotation.y = -stroke * 0.39; break;
    }
  });

  return (
    <group name={"dock:" + id}>
      <group rotation-y={bay.yaw} scale={bay.scale}>
        <group ref={head} name={"robot:" + id} position={[-0.54, 2.36, -0.5]}>
          <Scenery build={buildHead} shadows={false} />
        </group>
        <group ref={arm} name={"arm:" + id} position={[-0.12, 1.74, -0.5]}>
          <Scenery build={buildArm} shadows={false} />
        </group>
        <group ref={scan} name={"scanner:" + id}>
          <Scenery build={scanner} shadows={false} />
        </group>
      </group>
      <group ref={carrier}>
        {ticket && (
          <group name={"parcel:" + ticket.key} position={[0, 1.18, 0.42]}>
            {from && (
              <group ref={incoming} name={"incoming:" + from}>
                <Projection id={from} />
              </group>
            )}
            <group ref={projected} name={"projection:" + id}>
              <Projection id={id} />
            </group>
            <TicketPlate ticket={ticket} />
          </group>
        )}
      </group>
    </group>
  );
}

// One dispatch clock for the seven Fiber stations and the DOM manifest.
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
  const { id } = stops[index];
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
      <group rotation-y={bays[id].yaw} scale={bays[id].scale}>
        <Scenery build={build} shadows={false} />
        {(mail.length > 1 || outbound.length > 0) && <Scenery build={storage} shadows={false} />}
        <group position={[0, 3.34, -0.325]}>
          <Plaque index={index} count={mail.length + outbound.length} />
        </group>
      </group>
      <Dock index={index} ticket={ticket} reduced={reduced} from={arrival && stops[arrival.from].id} />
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

  return null;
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
      <label className="menu-caption" htmlFor="mail-stop">Construction zone</label>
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

const stations: Station[] = stops.map(({ id, name }, index) => {
  const { x, z, yaw, scale } = bays[id];
  return {
    id, section: id, label: "Inspect " + name,
    position: [x, 0, z],
    approach: [x + 2.4 * scale * Math.sin(yaw), 0, z + 2.4 * scale * Math.cos(yaw)],
    interactionRadius: 2.85 * scale,
    cue: { anchor: [0, 4.08 * scale, -0.5], radii: [1.55 * scale, 1.55 * scale] },
    Component: () => <Counter index={index} />,
  };
});

export default defineInteractable({
  slug: "factory-floor",
  roomSlug: "basement",
  title: "Tavern Factory",
  promptLabel: "Browse factory",
  hint: "Tap a robot or hologram to inspect its construction zone.",
  position: origin,
  // Keep the parent prompt inside the assembly press.
  interactionRadius: 1,
  colliders: [
    // Fill the unreachable pockets between the angled gantries and the back wall
    // so a guest here when the Factory is re-enabled returns to spawn.
    { x: 0.7, z: -1.27, width: 13.6, depth: 0.82 },
    ...Object.values(bays).map(({ x, z, yaw, scale }) => ({
      x, z, width: padSize * scale, depth: padSize * scale, rotationY: yaw,
    })),
  ],
  Component: Dispatch,
  stations,
  Overlay: Manifest,
});

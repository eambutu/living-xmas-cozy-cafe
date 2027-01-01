"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useFrame, type ThreeEvent } from "@react-three/fiber";
import type { Group, Object3D } from "three";
import {
  defineInteractable, FeedPreview, MenuRule, MenuSheet, paint, Scenery, useGitHubAuth, usePainting, useWorldFeed,
  type InteractableOverlayProps, type Model, type Station, type Vec3,
} from "@sdk";
import { CommentForms } from "../world-feed/CommentComposer";
import { factory, feedSource } from "../world-feed/factory";
import { Ticket as TicketRow } from "../world-feed/TicketRow";
import "../world-feed/board.css";
import { bays, dispatchSnapshot, dockStock, origin, sortMail, stops, transfers, type Stop, type Ticket } from "./mail";
import { assignSlots, bench, boxColor, rack, rackGrid, signPosition, slots } from "./workshop";
import { Launch, Machinery, Projection } from "./Machinery";

function Plaque({ index, count }: { index: number; count: number }) {
  const { id, name, prop } = stops[index];
  const face = usePainting(useCallback(() => paint(512, 144, c => {
    c.fillStyle = "#153938";
    c.fillRect(0, 0, 512, 144);
    c.strokeStyle = "#d39249";
    c.lineWidth = 3;
    c.strokeRect(9, 9, 494, 126);
    c.fillStyle = "#fff0be";
    c.textAlign = "center";
    c.font = "bold 61px Georgia, serif";
    c.fillText(name, 210, 71, 355);
    c.font = "bold 28px sans-serif";
    c.fillStyle = id === "declined" ? "#dec9ff" : "#ffcd74";
    c.fillText((id === "declined" ? "" : "0" + (index + 1) + "   /   ") + prop.toUpperCase(), 210, 113, 366);
    c.fillStyle = count ? "#ffdb89" : "#66887d";
    c.beginPath();
    c.arc(448, 72, 41, 0, 2 * Math.PI);
    c.fill();
    c.fillStyle = "#132d32";
    c.font = "bold 56px sans-serif";
    c.fillText(String(count), 448, 92, 70);
  }), [name, id, index, count, prop]));
  return (
    <mesh>
      <planeGeometry args={[2.48, 0.78]} />
      <meshBasicMaterial map={face} />
    </mesh>
  );
}

function TicketPlate({ ticket, compact = false }: { ticket: Ticket; compact?: boolean }) {
  const { item, kind } = ticket;
  const face = usePainting(useCallback(() => paint(384, 156, c => {
    c.fillStyle = "#fff0c9";
    c.fillRect(0, 0, 384, 156);
    c.fillStyle = kind === "PR" ? "#20635d" : "#95312d";
    c.font = compact ? "bold 88px monospace" : "bold 58px monospace";
    c.textAlign = "center";
    c.fillText(kind + " #" + item.number, 192, compact ? 108 : 71, 354);
    if (compact) return;
    c.font = "bold 38px sans-serif";
    c.fillStyle = "#392524";
    const title = Array.from(item.title);
    c.fillText(title.length > 18 ? title.slice(0, 17).join("") + "…" : item.title, 192, 128, 358);
  }), [item.title, item.number, kind, compact]));
  return (
    <group position={compact ? [0, -0.08, 0.82] : [0, -0.2, 1.16]} scale={compact ? 0.85 : 1} rotation-x={-0.32}>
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

function previewEvents(inspect: (event: ThreeEvent<PointerEvent>) => void, dismiss: () => void) {
  return {
    onPointerMove(event: ThreeEvent<PointerEvent>) {
      if (event.pointerType === "mouse" && !event.buttons) inspect(event);
    },
    // Hold a ticket to preview it; let the station handle the tap as usual.
    onPointerDown(event: ThreeEvent<PointerEvent>) {
      const first = event.intersections[0];
      if (event.pointerType !== "mouse" && first?.eventObject === event.eventObject &&
          first.object === event.object && first.instanceId === event.instanceId) inspect(event);
    },
    onPointerOut(event: ThreeEvent<PointerEvent>) {
      // Fiber fires out for individual meshes, even within a single ticket.
      if (event.intersections[0]?.eventObject !== event.eventObject) dismiss();
    },
  };
}

function TicketPreview({ ticket, position, dismiss }: { ticket: Ticket; position: Vec3; dismiss: () => void }) {
  const sample = ticket.key.startsWith("sample-") ? "Sample · " : ticket.key.startsWith("archive-") ? "Archive · " : "";
  return <FeedPreview item={ticket.item} stage={sample + ticket.detail} position={position} onDismiss={dismiss} />;
}

function Drawers({ id, waiting, reserved }: { id: Stop; waiting: Ticket[]; reserved: number }) {
  const build = useCallback((m: Model) => rack(m, id, waiting, reserved), [id, waiting, reserved]);
  const { columns, rows, width, height, center, indexAt, face: position } = rackGrid(id, waiting.length);
  const [hover, setHover] = useState<{ index: number; key: string } | null>(null);
  const dismiss = useCallback(() => setHover(null), []);
  const ticket = hover && hover.index !== reserved ? waiting[hover.index] : undefined;
  useLayoutEffect(() => {
    if (hover && ticket?.key !== hover.key) dismiss();
  }, [hover, ticket, dismiss]);
  const w = Math.min(192, Math.floor(1536 / columns));
  const h = 80;
  const face = usePainting(useCallback(() => paint(w * columns, h * rows, c => {
    c.textAlign = "center";
    c.font = "bold 38px monospace";
    waiting.forEach(({ kind, item }, i) => {
      if (i === reserved) return;
      const x = (i % columns + 0.5) * w;
      const y = (Math.floor(i / columns) + 0.42) * h;
      c.fillStyle = "#ffefca";
      c.fillRect(x - w * 0.4, y - h * 0.27, w * 0.8, h * 0.54);
      c.fillStyle = kind === "PR" ? "#20635d" : "#95312d";
      c.fillText((id === "merged" ? "✓ " : "") + kind + " #" + item.number, x, y + h * 0.17, w * 0.75);
    });
  }), [columns, rows, waiting, w, reserved, id]));
  function inspect(event: ThreeEvent<PointerEvent>) {
    // The numbered face, drawer bodies and pulls share one local grid.
    const { x, y } = event.eventObject.worldToLocal(event.point.clone());
    const index = indexAt(x, y);
    if (index === reserved || !waiting[index]) return dismiss();
    if (hover?.index !== index) setHover({ index, key: waiting[index].key });
  }
  return (
    <group name={"drawers:" + id} {...previewEvents(inspect, dismiss)}>
      <Scenery build={build} shadows={false} />
      <mesh position={position}>
        <planeGeometry args={[width * columns, height * rows]} />
        <meshBasicMaterial map={face} alphaTest={0.5} />
      </mesh>
      {hover && ticket?.key === hover.key && <TicketPreview ticket={ticket} dismiss={dismiss} position={center(hover.index)} />}
    </group>
  );
}

function Dock({ index, occupied, from, reduced }: {
  index: number; occupied: Ticket[]; from?: Stop; reduced: boolean;
}) {
  const { id } = stops[index];
  const ticket = occupied[0];
  const [first, ...others] = slots[id];
  const bay = bays[id];
  const source = from ? bays[from] : bay;
  const travel = from && !reduced ? 2.8 : 0;
  const work = useRef(0);
  const input = useRef<Group>(null);
  const carrier = useRef<Group>(null!);
  const incoming = useRef<Group>(null);
  const projected = useRef<Group>(null);
  const [hover, setHover] = useState<{ slot: number; key: string; target: Object3D; position: Vec3 } | null>(null);
  const dismiss = useCallback(() => setHover(null), []);
  const preview = hover && occupied[hover.slot];
  function inspect(event: ThreeEvent<PointerEvent>) {
    // The glass canisters can sit in front of their parcels.
    let target: Object3D | undefined;
    for (let node: Object3D | null = event.object; node && node !== event.eventObject; node = node.parent) {
      if (!node.visible) return dismiss();
      if (node.userData.factorySlot !== undefined) target = node;
    }
    if (!target) return dismiss();
    const slot = target.userData.factorySlot;
    if (!occupied[slot]) return dismiss();
    if (hover?.target !== target) {
      setHover({ slot, key: occupied[slot].key, target, position: event.eventObject.worldToLocal(event.point.clone()).toArray() });
    }
  }
  const landing = useRef<number | null>(null);
  useLayoutEffect(() => { landing.current = null; }, [ticket?.key, from]);

  useFrame(({ clock }) => {
    if (hover && (preview?.key !== hover.key || !hover.target.parent || hover.target.userData.factorySlot !== hover.slot)) dismiss();
    const now = clock.elapsedTime;
    landing.current ??= now + travel;
    const sinceLanding = now - landing.current;
    // Launch in front of the old pad (which may already have a new ticket),
    // clear the gantries, then settle into the destination's orientation.
    const t = travel ? Math.max(0, Math.min(1, 1 + sinceLanding / travel)) : 1;
    const slide = Math.max(0, Math.min(1, (t - 0.2) / 0.6));
    const remaining = 1 - slide * slide * (3 - 2 * slide);
    const lift = Math.min(1, t * 5, (1 - t) * 5);
    carrier.current.position.set(
      (source.x - bay.x) * remaining,
      3.72 * Math.sin(Math.PI * lift / 2),
      (source.z - bay.z + 1.05) * remaining,
    );
    carrier.current.scale.setScalar(bay.scale + (source.scale - bay.scale) * remaining);
    carrier.current.rotation.y = bay.yaw + (source.yaw - bay.yaw) * remaining;

    // Fold the outgoing plan into the projector, then print the next layer on landing.
    if (incoming.current) {
      incoming.current.visible = t < 0.8;
      incoming.current.scale.y = Math.max(0.01, Math.min(1, (0.8 - t) * 5));
    }
    work.current = ticket && !reduced ? Math.max(0, sinceLanding) : 0;
    const output = projected.current;
    if (!output) return;
    output.visible = t >= 0.8;
    output.scale.y = Math.max(0.01, 1 - lift);
    const seconds = work.current;
    if (id === "intake" || id === "triage") {
      output.rotation.y = seconds * 1.8;
      output.position.y = id === "intake" ? 0.12 + Math.sin(seconds * 2) * 0.15 : 0;
    } else if (id === "ready" && input.current) {
      // Feed the orb behind the curtain as the printed sheet exits.
      const cycle = (seconds % 4.5) / 4.5;
      input.current.visible = t === 1 && cycle < 0.63;
      input.current.position.x = -1.49 + Math.min(1, cycle * 1.6) * 1.49;
      input.current.scale.setScalar(reduced ? 1 : Math.min(1, cycle * 12));
      output.position.set(reduced ? 1.34 : Math.min(1, Math.max(0, (cycle - 0.4) * 2.6)) * 1.34, 0.4, 0);
      output.rotation.x = 0.36;
      output.scale.setScalar(reduced ? 1 : Math.min(1, Math.max(0, (cycle - 0.4) * 6), (1 - cycle) * 8));
    }
  }, -1);

  return (
    <group name={"dock:" + id} {...previewEvents(inspect, dismiss)}>
      {hover && preview?.key === hover.key && <TicketPreview ticket={preview} position={hover.position} dismiss={dismiss} />}
      <group rotation-y={bay.yaw} scale={bay.scale}>
        <Machinery id={id} work={work} occupied={occupied.length} receiving={travel > 0} />
        {others.map(({ position, scale }, i) => {
          const next = occupied[i + 1];
          return next && (
            <group key={next.key} name={"parcel:" + next.key} position={position} scale={scale} userData={{ factorySlot: i + 1 }}>
              <group name={"projection:" + id}><Projection id={id} ticket={next} /></group>
              <TicketPlate ticket={next} compact />
            </group>
          );
        })}
      </group>
      <group ref={carrier}>
        {ticket && (
          <group name={"parcel:" + ticket.key} position={first.position} scale={first.scale} userData={{ factorySlot: 0 }}>
            {from && (
              <group ref={incoming} name={"incoming:" + from}>
                <Projection id={from} ticket={ticket} />
              </group>
            )}
            {id === "ready" && (
              <group ref={input} name="press-input"><Projection id="intake" /></group>
            )}
            <group ref={projected} name={"projection:" + id}>
              <Projection id={id} ticket={ticket} />
            </group>
            <TicketPlate ticket={ticket} compact={id === "building"} />
          </group>
        )}
      </group>
    </group>
  );
}

// One dispatch clock for the seven Fiber stations and the DOM manifest.
let dispatched: ReturnType<typeof sortMail> | undefined;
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
function useMail(feed: ReturnType<typeof useWorldFeed>) {
  const line = useSyncExternalStore(subscribe, () => dispatched);
  return useMemo(() => line ?? sortMail(feed), [feed, line]);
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
  const line = useMail(useWorldFeed());
  const build = useCallback((m: Model) => bench(m, id), [id]);
  const reduced = useReducedMotion();
  const arrivals = useQueue();
  const [page, setPage] = useState(0);

  const { mail, outbound, arrival } = useMemo(() => dockStock(line, index, arrivals), [line, index, arrivals]);
  // Only the center Triage canister has a scanner.
  const rotate = id !== "merged" && !reduced && !arrival && mail.length > (id === "triage" ? 1 : slots[id].length);
  useEffect(() => {
    if (!rotate) return;
    const timer = window.setInterval(() => setPage(value => value + 1), 4700 + index * 180);
    return () => window.clearInterval(timer);
  }, [index, rotate]);

  const { occupied, waiting } = useMemo(() => {
    const featured = arrival ? mail.findIndex(t => t.key === arrival.ticket.key) : rotate ? page % mail.length : 0;
    return assignSlots(id, mail, outbound, featured);
  }, [id, mail, outbound, arrival, rotate, page]);
  const reserved = id === "merged" && arrival && !reduced ? waiting.findIndex(t => t.key === arrival.ticket.key) : -1;
  return (
    <>
      <group rotation-y={bays[id].yaw} scale={bays[id].scale}>
        <Scenery build={build} shadows={false} />
        {waiting.length > 0 && <Drawers id={id} waiting={waiting} reserved={reserved} />}
        {id === "merged" && (
          <Launch key={waiting[reserved]?.key ?? "parked"} ticket={waiting[reserved]}
            destination={rackGrid(id, waiting.length).center(Math.max(0, reserved))}
            onDelivered={() => { if (queue[0] === arrival) setQueue(queue.slice(1)); }} />
        )}
        <group position={signPosition(id)}>
          <Plaque index={index} count={mail.length + outbound.length} />
        </group>
      </group>
      {id !== "merged" && <Dock index={index} occupied={occupied} reduced={reduced} from={arrival && stops[arrival.from].id} />}
    </>
  );
}

function Dispatch() {
  const feed = useWorldFeed();
  const reduced = useReducedMotion();
  const active = useQueue()[0];
  const activeKey = active && active.ticket.key + ":" + active.from + ":" + active.to;
  const launching = active && stops[active.to].id === "merged";

  useLayoutEffect(() => {
    const previous = dispatched;
    dispatched = dispatchSnapshot(previous, sortMail(feed));
    setQueue(reduced || !previous ? [] : transfers(previous, dispatched, queue));
  }, [feed, reduced]);
  useLayoutEffect(() => () => {
    dispatched = undefined;
    setQueue([]);
  }, []);
  useEffect(() => {
    if (!activeKey || launching) return;
    const timer = window.setTimeout(() => setQueue(queue.slice(1)), 4700);
    return () => window.clearTimeout(timer);
  }, [activeKey, launching]);

  return null;
}

function Manifest({ section, onClose }: InteractableOverlayProps) {
  const feed = useWorldFeed();
  const auth = useGitHubAuth();
  const line = useMail(feed);
  const { dependencies, linkedPulls } = useMemo(() => factory(feed, "Roadmap"), [feed]);
  const [selected, setSelected] = useState(() => stops.find(stop => stop.id === section) ?? stops[0]);
  const arrivals = useQueue();
  const stock = stops.map((_, index) => {
    const { mail, outbound } = dockStock(line, index, arrivals);
    return mail.concat(outbound);
  });
  const mail = stock[stops.indexOf(selected)];
  const retained = feed.samplePulls && line.merged.some(ticket => ticket.key.startsWith("pr-"));
  const options = new Map(stops.map((stop, index) => [
    stop.id, <option key={stop.id} value={stop.id}>{stop.name} · {stock[index].length}</option>,
  ]));
  const returnTo = "/?open=factory-floor&station=" + selected.id;
  return (
    <MenuSheet title="Tavern Factory" eyebrow={retained ? (feed.sampleIssues ? "Sample roadmap" : "Live roadmap") + " · Saved shipments" : feedSource(feed)} onClose={onClose}>
      <label className="menu-caption" htmlFor="mail-stop">Construction zone</label>
      <select id="mail-stop" className="mt-1 mb-2 min-h-11 w-full rounded border border-[#a17b53] bg-[#fff8e7] px-2 font-bold"
        value={selected.id} onChange={event => setSelected(stops.find(stop => stop.id === event.target.value)!)}>
        <optgroup label="Idea screening">
          {options.get("intake")}
          {options.get("triage")}
          {options.get("declined")}
        </optgroup>
        <optgroup label="Build & ship">
          {options.get("ready")}
          {options.get("building")}
          {options.get("review")}
          {options.get("merged")}
        </optgroup>
      </select>
      <p className="menu-note">{selected.note}</p>
      <MenuRule>{selected.prop} · {mail.length}</MenuRule>
      {!mail.length && <p className="menu-note">No deliveries at this station right now.</p>}
      {mail.map(({ item, key, kind, detail }) => (
        <TicketRow
          key={key}
          item={item}
          stage={detail}
          dependencies={dependencies}
          linkedPulls={linkedPulls}
          feed={kind === "PR" ? { ...feed, samplePulls: key.startsWith("archive-") } : feed}
          auth={auth}
          showDeclineReason={selected.id === "declined"}
          station
          returnTo={returnTo}
        />
      ))}
    </MenuSheet>
  );
}

const stations: Station[] = stops.map(({ id, name }, index) => {
  const { x, z, yaw, scale, width } = bays[id];
  return {
    id, section: id, label: "Inspect " + name,
    position: [x, 0, z],
    approach: [x + 2.4 * scale * Math.sin(yaw), 0, z + 2.4 * scale * Math.cos(yaw)],
    interactionRadius: 2.85 * scale,
    cue: { anchor: [0, 4.08 * scale, -0.5], radii: [(width / 2 + 0.2) * scale, 1.65 * scale] },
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
    // Keep restored positions out of the narrow service gap behind the machines.
    { x: 2.4, z: -1.5, width: 31, depth: 0.54 },
    ...Object.values(bays).map(({ x, z, yaw, scale, width, depth }) => ({
      x, z, width: width * scale, depth: depth * scale, rotationY: yaw,
    })),
  ],
  Component: Dispatch,
  stations,
  Overlay: props => <CommentForms><Manifest {...props} /></CommentForms>,
});

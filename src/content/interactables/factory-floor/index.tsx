"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useFrame } from "@react-three/fiber";
import type { Group } from "three";
import {
  defineInteractable, MenuRule, MenuSheet, paint, Scenery, usePainting, useWorldFeed,
  type InteractableOverlayProps, type Station,
} from "@sdk";
import { feedSource } from "../world-feed/factory";
import { origin, lineZ, sortMail, span, stationX, stops, transfers, type Ticket } from "./mail";
import { bench, signpost } from "./workshop";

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
        <boxGeometry args={[1.63, 0.68, 0.57]} />
        <meshLambertMaterial color={kind === "PR" ? "#39968a" : "#b94334"} />
      </mesh>
      <mesh position-y={0.345}>
        <boxGeometry args={[0.14, 0.024, 0.58]} />
        <meshLambertMaterial color="#ffcf78" />
      </mesh>
      <mesh position-z={0.29}>
        <planeGeometry args={[1.5, 0.61]} />
        <meshBasicMaterial map={face} />
      </mesh>
    </group>
  );
}

function Press() {
  const ram = useRef<Group>(null!);
  const [motion] = useState(() => window.matchMedia("(prefers-reduced-motion: reduce)"));
  useFrame(({ clock }) => {
    ram.current.position.y = motion.matches ? 2 : 1.76 + 0.42 * (0.5 + 0.5 * Math.cos(clock.elapsedTime * 2.4));
  });
  return (
    <group ref={ram} position-z={-0.4}>
      <mesh position-y={0.39}>
        <cylinderGeometry args={[0.13, 0.13, 0.74, 12]} />
        <meshLambertMaterial color="#e5ad5f" />
      </mesh>
      <mesh>
        <boxGeometry args={[0.88, 0.2, 0.75]} />
        <meshLambertMaterial color="#365062" />
      </mesh>
    </group>
  );
}

function Counter({ index }: { index: number }) {
  const { id, name } = stops[index];
  const feed = useWorldFeed();
  const mail = useMemo(() => sortMail(feed)[id], [feed, id]);
  const [page, setPage] = useState(0);
  const build = useCallback((m: Parameters<typeof bench>[0]) => bench(m, id), [id]);
  useEffect(() => {
    if (mail.length < 2 || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const timer = window.setInterval(() => setPage(value => value + 1), 4700 + index * 180);
    return () => window.clearInterval(timer);
  }, [index, mail.length]);
  return (
    <>
      <Scenery build={build} shadows={false} />
      {id === "building" && <Press />}
      <group position={[0, 3.16, -0.931]}>
        <Plaque label={name} count={mail.length} />
      </group>
      {mail.length > 0 && (
        <group position={[0, 1.49, 1.06]}>
          <Parcel ticket={mail[page % mail.length]} />
        </group>
      )}
    </>
  );
}

// Only animate actual changes between snapshots, never invented progress.
function Dispatch() {
  const feed = useWorldFeed();
  const line = useMemo(() => sortMail(feed), [feed]);
  const previous = useRef(line);
  const [moving, setMoving] = useState<ReturnType<typeof transfers>>([]);
  const train = useRef<Group>(null!);
  const start = useRef(0);
  useEffect(() => {
    const moves = transfers(previous.current, line);
    previous.current = line;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    start.current = performance.now();
    setMoving(moves);
    if (!moves.length) return;
    const timer = window.setTimeout(() => setMoving([]), 3000 + 300 * moves.length);
    return () => window.clearTimeout(timer);
  }, [line]);
  useFrame(() => {
    const elapsed = performance.now() - start.current;
    moving.forEach(({ from, to }, i) => {
      const carrier = train.current.children[i];
      const t = Math.min(1, Math.max(0, (elapsed - i * 300) / 3000));
      carrier.position.set(stationX(from + (to - from) * t), 1.5 + Math.sin(t * Math.PI) * 0.26, lineZ + 1.81);
      carrier.scale.setScalar(Math.min(1, t * 7, (1 - t) * 7));
      carrier.visible = t > 0 && t < 1;
    });
  });
  return (
    <>
      <Scenery build={signpost} shadows={false} />
      <group position={[0, 1.76, 0.16]}><Plaque label="Factory →" /></group>
      <group ref={train}>
        {moving.map(({ ticket }) => <group key={ticket.key} name={"transfer:" + ticket.key}><Parcel ticket={ticket} /></group>)}
      </group>
    </>
  );
}

function Manifest({ section, onClose }: InteractableOverlayProps) {
  const feed = useWorldFeed();
  const line = useMemo(() => sortMail(feed), [feed]);
  const [selected, setSelected] = useState(() => stops.find(stop => stop.id === section) ?? stops[0]);
  const mail = line[selected.id];
  return (
    <MenuSheet title="Tavern Factory" eyebrow={feedSource(feed)} onClose={onClose}>
      <label className="menu-caption" htmlFor="mail-stop">Factory station</label>
      <select id="mail-stop" className="mt-1 mb-2 min-h-11 w-full rounded border border-[#a17b53] bg-[#fff8e7] px-2 font-bold"
        value={selected.id} onChange={event => setSelected(stops.find(stop => stop.id === event.target.value)!)}>
        {stops.map(stop => <option key={stop.id} value={stop.id}>{stop.name} · {line[stop.id].length}</option>)}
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
  cue: { anchor: [0, 3.82, -0.9], radii: [1.04, 1.4] },
  Component: () => <Counter index={index} />,
}));

export default defineInteractable({
  slug: "factory-floor",
  roomSlug: "basement",
  title: "Tavern Factory",
  promptLabel: "Browse factory",
  hint: "Tap a machine to follow its issues and PRs.",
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

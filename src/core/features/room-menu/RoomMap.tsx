"use client";

import { useLayoutEffect, useRef, useState } from "react";
import type { RoomDefinition } from "@/sdk/types";
import { useDirectoryStore } from "../directory/DirectoryProvider";
import { RoomPreview } from "./RoomPreview";
import styles from "./RoomMap.module.css";

type Point = [x: number, y: number];

// Clockwise offsets from the hearth, in quarter-card steps. A card spans
// four steps on each axis; extend the sides for larger worlds, never shrink targets.
function orbit(count: number): Point[] {
  switch (count) {
    case 0: return [];
    case 1: return [[0, -4]];
    case 2: return [[-4, 0], [4, 0]];
    case 3: return [[0, -4], [4, 3], [-4, 3]];
    case 4: return [[0, -4], [4, 0], [0, 4], [-4, 0]];
    case 5: return [[0, -4], [4, -1], [3, 4], [-3, 4], [-4, -1]];
  }
  const side = Math.floor((count - 4) / 2);
  const edge = 2 * (side + 1);
  const right: Point[] = Array.from({ length: side }, (_, i) => [4, 4 * (i + 1) - edge]);
  const top: Point[] = count % 2 ? [[-4, -edge], [0, -edge], [4, -edge]] : [[-3, -edge], [3, -edge]];
  return [...top, ...right, [3, edge], [-3, edge], ...right.map<Point>(([x, y]) => [-x, -y])];
}

export function mapSlots(rooms: RoomDefinition[]) {
  const pending = new Map(rooms.map(room => [room.slug, room]));
  const connections = (room: RoomDefinition) => room.portals?.filter(({ targetRoomSlug }) =>
    targetRoomSlug !== room.slug && pending.has(targetRoomSlug)).length ?? 0;
  const hub = pending.get("tavern") ?? rooms.reduce((best, room) =>
    connections(room) > connections(best) ? room : best, rooms[0]);
  const points = orbit(Math.max(0, rooms.length - 1));
  const edge = Math.max(0, ...points.map(([, y]) => Math.abs(y)));
  const height = 2 * edge + 4;
  const slots = points.map(([x, y]) => ({ x: x + 6, y: y + height / 2, room: undefined as RoomDefinition | undefined }));
  for (const room of rooms) {
    if (room === hub || room.map?.x === undefined) continue;
    const { x, y } = room.map;
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    const distance = (p: typeof slots[number]) => Math.hypot(p.x - (2 + x * 8), p.y - (2 + y * edge * 2));
    slots.filter(p => !p.room).sort((a, b) => distance(a) - distance(b))[0].room = room;
  }

  // Walk each portal branch together so linked destinations sit side by side.
  const ordered: RoomDefinition[] = [];
  function visit(room?: RoomDefinition) {
    if (!room || !pending.delete(room.slug)) return;
    ordered.push(room);
    room.portals?.forEach(portal => visit(pending.get(portal.targetRoomSlug)));
  }
  visit(hub);
  rooms.forEach(visit);
  const assigned = new Set([hub, ...slots.map(p => p.room)]);
  const rest = ordered.filter(room => !assigned.has(room));
  let next = 0;
  const destinations = slots.map(p => ({ ...p, room: p.room ?? rest[next++] }));
  if (hub) destinations.unshift({ room: hub, x: 6, y: height / 2 });
  return { height, destinations };
}

function PortalTrails({ destinations, height }: ReturnType<typeof mapSlots>) {
  return (
    <svg aria-hidden="true" className="pointer-events-none absolute inset-0 size-full" viewBox={`0 0 12 ${height}`} preserveAspectRatio="none">
      {destinations.flatMap(({ room, x, y }, i) => room.portals?.map(portal => {
        const j = destinations.findIndex(other => other.room.slug === portal.targetRoomSlug);
        if (j < 0 || j === i) return null;
        if (j < i && destinations[j].room.portals?.some(other => other.targetRoomSlug === room.slug)) return null;
        const { x: u, y: v } = destinations[j];
        return (
          <path key={`${room.slug}:${portal.id}`} d={`M${x} ${y} Q${(x + u) / 2 + (v - y) * 0.3} ${(y + v) / 2 - (u - x) * 0.3} ${u} ${v}`}
            fill="none" stroke="#a4692d" strokeWidth="2" strokeDasharray="2 6" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
        );
      }))}
    </svg>
  );
}

interface RoomMapProps {
  rooms: RoomDefinition[];
  activeRoom: RoomDefinition;
  onTravel: (slug: string) => void;
  onList: () => void;
}

export function RoomMap({ rooms, activeRoom, onTravel, onList }: RoomMapProps) {
  const { directory } = useDirectoryStore();
  const grid = useRef<HTMLElement>(null);
  const [highlight, setHighlight] = useState(activeRoom.slug);
  const layout = mapSlots(rooms);
  const selected = rooms.find(room => room.slug === highlight) ?? activeRoom;

  useLayoutEffect(() => {
    grid.current?.querySelector('[aria-current="location"]')?.scrollIntoView({ block: "nearest" });
  }, [activeRoom.slug, rooms.length]);

  return (
    <>
      <div className="mb-1 flex items-center justify-between gap-2 border-b border-[var(--hairline)] pb-1">
        <button type="button" autoFocus className="menu-key" onClick={onList}>← Room list</button>
        <span className="menu-aside">Choose a destination</span>
      </div>
      <nav ref={grid} aria-label="Switch room">
        <div className={styles.chart} style={{ gridTemplateRows: `repeat(${layout.height}, 1fr)` }}>
          <PortalTrails {...layout} />
          {layout.destinations.map(({ room, x, y }, index) => {
            const here = room.slug === activeRoom.slug;
            const guests = directory.guests.filter(guest => guest.roomSlug === room.slug).length;
            const countId = guests > 0 ? `map-guests-${room.slug}` : undefined;
            return (
              <button
                type="button"
                key={room.slug}
                aria-label={room.title}
                aria-describedby={[`map-description-${room.slug}`, countId].filter(Boolean).join(" ")}
                aria-current={here ? "location" : undefined}
                onFocus={() => setHighlight(room.slug)}
                onMouseEnter={() => setHighlight(room.slug)}
                onClick={() => onTravel(room.slug)}
                className={styles.destination}
                style={{ gridColumn: `${x - 1} / span 4`, gridRow: `${y - 1} / span 4` }}
                data-hub={index === 0 || undefined}
              >
                <span aria-hidden="true" inert className={styles.art}>
                  <RoomPreview room={room} />
                </span>
                <strong>{room.title}</strong>
                {here && <span className={styles.here}>You are here</span>}
                {guests > 0 && <span id={countId} className="menu-note">{guests} {guests === 1 ? "guest" : "guests"}</span>}
              </button>
            );
          })}
        </div>
      </nav>
      <div className={styles.legend}>
        {rooms.map(room => (
          <p key={room.slug} className={`col-start-1 row-start-1 ${selected === room ? "" : "invisible"}`}>
            <strong className="font-serif text-[var(--berry)]">{room.title}</strong> · <span id={`map-description-${room.slug}`}>{room.description}</span>
          </p>
        ))}
      </div>
    </>
  );
}

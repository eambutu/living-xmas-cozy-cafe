"use client";

import { useLayoutEffect, useRef, useState } from "react";
import type { RoomDefinition } from "@/sdk/types";
import { useDirectoryStore } from "../directory/DirectoryProvider";
import { RoomPreview } from "./RoomPreview";

// Snap to a responsive grid so colliding coordinates never hide a travel button.
export function mapSlots(rooms: RoomDefinition[], columns: number) {
  const rows = Math.ceil(rooms.length / columns);
  const slots = Array.from<RoomDefinition | undefined>({ length: rows * columns });

  function place(room: RoomDefinition, x: number, y: number) {
    let nearest = -1;
    let distance = Infinity;
    slots.forEach((taken, i) => {
      if (taken) return;
      const dx = i % columns - x * (columns - 1);
      const dy = Math.floor(i / columns) - y * (rows - 1);
      const d = dx * dx + dy * dy;
      if (nearest < 0 || d < distance) {
        distance = d;
        nearest = i;
      }
    });
    slots[nearest] = room;
  }

  const remaining: RoomDefinition[] = [];
  for (const room of rooms) {
    if (room.map && Number.isFinite(room.map.x) && Number.isFinite(room.map.y)) {
      place(room, room.map.x, room.map.y);
    } else {
      remaining.push(room);
    }
  }
  // Give the busiest junction a central spot before filling gaps in registry order.
  const hub = remaining.reduce<RoomDefinition | undefined>((best, room) =>
    (room.portals?.length ?? 0) > (best?.portals?.length ?? 0) ? room : best, undefined);
  if (hub) place(hub, 0.5, 0.5);
  const unplaced = remaining.filter(room => room !== hub);
  let next = 0;
  return slots.map(room => room ?? unplaced[next++]);
}

function PortalTrails({ slots, columns }: { slots: (RoomDefinition | undefined)[]; columns: number }) {
  const rows = slots.length / columns;
  const point = (i: number) => [i % columns + 0.5, Math.floor(i / columns) + 0.4];
  return (
    <svg aria-hidden="true" className="pointer-events-none absolute inset-0 size-full" viewBox={`0 0 ${columns} ${rows}`} preserveAspectRatio="none">
      {slots.flatMap((room, i) => room?.portals?.map(portal => {
        const j = slots.findIndex(other => other?.slug === portal.targetRoomSlug);
        if (j < 0 || j === i) return null;
        if (j < i && slots[j]?.portals?.some(other => other.targetRoomSlug === room.slug)) return null;
        const [x, y] = point(i);
        const [u, v] = point(j);
        return (
          <path key={`${room.slug}:${portal.id}`} d={`M${x} ${y} Q${(x + u) / 2 + (v - y) * 0.35} ${(y + v) / 2 - (u - x) * 0.3} ${u} ${v}`}
            fill="none" stroke="#b1804a" strokeWidth="2" strokeDasharray="2 6" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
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
  const [columns, setColumns] = useState(2);
  const [highlight, setHighlight] = useState(activeRoom.slug);
  const slots = mapSlots(rooms, columns);
  const selected = rooms.find(room => room.slug === highlight) ?? activeRoom;

  useLayoutEffect(() => {
    const element = grid.current!;
    const measure = () => setColumns(element.offsetWidth >= 440 ? 3 : 2);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    grid.current?.querySelector('[aria-current="location"]')?.scrollIntoView({ block: "nearest" });
  }, [activeRoom.slug, columns]);

  return (
    <>
      <div className="mb-2 flex items-center justify-between gap-2 border-b border-[var(--hairline)] pb-2">
        <button type="button" autoFocus className="menu-key" onClick={onList}>← Room list</button>
        <span className="menu-aside">Choose a destination</span>
      </div>
      <nav ref={grid} aria-label="Switch room">
        <div className={`relative grid auto-rows-fr ${columns === 3 ? "grid-cols-3" : "grid-cols-2"}`}>
          <PortalTrails slots={slots} columns={columns} />
          {slots.map((room, index) => {
            if (!room) return <Compass key={`compass:${index}`} />;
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
                className="relative m-1 flex min-w-0 flex-col items-center rounded-md px-1 py-1 text-[var(--pine)] hover:bg-[#bf85351a] focus-visible:bg-[#bf85351a]"
              >
                <span aria-hidden="true" inert className="pointer-events-none block aspect-[16/11] w-full max-w-32 overflow-hidden [&>*]:size-full">
                  <RoomPreview room={room} />
                </span>
                <strong className="font-serif text-[clamp(14px,3cqi,16px)] leading-tight text-balance">{room.title}</strong>
                {here && <span className="mt-1 rounded-sm bg-[var(--berry)] px-2 py-0.5 text-xs font-bold text-[#fff4d9]">You are here</span>}
                {guests > 0 && <span id={countId} className="menu-note">{guests} {guests === 1 ? "guest" : "guests"}</span>}
              </button>
            );
          })}
        </div>
      </nav>
      <div className="mt-2 grid border-t-3 border-double border-[var(--brass)] pt-2 text-[13px]">
        {rooms.map(room => (
          <p key={room.slug} className={`col-start-1 row-start-1 ${selected === room ? "" : "invisible"}`}>
            <strong className="font-serif text-base text-[var(--berry)]">{room.title}</strong> · <span id={`map-description-${room.slug}`}>{room.description}</span>
          </p>
        ))}
      </div>
    </>
  );
}

function Compass() {
  return (
    <svg aria-hidden="true" viewBox="0 0 100 100" className="w-20 place-self-center text-[var(--brass)]" fill="none" stroke="currentColor">
      <circle cx="50" cy="54" r="30" />
      <circle cx="50" cy="54" r="33" strokeDasharray="1 3" />
      <text x="50" y="12" textAnchor="middle" fontSize="13" className="font-serif" fill="currentColor" stroke="none">N</text>
      {[0, 90, 180, 270].map(angle => (
        <g key={angle} transform={`rotate(${angle} 50 54)`}>
          <path d="M50 54 28 32 44 40Z" fill="currentColor" opacity=".55" />
          <path d="M42 46 50 15 58 46 50 54Z" fill="#ffefd0" />
          <path d="M50 54V15l8 31Z" fill="currentColor" />
        </g>
      ))}
    </svg>
  );
}

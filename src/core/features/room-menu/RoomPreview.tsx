import type { RoomDefinition } from "@/sdk/types";
import { ModuleErrorBoundary } from "../../ModuleErrorBoundary";

export function RoomPreview({ room }: { room: RoomDefinition }) {
  const Preview = room.map?.Preview;
  const fallback = <MapCabin room={room} />;
  if (!Preview) return fallback;
  return (
    <ModuleErrorBoundary moduleSlug={room.slug} mode="ui" fallback={fallback}>
      <Preview />
    </ModuleErrorBoundary>
  );
}

function Fir({ x, y, scale }: { x: number; y: number; scale: number }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${scale})`}>
      <path d="M0 0v-11" stroke="#643d27" strokeWidth="4" />
      <path d="M0-51-12-27l5-2-10 16 8-2-11 13Q0 4 20-2L9-15l8 2L7-29l5 2Z" fill="#235245" stroke="#143e38" />
      <path d="m0-51-10 20 9-4 8 3ZM-8-25l-7 10 14-6 12 4-9-8-4 2Z" fill="#fff9e7" />
    </g>
  );
}

// A tiny woodcut for rooms without their own art. Keep the livery stable across visits.
function MapCabin({ room }: { room: RoomDefinition }) {
  const seed = Array.from(room.slug).reduce((sum, c) => sum + c.charCodeAt(0), 0);
  const paint = ["#785279", "#a74731", "#386483", "#a73548", "#29786e"][seed % 5];
  const roof = seed % 3;
  return (
    <svg viewBox="0 0 160 110" strokeLinecap="round" strokeLinejoin="round">
      <path d="M22 78C18 32 48 6 80 6s62 26 58 72Z" fill={room.skyColor ?? "#324c61"} stroke="#cf9c51" strokeWidth="3" />
      <g fill="#ffe4a1">
        <circle cx="55" cy="26" r="8" />
        <path d="m90 11 1 4 4 1-4 1-1 4-1-4-4-1 4-1zm30 24 1 5 4 1-4 1-1 5-1-5-4-1 4-1zM36 40h3v3h-3zm35-24h2v2h-2z" />
      </g>
      <path d="M23 66 49 40l20 15 32-23 36 34v14H23Z" fill="#fff9e8" opacity=".35" />
      <path d="M12 83q2-16 33-12 34-15 75-2 28 2 29 15c-1 13-37 19-70 19S14 96 12 83Z" fill="#fff9e8" stroke="#ab7840" strokeWidth="1.5" />
      <path d="M29 85q49-15 106-1-35 15-106 1" fill="#c2d5cc" />
      <Fir x={35} y={80} scale={0.78} />
      <Fir x={125} y={80} scale={1} />
      <g stroke="#563423" strokeWidth="2">
        <path d="M48 85V53h64v32Z" fill="#eaba79" />
        {roof === 0 ? (
          <>
            <path d="M40 56l12-17h56l12 17Z" fill={paint} />
            <path d="M67 55V32h26v23Z" fill="#eaba79" />
            <path d="M62 33 80 12 98 33Z" fill={paint} />
            <path d="m62 31 18-21 18 21" stroke="#fff8e4" strokeWidth="4" fill="none" />
          </>
        ) : roof === 1 ? (
          <>
            <path d="M53 53V35h54v18" fill={paint} />
            <path d="M80 36V15l19 6-19 6" fill="#edb350" />
            <path d="M40 56l12-16h56l12 16Z" fill={paint} />
            <path d="m51 55 8-14h8l-5 14zm47 0-5-14h8l8 14Z" fill="#fff4d4" stroke="none" />
          </>
        ) : (
          <>
            <path d="M99 51V28h9v23" fill="#bb6d4b" />
            <path d="M97 28h13" stroke="#fff5db" strokeWidth="4" />
            <path d="M40 56 80 23 120 56Z" fill={paint} />
            <path d="M39 53 80 20 121 53" fill="none" stroke="#fff8e4" strokeWidth="5" />
          </>
        )}
        <path d="M72 86V69a8 8 0 0 1 16 0v17z" fill={paint} />
        <path d="M53 62h13v15H53zM94 62h13v15H94z" fill="#ffe692" />
        <path d="M59.5 62v15m41-15v15M53 69h13m28 0h13" strokeWidth="1.2" />
        <circle cx="80" cy="46" r="9" fill="#fff1c4" />
      </g>
      <text x="80" y="50" fontSize="12" textAnchor="middle" fontWeight="bold" fill="#582e20">{room.title[0]}</text>
      <circle cx="84" cy="75" r="1.5" fill="#ffe692" />
      <path d="M76 87h9q-4 5 17 13l-17 2q-18-7-9-15" fill="#e3bb84" />
      <Fir x={seed % 2 ? 115 : 44} y={91} scale={0.53} />
    </svg>
  );
}

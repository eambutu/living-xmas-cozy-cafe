"use client";

import { MapEmblem } from "../tavern/MapEmblem";
import { defineRoom, FirstPersonOnly, Precipitation, Scenery, WallLightSwitch, WinterSky } from "@sdk";
import { TavernGate } from "../town-square/Gate";
import { SkatingRinkLighting } from "./Lighting";
import { PickupHockey } from "./Hockey";
import { colliders, DOOR, DOOR_YAW, seats, surfaces, SWITCH } from "./layout";
import { SkateHire, SkaterEffects, useSkaters } from "./Rink";
import { skatingRink, skatingRinkAccents, skatingRinkLights, squareLane } from "./scenery";

function SkatingRinkRoom() {
  const skating = useSkaters();
  return (
    <>
      <FirstPersonOnly fallback={<group position={[0, -6, -32]}><WinterSky width={150} height={40} /></group>}>
        <WinterSky radius={60} />
        <Scenery build={squareLane} outdoor shadows={false} />
      </FirstPersonOnly>
      <Scenery build={skatingRink} outdoor />
      <Scenery build={skatingRinkLights} overhead shadows={false} />
      <Scenery build={skatingRinkAccents} shadows={false} />
      <PickupHockey />
      <WallLightSwitch position={SWITCH} />
      <SkateHire {...skating} />
      <SkaterEffects skaters={skating.skaters} />
      <Precipitation snowy position={[0, 3.75, 0]} size={[26, 7.5, 20]} count={1100} />
    </>
  );
}

function IceSkate() {
  return (
    <MapEmblem title="Ice skate">
      <path d="M54 73v17m49-17v17" strokeWidth="9" />
      <path d="M34 91h78q15 0 19-12l3 4q-3 15-21 15H34Z" fill="#a8cfda" strokeWidth="3" />
      <path d="M40 16h44q-1 27 22 33 23 5 21 21H38q7-26 2-54Z" />
      <path d="M39 69h88v9H76l-9-4v6H39Z" fill="#996044" />
      <rect x="35" y="10" width="52" height="18" rx="5" fill="#c84040" />
      <path d="m85 35-15 3m20 6-14 5m25 1-11 9" stroke="#286664" strokeWidth="6" />
      <path d="M47 62h17L47 46Z" fill="#94c5c6" stroke="none" />
    </MapEmblem>
  );
}

export default defineRoom({
  slug: "skating-rink",
  map: { Preview: IceSkate },
  title: "Snowy Skating Rink",
  description:
    "Lace up at the hire stall, join pickup hockey on the ice, or watch from the benches.",
  hint:
    "Lace up skates at the hire stall, then glide onto the rink. Skaters carve blade tracks and kick up ice spray on sharp turns and sudden stops.",
  spawnPosition: [0, 0, 5.4],
  bounds: { minX: -10, maxX: 10, minZ: -7.2, maxZ: 7.8 },
  Lighting: SkatingRinkLighting,
  colliders,
  surfaces,
  seats,
  ambientColor: "#ffe6cf",
  skyColor: "#24305e",
  portals: [
    {
      id: "to-town-square",
      label: "Snowy Town Square",
      position: DOOR,
      rotationY: DOOR_YAW,
      targetRoomSlug: "town-square",
      Component: TavernGate,
    },
  ],
  Component: SkatingRinkRoom,
});

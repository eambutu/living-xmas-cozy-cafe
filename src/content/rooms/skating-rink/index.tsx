"use client";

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

export default defineRoom({
  slug: "skating-rink",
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

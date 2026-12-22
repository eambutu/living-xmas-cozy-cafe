"use client";

import { defineRoom, WallLightSwitch } from "@sdk";
import { Interior } from "./Interior";
import { Lounge } from "./Lounge";
import { BrassLighter, Candle, CandleTextures, LighterStand } from "./Candles";
import { Hearth } from "./Hearth";
import { TavernLighting } from "./Lighting";
import { alcove, lighterStand, mantelCandles, obstacles, origin, seats, servingSpots, tableCandles } from "./layout";
import { Hatch } from "../basement/Stairwell";

function TavernRoom() {
  return (
    <>
      <Interior />
      <WallLightSwitch position={[0.9, 1.84, -6.63]} />
      <Lounge />
    </>
  );
}

export default defineRoom({
  slug: "tavern",
  title: "The Hearth & Mug Tavern",
  hint: "Settle into a chair and pick a seated activity.",
  description:
    "Order cocoa, chat nearby or suggest a room with /change in chat. Follow projects with /factory.",
  spawnPosition: [0, 0, 0.65],
  bounds: { minX: -15.2, maxX: 6.8, minZ: -5.8, maxZ: 12.6 },
  Lighting: TavernLighting,
  hearth: { position: origin(alcove), Component: Hearth, candles: mantelCandles },
  candleKit: {
    placements: tableCandles, stand: lighterStand, Textures: CandleTextures,
    Candle, LighterStand, Lighter: BrassLighter,
  },
  servingSpots,
  obstacles,
  seats,
  interactableObstacles: {
    "cafe-cat": [{ x: 0, z: 0, radius: 0.54 }],
    "record-player": [{ x: 0, z: 0, width: 1.2, depth: 0.58, rotationY: 0.34 }],
  },
  ambientColor: "#ffe3ce",
  skyColor: "#633826",
  portals: [
    {
      id: "to-basement",
      label: "Basement Hatch",
      position: [7.6, 0, 11.45],
      rotationY: -Math.PI / 2,
      targetRoomSlug: "basement",
      Component: Hatch,
    },
    {
      id: "to-town-square",
      label: "Snowy Town Square",
      position: [-0.4, 0, -6.66],
      rotationY: 0,
      targetRoomSlug: "town-square",
      comingSoonPrompt:
        'Add a new outdoor 3D room at src/content/rooms/town-square/index.tsx using defineRoom() with snow-covered pine trees, warm streetlamps, a frozen pond, and a portal back to "tavern".',
    },
    {
      id: "to-arcade",
      label: "Backroom Arcade",
      position: [7.6, 0, -1.75],
      rotationY: -Math.PI / 2,
      targetRoomSlug: "arcade",
      comingSoonPrompt:
        "Add a cozy retro arcade room at src/content/rooms/arcade/index.tsx using defineRoom(), plus a playable mini-game interactable in src/content/interactables/ with a Supabase leaderboard via usePersistentState().",
    },
  ],
  Component: TavernRoom,
});

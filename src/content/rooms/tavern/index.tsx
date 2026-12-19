"use client";

import { defineRoom } from "@sdk";
import { Interior } from "./Interior";
import { Lounge } from "./Lounge";

function TavernRoom() {
  return (
    <>
      <Interior />
      <Lounge />
    </>
  );
}

export default defineRoom({
  slug: "tavern",
  title: "The Hearth & Mug Tavern",
  description:
    "A warm winter hangout—order cocoa at the bar, chat nearby, or open a PR to build a new room.",
  spawnPosition: [0, 0, 0.65],
  bounds: { minX: -6.8, maxX: 6.8, minZ: -5.8, maxZ: 4.6 },
  ambientColor: "#ffe3ce",
  skyColor: "#633826",
  portals: [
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

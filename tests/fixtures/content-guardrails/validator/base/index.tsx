import { defineRoom } from "@sdk";
import "./case";

function FixtureRoom() {
  return null;
}

export default defineRoom({
  slug: "fixture-room",
  title: "Fixture Room",
  description: "Guardrail fixture.",
  spawnPosition: [0, 0, 0],
  bounds: { minX: -2, maxX: 2, minZ: -2, maxZ: 2 },
  Component: FixtureRoom,
});

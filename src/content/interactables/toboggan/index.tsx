"use client";

import { defineInteractable, paint, Scenery, usePainting, type Model } from "@sdk";
import { Play } from "../../rooms/arcade/play";
import { createGame } from "./game";
import { attract, drawSnapshot } from "./slope";

const title = "Toboggan Run";
const yaw = -0.34;

function trailhead(m: Model) {
  m.shadow(0, 0, 2.2, 1.15);
  for (const side of [-1, 1]) {
    const x = side * 0.68;
    m.add("box", "#633826", [x, 0.77, -0.28], [0.12, 1.54, 0.12]);
    m.add("drift", "#e8f4ff", [x, 0.04, -0.28], [0.38, 0.16, 0.32]);
    m.add("bulb", "#ffdc91", [x, 1.65, -0.28], [0.1, 0.14, 0.1]);
    m.add("haze", "#ff9d4e", [x, 1.65, -0.15], [0.72, 0.72, 1]);
    const z = side * 0.27 + 0.17;
    m.add("box", "#b13d35", [0, 0.09, z], [1.6, 0.09, 0.065]);
    m.rod("#b13d35", [0.76, 0.09, z], [0.97, 0.43, z], 0.05);
    for (const dx of [-0.54, 0.54]) {
      m.add("box", "#633826", [dx, 0.22, z], [0.09, 0.22, 0.065]);
    }
  }
  for (let i = 0; i < 5; i++) {
    const z = i * 0.13 - 0.09;
    m.add("box", "#cb8b51", [0, 0.35, z], [1.6, 0.07, 0.11]);
    m.add("box", "#cb8b51", [0.9, 0.45, z], [0.34, 0.07, 0.11], [0, 0, 0.83]);
  }
  m.add("box", "#633826", [0, 1.15, -0.22], [1.92, 0.61, 0.12]);
  m.add("drift", "#e8f4ff", [0, 1.46, -0.22], [1, 0.09, 0.16]);
}

function trailSign() {
  return paint(768, 216, c => {
    c.fillStyle = "#234b40";
    c.fillRect(0, 0, 768, 216);
    c.strokeStyle = "#e5bd79";
    c.lineWidth = 6;
    c.strokeRect(8, 8, 752, 200);
    c.textAlign = "center";
    c.fillStyle = "#fff3d7";
    c.font = "bold 92px serif";
    c.fillText(title, 384, 110);
    c.font = "bold 40px sans-serif";
    c.fillStyle = "#ffdc91";
    c.fillText("◆   500 m   ·   1–2 riders   ◆", 384, 171);
  });
}

function Sled() {
  const sign = usePainting(trailSign);
  return (
    <group rotation-y={yaw}>
      <Scenery build={trailhead} outdoor />
      <mesh position={[0, 1.15, -0.155]}>
        <planeGeometry args={[1.84, 0.52]} />
        <meshBasicMaterial map={sign} />
      </mesh>
    </group>
  );
}

export default defineInteractable({
  slug: "toboggan",
  roomSlug: "town-square",
  title,
  promptLabel: "Ride the toboggan",
  hint: "Find the red sled north of the pond for a solo or two-player downhill run.",
  position: [3.25, 0, -2.55],
  colliders: [{ x: 0, z: 0, width: 2, depth: 0.95, rotationY: yaw }],
  interactionRadius: 2.35,
  cue: { anchor: [0, 1.9, 0], radii: [1.14, 0.72] },
  Component: Sled,
  Overlay: props => (
    <Play {...props} title={title} eyebrow="Snowy Town Square" maxPlayers={2} multiplayerMode="versus"
      createGame={createGame} attract={attract} drawSnapshot={drawSnapshot}
      hint="Steer through the gaps for 10 points or catch a gold bell for 30. Most points at 500 m wins!" />
  ),
});

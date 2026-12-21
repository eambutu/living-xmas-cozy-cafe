"use client";

import { defineInteractable, type Model } from "@sdk";
import { button, Cabinet, shell } from "../../rooms/arcade/cabinet";
import { Play } from "../../rooms/arcade/play";
import { attract, createGame, drawSnapshot, emblem } from "../../rooms/arcade/breakout";

const title = "Snowball Breakout";

function build(m: Model) {
  shell(m, "#195547", "#329b92", "#97ffef");
  m.add("cushion", "#dcffff", [0, 2.37, 0], [1.17, 0.105, 1.02]);
  for (let i = -4; i <= 4; i++) {
    const length = 0.065 + Math.abs(i) * 0.019 + (i % 2 === 0 ? 0.04 : 0);
    m.add("cone", "#a5f6ff", [i * 0.13, 2.37 - length / 2, 0.51], [0.054, length, 0.05], [Math.PI, 0, 0]);
    m.add("drift", "#eeffff", [i * 0.13, 2.36, 0.47], [0.09, 0.065, 0.09]);
  }
  m.add("drum", "#197675", [0, 2.44, 0], [0.22, 0.1, 0.22]);
  m.add("bulb", "#82e9ff", [0, 2.65, 0], [0.23, 0.23, 0.23]);
  m.add("haze", "#76ffff", [0, 2.65, 0.17], [1.1, 1.1, 1]);
  for (let i = 0; i < 3; i++) {
    m.add("glow", "#ffffff", [0, 2.65, 0.23], [0.033, 0.32, 0.025], [0, 0, i * Math.PI / 3]);
  }
  m.add("drum", "#162e37", [-0.2, 1.11, 0.43], [0.115, 0.115, 0.115]);
  m.add("drum", "#7bddce", [-0.2, 1.18, 0.43], [0.104, 0.03, 0.104]);
  m.add("drum", "#165457", [-0.25, 1.2, 0.43], [0.029, 0.011, 0.029]);
  button(m, 0.21, "#ff955e");
}

export default defineInteractable({
  slug: "arcade-breakout",
  roomSlug: "arcade",
  title: title,
  promptLabel: "Play Snowball Breakout (1–2P Versus)",
  position: [-4.2, 0, -5.7],
  interactionRadius: 1.9,
  cue: { anchor: [0, 3.03, 0.23], radii: [0.79, 0.86] },
  Component: props => (
    <Cabinet {...props} build={build} title={title} color="#135856" maxPlayers={2}
      attract={attract} drawSnapshot={drawSnapshot} emblem={emblem} />
  ),
  Overlay: props => (
    <Play {...props} title={title} maxPlayers={2} multiplayerMode="versus"
      createGame={createGame} attract={attract} drawSnapshot={drawSnapshot}
      hint="Bank shots off your paddle. Outlast your rival or rack up the top score." />
  ),
});

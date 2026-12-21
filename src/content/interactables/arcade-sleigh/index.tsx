"use client";

import { defineInteractable, type Model } from "@sdk";
import { Cabinet, shell, sides } from "../../rooms/arcade/cabinet";
import { Play } from "../../rooms/arcade/play";
import { attract, createGame, drawSnapshot, emblem } from "../../rooms/arcade/sleigh";

const title = "Starlight Sleigh";

function build(m: Model) {
  shell(m, "#292b62", "#5669ad", "#76ddff");
  for (const side of sides) {
    const bank = side * 0.33;
    m.add("cushion", "#394187", [side * 0.56, 1.69, -0.03], [0.16, 1.55, 0.65], [-0.32, 0, -bank]);
    m.add("glow", "#93efff", [side * 0.59, 1.76, 0.283], [0.061, 1.47, 0.04], [-0.32, 0, -bank]);
    m.add("box", "#e6b457", [side * 0.28, 2.4, 0.12], [0.56, 0.075, 0.13], [0, 0, bank]);
    m.add("drum", "#141b31", [side * 0.23, 1.12, 0.45], [0.089, 0.09, 0.089]);
    m.add("cushion", "#182045", [side * 0.23, 1.23, 0.45], [0.09, 0.25, 0.105], [0.21, 0, bank]);
    m.add("bulb", "#75deff", [side * 0.2, 1.35, 0.47], [0.042, 0.03, 0.052]);
  }
  m.add("bulb", "#ffcc36", [0, 2.59, 0.16], [0.17, 0.17, 0.09]);
  for (let i = 0; i < 5; i++) {
    const angle = i * 2 * Math.PI / 5;
    m.add("cone", "#ffd65a", [-0.19 * Math.sin(angle), 2.59 + 0.19 * Math.cos(angle), 0.16],
      [0.134, 0.31, 0.076], [0, 0, angle]);
  }
  m.add("haze", "#ffbf28", [0, 2.59, 0.29], [1.24, 1.24, 1]);
}

export default defineInteractable({
  slug: "arcade-sleigh",
  roomSlug: "arcade",
  title: title,
  promptLabel: "Play Starlight Sleigh (1–2P Versus)",
  position: [1, 0, -5.7],
  interactionRadius: 1.9,
  cue: { anchor: [0, 3.03, 0.23], radii: [0.79, 0.86] },
  Component: props => (
    <Cabinet {...props} build={build} title={title} color="#303878" maxPlayers={2}
      attract={attract} drawSnapshot={drawSnapshot} emblem={emblem} />
  ),
  Overlay: props => (
    <Play {...props} title={title} maxPlayers={2} multiplayerMode="versus"
      createGame={createGame} attract={attract} drawSnapshot={drawSnapshot}
      hint="Race for stars and dodge pines and drifts. Last sleigh flying wins." />
  ),
});

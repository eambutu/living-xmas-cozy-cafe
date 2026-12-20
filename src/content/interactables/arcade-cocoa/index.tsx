"use client";

import { defineInteractable, type Model } from "@sdk";
import { button, Cabinet, shell, sides } from "../../rooms/arcade/cabinet";
import { Play } from "../../rooms/arcade/play";
import { attract, createGame, drawSnapshot, emblem } from "../../rooms/arcade/cocoa";

const title = "Cocoa Catch";

function build(m: Model) {
  shell(m, "#b32e30", "#d5974f", "#ffb64a");
  const copper = "#d37940";
  m.add("ball", copper, [0, 2.38, -0.01], [0.33, 0.31, 0.33]);
  m.add("drum", "#f8ba60", [0, 2.39, 0], [0.365, 0.07, 0.365]);
  m.add("ball", "#ffdc91", [0, 2.72, 0], [0.069, 0.07, 0.069]);
  for (const side of sides) {
    m.rod(copper, [side * 0.25, 2.49, 0], [side * 0.42, 2.55, 0], 0.035);
    m.rod(copper, [side * 0.42, 2.55, 0], [side * 0.42, 2.43, 0], 0.035);
    m.rod("#edbb79", [side * 0.44, 1.09, 0.56], [side * 0.44, 1.17, 0.56], 0.022);
  }
  m.rod("#edbb79", [-0.44, 1.17, 0.56], [0.44, 1.17, 0.56], 0.024);
  for (let i = -4; i <= 4; i++) {
    const stripe = i % 2 === 0 ? "#d33e30" : "#fff1c6";
    m.add("box", stripe, [i * 0.12, 2.0, 0.385], [0.12, 0.065, 0.31], [0.25, 0, 0]);
    m.add("ball", stripe, [i * 0.12, 1.957, 0.53], [0.06, 0.06, 0.04]);
  }
  m.add("mug", "#fff0ba", [0, 1.18, 0.417], [0.49, 0.49, 0.49]);
  m.add("ring", "#fff0ba", [0.095, 1.18, 0.42], [0.048, 0.05, 0.057]);
  m.add("drum", "#502013", [0, 1.24, 0.417], [0.081, 0.012, 0.081]);
  button(m, -0.27, "#ffdf82");
  button(m, 0.27, "#ff9162");
}

export default defineInteractable({
  slug: "arcade-cocoa",
  roomSlug: "arcade",
  title: title,
  promptLabel: "Play Cocoa Catch (1–2P Co-op)",
  position: [-1.6, 0, -5.7],
  interactionRadius: 1.9,
  cue: { anchor: [0, 3.03, 0.23], radii: [0.79, 0.86] },
  Component: props => (
    <Cabinet {...props} build={build} title={title} color="#892b26" maxPlayers={2}
      attract={attract} drawSnapshot={drawSnapshot} emblem={emblem} />
  ),
  Overlay: props => (
    <Play {...props} title={title} maxPlayers={2} multiplayerMode="coop"
      createGame={createGame} attract={attract} drawSnapshot={drawSnapshot}
      hint="Catch treats together and dodge blue ice. Three slips end the round." />
  ),
});

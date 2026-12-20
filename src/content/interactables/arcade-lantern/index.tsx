"use client";

import { defineInteractable, type Model } from "@sdk";
import { button, Cabinet, shell, sides } from "../../rooms/arcade/cabinet";
import { Play } from "../../rooms/arcade/play";
import { attract, createGame, drawSnapshot, emblem } from "../../rooms/arcade/lantern";

const title = "Lantern Trail";

function build(m: Model) {
  shell(m, "#783f2c", "#c5864f", "#ffa2b7");
  const walnut = "#46202a";
  for (const side of sides) {
    m.add("box", walnut, [side * 0.29, 2.36, 0], [0.68, 0.09, 1.02], [0, 0, side * 0.1]);
    m.add("glow", "#ffadbe", [side * 0.29, 2.35, 0.52], [0.67, 0.037, 0.03], [0, 0, side * 0.1]);
    m.add("glow", "#f9919c", [side * 0.517, 1.54, 0.075], [0.042, 0.86, 0.54]);
    for (let i = 0; i < 6; i++) {
      m.add("box", walnut, [side * 0.55, 1.135 + i * 0.16, 0.085], [0.048, 0.032, 0.6]);
    }
    for (let i = 0; i < 4; i++) {
      m.add("box", walnut, [side * 0.55, 1.55, -0.2 + i * 0.19], [0.05, 0.87, 0.036]);
    }
    m.add("box", walnut, [side * 0.517, 1.52, 0.426], [0.044, 0.92, 0.044], [-0.18, 0, 0]);
  }
  m.add("bulb", "#ffa088", [0, 2.59, 0], [0.215, 0.282, 0.215]);
  for (let i = -4; i <= 4; i++) {
    const radius = 0.217 * Math.sqrt(1 - (i * 0.21) ** 2);
    m.add("drum", Math.abs(i) === 4 ? walnut : "#bf5353", [0, 2.59 + i * 0.059, 0],
      [radius, Math.abs(i) === 4 ? 0.06 : 0.009, radius]);
  }
  m.add("haze", "#ff648e", [0, 2.59, 0.21], [1.32, 1.32, 1]);
  m.add("drum", walnut, [-0.18, 1.115, 0.43], [0.105, 0.053, 0.105]);
  m.add("drum", "#e3af44", [-0.18, 1.2, 0.43], [0.023, 0.18, 0.023]);
  m.add("ball", "#ffcb56", [-0.18, 1.31, 0.43], [0.085, 0.085, 0.085]);
  button(m, 0.19, "#ff799b");
}

export default defineInteractable({
  slug: "arcade-lantern",
  roomSlug: "arcade",
  title: title,
  promptLabel: "Play Lantern Trail (1–2P Versus)",
  position: [3.6, 0, -5.7],
  interactionRadius: 1.9,
  cue: { anchor: [0, 3.03, 0.23], radii: [0.79, 0.86] },
  Component: props => (
    <Cabinet {...props} build={build} title={title} color="#762847" maxPlayers={2}
      attract={attract} drawSnapshot={drawSnapshot} emblem={emblem} />
  ),
  Overlay: props => (
    <Play {...props} title={title} fourWay maxPlayers={2} multiplayerMode="versus"
      createGame={createGame} attract={attract} drawSnapshot={drawSnapshot}
      hint="Gather mochi and bells. Outlast your rival without hitting walls or trails." />
  ),
});

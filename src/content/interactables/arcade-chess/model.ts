import type { Model } from "@sdk";
import { isWhite } from "./chess";

const brass = "#e7ad51";

function carving(m: Model, piece: string) {
  const wood = isWhite(piece) ? "#fff3ce" : "#281b23";
  const kind = piece.toLowerCase();
  m.add("drum", wood, [0, 0.012, 0], [0.048, 0.024, 0.048]);
  m.add("drum", brass, [0, 0.027, 0], [0.039, 0.008, 0.039]);
  m.add("pot", wood, [0, 0.057, 0], [0.034, 0.056, 0.034], [Math.PI, 0, 0]);
  if (kind === "n") {
    m.add("cushion", wood, [-0.01, 0.104, 0], [0.054, 0.1, 0.054], [0, 0, 0.28]);
    m.add("cushion", wood, [0.01, 0.125, 0], [0.084, 0.042, 0.05], [0, 0, -0.32]);
  } else if (kind === "r") {
    m.add("drum", wood, [0, 0.089, 0], [0.044, 0.03, 0.044]);
    for (const x of [-0.022, 0.022]) for (const z of [-0.022, 0.022]) {
      m.add("box", wood, [x, 0.112, z], [0.025, 0.023, 0.025]);
    }
  } else if (kind === "k" || kind === "q") {
    m.add("pot", wood, [0, 0.117, 0], [0.042, 0.07, 0.042]);
    m.add("drum", brass, [0, 0.151, 0], [0.044, 0.012, 0.044]);
    if (kind === "q") m.add("ball", wood, [0, 0.171, 0], [0.031, 0.031, 0.031]);
    else {
      m.add("box", wood, [0, 0.19, 0], [0.023, 0.073, 0.023]);
      m.add("box", wood, [0, 0.2, 0], [0.066, 0.023, 0.023]);
    }
  } else {
    m.add("ball", wood, [0, 0.097, 0], [0.038, kind === "b" ? 0.065 : 0.036, 0.038]);
    if (kind === "b") m.add("ball", brass, [0, 0.165, 0], [0.015, 0.015, 0.015]);
  }
}

export function chessboard(m: Model, board: string) {
  m.add("cushion", "#542c20", [0, 1.035, 0], [1.08, 0.06, 1.08]);
  m.add("box", brass, [0, 1.066, 0], [1.006, 0.008, 1.006]);
  for (let i = 0; i < 64; i++) {
    const file = i % 8, row = Math.floor(i / 8);
    const x = (file - 3.5) * 0.12, z = (row - 3.5) * 0.12;
    m.add("box", (file + row) % 2 ? "#386351" : "#f5ce90", [x, 1.077, z], [0.12, 0.014, 0.12]);
    if (board[i] !== ".") m.group([x, 1.084, z], file < 4 ? 0 : Math.PI, () => carving(m, board[i]));
  }
}

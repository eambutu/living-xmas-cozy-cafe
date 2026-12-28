// Five lanes. Each six-gate leg returns the bell to centre so it can
// be mirrored independently without breaking the one-lane route.
const gates = [
  "T.B.R", ".BL..", "B..ST", ".BR..", "L.B.T", ".SB.R",
  "RB.T.", "B.L.S", ".B.TR", "LSB..", ".T.BR", "R.BL.",
  "S.LBT", ".RT.B", "TL.B.", ".RBSL", "TB.RS", "L.BTR",
  "RBT.S", "BST.R", "TB.LS", "S.BRT", "LR.BT", "TSBL.",
];

export const spacing = 20;
export const finish = (gates.length + 1) * spacing;
const mirrored = gates.map(row => row.split("").reverse().join(""));

export function gate(index: number, route: number) {
  return route & (1 << Math.floor(index / 6)) ? mirrored[index] : gates[index];
}

export interface Rider {
  lane: number;
  lean: number;
  points: number;
  lastGain: number;
}

export interface Run {
  route: number;
  distance: number;
  red: Rider;
  blue: Rider | null;
}

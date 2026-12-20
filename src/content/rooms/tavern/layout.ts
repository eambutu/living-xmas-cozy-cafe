import type { CandlePlacement, Footprint, Seat, Vec3 } from "@sdk";
import { BistroChair, WindowStool } from "./Seating";

// The same axes place the instanced scenery, cushions and collision shapes.
export const sofas = [
  { id: "reading", x: -5.32, z: -1.07, rotationY: 0.165, count: 3, cushionWidth: 1.45, viewAngle: 0 },
  { id: "hearth", x: 6.54, z: 2.73, rotationY: -1.71, count: 2, cushionWidth: 1.58, viewAngle: -0.53 },
].map(({ count, ...sofa }) => ({
  ...sofa,
  width: count * sofa.cushionWidth + 0.64, // two armrests
  depth: 1.5,
  cushions: Array.from({ length: count }, (_, i) => (i - (count - 1) / 2) * sofa.cushionWidth),
}));
export const tables = [
  { id: "west", x: -4.35, z: 4.25, rotationY: -0.23 },
  { id: "east", x: 2.72, z: 2.73, rotationY: 0.57 },
];
export const chairOffset = 1.57;
export const coffeeTable = { x: -4.47, z: 1.4, rotationY: 0.165 };
// Styles are personal. A raised alcove gives the library, ficus and hearth
// the same physical boundary, even when two guests see different decor.
export const alcove = { x: -2.48, z: -5.02, rotationY: 0.08, width: 2.46, depth: 1.62 };
export const tree = { x: -6.78, z: -3.09, radius: 0.94 };
export const cornerPlant = { x: 6.92, z: 0.25, radius: 0.52 };
export const ledge = { x: -5.61, z: -5.781, width: 3.52, depth: 0.917 };
export const windowStools = [-5.92, -4.51].map((x, i) => ({
  Component: WindowStool,
  lookTarget: [x, 1.18, ledge.z] as Vec3,
  id: "window-" + i, x, z: -4.63, height: 0.8, rotationY: Math.PI, viewAngle: 0.69,
}));
export const plants = [
  { x: -7.28, z: 2.14, scale: 0.88, color: "#fff0cb" },
  { x: 0.615, z: -6.21, scale: 0.55, color: "#b9663c" },
];
export const pillars = [-7.85, -1.5, 0.7, 7.82];

export function origin({ x, z }: { x: number; z: number }): Vec3 {
  return [x, 0, z];
}

export function offset(center: { x: number; z: number; rotationY: number }, right: number, front: number) {
  const cos = Math.cos(center.rotationY);
  const sin = Math.sin(center.rotationY);
  return { x: center.x + cos * right + sin * front, z: center.z - sin * right + cos * front };
}

// The middle of each table stays clear for the centerpiece and books.
export const servingSpots: Record<string, Vec3> = {};
function spot(id: string, point: { x: number; z: number }, height: number) {
  servingSpots[id] = [point.x, height, point.z];
}
for (const table of tables) {
  spot(table.id + "-left", offset(table, -0.54, -0.08), 1.05);
  spot(table.id + "-right", offset(table, 0.54, -0.08), 1.05);
  spot(table.id + "-front", offset(table, 0, 0.51), 1.05);
}
spot("coffee-left", offset(coffeeTable, -0.83, 0.12), 0.728);
spot("coffee-right", offset(coffeeTable, 0.89, -0.11), 0.728);
windowStools.forEach(({ id, x }) => spot(id, { x, z: ledge.z }, 1.18));

const chairs = tables.flatMap((table) =>
  [-1, 1].map((side) => ({
    id: table.id + (side < 0 ? "-left" : "-right"),
    ...offset(table, side * chairOffset, 0),
    height: 0.8,
    rotationY: table.rotationY - side * 1.47,
    Component: BistroChair,
    lookTarget: [table.x, 1.05, table.z] as Vec3,
    viewAngle: -side * 0.35,
  })),
);

export const seats: Seat[] = [
  ...windowStools,
  ...chairs,
  ...sofas.flatMap((sofa) =>
    sofa.cushions.map((x) => ({
      id: sofa.id + (x === 0 ? "-center" : x < 0 ? "-left" : "-right"),
      ...offset(sofa, x, 0.32),
      height: 0.64,
      lookTarget: (sofa.id === "reading"
        ? [coffeeTable.x, 0.728, coffeeTable.z]
        : [tables[1].x, 1.05, tables[1].z]) as Vec3,
      rotationY: sofa.rotationY - Math.sign(x) * 0.15,
      backrest: {
        width: sofa.cushionWidth, height: 0.97, depth: 0.419, setback: 0.703,
        tilt: -0.155, rotationY: sofa.rotationY,
      },
      viewAngle: sofa.viewAngle,
    })),
  ),
];

export const obstacles: Footprint[] = [
  ...sofas,
  ...tables.map((table) => ({ ...table, radius: 1.02 })),
  ...chairs.map((chair) => ({ ...chair, radius: 0.42 })),
  { ...coffeeTable, width: 2.56, depth: 1.08 },
  alcove,
  tree,
  cornerPlant,
  ledge,
  ...windowStools.map((stool) => ({ ...stool, radius: 0.35 })),
  ...plants.map(({ x, z, scale }) => ({ x, z, radius: scale * 0.45 })),
  ...pillars.map((x) => ({ x, z: -6.78, width: 0.24, depth: 0.26 })),
  // The side wall posts and paneling sit outside the room bounds.
];

type Surface = { x: number; z: number; rotationY: number };

function on(surface: Surface, right: number, y: number, front: number): Vec3 {
  const { x, z } = offset(surface, right, front);
  return [x, y, z];
}

export const lighterStand = on(tables.find(table => table.id === "east")!, 0.54, 1.05, 0.54);
export const tableCandles: CandlePlacement[] = tables.map(table => ({
  wick: table.id === "east" ? "east" : "west",
  position: on(table, 0.08, 1.05, -0.18),
  height: 0.48,
}));
tableCandles.push({
  wick: "coffee", position: on({ ...coffeeTable, rotationY: coffeeTable.rotationY + 0.26 }, 0.35, 0.73, -0.123), height: 0.34,
});

export const mantelCandles: CandlePlacement[] = [];
for (const side of [-1, 1]) {
  const y = 0.22 + 2.49 * 0.85;
  mantelCandles.push(
    { wick: side < 0 ? "mantel-left" : "mantel-right", position: on(alcove, side * 0.96, y, 0.14), height: 0.4 },
    { wick: side < 0 ? "mantel-left-short" : "mantel-right-short", position: on(alcove, side * 0.59, y, 0.25), height: 0.26 },
  );
}

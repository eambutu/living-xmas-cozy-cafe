import { tavernGapSpots as gapSpots, tavernSurfaces as surfaces, type CandlePlacement, type Footprint, type Seat, type Vec3 } from "@sdk";
import { BistroChair, FloorCushion, WindowStool } from "./Seating";

// The same axes place the instanced scenery, cushions and collision shapes.
export const { tables, coffeeTable, hearthTable, teaTable, ledge, communal, places } = surfaces;
export const bay = { x: ledge.x, left: -11.05, right: -1.75, width: 9.3 };
export const sofas = [
  { id: "reading", table: coffeeTable, x: -12.13, z: 6.28, rotationY: 0, count: 3, cushionWidth: 1.45, viewAngle: 0.21 },
  { id: "corner", table: coffeeTable, x: -15.09, z: 8.98, rotationY: Math.PI / 2, count: 2, cushionWidth: 1.49, viewAngle: 0.65 },
  { id: "hearth", table: tables[1], x: 6.54, z: 2.73, rotationY: -1.71, count: 2, cushionWidth: 1.58, viewAngle: -0.53 },
  { id: "fireside", table: hearthTable, x: -15.12, z: -1.38, rotationY: 1.91, count: 1, cushionWidth: 1.25, viewAngle: 0.68 },
  { id: "embers", table: hearthTable, x: -10.69, z: -1.27, rotationY: -1.95, count: 1, cushionWidth: 1.25, viewAngle: -0.28 },
  { id: "tea", table: teaTable, x: 4, z: 6.92, rotationY: 0, count: 2, cushionWidth: 1.52, viewAngle: -0.15 },
].map(({ count, ...sofa }) => ({
  ...sofa,
  width: count * sofa.cushionWidth + 0.64,
  depth: 1.5,
  cushions: Array.from({ length: count }, (_, i) => (i - (count - 1) / 2) * sofa.cushionWidth),
}));
export const chairOffset = 1.57;
// The style-specific library, ficus and fireplace share a raised footprint.
export const alcove = { x: -13.54, z: -5.38, rotationY: 0.08, width: 2.46, depth: 1.62 };
export const tree = { x: -14.94, z: 3.34, radius: 0.94 };
export const bookcase = { x: -15.56, z: 6.05, width: 1.84, depth: 0.72, rotationY: Math.PI / 2 };
export const cornerPlant = { x: 6.92, z: 0.25, radius: 0.52 };
export const windowStools = surfaces.windowSeats.map((x, i) => ({
  Component: WindowStool,
  lookTarget: [x, 1.18, ledge.z] as Vec3,
  id: "window-" + i, x, z: -4.71, height: 0.8, rotationY: Math.PI, viewAngle: 0.36,
  tableEdge: -4.71 - ledge.z - ledge.depth / 2,
}));
export const plants = [
  { x: -15.61, z: -5.86, scale: 1.16, color: "#fff0cb" },
  { x: 0.615, z: -6.21, scale: 0.55, color: "#b9663c" },
  { x: 6.93, z: 7.45, scale: 1.55, color: "#bc673f" },
  { x: -9.21, z: 5.8, scale: 0.98, color: "#e5b373" },
];
export const pillars = [-16.22, -11.25, -1.5, 0.7, 7.82];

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
  spot(table.id + "-left", offset(table, -0.62, -0.08), 1.05);
  spot(table.id + "-right", offset(table, 0.62, -0.08), 1.05);
  spot(table.id + "-front", offset(table, -0.06, 0.67), 1.05);
  spot(table.id + "-back", offset(table, 0, -0.69), 1.05);
}
spot("coffee-left", offset(coffeeTable, -0.83, 0.12), 0.728);
spot("coffee-right", offset(coffeeTable, 0.89, -0.11), 0.728);
windowStools.forEach(({ id, x }) => spot(id, { x, z: ledge.z }, 1.18));
for (const [id, point] of Object.entries(gapSpots)) spot(id, point, point.height);

for (const [id, table] of [["fireside", hearthTable], ["tea", teaTable]] as const) {
  const front = table === teaTable ? -0.24 : 0;
  spot(id + "-left", offset(table, -0.88, front), 0.728);
  spot(id + "-right", offset(table, 0.88, front), 0.728);
}
const cushions = [hearthTable, teaTable].flatMap((table, i) =>
  [-1, 1].map((side) => ({
    id: (i ? "tea" : "fireside") + (side < 0 ? "-mat-left" : "-mat-right"),
    ...offset(table, side * 0.79, 1.32),
    height: 0.34,
    rotationY: table.rotationY + Math.PI + side * 0.16,
    viewAngle: i ? -0.45 : 0.5,
    Component: FloorCushion,
    lookTarget: [table.x, 0.728, table.z] as Vec3,
  })),
);

const sharedChairs = [-1, 1].flatMap((side) =>
  places.map((dx, i) => {
    const id = "oak-" + (side < 0 ? "back-" : "front-") + i;
    const x = communal.x + dx;
    spot(id, { x, z: communal.z + side * 0.51 }, 1.05);
    return {
      id, x, z: communal.z + side * 1.51,
      tableEdge: 1.51 - communal.depth / 2,
      height: 0.8,
      rotationY: side < 0 ? 0 : Math.PI,
      Component: BistroChair,
      lookTarget: [x, 1.05, communal.z] as Vec3,
      viewAngle: -Math.sign(dx) * 0.41,
    };
  }),
);

const chairs = tables.flatMap((table) =>
  [-1, 1].map((side) => ({
    id: table.id + (side < 0 ? "-left" : "-right"),
    ...offset(table, side * chairOffset, 0),
    tableEdge: chairOffset - 1.02,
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
  ...sharedChairs,
  ...cushions,
  ...sofas.flatMap((sofa) =>
    sofa.cushions.map((x) => ({
      id: sofa.id + (x === 0 ? "-center" : x < 0 ? "-left" : "-right"),
      ...offset(sofa, x, 0.32),
      height: 0.64,
      lookTarget: [sofa.table.x, sofa.table === tables[1] ? 1.05 : 0.728, sofa.table.z] as Vec3,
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
  ...[...chairs, ...sharedChairs].map((chair) => ({ ...chair, radius: 0.42 })),
  ...cushions.map((seat) => ({ ...seat, radius: 0.54 })),
  ...[coffeeTable, hearthTable, teaTable].map((table) => ({ ...table, width: 2.56, depth: 1.08 })),
  communal,
  bookcase,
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
// Reach over the communal table's chairs from either aisle.
for (const [wick, dx] of [["oak-left", -1.56], ["oak-center", 0], ["oak-right", 1.56]] as const) {
  tableCandles.push({ wick, position: [communal.x + dx, 1.05, communal.z], height: dx === 0 ? 0.46 : 0.32, reach: 2.95 });
}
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

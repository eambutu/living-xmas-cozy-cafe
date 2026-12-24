import type { Footprint, Seat, Vec3 } from "@sdk";
import { BarStool } from "../../rooms/tavern/Seating";

export const position: Vec3 = [3.94, 0, -3.7];
export const cupboard: Vec3 = [1.516, 1.22, 0];
export const workstation = { x: -0.51, z: -1.29, rotationY: -0.22 };
export const pickup = { x: -0.95, z: 0.115 };
export const machineAngle = 0.13;
export const machinePosition: Vec3 = [-1.93, 1.205, -2.63];
export const seats: Seat[] = [-1.969, -0.608].map((x, i) => ({
  Component: BarStool,
  lookTarget: [x, 1.25, 0.12],
  id: "stool-" + i, x, z: 1.35, height: 0.8, rotationY: Math.PI, viewAngle: -1.13,
}));
export const counterWidth = 6.8;
export const obstacles: Footprint[] = [
  { x: 0, z: 0, width: counterWidth, depth: 1.262 }, // counter and pastry case
  { x: 0, z: 0.69, width: 5.3, depth: 0.16 }, // brass foot rail
  { x: 0, z: -2.537, width: 6.213, depth: 1.12 }, // shelves and espresso machine
  ...seats.map(({ x, z }) => ({ x, z, radius: 0.35 })),
];

import { snowman as SNOWMAN, type Footprint, type Seat } from "@sdk";

// Y-up, 1 unit = 1 m. The Tavern's Town Square door is on its north wall, so
// the square lies north of the Tavern: guests arrive through the Tavern's back
// door on the south edge (+Z) and the follow camera looks north across the
// square toward a row of snowy shopfronts.

// Match the literal bounds required by the room validator.
export const HALF_WIDTH = 15.6;
export const SHOPS_Z = -7.35;
export const TENNIS_DOOR: [number, number, number] = [4.4, 0, SHOPS_Z + 0.16];
export const DOOR: [number, number, number] = [0, 0, 7.2];
/** Faces north into the square. */
export const DOOR_YAW = Math.PI;
/** The rink's south gate faces the square across the northeast end of the lane. */
export const RINK_DOOR: [number, number, number] = [13.2, 0, SHOPS_Z + 0.16];
export const SWITCH: [number, number, number] = [1.9, 1.84, SHOPS_Z + 0.04];

export const POND = { x: 3.3, z: 1.2, rx: 1.9, rz: 1.35 };
export const TREE = { x: -4.7, z: -2.9 };
export const GUIDE = { x: -2.05, z: -2.65, width: 2.04, depth: 0.22 };

// Keep the middle of each plot open: only the corners and notice have footprints.
export const PLOTS = [
  { x: -12, z: -3.75 },
  { x: -12, z: 3.75 },
  { x: 12, z: 3.75 },
].map(({ x, z }) => ({
  corners: [-1, 1].flatMap(sx => [-1, 1].map(sz => ({
    x: x + sx * 2.8, z: z + sz * 2.1, radius: 0.09,
  }))),
  notice: { x: x + Math.sign(x) * 1.2, z: z - 2.1, width: 2.1, depth: 0.16 },
}));

/** Streetlamps flank the Tavern lane and mark the two new approaches. */
export const LAMPS: readonly [number, number][] = [
  [-1.75, -4.4],
  [1.75, -4.4],
  [-1.75, 3.7],
  [1.75, 3.7],
  [-8.1, -1.95],
  [9.65, -5.95],
];

export const SOUTH_BENCH = { x: 3.6, z: 4.45, length: 2.3 };
export const WEST_BENCH = { x: -2.65, z: 1.2, length: 2.3 };
export const BENCH_DEPTH = 0.62;
export const CUSHION = 0.48;

const pondCenter: [number, number, number] = [POND.x, 0.3, POND.z];

export const seats: Seat[] = [
  ...[-0.6, 0.6].map((dx, i) => ({
    id: `square-south-bench-${i}`,
    x: SOUTH_BENCH.x + dx,
    z: SOUTH_BENCH.z - 0.04,
    height: CUSHION,
    rotationY: Math.PI,
    lookTarget: pondCenter,
  })),
  ...[-0.6, 0.6].map((dz, i) => ({
    id: `square-west-bench-${i}`,
    x: WEST_BENCH.x + 0.04,
    z: WEST_BENCH.z + dz,
    height: CUSHION,
    rotationY: Math.PI / 2,
    lookTarget: pondCenter,
  })),
];

/** Lantern posts flanking the Tavern gate, just inside the square. */
export const GATE_LANTERNS: readonly [number, number][] = [
  [DOOR[0] - 1.65, DOOR[2] - 0.55],
  [DOOR[0] + 1.65, DOOR[2] - 0.55],
];

export const colliders: Footprint[] = [
  GUIDE,
  ...PLOTS.flatMap(({ corners, notice }) => [...corners, notice]),
  ...GATE_LANTERNS.map(([x, z]) => ({ x, z, radius: 0.14 })),
  { x: TREE.x, z: TREE.z, radius: 0.95 },
  { x: SNOWMAN.x, z: SNOWMAN.z, radius: 0.42 },
  ...LAMPS.map(([x, z]) => ({ x, z, radius: 0.14 })),
  { x: SOUTH_BENCH.x, z: SOUTH_BENCH.z, width: SOUTH_BENCH.length, depth: BENCH_DEPTH },
  { x: WEST_BENCH.x, z: WEST_BENCH.z, width: BENCH_DEPTH, depth: WEST_BENCH.length },
];

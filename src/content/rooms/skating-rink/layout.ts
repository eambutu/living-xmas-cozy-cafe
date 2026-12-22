import { GOAL_HALF_WIDTH, RINK, type Footprint, type RoomSurface, type Seat } from "@sdk";

// Y-up, 1 unit = 1 m. Guests arrive from the Snowy Town Square through a low
// garden gate on the south edge (+Z). The follow camera looks north across the
// rink toward a line of snowy pines.


export const DOOR: [number, number, number] = [0, 0, 8.2];
/** Faces north into the rink grounds. */
export const DOOR_YAW = Math.PI;

/** The rink. Width runs along X, depth along Z. */
export { RINK };
export const RINK_MIN_X = RINK.x - RINK.w / 2;
export const RINK_MAX_X = RINK.x + RINK.w / 2;
export const RINK_MIN_Z = RINK.z - RINK.d / 2;
export const RINK_MAX_Z = RINK.z + RINK.d / 2;
export const BOARD_THICKNESS = 0.1;
export const BOARD_HEIGHT = 0.52;
/** Openings in the boards: a wide one straight ahead of the arrival gate, and one on each side. */
export const SOUTH_GATE = { x: 0, width: 2.4 } as const;
export const SIDE_GATE = { z: RINK.z, width: GOAL_HALF_WIDTH * 2 } as const;

/** The engine glides guests wearing skates while their centre is on this sheet. */
export const surfaces: RoomSurface[] = [
  { id: "skating-rink-ice", kind: "ice", area: { x: RINK.x, z: RINK.z, width: RINK.w, depth: RINK.d } },
];

/** Clear ice, a little inside the boards so effects never clip the kick plate. */
export function onIce(x: number, z: number, inset = 0.15) {
  return x > RINK_MIN_X + inset && x < RINK_MAX_X - inset && z > RINK_MIN_Z + inset && z < RINK_MAX_Z - inset;
}

/** Board runs as [x0, z0, x1, z1], with gaps left for the gates. */
export const BOARD_RUNS: readonly [number, number, number, number][] = [
  [RINK_MIN_X, RINK_MIN_Z, RINK_MAX_X, RINK_MIN_Z],
  [RINK_MIN_X, RINK_MAX_Z, SOUTH_GATE.x - SOUTH_GATE.width / 2, RINK_MAX_Z],
  [SOUTH_GATE.x + SOUTH_GATE.width / 2, RINK_MAX_Z, RINK_MAX_X, RINK_MAX_Z],
  [RINK_MIN_X, RINK_MIN_Z, RINK_MIN_X, SIDE_GATE.z - SIDE_GATE.width / 2],
  [RINK_MIN_X, SIDE_GATE.z + SIDE_GATE.width / 2, RINK_MIN_X, RINK_MAX_Z],
  [RINK_MAX_X, RINK_MIN_Z, RINK_MAX_X, SIDE_GATE.z - SIDE_GATE.width / 2],
  [RINK_MAX_X, SIDE_GATE.z + SIDE_GATE.width / 2, RINK_MAX_X, RINK_MAX_Z],
];

/** Skate hire stall west of the path from the gate, its counter facing the arrival mat. */
export const HIRE = { x: -3.4, z: 4.6, w: 1.6, d: 0.6 } as const;
/** Where guests stand to lace up, just in front of the counter. */
export const HIRE_COUNTER: [number, number, number] = [HIRE.x, 0, HIRE.z + HIRE.d / 2 + 0.05];
export const HIRE_RACK_PAIRS = 8;

/** Streetlamps at the rink's corners. */
export const LAMPS: readonly [number, number][] = [
  [-7.9, 3.3],
  [7.9, 3.3],
  [-7.9, -6.4],
  [7.9, -6.4],
];

/** Light switch plate on the post beside the gate, facing into the grounds. */
export const SWITCH: [number, number, number] = [1.75, 1.2, 6.95];
export const SWITCH_POST = { x: 1.75, z: 6.85 } as const;

export const BENCHES = [
  { x: 3.6, z: 4.6, length: 2.3 },
  { x: 6.6, z: 4.6, length: 2.3 },
] as const;
export const BENCH_DEPTH = 0.62;
export const CUSHION = 0.48;

const rinkCenter: [number, number, number] = [RINK.x, 0.3, RINK.z];

export const seats: Seat[] = BENCHES.flatMap((bench, b) =>
  [-0.6, 0.6].map((dx, i) => ({
    id: `rink-bench-${b}-${i}`,
    x: bench.x + dx,
    z: bench.z - 0.04,
    height: CUSHION,
    rotationY: Math.PI,
    lookTarget: rinkCenter,
  })),
);

/** Lantern posts flanking the gate back to the square. */
export const GATE_LANTERNS: readonly [number, number][] = [
  [DOOR[0] - 1.65, DOOR[2] - 0.55],
  [DOOR[0] + 1.65, DOOR[2] - 0.55],
];

export const colliders: Footprint[] = [
  ...GATE_LANTERNS.map(([x, z]) => ({ x, z, radius: 0.14 })),
  { x: SWITCH_POST.x, z: SWITCH_POST.z, radius: 0.12 },
  ...LAMPS.map(([x, z]) => ({ x, z, radius: 0.14 })),
  ...BENCHES.map((bench) => ({ x: bench.x, z: bench.z, width: bench.length, depth: BENCH_DEPTH })),
  ...BOARD_RUNS.map(([x0, z0, x1, z1]) => ({
    x: (x0 + x1) / 2,
    z: (z0 + z1) / 2,
    width: Math.abs(x1 - x0) + BOARD_THICKNESS,
    depth: Math.abs(z1 - z0) + BOARD_THICKNESS,
  })),
  { x: HIRE.x, z: HIRE.z, width: HIRE.w, depth: HIRE.d },
];

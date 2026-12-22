import type { Model } from "@sdk";

// Close the cutaway set at +Z. The near face of the wall sits at front,
// so trim can be built inward from it without breaking the roof seam.
export function enclose(m: Model, room: {
  x: number; width: number; back: number; front: number; height: number;
  wall: string; ceiling: string; beam: string;
}) {
  const { x, width, back, front, height, wall, ceiling, beam } = room;
  const depth = front - back;
  const z = (back + front) / 2;
  m.add("box", wall, [x, height / 2, front + 0.1], [width, height, 0.2]);
  m.add("box", ceiling, [x, height + 0.1, z], [width, 0.2, depth]);
  const bays = Math.ceil(depth / 3);
  for (let i = 0; i <= bays; i++) {
    m.add("box", beam, [x, height - 0.14, back + i * depth / bays], [width, 0.3, 0.25]);
  }
  for (let i = -2; i <= 2; i++) {
    m.add("box", beam, [x + i * (width - 0.24) / 4, height - 0.09, z], [0.22, 0.2, depth]);
  }
}

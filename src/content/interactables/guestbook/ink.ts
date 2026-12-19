export const WIDTH = 320;
export const HEIGHT = 160;
export const INKS = [
  { name: "Espresso Ink", color: "#513027" },
  { name: "Cranberry Red", color: "#b53240" },
  { name: "Pine Green", color: "#326049" },
  { name: "Warm Gold", color: "#db9227" },
  { name: "Slate Blue", color: "#416b90" },
  { name: "Soft Pencil", color: "#898078" },
];
export const SIZES = [2, 4, 8];
export const MAX_STROKES = 48;
// Leave room for 48 stroke headers and a full note in a visitor's 6 KiB share.
export const MAX_POINTS = 384;

export interface Stroke {
  color: number;
  size: number;
  points: number[];
}

export function readStrokes(raw: unknown): Stroke[] {
  if (!Array.isArray(raw)) return [];
  const strokes: Stroke[] = [];
  let remaining = MAX_POINTS;
  for (const item of raw.slice(0, MAX_STROKES)) {
    if (!item || typeof item !== "object") continue;
    const { color, size, points } = item;
    if (
      !Number.isInteger(color) || !INKS[color] ||
      !Number.isInteger(size) || !SIZES[size] ||
      !Array.isArray(points) || !points.length || points.length % 2 ||
      points.length > remaining * 2 ||
      !points.every((v, i) =>
        Number.isInteger(v) && v >= 0 && v <= (i % 2 ? HEIGHT : WIDTH)
      )
    ) continue;
    strokes.push({ color, size, points });
    remaining -= points.length / 2;
  }
  return strokes;
}

// Douglas–Peucker in pad coordinates. Keep corners and dots, discarding
// samples within one unit of the line between the remaining points.
export function simplify(points: number[]): number[] {
  const result = points.slice(0, 2);
  function segment(start: number, end: number) {
    const x = points[start];
    const y = points[start + 1];
    const dx = points[end] - x;
    const dy = points[end + 1] - y;
    const lengthSquared = dx * dx + dy * dy;
    let farthest = 1;
    let split = -1;
    for (let i = start + 2; i < end; i += 2) {
      const px = points[i] - x;
      const py = points[i + 1] - y;
      const t = Math.min(1, Math.max(0, (px * dx + py * dy) / (lengthSquared || 1)));
      const distanceSquared = (px - t * dx) ** 2 + (py - t * dy) ** 2;
      if (distanceSquared > farthest) {
        farthest = distanceSquared;
        split = i;
      }
    }
    if (split < 0) {
      result.push(points[end], points[end + 1]);
    } else {
      segment(start, split);
      segment(split, end);
    }
  }
  if (points.length > 2) segment(0, points.length - 2);
  return result;
}

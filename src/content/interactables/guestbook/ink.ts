export { WIDTH, HEIGHT, INKS, SIZES, MAX_STROKES, MAX_POINTS, readStrokes, type Stroke } from "@sdk";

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

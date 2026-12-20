// The seat ID is also its center setting. Both guests can use either
// coaster on a round table. Window neighbors share the gap between them.
export function sideSlots(center: string, slots: object) {
  const table = center.replace(/-(left|right)$/, "");
  if (table !== center && Object.hasOwn(slots, table + "-front")) {
    const front = table + "-front";
    const back = table + "-back";
    return center.endsWith("-left") ? [front, back] : [back, front];
  }
  const stool = /^window-(\d+)$/.exec(center);
  if (stool) {
    const index = Number(stool[1]);
    return [index, index - 1]
      .filter((i) => Object.hasOwn(slots, "window-" + i) && Object.hasOwn(slots, "window-" + (i + 1)))
      .map((i) => "window-gap-" + i);
  }
  return [];
}

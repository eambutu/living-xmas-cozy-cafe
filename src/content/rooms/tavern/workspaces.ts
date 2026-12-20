import surfaces from "./surfaces.json";

const { communal, ledge, places, tables, teaTable, windowSeats } = surfaces;

// Keys are seat IDs. Each row shares the gaps between neighboring seats.
// The renderer and PartyServer both use these anchors for coaster reach.
export const sideSlots = new Map<string, string[]>();
export const gapSpots: Record<string, { x: number; z: number; height: number }> = {};

function row(prefix: string, xs: number[], z: number, height: number) {
  xs.forEach((x, i) => {
    const slots: string[] = [];
    if (i + 1 < xs.length) {
      const id = prefix + "-gap-" + i;
      gapSpots[id] = { x: (x + xs[i + 1]) / 2, z, height };
      slots.push(id);
    }
    if (i > 0) slots.push(prefix + "-gap-" + (i - 1));
    sideSlots.set(prefix + "-" + i, slots);
  });
}

row("window", windowSeats, ledge.z, 1.18);
const oak = places.map((dx) => communal.x + dx);
row("oak-front", oak, communal.z + 0.51, 1.05);
row("oak-back", oak, communal.z - 0.51, 1.05);

gapSpots["tea-gap"] = { x: teaTable.x, z: teaTable.z - 0.24, height: 0.728 };
sideSlots.set("tea-left", ["tea-gap"]);
sideSlots.set("tea-right", ["tea-gap"]);

for (const { id } of tables) {
  sideSlots.set(id + "-left", [id + "-front", id + "-back"]);
  sideSlots.set(id + "-right", [id + "-back", id + "-front"]);
}

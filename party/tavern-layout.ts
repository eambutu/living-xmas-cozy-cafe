// Locked tavern geometry shared by the PartyServer Worker and the tavern room.
// The Worker bundles this file, so it must never import from src/content/.
export const tavernSurfaces = {
  tables: [
    { id: "west", x: -3.35, z: 7.35, rotationY: -0.23 },
    { id: "east", x: 2.72, z: 2.73, rotationY: 0.57 },
  ],
  coffeeTable: { x: -11.72, z: 9, rotationY: 0 },
  hearthTable: { x: -12.95, z: -0.65, rotationY: 0.08 },
  teaTable: { x: 4, z: 9.15, rotationY: 0 },
  ledge: { x: -6.4, z: -5.91, width: 9.15, depth: 0.92 },
  windowSeats: [-10, -8.2, -6.4, -4.6, -2.8],
  communal: { x: -5.78, z: 1.48, width: 6.4, depth: 1.68 },
  places: [-2.34, -0.78, 0.78, 2.34],
};

const { communal, ledge, places, tables, teaTable, windowSeats } = tavernSurfaces;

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

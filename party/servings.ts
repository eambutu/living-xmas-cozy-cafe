import { arcadeServingSpots } from "./arcade-layout";
import { gapSpots, sideSlots, tavernSurfaces as surfaces } from "./tavern-layout";
import type { Activity, Order, PlayerState } from "./protocol";

// Profiles may still carry legacy props. Only actual café recipes may
// enter the shared pool, where everyone needs a model and a taste action.
const drinks = new Set(["Hot Cocoa", "Matcha Latte", "Espresso", "Mulled Cider", "Iced Lavender Latte"]);
const menu = new Set([
  ...drinks,
  "Butter Croissant", "Strawberry Shortcake", "Matcha Scone",
  "Chestnut Mont Blanc", "Matcha Roll", "Gingerbread", "Cinnamon Roll",
]);

export function isMenuItem(item: string | null | undefined) {
  return !!item && menu.has(item);
}

// Match the bar counter's prepTime so the server's ticket finishes with the pour.
export function prepTime(item: string) {
  return drinks.has(item) ? 3200 : 2550;
}

// Match the espresso station's standing point, not the whole staff aisle.
export function atEspressoMachine({ position: [x, , z] }: PlayerState) {
  return Math.hypot(x - 2.182, z + 5.01) <= 0.35;
}

export function hasCounterSpace(players: Iterable<PlayerState>, settings: Settings) {
  // Three worktop spots in addition to the empty tray slots.
  let free = 3 + traySlots.filter(slot => !settings[slot]).length;
  for (const { order } of players) {
    if (order?.source === sharedCounter && !order.direct && order.phase !== "queued") free--;
  }
  return free > 0;
}

export function startStaffOrder(
  order: Order, barista: PlayerState, stationId: unknown, players: PlayerState[] = [], settings: Settings = {},
): Order | undefined {
  if (!drinks.has(order.item)) return { ...order, phase: "preparing" };
  if (stationId !== "espresso-machine" || !atEspressoMachine(barista) ||
    barista.heldItem || barista.order?.direct) return;
  if (!hasCounterSpace(players, settings) ||
    players.some(({ order }) => order?.phase === "preparing" && order.handoff?.baristaId === barista.id)) return;
  return {
    ...order, phase: "preparing", direct: false, stationId,
    handoff: { baristaId: barista.id, startedAt: Date.now() },
  };
}

interface Dish {
  id: string;
  item: string;
  portionsLeft?: number;
}

export type Settings = Record<string, Dish | null>;

export const traySlots = ["tray", "tray-left", "tray-right"];

// Only this counter participates in the room server's shared dish inventory.
export const sharedCounter = "bar-counter";
export const COUNTER_CLOSED_KEY = "closed";
export const COUNTER_CLOSED_CODE = "COUNTER_CLOSED";
export const COUNTER_CLOSED_MESSAGE = "The bar counter is closed right now.";

// Keep abandoned servings on the tray in arrival order. Refill its front
// three places from the same bounded room inventory as guests collect them.
export function leaveOrder(settings: Settings, order: Order, players: readonly PlayerState[] = []): Settings {
  let slot = traySlots.find((slot) => !settings[slot]);
  if (!slot) {
    const backlog = Object.keys(settings).filter((key) => key.startsWith("waiting-"));
    slot = backlog.length < 24
      ? "waiting-" + crypto.randomUUID()
      : Object.keys(settings).find((key) => !settings[key] && !occupiedWorkspace(key, players));
  }
  return slot ? { ...settings, [slot]: { id: order.id, item: order.item } } : settings;
}

// Keep a serving in transit until its guest confirms delivery. A welcome
// after a dropped socket carries the same inventory, including the handoff.
export function handoffSlot(guestId: string) {
  return "handoff:" + guestId;
}

export function beginHandoff(
  settings: Settings, guestId: string, transferId: string, item: string | null, portionsLeft?: number,
) {
  const slot = handoffSlot(guestId);
  // Bound abandoned handoffs if a guest closes the tab mid-transfer.
  const outstanding = Object.keys(settings).filter((key) => key.startsWith("handoff:"));
  if (outstanding.length >= 64) delete settings[outstanding[0]];
  settings[slot] = { id: transferId, item: item ?? "", portionsLeft };
}

export function initialSettings(room = "tavern"): Settings {
  if (room === "arcade") {
    return Object.fromEntries(Object.keys(arcadeServingSpots).map(slot => [
      slot, { id: slot, item: "Hot Cocoa" },
    ]));
  }
  if (room !== "tavern") return {};
  const settings: Settings = {
    "coffee-left": { id: "tea", item: "Matcha Latte" },
    "coffee-right": { id: "slice", item: "Strawberry Shortcake" },
    "window-0": { id: "latte", item: "Matcha Latte" },
    "window-1": { id: "cider", item: "Mulled Cider" },
  };
  for (const { id: side } of surfaces.tables) {
    settings[side + "-left"] = { id: "cocoa", item: "Hot Cocoa" };
    settings[side + "-right"] = { id: "croissant", item: "Butter Croissant" };
    settings[side + "-front"] = null;
    settings[side + "-back"] = null;
  }
  for (const slot of Object.keys(places)) settings[slot] ??= null;
  settings["oak-back-0"] = { id: "shared-scone", item: "Matcha Scone" };
  settings["oak-front-2"] = { id: "shared-coffee", item: "Espresso" };
  settings["fireside-left"] = { id: "fireside-cocoa", item: "Hot Cocoa" };
  settings["tea-right"] = { id: "roll", item: "Cinnamon Roll" };
  for (const slot of traySlots) settings[slot] = null;
  return settings;
}

export type Transfer =
  | { type: "set_down"; slot: string }
  | { type: "take_dish"; slot: string; id: string }
  | { type: "take_order"; owner: string; id: string };

export function readyOrder(order?: Order | null) {
  return order?.source === sharedCounter && !order.direct && order.phase === "ready" && menu.has(order.item) ? order : null;
}

// Decide what the room stores when a guest asks for an order change.
// Returns undefined when the request is refused. Only the server advances
// the shared counter's tickets past preparing; the barista starts queued
// ones, and guests start their own only while nobody is on duty.
export function requestOrder(
  player: PlayerState,
  requested: Order | null,
  barista?: string,
  options?: { counterClosed?: boolean; players?: PlayerState[]; settings?: Settings },
): Order | null | undefined {
  const current = player.order ?? null;
  if (!requested) {
    if (!current || (current.source === sharedCounter && current.phase === "preparing")) return;
    return null;
  }
  if (requested.source !== sharedCounter) {
    // Other counters keep personal tickets that never enter the shared pool.
    return current?.source === sharedCounter ? undefined : requested;
  }
  if (current) {
    const start = current.id === requested.id && current.source === sharedCounter &&
      current.phase === "queued" && requested.phase === "preparing" && (!barista || barista === player.id);
    if (!start) return;
    if (barista && !options?.counterClosed) {
      return startStaffOrder(current, player, requested.stationId, options?.players, options?.settings);
    }
    return { ...current, phase: "preparing" };
  }
  if (options?.counterClosed) return;
  if (player.heldItem || !menu.has(requested.item)) return;
  if (barista === player.id && drinks.has(requested.item)) {
    return startStaffOrder(requested, player, requested.stationId, options?.players, options?.settings);
  }
  const queued = !requested.direct && !!barista && barista !== player.id;
  return { ...requested, phase: queued ? "queued" : "preparing" };
}

// Use the same anchors as the renderer. Check each window and oak place
// separately so a guest at one end cannot take a plate at the other.
const places: Record<string, { x: number; z: number }> = { ...gapSpots };
surfaces.windowSeats.forEach((x, i) => {
  places["window-" + i] = { x, z: surfaces.ledge.z };
});
surfaces.places.forEach((dx, i) => {
  const { x, z } = surfaces.communal;
  places["oak-front-" + i] = { x: x + dx, z: z + 0.51 };
  places["oak-back-" + i] = { x: x + dx, z: z - 0.51 };
});
for (const side of ["left", "right"]) {
  places["tea-" + side] = surfaces.teaTable;
  places["fireside-" + side] = surfaces.hearthTable;
}

function withinReach(player: PlayerState, slot: string) {
  const [x, , z] = player.position;
  if (Object.hasOwn(arcadeServingSpots, slot)) {
    const [sx, , sz] = arcadeServingSpots[slot];
    return Math.hypot(x - sx, z - sz) <= 1.85;
  }
  if (traySlots.includes(slot)) return Math.hypot(x - 3.94, z + 3.7) <= 3.85;
  for (const table of surfaces.tables) {
    if (slot.startsWith(table.id + "-")) return Math.hypot(x - table.x, z - table.z) <= 2.7;
  }
  if (slot.startsWith("coffee-")) return Math.hypot(x - surfaces.coffeeTable.x, z - surfaces.coffeeTable.z) <= 3.05;
  const place = places[slot];
  if (!place) return false;
  const reach = place === surfaces.teaTable || place === surfaces.hearthTable ? 3.05 : 2.2;
  return Math.hypot(x - place.x, z - place.z) <= reach;
}

export function needsWorkspace(activity: Activity | null | undefined, seatId: string | null | undefined) {
  // The low tea table has coasters, but is out of reach from the sofa.
  return (activity === "journal" || activity === "laptop") && seatId !== "tea-left" && seatId !== "tea-right";
}

export function occupiedWorkspace(slot: string, players: Iterable<PlayerState>) {
  for (const player of players) {
    if (player.seatId === slot && needsWorkspace(player.activity, slot)) return true;
  }
  return false;
}

// Return undefined when a guest must clear a coaster first. Sofas have
// no center setting, so the same props can rest on the guest's lap.
export function prepareActivity(settings: Settings, player: PlayerState, activity: Activity | null) {
  const from = player.seatId;
  if (!from || (activity && player.heldItem)) return;
  if (!needsWorkspace(activity, from) || !Object.hasOwn(settings, from)) return { settings };
  // Only center settings have adjacent coasters. Tray and side slots
  // cannot be reserved as a workspace, even when empty.
  const sides = sideSlots.get(from);
  if (!sides?.length || !withinReach(player, from)) return;
  const dish = settings[from];
  if (!dish) return { settings };
  const to = sides.find((slot) => settings[slot] === null);
  if (!to) return;
  return { settings: { ...settings, [from]: null, [to]: dish }, slide: { from, to } };
}

// Run synchronously in the room, or locally when previewing offline. Match
// the exact dish a guest saw, even if the same spot has since been refilled.
export function transfer(
  action: Transfer,
  settings: Settings,
  player: PlayerState,
  owner?: PlayerState,
  players: Iterable<PlayerState> = [player],
) {
  if (player.order?.direct) return;
  if (action.type === "take_order") {
    if (!withinReach(player, "tray")) return;
    const order = readyOrder(owner?.order);
    if (!order || owner?.id !== action.owner || order.id !== action.id || player.heldItem) return;
    return { settings, heldItem: order.item, portionsLeft: undefined };
  }
  if (typeof action.slot !== "string" || !Object.hasOwn(settings, action.slot)) return;
  if (!withinReach(player, action.slot)) return;
  const dish = settings[action.slot];
  if (action.type === "take_dish") {
    if (!dish || dish.id !== action.id || player.heldItem) return;
    const next = { ...settings, [action.slot]: null };
    if (traySlots.includes(action.slot)) {
      const waiting = Object.keys(next).find((key) => key.startsWith("waiting-"));
      if (waiting) {
        next[action.slot] = next[waiting];
        delete next[waiting];
      }
    }
    return { settings: next, heldItem: dish.item, portionsLeft: dish.portionsLeft };
  }

  if (occupiedWorkspace(action.slot, players)) return;
  if (dish || !player.heldItem || !menu.has(player.heldItem)) return;
  if (player.portionsLeft !== undefined && (player.portionsLeft < 1 || player.portionsLeft > 3)) return;
  const placed = { id: crypto.getRandomValues(new Uint32Array(3)).join("-"), item: player.heldItem, portionsLeft: player.portionsLeft };
  return { settings: { ...settings, [action.slot]: placed }, heldItem: null, portionsLeft: undefined };
}

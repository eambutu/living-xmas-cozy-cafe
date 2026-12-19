import type { Order, PlayerState } from "./protocol";

// Profiles may still carry legacy props. Only actual café recipes may
// enter the shared pool, where everyone needs a model and a taste action.
const menu = new Set([
  "Hot Cocoa", "Matcha Latte", "Espresso", "Mulled Cider",
  "Butter Croissant", "Strawberry Shortcake", "Matcha Scone",
  "Chestnut Mont Blanc", "Matcha Roll", "Gingerbread", "Cinnamon Roll",
]);

interface Dish {
  id: string;
  item: string;
  portionsLeft?: number;
}

export type Settings = Record<string, Dish | null>;

export const traySlots = ["tray", "tray-left", "tray-right"];

// Keep abandoned servings on the tray in arrival order. Refill its front
// three places from the same bounded room inventory as guests collect them.
export function leaveOrder(settings: Settings, order: Order): Settings {
  let slot = traySlots.find((slot) => !settings[slot]);
  if (!slot) {
    const backlog = Object.keys(settings).filter((key) => key.startsWith("waiting-"));
    slot = backlog.length < 24 ? "waiting-" + crypto.randomUUID() : Object.keys(settings).find((key) => !settings[key]);
  }
  return slot ? { ...settings, [slot]: { id: order.id, item: order.item } } : settings;
}

export function initialSettings(): Settings {
  const settings: Settings = {
    "coffee-left": { id: "tea", item: "Matcha Latte" },
    "coffee-right": { id: "slice", item: "Strawberry Shortcake" },
    "window-0": { id: "latte", item: "Matcha Latte" },
    "window-1": { id: "cider", item: "Mulled Cider" },
  };
  for (const side of ["west", "east"]) {
    settings[side + "-left"] = { id: "cocoa", item: "Hot Cocoa" };
    settings[side + "-right"] = { id: "croissant", item: "Butter Croissant" };
    settings[side + "-front"] = null;
  }
  for (const slot of traySlots) settings[slot] = null;
  return settings;
}

export type Transfer =
  | { type: "set_down"; slot: string }
  | { type: "take_dish"; slot: string; id: string }
  | { type: "take_order"; owner: string; id: string };

export function readyOrder(order?: Order | null) {
  return order?.source === "bar-counter" && !order.direct && order.phase === "ready" && menu.has(order.item) ? order : null;
}

// Run synchronously in the room, or locally when previewing offline. Match
// the exact dish a guest saw, even if the same spot has since been refilled.
export function transfer(
  action: Transfer,
  settings: Settings,
  player: PlayerState,
  owner?: PlayerState,
) {
  if (player.order?.direct) return;
  if (action.type === "take_order") {
    const order = readyOrder(owner?.order);
    if (!order || owner?.id !== action.owner || order.id !== action.id || player.heldItem) return;
    return { settings, heldItem: order.item, portionsLeft: undefined };
  }
  if (typeof action.slot !== "string" || !Object.hasOwn(settings, action.slot)) return;
  if (action.slot.startsWith("waiting-")) return;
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

  if (dish || !player.heldItem || !menu.has(player.heldItem)) return;
  if (player.portionsLeft !== undefined && (player.portionsLeft < 1 || player.portionsLeft > 3)) return;
  const placed = { id: crypto.getRandomValues(new Uint32Array(3)).join("-"), item: player.heldItem, portionsLeft: player.portionsLeft };
  return { settings: { ...settings, [action.slot]: placed }, heldItem: null, portionsLeft: undefined };
}

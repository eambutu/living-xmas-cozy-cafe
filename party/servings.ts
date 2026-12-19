import type { Order, PlayerState } from "./protocol";

interface Dish {
  id: string;
  item: string;
  portionsLeft?: number;
}

export type Settings = Record<string, Dish | null>;

export const traySlots = ["tray", "tray-left", "tray-right"];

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
  return order?.source === "bar-counter" && !order.direct && order.phase === "ready" ? order : null;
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
  const dish = settings[action.slot];
  if (action.type === "take_dish") {
    if (!dish || dish.id !== action.id || player.heldItem) return;
    return {
      settings: { ...settings, [action.slot]: null },
      heldItem: dish.item, portionsLeft: dish.portionsLeft,
    };
  }

  if (dish || !player.heldItem || player.portionsLeft === 0) return;
  const placed = { id: crypto.getRandomValues(new Uint32Array(3)).join("-"), item: player.heldItem, portionsLeft: player.portionsLeft };
  return { settings: { ...settings, [action.slot]: placed }, heldItem: null, portionsLeft: undefined };
}

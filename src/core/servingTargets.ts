import { occupiedWorkspace, traySlots, type Settings, type Transfer } from "../../party/servings";
import { menu, type Recipe } from "@/content/interactables/bar-counter/Treats";
import { pickup, position } from "@/content/interactables/bar-counter/layout";
import { servingSpots } from "@/content/rooms/tavern/layout";
import type { PlayerState, Vec3 } from "@/sdk/types";

export interface ServingTarget {
  kind: "serving";
  id: string;
  position: Vec3;
  recipe?: Recipe;
  dishId?: string;
  remaining?: number;
  preparing?: boolean;
  action?: Transfer;
  label: string;
  nearby: boolean;
}

const trayPositions: Vec3[] = [0, -0.7, 0.7].map((offset) =>
  [position[0] + pickup.x + offset, 1.298, position[2] + pickup.z],
);

const worktop: Vec3[] = [-0.95, -0.25, 0.45].map((offset) =>
  [position[0] + offset, 1.196, position[2] - 2.51],
);

export function servingTargets(
  player: PlayerState,
  others: PlayerState[],
  settings: Settings,
  canCollect: boolean,
  tasting: boolean,
) {
  const targets: ServingTarget[] = [];
  const [x, , z] = player.position;
  const handsFree = !player.heldItem && !player.order?.direct;
  const carryingTreat = menu.some((recipe) => recipe.name === player.heldItem);
  const inReach = ([sx, , sz]: Vec3) => Math.hypot(sx - x, sz - z) <= 1.85;

  // Placed dishes always keep their spots. A busy barista can stage
  // tickets along the clear section of the worktop behind the tray.
  const freeSpots = trayPositions.filter((_, i) => !settings[traySlots[i]]);
  const ticketSpots = [...freeSpots, ...worktop];
  let index = 0;
  for (const guest of [player, ...others]) {
    const { order } = guest;
    if (order?.source !== "bar-counter" || order.direct || order.phase === "queued") continue;
    const recipe = menu.find((recipe) => recipe.name === order.item);
    if (!recipe) continue;
    const spot = ticketSpots[index++];
    if (!spot) break;
    const own = guest === player;
    const preparing = order.phase === "preparing";
    const available = !preparing && handsFree && (own ? canCollect : inReach(spot));
    targets.push({
      kind: "serving", position: spot, recipe, preparing,
      id: own ? "pickup:bar-counter" : "pickup:" + guest.id + ":" + order.id,
      action: available ? { type: "take_order", owner: guest.id, id: order.id } : undefined,
      label: "Pick up " + recipe.name,
      nearby: available,
    });
  }

  function addSetting(slot: string, spot: Vec3) {
    const dish = settings[slot];
    if (dish === undefined || (!dish && occupiedWorkspace(slot, [player, ...others]))) return;
    const recipe = dish ? menu.find((recipe) => recipe.name === dish.item) : undefined;
    const near = inReach(spot);
    // Keep the halo mounted through a sip or a step out of reach.
    if (!dish && !carryingTreat) return;
    let action: Transfer | undefined;
    if (dish && handsFree && near) action = { type: "take_dish", slot, id: dish.id };
    if (!dish && near && !tasting) action = { type: "set_down", slot };
    targets.push({
      kind: "serving", id: "setting:" + slot, position: spot,
      recipe, dishId: dish?.id, remaining: dish?.portionsLeft, action,
      label: dish ? "Pick up " + dish.item : "Set down " + player.heldItem,
      nearby: !!action && near,
    });
  }

  for (const [i, slot] of traySlots.entries()) {
    if (settings[slot] || trayPositions[i] === freeSpots[index]) addSetting(slot, trayPositions[i]);
  }
  for (const [slot, spot] of Object.entries(servingSpots)) addSetting(slot, spot);
  return targets;
}

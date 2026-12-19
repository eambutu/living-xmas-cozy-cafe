import { traySlots, type Settings, type Transfer } from "../../party/servings";
import { menu, type Recipe } from "@/content/interactables/bar-counter/Treats";
import { pickup, position } from "@/content/interactables/bar-counter/layout";
import { servingSpots } from "@/content/rooms/tavern/layout";
import type { PlayerState, Vec3 } from "@/sdk/types";

export interface ServingTarget {
  kind: "serving";
  id: string;
  position: Vec3;
  recipe?: Recipe;
  remaining?: number;
  preparing?: boolean;
  action?: Transfer;
  label: string;
  nearby: boolean;
}

const trayPositions: Vec3[] = [0, -0.7, 0.7].map((offset) =>
  [position[0] + pickup.x + offset, 1.298, position[2] + pickup.z],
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
  const canPlace = !tasting && menu.some((recipe) => recipe.name === player.heldItem);
  const inReach = ([sx, , sz]: Vec3) => Math.hypot(sx - x, sz - z) <= 1.85;

  // Keep the local ticket centered for the camera and F shortcut. Other
  // guests' tickets and unattended dishes use the remaining tray spaces.
  let index = 0;
  for (const guest of [player, ...others]) {
    const { order } = guest;
    if (order?.source !== "bar-counter" || order.direct || order.phase === "queued") continue;
    const recipe = menu.find((recipe) => recipe.name === order.item);
    if (!recipe) continue;
    const spot = trayPositions[index++];
    if (!spot) break;
    const own = guest === player;
    const preparing = order.phase === "preparing";
    const available = !preparing && handsFree;
    targets.push({
      kind: "serving", position: spot, recipe, preparing,
      id: own ? "pickup:bar-counter" : "pickup:" + guest.id + ":" + order.id,
      action: available ? { type: "take_order", owner: guest.id, id: order.id } : undefined,
      label: "Pick up " + recipe.name,
      nearby: available && (own ? canCollect : inReach(spot)),
    });
  }

  function addSetting(slot: string, spot: Vec3) {
    const dish = settings[slot];
    const recipe = dish ? menu.find((recipe) => recipe.name === dish.item) : undefined;
    const near = inReach(spot);
    if (!dish && !(near && canPlace)) return;
    let action: Transfer | undefined;
    if (dish && handsFree) action = { type: "take_dish", slot, id: dish.id };
    if (!dish) action = { type: "set_down", slot };
    targets.push({
      kind: "serving", id: "setting:" + slot, position: spot,
      recipe, remaining: dish?.portionsLeft, action,
      label: dish ? "Pick up " + dish.item : "Set down " + player.heldItem,
      nearby: !!action && near,
    });
  }

  for (const slot of traySlots) {
    if (settings[slot] && trayPositions[index]) addSetting(slot, trayPositions[index++]);
  }
  const free = traySlots.find((slot) => !settings[slot]);
  if (free && trayPositions[index]) addSetting(free, trayPositions[index]);
  for (const [slot, spot] of Object.entries(servingSpots)) addSetting(slot, spot);
  return targets;
}

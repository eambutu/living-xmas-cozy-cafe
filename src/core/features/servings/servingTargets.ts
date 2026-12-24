import { atEspressoMachine, occupiedWorkspace, sharedCounter, traySlots, type Settings, type Transfer } from "../../../../party/servings";
import { toWorld } from "../../floor";
import type { Consumable, InteractableDefinition, RoomDefinition, ServingHandoff, ServingLayout, PlayerState, Vec3 } from "@/sdk/types";

export interface ServingTarget {
  kind: "serving";
  id: string;
  position: Vec3;
  recipe?: Consumable;
  Component: ServingLayout["Component"];
  dishId?: string;
  remaining?: number;
  preparing?: boolean;
  handoff?: ServingHandoff;
  action?: Transfer;
  label: string;
  nearby: boolean;
}

export function servingTargets(
  item: InteractableDefinition,
  room: RoomDefinition,
  player: PlayerState,
  others: PlayerState[],
  settings: Settings,
  canCollect: boolean,
  tasting: boolean,
) {
  const targets: ServingTarget[] = [];
  if (!item.serving) return targets;
  const shared = item.slug === sharedCounter;
  const { Component, tray, worktop } = item.serving;
  const menu = item.consumables ?? [];
  const atCounter = room.slug === item.roomSlug;
  const trayPositions = atCounter ? tray.map(point => toWorld(item.position, point)) : [];
  const [x, , z] = player.position;
  const handsFree = !player.heldItem && !player.order?.direct;
  const carryingTreat = menu.some((recipe) => recipe.name === player.heldItem);
  const inReach = ([sx, , sz]: Vec3) => Math.hypot(sx - x, sz - z) <= 1.85;

  // Placed dishes always keep their spots. A busy barista can stage
  // tickets along the clear section of the worktop behind the tray.
  const freeSpots = trayPositions.filter((_, i) => !shared || !settings[traySlots[i]]);
  const ticketSpots = atCounter ? [...freeSpots, ...worktop.map(point => toWorld(item.position, point))] : [];
  const tickets = [player, ...others].filter(({ order }) =>
    order?.source === item.slug && !order.direct && order.phase !== "queued");
  // Keep the viewer's own pickup, then the latest handoffs if a dish arrives mid-pour.
  if (shared && tickets.length > ticketSpots.length) {
    const priority = (guest: PlayerState) => guest === player ? Infinity : guest.order?.handoff?.startedAt ?? -1;
    tickets.sort((a, b) => priority(b) - priority(a));
  }
  let index = 0;
  for (const guest of tickets) {
    const order = guest.order!;
    const recipe = menu.find((recipe) => recipe.name === order.item);
    if (!recipe) continue;
    const spot = ticketSpots[index++];
    if (!spot) break;
    const own = guest === player;
    const preparing = order.phase === "preparing";
    const handoff = preparing ? order.handoff : undefined;
    const brewer = handoff && (handoff.baristaId === player.id ? player : others.find(p => p.id === handoff.baristaId));
    const carrying = brewer?.role === "bartender" && !brewer.heldItem && atEspressoMachine(brewer);
    const available = !preparing && handsFree && (own ? canCollect : shared && inReach(spot));
    targets.push({
      kind: "serving", Component, position: spot, recipe, preparing,
      handoff: handoff && !carrying ? { startedAt: handoff.startedAt } : handoff,
      id: own ? "pickup:" + item.slug : "pickup:" + guest.id + ":" + order.id,
      action: available ? { type: "take_order", owner: guest.id, id: order.id } : undefined,
      label: "Pick up " + recipe.name,
      nearby: available,
    });
  }

  if (!shared) return targets;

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
      kind: "serving", Component, id: "setting:" + slot, position: spot,
      recipe, dishId: dish?.id, remaining: dish?.portionsLeft, action,
      label: dish ? "Pick up " + dish.item : "Set down " + player.heldItem,
      nearby: !!action && near,
    });
  }

  for (const [i, slot] of traySlots.entries()) {
    if (!trayPositions[i]) continue;
    if (settings[slot] || trayPositions[i] === freeSpots[index]) addSetting(slot, trayPositions[i]);
  }
  for (const [slot, spot] of Object.entries(room.servingSpots ?? {})) addSetting(slot, spot);
  return targets;
}

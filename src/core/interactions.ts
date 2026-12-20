import type { Settings } from "../../party/servings";
import { servingTargets, type ServingTarget } from "./servingTargets";
import type { InteractableDefinition, PlayerState, PortalDefinition, Seat, Vec3 } from "@/sdk/types";
import { SEAT_REACH } from "./floor";
import { alcove, origin } from "@/content/rooms/tavern/layout";

export type Target = {
  id: string;
  position: Vec3;
  label: string;
  nearby: boolean;
} & (
  | { kind: "seat"; seat: Seat; occupied: boolean }
  | { kind: "portal"; portal: PortalDefinition; built: boolean }
  | { kind: "object"; item: InteractableDefinition }
  | { kind: "station"; section: "machine" | "cupboard" }
  | ServingTarget
  | { kind: "firewood" }
);

function objectLabel(item: InteractableDefinition, player: PlayerState, guests: PlayerState[]) {
  const { order } = player;
  if (order?.source === item.slug && order.phase !== "ready") {
    const drink = item.consumables?.find((recipe) => recipe.name === order.item)?.kind === "drink";
    const status = order.phase === "queued" ? "Ordered" : drink ? "Brewing" : "Plating";
    return status + " · " + order.item;
  }
  if (item.workstation && player.role === "bartender") {
    const waiting = guests.filter(({ order }) => order?.source === item.slug && order.phase === "queued").length;
    return waiting + (waiting === 1 ? " order" : " orders");
  }
  return item.promptLabel ?? item.title;
}

export function interactionTargets(
  player: PlayerState,
  others: Record<string, PlayerState>,
  seats: Seat[],
  portals: PortalDefinition[],
  rooms: { slug: string }[],
  items: InteractableDefinition[],
  canCollect: boolean,
  settings: Settings,
  tasting: boolean,
  fireplace: boolean,
) {
  const targets: Target[] = [];
  let primary: Target | null = null;
  let closest = Infinity;
  let nearestInteractable: InteractableDefinition | null = null;
  let closestObject = Infinity;
  const [x, y, z] = player.position;
  function add(target: Target) {
    targets.push(target);
    if (!target.nearby) return;
    const [tx, ty, tz] = target.position;
    const distance = Math.hypot(tx - x, target.kind === "station" || target.kind === "serving" ? 0 : ty - y, tz - z);
    if (distance < closest) {
      closest = distance;
      primary = target;
    }
  }

  const guests = Object.values(others);
  if (fireplace) {
    add({
      kind: "firewood", id: "firewood", label: "Add firewood", position: origin(alcove),
      nearby: Math.hypot(x - alcove.x, z - alcove.z) <= 3.1,
    });
  }
  const occupied = new Set(guests.map((guest) => guest.seatId));
  for (const seat of seats) {
    const taken = occupied.has(seat.id) || seat.id === player.seatId;
    add({
      kind: "seat", id: "seat:" + seat.id, seat, occupied: taken, label: "Sit",
      position: [seat.x, 0, seat.z],
      nearby: !taken && !player.seatId && Math.hypot(x - seat.x, z - seat.z) <= SEAT_REACH,
    });
  }
  for (const portal of portals) {
    const built = rooms.some((room) => room.slug === portal.targetRoomSlug);
    add({
      kind: "portal", id: "portal:" + portal.id, portal, built,
      label: (built ? "Enter " : "Explore ") + portal.label,
      position: portal.position,
      nearby: Math.hypot(x - portal.position[0], z - portal.position[2]) <= 4.2,
    });
  }
  for (const item of items) {
    const [ix, iy, iz] = item.position;
    const distance = Math.hypot(ix - x, iy - y, iz - z);
    const nearby = distance <= (item.interactionRadius ?? 2.8);
    if (nearby && distance < closestObject) {
      nearestInteractable = item;
      closestObject = distance;
    }
    if (item.slug === "bar-counter") {
      const direct = player.order?.direct ? player.order : null;
      const drink = item.consumables?.find((recipe) => recipe.name === direct?.item)?.kind === "drink";
      const machine: Vec3 = [ix - 2.082, 1.205, iz - 2.63];
      const cupboard: Vec3 = [ix + 1.516, 1.22, iz];
      add({
        kind: "station", id: "espresso-machine", section: "machine", position: machine,
        label: direct && drink ? "Brewing · " + direct.item : "Make drink",
        nearby: Math.hypot(x - machine[0], z - machine[2]) <= 2.45,
      });
      add({
        kind: "station", id: "pastry-cupboard", section: "cupboard", position: cupboard,
        label: direct && !drink ? "Taking · " + direct.item : "Take pastry",
        nearby: Math.hypot(x - cupboard[0], z - cupboard[2]) <= 2.45,
      });
    }
    const ready = canCollect && player.order?.source === item.slug;
    // When a ticket is ready its tray takes the counter's place in the E
    // ranking. The rest of the counter still responds to the pointer and B.
    add({
      kind: "object", id: item.slug, item, position: item.position,
      label: objectLabel(item, player, guests),
      nearby: nearby && !ready,
    });
    if (item.slug === "bar-counter") {
      for (const target of servingTargets(player, guests, settings, canCollect, tasting)) add(target);
    }
  }
  return { targets, primary, nearestInteractable };
}

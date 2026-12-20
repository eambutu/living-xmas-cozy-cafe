import type { Settings } from "../../party/servings";
import { servingTargets, type ServingTarget } from "./servingTargets";
import type { InteractableDefinition, PlayerState, PortalDefinition, Seat, Vec3 } from "@/sdk/types";
import { candleTargets, type CandleTarget } from "./candleTargets";
import type { CandleState } from "../../party/candles";
import { doorwayApproach, SEAT_REACH, type Floor } from "./floor";
import { alcove, origin } from "@/content/rooms/tavern/layout";
import { machineAngle, workstation } from "@/content/interactables/bar-counter/layout";

export type Target = {
  id: string;
  position: Vec3;
  label: string;
  nearby: boolean;
} & (
  | { kind: "seat"; seat: Seat; occupied: boolean }
  | { kind: "portal"; portal: PortalDefinition; built: boolean; blocked: boolean }
  | { kind: "object"; item: InteractableDefinition }
  | { kind: "station"; section: "machine" | "cupboard"; spot: Vec3 }
  | ServingTarget
  | { kind: "light-switch"; on: boolean }
  | { kind: "firewood" }
  | CandleTarget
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

export function portalAccess(
  floor: Floor,
  standingPosition: Vec3,
  portals: PortalDefinition[],
  rooms: { slug: string }[],
) {
  return portals.map((portal) => {
    const built = rooms.some((room) => room.slug === portal.targetRoomSlug);
    const blocked = built && !doorwayApproach(standingPosition, portal, floor);
    return { portal, built, blocked };
  });
}

export function interactionTargets(
  player: PlayerState,
  others: Record<string, PlayerState>,
  floor: Floor,
  portals: ReturnType<typeof portalAccess>,
  items: InteractableDefinition[],
  canCollect: boolean,
  settings: Settings,
  tasting: boolean,
  candles: CandleState | undefined,
  hearth: boolean,
  overheadLightsOn?: boolean,
) {
  const targets: Target[] = [];
  let primary: Target | null = null;
  let closest = Infinity;
  let nearestHint: Target | null = null;
  let hintDistance = Infinity;
  let nearestInteractable: InteractableDefinition | null = null;
  let closestObject = Infinity;
  const [x, y, z] = player.position;
  function add(target: Target, floorDistance?: number) {
    targets.push(target);
    if (!target.nearby) return;
    const [tx, ty, tz] = target.position;
    const distance = floorDistance ?? Math.hypot(tx - x, target.kind === "station" || target.kind === "serving" ? 0 : ty - y, tz - z);
    // A hint can be the closest label without taking the E shortcut.
    if ((target.kind === "candle" || target.kind === "lighter") && !target.action) {
      if (distance < hintDistance) {
        hintDistance = distance;
        nearestHint = target;
      }
      return;
    }
    if (distance < closest) {
      closest = distance;
      primary = target;
    }
  }

  const guests = Object.values(others);
  if (overheadLightsOn !== undefined) {
    // Rank the wall plate by its footprint, alongside the entrance portal.
    const position: Vec3 = [0.9, 1.84, -6.63];
    const distance = Math.hypot(x - position[0], z - position[2]);
    add({
      kind: "light-switch", id: "light-switch", position, on: overheadLightsOn,
      label: overheadLightsOn ? "Turn off overhead lights" : "Turn on overhead lights",
      nearby: distance <= 1.55,
    }, distance);
  }
  if (hearth) {
    add({
      kind: "firewood", id: "firewood", label: "Add firewood", position: origin(alcove),
      nearby: Math.hypot(x - alcove.x, z - alcove.z) <= 3.1,
    });
  }
  const occupied = new Set(guests.map((guest) => guest.seatId));
  for (const seat of floor.seats) {
    const taken = occupied.has(seat.id) || seat.id === player.seatId;
    add({
      kind: "seat", id: "seat:" + seat.id, seat, occupied: taken, label: "Sit",
      position: [seat.x, 0, seat.z],
      nearby: !taken && !player.seatId && Math.hypot(x - seat.x, z - seat.z) <= SEAT_REACH,
    });
  }
  for (const { portal, built, blocked } of portals) {
    add({
      kind: "portal", id: "portal:" + portal.id, portal, built, blocked,
      label: (built ? "Enter " : "Explore ") + portal.label,
      position: portal.position,
      nearby: !blocked && Math.hypot(x - portal.position[0], z - portal.position[2]) <= 4.2,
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
      const machine: Vec3 = [ix - 1.93, 1.205, iz - 2.63];
      const cupboard: Vec3 = [ix + 1.516, 1.22, iz];
      add({
        kind: "station", id: "espresso-machine", section: "machine", position: machine,
        // Center the guest in the narrow aisle, square to the angled machine.
        spot: [machine[0] + 1.33 * Math.sin(machineAngle), 0, machine[2] + 1.33 * Math.cos(machineAngle)],
        label: direct && drink ? "Brewing · " + direct.item : "Make drink",
        nearby: Math.hypot(x - machine[0], z - machine[2]) <= 2.45,
      });
      add({
        kind: "station", id: "pastry-cupboard", section: "cupboard", position: cupboard,
        // Keep the barista on shift in the aisle. Guests need clearance
        // on the opposite side for the glass door to swing over the rail.
        spot: [cupboard[0], 0, cupboard[2] + (player.role === "bartender" ? workstation.z : 1.8)],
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
  if (candles) {
    for (const prop of candleTargets(items, hearth, candles, player.id)) {
      // Rank a wick by its footprint, even on a high mantel.
      const distance = Math.hypot(prop.position[0] - x, prop.position[2] - z);
      // Once picked up the HUD handles returns. Keep the empty stand
      // clickable, without letting its prompt cover the neighboring wick.
      const emptyStand = prop.kind === "lighter" && !prop.available;
      // The wick's halo is 0.15 m smaller than a serving's. Give the
      // larger target the shortcut when their edges are equally close.
      const rank = prop.kind === "candle" ? distance + 0.15 : distance;
      add({ ...prop, nearby: !emptyStand && distance <= (prop.reach ?? 1.85) }, rank);
    }
  }
  return { targets, primary, nearestInteractable, hint: hintDistance < closest ? nearestHint : null };
}

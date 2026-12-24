import type { Settings } from "../../party/servings";
import { servingTargets, type ServingTarget } from "./features/servings/servingTargets";
import type { InteractableDefinition, PlayerState, PortalDefinition, Seat, Station, Vec3 } from "@/sdk/types";
import { candleTargets, type CandleTarget } from "./features/tavern-props/candleTargets";
import type { CandleState } from "../../party/candles";
import { toWorld, doorwayApproach, SEAT_REACH, type Floor } from "./floor";

// Reserve movement, chat, HUD, emotes (1–9) and the E/Q world shortcuts.
export const propActionKeys = ["J", "K", "L", "U", "I", "O"] as const;

export interface RoomProp {
  id: string;
  position: Vec3;
  label: string;
  interactionRadius?: number;
  /** Return false when an attempted action was out of reach or on cooldown. */
  onInteract: () => void | boolean;
}

export type Target = {
  id: string;
  position: Vec3;
  label: string;
  nearby: boolean;
} & (
  | { kind: "seat"; seat: Seat; occupied: boolean }
  | { kind: "portal"; portal: PortalDefinition; built: boolean; blocked: boolean }
  | { kind: "object"; item: InteractableDefinition; inactive?: boolean }
  | { kind: "station"; item: InteractableDefinition; station: Station; spot: Vec3; viewAngle?: number }
  | ServingTarget
  | ({ kind: "prop"; secondary?: boolean } & RoomProp)
  | { kind: "firewood" }
  | CandleTarget
);

/** Yield the E shortcut to nearby targets when aiming with no throw target, or to a nearby door while holding. */
export function snowballOwnsInteractKey(
  snowball: "held" | "aiming" | false | undefined,
  hasSnowballTarget: boolean,
  primary: Target | null,
): boolean {
  if (!snowball) return false;
  if (hasSnowballTarget) return true;
  if (snowball === "aiming") return !primary;
  return primary?.kind !== "portal";
}

/** A station can be in reach even if its counter's origin is across the room. */
export function orderCameraTarget(source: string, targets: Target[], nearest: InteractableDefinition | null) {
  for (const target of targets) {
    if (target.kind === "station" && target.nearby && target.viewAngle !== undefined && target.item.slug === source) {
      return { counter: target.item, station: target };
    }
  }
  if (nearest?.slug === source) return { counter: nearest, station: undefined };
}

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
  props: readonly RoomProp[] = [],
  catAway = false,
  offsiteCounter?: InteractableDefinition,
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
  const staffOrder = player.role === "bartender" ? guests.find(guest =>
    guest.order?.phase === "preparing" && guest.order.handoff?.baristaId === player.id
  )?.order : undefined;
  for (const prop of props) {
    // Rank by footprint so even a high wall fixture is reachable.
    const distance = Math.hypot(x - prop.position[0], z - prop.position[2]);
    add({ ...prop, kind: "prop", nearby: distance <= (prop.interactionRadius ?? 1.55) }, distance);
  }
  const fire = hearth && floor.room.hearth;
  if (fire) {
    add({
      kind: "firewood", id: "firewood", label: "Add firewood", position: fire.position,
      nearby: Math.hypot(x - fire.position[0], z - fire.position[2]) <= 3.1,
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
    if (catAway && item.slug === "cafe-cat") {
      targets.push({ kind: "object", id: item.slug, item, position: item.position,
        inactive: true, nearby: false, label: item.title });
      continue;
    }
    const [ix, iy, iz] = item.position;
    const distance = Math.hypot(ix - x, iy - y, iz - z);
    const nearby = distance <= (item.interactionRadius ?? 2.8);
    if (nearby && distance < closestObject) {
      nearestInteractable = item;
      closestObject = distance;
    }
    const order = staffOrder ?? player.order;
    const atMachine = order?.phase === "preparing" && order.handoff?.baristaId === player.id;
    const recipe = (order?.direct || atMachine) && order.source === item.slug
      ? item.consumables?.find(candidate => candidate.name === order.item) : undefined;
    // Older direct orders only identify the recipe. Pick a single matching station.
    const preparing = recipe && item.stations?.find(station =>
      station.preparation?.kind === recipe.kind && (!order?.stationId || station.id === order.stationId)
    );
    for (const station of item.stations ?? []) {
      const position = toWorld(item.position, station.position);
      const approach = player.role === "bartender" && station.staffApproach
        ? station.staffApproach : station.approach;
      const prep = station === preparing ? station.preparation : undefined;
      add({
        kind: "station", id: item.slug + "." + station.id, item, station, position,
        spot: [item.position[0] + approach[0], 0, item.position[2] + approach[2]],
        label: prep && recipe ? prep.label + " · " + recipe.name : station.label,
        viewAngle: prep?.viewAngle,
        nearby: Math.hypot(x - position[0], z - position[2]) <= (station.interactionRadius ?? 2.45),
      });
    }
    const ready = item.serving && canCollect && player.order?.source === item.slug;
    // When a ticket is ready its tray takes the counter's place in the E
    // ranking. The rest of the counter still responds to the pointer and B.
    add({
      kind: "object", id: item.slug, item, position: item.position,
      label: objectLabel(item, player, guests),
      nearby: nearby && !ready,
    });
    if (item.serving) {
      for (const target of servingTargets(item, floor.room, player, guests, settings, canCollect, tasting)) {
        // At the machine the spout is closer than the tray. Give the
        // barista their own finished cup before offering another brew.
        const ownCup = player.order?.handoff && target.action?.type === "take_order" && target.action.owner === player.id;
        add(target, ownCup ? 0 : undefined);
      }
    }
  }
  // Remote tables share the café menu, not the counter's mesh, stations or tickets.
  if (offsiteCounter) {
    for (const target of servingTargets(offsiteCounter, floor.room, player, guests, settings, false, tasting)) add(target);
  }
  if (candles) {
    for (const prop of candleTargets(floor.room, items, hearth, candles, player.id)) {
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

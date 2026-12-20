import { alcove, coffeeTable, communal, offset, tables } from "@/content/rooms/tavern/layout";
import type { InteractableDefinition, Vec3 } from "@/sdk/types";
import type { CandleAction, CandleId, CandleState } from "../../party/candles";

type Surface = { x: number; z: number; rotationY: number };

function on(surface: Surface, right: number, y: number, front: number): Vec3 {
  const { x, z } = offset(surface, right, front);
  return [x, y, z];
}

export type CandleTarget = {
  action?: CandleAction;
} & (
  | { kind: "candle"; wick: CandleId; height: number; burning: boolean }
  | { kind: "lighter"; available: boolean }
);

export function candleTargets(items: InteractableDefinition[], hearth: boolean, state: CandleState, selfId: string) {
  const carrying = state.holder === selfId;
  const props: (CandleTarget & { position: Vec3; label: string; id: string; reach?: number })[] = [];
  function candle(wick: CandleId, position: Vec3, height: number, reach?: number) {
    const burning = !state.out.includes(wick);
    props.push({
      kind: "candle", id: "candle:" + wick, wick, position, height, burning, reach,
      label: burning ? "Blow out candle" : carrying ? "Light candle" : "Needs candle lighter",
      action: burning ? { kind: "blow", id: wick } : carrying ? { kind: "light", id: wick } : undefined,
    });
  }

  for (const table of tables) {
    if (table.id === "east") {
      props.push({
        kind: "lighter", id: state.holder ? "lighter-stand" : "lighter", position: on(table, 0.54, 1.05, 0.54),
        available: !state.holder,
        label: carrying ? "Return to stand" : state.holder ? "Lighter in use" : "Pick up candle lighter",
        action: carrying ? { kind: "return" } : state.holder ? undefined : { kind: "take" },
      });
    }
    candle(table.id === "east" ? "east" : "west", on(table, 0.08, 1.05, -0.18), 0.48);
  }
  // The shared table has a continuous row of chairs along each edge.
  // Let a standing guest reach across the chair backs from either aisle.
  for (const [id, dx] of [["oak-left", -1.56], ["oak-center", 0], ["oak-right", 1.56]] as const) {
    candle(id, [communal.x + dx, 1.05, communal.z], dx === 0 ? 0.46 : 0.32, 2.95);
  }
  candle("coffee", on({ ...coffeeTable, rotationY: coffeeTable.rotationY + 0.26 }, 0.35, 0.73, -0.123), 0.34);

  if (hearth) {
    // The fireplace sits on the raised platform at 85% scale.
    for (const side of [-1, 1]) {
      const y = 0.22 + 2.49 * 0.85;
      candle(side < 0 ? "mantel-left" : "mantel-right", on(alcove, side * 0.96, y, 0.14), 0.4);
      candle(side < 0 ? "mantel-left-short" : "mantel-right-short", on(alcove, side * 0.59, y, 0.25), 0.26);
    }
  }

  for (const { slug, position: [x, y, z] } of items) {
    if (slug === "guestbook") candle("guestbook", on({ x, z, rotationY: -0.18 }, 0.43, y + 1.01, -0.14), 0.24);
    if (slug === "bar-counter") {
      candle("pastry-left", [x + 0.81, y + 2.315, z - 0.057], 0.36);
      candle("pastry-right", [x + 2.15, y + 2.315, z - 0.057], 0.36);
    }
  }
  return props;
}

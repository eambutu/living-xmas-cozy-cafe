import { toWorld } from "../../floor";
import type { CandlePlacement, InteractableDefinition, RoomDefinition, Vec3 } from "@/sdk/types";
import type { CandleAction, CandleId, CandleState } from "../../../../party/candles";

export type CandleTarget = {
  action?: CandleAction;
} & (
  | { kind: "candle"; wick: CandleId; height: number; burning: boolean }
  | { kind: "lighter"; available: boolean }
);

export function candleTargets(room: RoomDefinition, items: InteractableDefinition[], hearth: boolean, state: CandleState, selfId: string) {
  const carrying = state.holder === selfId;
  const claimed = new Set<CandleId>();
  const props: (CandleTarget & { position: Vec3; label: string; id: string; reach?: number })[] = [];
  function candle({ wick, position, height, reach }: CandlePlacement) {
    if (claimed.has(wick)) return;
    claimed.add(wick);
    const burning = !state.out.includes(wick);
    props.push({
      kind: "candle", id: "candle:" + wick, wick, position, height, burning, reach,
      label: burning ? "Blow out candle" : carrying ? "Light candle" : "Needs candle lighter",
      action: burning ? { kind: "blow", id: wick } : carrying ? { kind: "light", id: wick } : undefined,
    });
  }

  const kit = room.candleKit;
  if (!kit) return props;
  props.push({
    kind: "lighter", id: state.holder ? "lighter-stand" : "lighter", position: kit.stand,
    available: !state.holder,
    label: carrying ? "Return to stand" : state.holder ? "Lighter in use" : "Pick up candle lighter",
    action: carrying ? { kind: "return" } : state.holder ? undefined : { kind: "take" },
  });
  for (const point of kit.placements) candle(point);
  if (hearth) {
    for (const point of room.hearth?.candles ?? []) candle(point);
  }
  for (const item of items) {
    for (const point of item.candles ?? []) {
      candle({ ...point, position: toWorld(item.position, point.position) });
    }
  }
  return props;
}

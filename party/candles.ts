// A fixed set of wicks keeps the room snapshot bounded. Only the mantel
// depends on the guest's personal decor setting.
const candleIds = [
  "oak-left", "oak-center", "oak-right",
  "east", "west", "coffee", "guestbook", "pastry-left", "pastry-right",
  "mantel-left", "mantel-left-short", "mantel-right", "mantel-right-short",
] as const;

export type CandleId = typeof candleIds[number];
export type CandleAction =
  | { kind: "take" | "return" }
  | { kind: "blow" | "light"; id: CandleId };

export interface CandleState {
  holder: string | null;
  out: CandleId[];
}

export const initialCandles: CandleState = { holder: null, out: [] };

// Apply intentions, never toggles or whole client snapshots. Two guests
// blowing at once can't undo one another or accidentally relight a wick.
export function changeCandles(state: CandleState, sender: string, action: CandleAction): CandleState {
  switch (action?.kind) {
    case "take":
      if (!state.holder) return { ...state, holder: sender };
      break;
    case "return":
      if (state.holder === sender) return { ...state, holder: null };
      break;
    case "blow":
      if (candleIds.includes(action.id) && !state.out.includes(action.id)) {
        return { ...state, out: [...state.out, action.id] };
      }
      break;
    case "light":
      if (state.holder === sender && state.out.includes(action.id)) {
        return { ...state, out: state.out.filter((id) => id !== action.id) };
      }
      break;
  }
  return state;
}

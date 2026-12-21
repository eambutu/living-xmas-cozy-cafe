import type { CandleAction } from "../candles";

export type { CandleAction };

export type CandlesClientMessage = {
  type: "candle";
  action: CandleAction;
};

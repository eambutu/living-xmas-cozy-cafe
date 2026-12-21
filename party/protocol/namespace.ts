import type { CandleAction } from "./candles";

export type NamespaceClientMessage =
  | {
      type: "ns_event";
      namespace: string;
      event: string;
      payload: unknown;
    }
  | {
      type: "ns_state_set";
      namespace: string;
      key: string;
      value: unknown;
    };

export type NamespaceServerMessage =
  | {
      type: "ns_event";
      namespace: string;
      event: string;
      payload: unknown;
      senderId: string;
      timestamp: number;
    }
  | {
      type: "ns_state_updated";
      candleAction?: CandleAction;
      namespace: string;
      key: string;
      value: unknown;
      senderId: string;
    };

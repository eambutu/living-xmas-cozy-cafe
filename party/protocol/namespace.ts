import type { CandleAction } from "./candles";

export const DISCO_COOLDOWN_MS = 5000;
export const DISCO_LEAD_MS = 350;
export const musicBoxIds = ["silent-night", "jingle-bells", "we-wish-you", "winter-hearth-waltz"] as const;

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
      serverTime?: number;
      candleAction?: CandleAction;
      namespace: string;
      key: string;
      value: unknown;
      senderId: string;
    };

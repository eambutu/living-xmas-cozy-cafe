import type { Settings, Transfer } from "../servings";

export interface Order {
  id: string;
  source: string;
  item: string;
  direct?: boolean;
  /** Local ID within the order source for direct preparation. */
  stationId?: string;
  phase: "queued" | "preparing" | "ready";
}

export type ServingsClientMessage =
  | (Transfer & { transferId: string })
  | { type: "confirm_serving"; transferId: string };

export type ServingsServerMessage =
  | {
      type: "serving_changed";
      settings: Settings;
      guestId?: string;
      heldItem?: string | null;
      portionsLeft?: number;
      collected?: { owner: string; id: string };
    }
  | { type: "serving_denied" };

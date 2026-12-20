import type { CandleAction } from "./candles";
import type { Settings, Transfer } from "./servings";
import type { Outfit } from "../src/core/avatars/outfits";
import type { Hearth } from "./hearth";

export type Vec3 = [number, number, number];

// Whole degrees relative to the body's forward axis. Positive pitch looks down.
export const LOOK_INTERVAL_MS = 100;

export interface HeadLook {
  headYaw: number;
  headPitch: number;
}

export function headLook(yaw: number, pitch: number): HeadLook {
  return {
    headYaw: Math.round(Math.max(-40, Math.min(40, yaw))),
    headPitch: Math.round(Math.max(-15, Math.min(15, pitch))),
  };
}

export interface Order {
  id: string;
  source: string;
  item: string;
  direct?: boolean;
  phase: "queued" | "preparing" | "ready";
}

export interface ProfilePatch {
  name?: string;
  avatarId?: string;
  outfit?: Outfit;
  heldItem?: string | null;
  role?: string | null;
  portionsLeft?: number;
  order?: Order | null;
}

export interface PlayerState extends Partial<HeadLook> {
  id: string;
  name: string;
  color: string;
  hatColor: string;
  avatarId?: string;
  outfit?: Outfit;
  position: Vec3;
  rotationY: number;
  heldItem: string | null;
  role: string | null;
  joinedAt: number;
  seatId?: string | null;
  portionsLeft?: number;
  order?: Order | null;
}

export interface SpatialChatMessage {
  id: string;
  senderId: string;
  senderName: string;
  text: string;
  position: Vec3;
  timestamp: number;
}

export type ClientMessage =
  | ({ type: "look" } & HeadLook)
  | { type: "stoke" }
  | { type: "candle"; action: CandleAction }
  | (Transfer & { transferId: string })
  | { type: "confirm_serving"; transferId: string }
  | {
      type: "join";
      name: string;
      color: string;
      hatColor: string;
      avatarId?: string;
      outfit?: Outfit;
      position?: Vec3;
      rotationY?: number;
      heldItem?: string | null;
      portionsLeft?: number;
      role?: string | null;
    }
  | {
      type: "move";
      position: Vec3;
      rotationY: number;
      seatId?: string | null;
    }
  | ({ type: "update_profile" } & ProfilePatch)
  | {
      type: "chat";
      text: string;
    }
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

export type ServerMessage =
  | ({ type: "look"; id: string } & HeadLook)
  | { type: "hearth_stoked"; hearth: Hearth }
  | {
      type: "serving_changed";
      settings: Settings;
      guestId?: string;
      heldItem?: string | null;
      portionsLeft?: number;
      collected?: { owner: string; id: string };
    }
  | { type: "serving_denied" }
  | {
      type: "welcome";
      settings?: Settings;
      selfId: string;
      players: Record<string, PlayerState>;
      recentChat: SpatialChatMessage[];
      roomState: Record<string, Record<string, unknown>>;
      hearth?: Hearth;
      serverTime?: number;
    }
  | {
      type: "player_joined";
      player: PlayerState;
    }
  | {
      type: "player_updated";
      player: PlayerState;
    }
  | {
      type: "player_left";
      id: string;
    }
  | {
      type: "chat";
      message: SpatialChatMessage;
    }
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
    }
  | {
      type: "error";
      code: string;
      message: string;
      seatId?: string;
    };

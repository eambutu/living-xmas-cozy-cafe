import type { Outfit } from "../../src/core/avatars/outfits";
import type { Hearth } from "../hearth";
import type { Settings } from "../servings";
import type { Activity } from "./activities";
import type { SpatialChatMessage } from "./chat";
import type { HeadLook, Vec3 } from "./common";
import type { Gait } from "./movement";
import type { Order } from "./servings";

export interface ProfilePatch {
  snowballsOff?: boolean;
  preferredActivity?: Activity;
  name?: string;
  avatarId?: string;
  outfit?: Outfit;
  heldItem?: string | null;
  role?: string | null;
  portionsLeft?: number;
  order?: Order | null;
}

export type NametagStatus = "typing_idea" | "viewing_factory" | "typing_chat";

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
  snowballsOff?: boolean;
  away?: boolean;
  nametagStatus?: NametagStatus | null;
  seatId?: string | null;
  /** Server-owned continuity boundary, retained across coalesced updates. */
  walkEpoch?: number;
  walking?: boolean;
  gait?: Gait;
  /** Gliding without pushing, not a break in movement continuity. */
  coasting?: boolean;
  preferredActivity?: Activity;
  activity?: Activity | null;
  portionsLeft?: number;
  order?: Order | null;
  voiceEnabled?: boolean;
  voiceSpeaking?: boolean;
}

export type PresenceClientMessage =
  | { type: "away"; away: boolean }
  | { type: "nametag_status"; status: NametagStatus | null }
  | ({ type: "look" } & HeadLook)
  | {
      type: "join";
      snowballsOff?: boolean;
      gait?: Gait;
      preferredActivity?: Activity;
      away?: boolean;
      nametagStatus?: NametagStatus | null;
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
  | ({ type: "update_profile" } & ProfilePatch);

export type PresenceServerMessage =
  | ({ type: "look"; id: string } & HeadLook)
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
      slide?: { from: string; to: string; settings: Settings };
      player: PlayerState;
    }
  | {
      type: "player_left";
      id: string;
    };

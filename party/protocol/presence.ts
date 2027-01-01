import type { Outfit } from "../../src/core/avatars/outfits";
import type { Hearth } from "../hearth";
import type { Settings } from "../servings";
import type { Activity } from "./activities";
import type { SpatialChatMessage } from "./chat";
import type { HeadLook, Vec3 } from "./common";
import type { Gait } from "./movement";
import type { Order } from "./servings";

export const WISP_DELAY_MS = 5 * 60_000;
export const WISP_GROWTH_MS = 15 * 60_000;
export const FRESHEN_COOLDOWN_MS = 1000;

// Carry only the elapsed cosmetic progress between room sockets. Everyone
// gets five fresh minutes; only growth after that runs faster downstairs.
function wispRate(room: string) {
  return room === "basement" ? 3 : 1;
}

export function wispStartAt(ageMs: unknown, room: string, now: number) {
  const age = typeof ageMs === "number" && Number.isFinite(ageMs)
    ? Math.max(0, Math.min(ageMs, WISP_DELAY_MS + WISP_GROWTH_MS))
    : 0;
  const growth = age - WISP_DELAY_MS;
  return now - growth / (growth > 0 ? wispRate(room) : 1);
}

export function wispAgeMs(startAt: number, room: string, now: number) {
  const elapsed = now - startAt;
  const growth = elapsed > 0 ? elapsed * wispRate(room) : elapsed;
  return Math.max(0, WISP_DELAY_MS + Math.min(growth, WISP_GROWTH_MS));
}

export interface ProfilePatch {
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
  visitorId?: string;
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
  /** Server clock anchor for this room, independent of profile and movement. */
  wispsAt?: number;
  snowball?: "held" | "aiming";
  /** Server clock timestamp when the held snowball finishes melting in this room. */
  snowballMeltsAt?: number;
  away?: boolean;
  nametagStatus?: NametagStatus | null;
  seatId?: string | null;
  /** Server-owned continuity boundary, retained across coalesced updates. */
  walkEpoch?: number;
  walking?: boolean;
  gait?: Gait;
  /** Gliding without pushing, not a break in movement continuity. */
  coasting?: boolean;
  /** True while holding sprint during active movement. */
  sprinting?: boolean;
  preferredActivity?: Activity;
  activity?: Activity | null;
  portionsLeft?: number;
  order?: Order | null;
  voiceEnabled?: boolean;
  voiceSpeaking?: boolean;
}

export type PresenceClientMessage =
  | { type: "freshen_up" }
  | { type: "away"; away: boolean }
  | { type: "nametag_status"; status: NametagStatus | null }
  | ({ type: "look" } & HeadLook)
  | {
      type: "join";
      visitorId?: string;
      visitorToken?: string;
      wispAgeMs?: number;
      snowball?: "held" | "aiming";
      snowballRemainingMs?: number;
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
    }
  // Sent only to the joining socket. The token never enters PlayerState.
  | { type: "visitor_identity"; visitorId: string; visitorToken: string };

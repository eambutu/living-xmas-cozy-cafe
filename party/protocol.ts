import type { CandleAction } from "./candles";
import type { Settings, Transfer } from "./servings";
import type { Outfit } from "../src/core/avatars/outfits";
import type { Hearth } from "./hearth";
import type { StickerId } from "./stickers";

export type Vec3 = [number, number, number];

export const TAP_COOLDOWN_MS = 5000;
export const LOOK_INTERVAL_MS = 100;
// Relay each guest's movement and profile edits at most this often.
export const PLAYER_RELAY_INTERVAL_MS = 50;
export const JOIN_COOLDOWN_MS = 1000;
export const MAX_NAME_LENGTH = 24;

export function guestName(value: unknown): string {
  if (typeof value !== "string") return "";
  const bounded = value.replace(/[\r\n\t]+/g, " ").trim().slice(0, MAX_NAME_LENGTH);
  // maxLength counts UTF-16 units. Drop lone surrogates left by a cut pair.
  const name = bounded.replace(/[\uD800-\uDFFF]/gu, "").trim();
  // Require a visible base character without stripping joiners or accents from names.
  return /[^\s\p{Cc}\p{Cf}\p{M}\p{Default_Ignorable_Code_Point}\u2800]/u.test(name) ? name : "";
}

// Whole degrees relative to the body's forward axis. Positive pitch looks down.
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

export const ROOM_SWITCH_CODE = 4002;
export const CONNECTION_TIMEOUT_CODE = 4000;
export const ROOM_JOIN_TIMEOUT_MS = 15_000;
export const SOCKET_BACKOFF = {
  minReconnectionDelay: 3000,
  maxReconnectionDelay: 30_000,
  reconnectionDelayGrowFactor: 2,
};
export const HEARTBEAT_INTERVAL_MS = 30_000;
export const CONNECTION_TIMEOUT_MS = 150_000;
export const PROP_COOLDOWN_MS = 800;

export const waterCooler = {
  position: [7.07, 0, -5.73] as Vec3,
  interactionRadius: 1.65,
};

export function atCooler([x, y, z]: Vec3) {
  const { position, interactionRadius } = waterCooler;
  return Math.hypot(x - position[0], y - position[1], z - position[2]) <= interactionRadius;
}

// Transient namespace events. Only the ID travels over the wire.
export const EMOTE_NAMESPACE = "cafe-avatars";
export const EMOTE_EVENT = "emote";
export const EMOTE_COOLDOWN_MS = 600;
export const EMOTE_CHAT_COOLDOWN_MS = 5000;
export const emoteIds = ["wave", "cheer", "dance", "spin", "yawn", "heart", "party", "laugh", "clap"] as const;
export type EmoteId = typeof emoteIds[number];

export const emoteChatActions: Partial<Record<EmoteId, string>> = {
  wave: "waves",
  cheer: "cheers",
  yawn: "yawns",
  laugh: "laughs",
  clap: "claps",
};

export function isEmote(value: unknown): value is EmoteId {
  return emoteIds.some(id => id === value);
}

const consoleCommands = [
  "status", "agents", "ship", "coffee", "cozy", "credits", "sudo coffee", "meow", "git blame",
] as const;
export type ConsoleCommand = typeof consoleCommands[number];

export function isConsoleCommand(value: unknown): value is ConsoleCommand {
  return consoleCommands.some(command => command === value);
}

export interface Order {
  id: string;
  source: string;
  item: string;
  direct?: boolean;
  /** Local ID within the order source for direct preparation. */
  stationId?: string;
  phase: "queued" | "preparing" | "ready";
}

export const activities = ["laptop", "phone", "book", "journal"] as const;
export type Activity = typeof activities[number];

export function isActivity(value: unknown): value is Activity {
  return activities.some((activity) => activity === value);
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

export type Gait = "walk" | "skate";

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
  away?: boolean;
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
}

export type MessageBody =
  | { text: string; stickerId?: never }
  | { stickerId: StickerId; text?: never };

export type SpatialChatMessage = MessageBody & {
  id: string;
  senderId: string;
  senderName: string;
  position: Vec3;
  timestamp: number;
  mentions?: { start: number; end: number }[];
  mentionedIds?: string[];
  kind?: "action";
};

// The world socket spans room changes. Only the room-local playerId changes
// at a doorway, so a private thread can follow its guest across rooms.
export interface WorldGuest extends Pick<PlayerState, "id" | "name" | "avatarId" | "color" | "hatColor" | "away"> {
  roomSlug: string;
  playerId: string;
}

export type DirectMessage = MessageBody & {
  id: string;
  senderId: string;
  recipientId: string;
};

// Delivered privately to the joined socket, never part of PlayerState.
export interface WorldTicket {
  type: "presence";
  roomSlug: string;
  playerId: string;
  token: string;
}

export type WorldRequest =
  | WorldTicket
  | { type: "shoulder_tap"; recipientId: string }
  | { type: "follow"; targetId: string | null }
  | ({ type: "dm"; recipientId: string } & MessageBody);

export type WorldEvent =
  | { type: "shoulder_tap"; senderName: string; senderId: string; recipientId: string }
  | { type: "follower"; followerId: string; followerName: string; active: boolean }
  | { type: "directory"; selfId: string; guests: WorldGuest[] }
  | { type: "present"; guest: WorldGuest }
  | { type: "left"; id: string }
  | { type: "dm"; message: DirectMessage }
  | { type: "dm_failed"; recipientId: string; reason: string };

export type ClientMessage =
  | { type: "ping" }
  | { type: "away"; away: boolean }
  | ({ type: "look" } & HeadLook)
  | { type: "stoke" }
  | { type: "set_activity"; activity: Activity | null; seatId: string }
  | { type: "candle"; action: CandleAction }
  | (Transfer & { transferId: string })
  | { type: "confirm_serving"; transferId: string }
  | {
      type: "join";
      gait?: Gait;
      preferredActivity?: Activity;
      away?: boolean;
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
      /** True for a walking segment (including its final position), false for a relocation. */
      walking?: boolean;
      coasting?: boolean;
      activity?: Activity;
    }
  | { type: "set_gait"; gait: Gait }
  | ({ type: "update_profile" } & ProfilePatch)
  | ({ type: "chat" } & MessageBody)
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
  | WorldTicket
  | { type: "hearth_stoked"; byYou?: boolean; hearth: Hearth }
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
      slide?: { from: string; to: string; settings: Settings };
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

import type { MessageBody } from "./chat";
import type { FollowWorldEvent, FollowWorldRequest } from "./follow";
import type { ModerationWorldEvent, ModerationWorldRequest } from "./moderation";
import type { PlayerState } from "./presence";

// The world socket spans room changes. Only the room-local playerId changes
// at a doorway, so a private thread can follow its guest across rooms.
export interface WorldGuest extends Pick<PlayerState, "id" | "visitorId" | "name" | "avatarId" | "color" | "hatColor" | "away"> {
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
  | FollowWorldRequest
  | ModerationWorldRequest
  | ({ type: "dm"; recipientId: string } & MessageBody);

export type WorldEvent =
  | { type: "shoulder_tap"; senderName: string; senderId: string; recipientId: string }
  | FollowWorldEvent
  | ModerationWorldEvent
  | { type: "directory"; selfId: string; guests: WorldGuest[]; communityMuted?: string[] }
  | { type: "present"; guest: WorldGuest }
  | { type: "left"; id: string }
  | { type: "dm"; message: DirectMessage }
  | { type: "dm_failed"; recipientId: string; reason: string };

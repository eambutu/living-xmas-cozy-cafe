export const MIN_BLOCKER_PRESENCE_MS = 30_000;
export const COMMUNITY_MUTE_DECAY_MS = 2 * 60 * 60 * 1000;
export const SMALL_ROOM_POPULATION_LIMIT = 6;
export const SMALL_ROOM_BLOCK_THRESHOLD = 2;
export const DEFAULT_BLOCK_THRESHOLD = 3;

export type ModerationWorldRequest =
  | { type: "block_guest"; visitorId: string }
  | { type: "unblock_guest"; visitorId: string };

export type ModerationWorldEvent = {
  type: "community_mutes";
  visitorIds: string[];
};

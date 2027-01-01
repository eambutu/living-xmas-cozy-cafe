export const MIN_BLOCKER_PRESENCE_MS = 30_000;
export const COMMUNITY_MUTE_DECAY_MS = 2 * 60 * 60 * 1000;
export const SMALL_ROOM_POPULATION_LIMIT = 6;
export const SMALL_ROOM_BLOCK_THRESHOLD = 2;
export const DEFAULT_BLOCK_THRESHOLD = 3;

export const MAINTAINER_LOGIN = "eambutu";
export const MOD_TOKEN_TTL_MS = 5 * 60 * 1000;
export const MAX_MOD_TOKEN_TTL_MS = 15 * 60 * 1000;
export const KICK_COOLDOWN_MS = 5 * 60 * 1000;
export const KICKED_CLOSE_CODE = 4004;
export const KICKED_CLOSE_REASON = "Removed by room maintainer";

export type MaintainerAction = "shadow_mute" | "unmute" | "kick";

export function isMaintainerAction(value: unknown): value is MaintainerAction {
  return value === "shadow_mute" || value === "unmute" || value === "kick";
}

export type ModerationWorldRequest =
  | { type: "block_guest"; visitorId: string }
  | { type: "unblock_guest"; visitorId: string }
  | { type: "mod_action"; action: MaintainerAction; visitorId: string; guestId?: string; token: string };

export type ModerationWorldEvent =
  | { type: "community_mutes"; visitorIds: string[] }
  | {
      type: "mod_action_result";
      ok: boolean;
      action: MaintainerAction;
      visitorId: string;
      error?: string;
    };

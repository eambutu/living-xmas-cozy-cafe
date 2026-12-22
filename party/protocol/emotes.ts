// Transient namespace events. Only the ID travels over the wire.
export const EMOTE_NAMESPACE = "cafe-avatars";
export const EMOTE_EVENT = "emote";
export const EMOTE_COOLDOWN_MS = 600;
export const EMOTE_CHAT_COOLDOWN_MS = 5000;
export const TRICK_MS = 1500;
export const skateTrickIds = ["spin", "jump", "axel"] as const;
export type SkateTrick = typeof skateTrickIds[number];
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

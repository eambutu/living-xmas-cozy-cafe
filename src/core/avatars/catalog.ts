// Also imported by the PartyKit worker. Keep this module free of rendering code.
export const avatars = [
  { id: "honey-bear", name: "Honey Bear" },
  { id: "mochi-bunny", name: "Mochi Bunny" },
  { id: "yuzu-shiba", name: "Yuzu Shiba" },
  { id: "matcha-calico", name: "Matcha Calico Cat" },
  { id: "cinnamon-red-panda", name: "Cinnamon Red Panda" },
  { id: "snow-fox", name: "Snow Fox" },
  { id: "mochi-penguin", name: "Mochi Penguin" },
  { id: "hoot-owl", name: "Hoot Owl" },
  { id: "holly-reindeer", name: "Holly Reindeer" },
  { id: "yuzu-capybara", name: "Yuzu Capybara" },
  { id: "kero-frog", name: "Kero Frog" },
  { id: "polar-bear", name: "Polar Bear" },
] as const;

export type AvatarId = (typeof avatars)[number]["id"];
export const defaultAvatar = "honey-bear";
const ids = new Set<string>(avatars.map(({ id }) => id));

export function isAvatarId(value: unknown): value is AvatarId {
  return typeof value === "string" && value.length <= 32 && ids.has(value);
}

export function resolveAvatar(value: unknown): AvatarId {
  return isAvatarId(value) ? value : defaultAvatar;
}

import type { AvatarId } from "./catalog";

// Keep the picker and the PartyKit worker on the same allowlists.
export const hats = {
  none: "None", beanie: "Beanie", beret: "Beret", earmuffs: "Earmuffs", santa: "Santa", bow: "Bow", yuzu: "Yuzu",
};
export const tops = { sweater: "Sweater", cardigan: "Cardigan", apron: "Apron", capelet: "Capelet" };
export const accessories = { none: "None", scarf: "Scarf", glasses: "Glasses", bowtie: "Bow tie", bell: "Bell" };

export type HatId = keyof typeof hats;
export type TopId = keyof typeof tops;
export type AccessoryId = keyof typeof accessories;
export type Outfit = { hat?: HatId; top?: TopId; accessory?: AccessoryId };

function isOption<T extends object>(options: T, value: unknown): value is keyof T {
  return typeof value === "string" && Object.hasOwn(options, value);
}

export function sanitizeOutfit(value: unknown, current?: Outfit): Outfit | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return current;
  const { hat, top, accessory } = value as Record<string, unknown>;
  const next = { ...current };
  if (isOption(hats, hat)) next.hat = hat;
  if (isOption(tops, top)) next.top = top;
  if (isOption(accessories, accessory)) next.accessory = accessory;
  return next.hat || next.top || next.accessory ? next : undefined;
}

// Guests without an outfit start in their character's signature clothes.
const signature: Partial<Record<AvatarId, Outfit>> = {
  "honey-bear": { hat: "beanie", accessory: "scarf" },
  "mochi-bunny": { hat: "bow" },
  "yuzu-shiba": { accessory: "scarf" },
  "matcha-calico": { hat: "beret", accessory: "bell" },
  "cinnamon-red-panda": { accessory: "scarf" },
  "snow-fox": { top: "capelet" },
  "mochi-penguin": { hat: "earmuffs" },
  "hoot-owl": { accessory: "glasses" },
  "holly-reindeer": { accessory: "scarf" },
  "yuzu-capybara": { hat: "yuzu" },
  "polar-bear": { hat: "earmuffs" },
};

export function resolveOutfit(id: AvatarId, outfit?: Outfit): Required<Outfit> {
  const defaults = signature[id];
  return {
    hat: outfit?.hat ?? defaults?.hat ?? "none",
    top: outfit?.top ?? defaults?.top ?? "sweater",
    accessory: outfit?.accessory ?? defaults?.accessory ?? "none",
  };
}

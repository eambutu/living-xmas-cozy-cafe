import { useWorldContext } from "@/core/WorldContext";
import type { Consumable } from "../types";

/** Only tickets with an assigned tray or worktop spot, in world coordinates. */
export function usePreparingServings<T extends Consumable>(menu: readonly T[]) {
  const { targets } = useWorldContext();
  return targets.flatMap(target => {
    if (target.kind !== "serving" || !target.preparing) return [];
    const recipe = menu.find(item => item === target.recipe);
    return recipe ? [{ id: target.id, recipe, position: target.position }] : [];
  });
}

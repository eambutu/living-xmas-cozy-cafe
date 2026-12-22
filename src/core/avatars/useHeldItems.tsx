"use client";

import { useMemo, type ReactNode } from "react";
import type { Consumable, PlayerState, RoomDefinition } from "@/sdk/types";
import { PlainCup } from "./CharacterModels";

interface HeldConsumableMeta {
  name: string;
  kind: Consumable["kind"];
  portions: number;
}

interface UseHeldItemsOptions {
  player: PlayerState;
  isSelf: boolean;
  item?: Consumable;
  heldConsumable?: HeldConsumableMeta | null;
  activeRoom: RoomDefinition;
  lighterSpark?: number;
  prop?: "phone" | "book";
  hidden: boolean;
}

export interface AvatarHeldItems {
  serving?: Consumable;
  heldItem: PlayerState["heldItem"];
  lighter: ReactNode;
  firstPersonDrink: boolean;
  portionsLeft: PlayerState["portionsLeft"];
  snowball: PlayerState["snowball"];
  snowballMeltsAt: PlayerState["snowballMeltsAt"];
}

export function useHeldItems({
  player,
  isSelf,
  item,
  heldConsumable,
  activeRoom,
  lighterSpark,
  prop,
  hidden,
}: UseHeldItemsOptions): AvatarHeldItems {
  const serving = useMemo<Consumable | undefined>(() => {
    // Closed counters still honor sips. Use only their metadata, never the disabled model.
    if (item || !isSelf || heldConsumable?.kind !== "drink" || heldConsumable.name !== player.heldItem) return item;
    return { name: heldConsumable.name, kind: "drink", portions: heldConsumable.portions, Component: PlainCup };
  }, [item, isSelf, heldConsumable, player.heldItem]);

  const Lighter = activeRoom.candleKit?.Lighter;
  const lighter = !prop && Lighter && lighterSpark !== undefined ? <Lighter spark={lighterSpark} /> : undefined;

  return {
    serving,
    heldItem: prop ? null : player.heldItem,
    lighter,
    firstPersonDrink: hidden && serving?.kind === "drink",
    portionsLeft: player.portionsLeft,
    snowball: player.snowball,
    snowballMeltsAt: player.snowballMeltsAt,
  };
}

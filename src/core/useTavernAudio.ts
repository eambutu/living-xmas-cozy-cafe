import { useEffect, useLayoutEffect, useRef } from "react";
import type { Order, PlayerState } from "../../party/protocol";
import type { Hearth } from "../../party/hearth";
import { alcove } from "@/content/rooms/tavern/layout";
import type { Consumable } from "@/sdk/types";
import { createSoundEffects } from "./soundEffects";

interface AudioScene {
  roomSlug?: string;
  fireplace: boolean;
  hearth: Hearth;
  soundMuted: boolean;
  selfPlayer: PlayerState;
  others: Record<string, PlayerState>;
  tasting: boolean;
  consumables: Map<string, Consumable>;
}

export function useTavernAudio({
  roomSlug, fireplace, hearth, soundMuted, selfPlayer, others, tasting, consumables,
}: AudioScene) {
  const sounds = useRef<ReturnType<typeof createSoundEffects> | null>(null);
  useLayoutEffect(() => {
    const effects = createSoundEffects();
    sounds.current = effects;
    return () => {
      sounds.current = null;
      effects.dispose();
    };
  }, []);

  const [x, , z] = selfPlayer.position;
  const distance = roomSlug === "tavern" && fireplace ? Math.hypot(x - alcove.x, z - alcove.z) : null;
  const previousRoom = useRef(roomSlug);
  useLayoutEffect(() => {
    const changed = previousRoom.current && previousRoom.current !== roomSlug;
    previousRoom.current = roomSlug;
    if (changed) sounds.current?.stopAll();
    sounds.current?.setScene(!roomSlug || soundMuted, distance, hearth);
    if (changed) sounds.current?.play("door");
  }, [roomSlug, soundMuted, distance, hearth]);

  const { heldItem, order, role, seatId } = selfPlayer;
  const item = heldItem ? consumables.get(heldItem) : undefined;
  useEffect(() => {
    if (tasting && item) sounds.current?.play(item.kind === "drink" ? "sip" : "bite");
  }, [tasting, item]);

  // Use actual transitions so keyboard, HUD and mesh actions sound alike.
  // Silent on snapshot restoration, denied actions and room resets.
  const previous = useRef({ roomSlug, seatId, order, others, heldItem });
  useEffect(() => {
    const last = previous.current;
    previous.current = { roomSlug, seatId, order, others, heldItem };
    if (!roomSlug || last.roomSlug !== roomSlug) return;
    if (!!last.seatId !== !!seatId) sounds.current?.play(seatId ? "sit" : "stand");

    function barSound(before?: Order | null, after?: Order | null) {
      if (after?.source !== "bar-counter") return;
      if (before?.id === after.id && before.phase === after.phase) return;
      const recipe = consumables.get(after.item);
      if (after.phase === "preparing" && recipe) {
        sounds.current?.play(recipe.kind === "drink" ? "brew" : "cupboard");
      }
      if (after.phase === "ready") sounds.current?.play("serve");
    }

    barSound(last.order, order);
    if (!last.heldItem && item) sounds.current?.play(item.kind === "drink" ? "pickup" : "plate");
    // The on-duty barista hears guests' tickets progress too. Skip existing
    // orders received in a welcome or after reconnecting.
    if (role === "bartender" && others !== last.others) {
      for (const guest of Object.values(others)) {
        const before = last.others[guest.id]?.order;
        if (before && before.id === guest.order?.id) barSound(before, guest.order);
      }
    }
  }, [roomSlug, order, role, seatId, heldItem, item, others, consumables]);

  return sounds;
}

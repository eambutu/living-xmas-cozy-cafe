import { useEffect, useLayoutEffect, useRef } from "react";
import type { Order, PlayerState, Vec3 } from "../../../../party/protocol";
import { EMOTE_EVENT, EMOTE_NAMESPACE, isEmote } from "../../../../party/protocol";
import type { WorldContextValue } from "../../WorldProvider";
import type { Hearth } from "../../../../party/hearth";
import type { Consumable, Seat } from "@/sdk/types";
import { sharedCounter } from "../../../../party/servings";
import type { BlockTarget } from "../moderation/blockList";
import { createSoundEffects } from "./soundEffects";

export function guestDistance([x, , z]: Vec3, [gx, , gz]: Vec3) {
  return Math.hypot(x - gx, z - gz);
}

interface AudioScene {
  subscribeNamespaceEvent: WorldContextValue["subscribeNamespaceEvent"];
  roomSlug?: string;
  fireplace?: Vec3;
  seats: Seat[];
  counter?: Vec3;
  hearth: Hearth;
  soundMuted: boolean;
  selfPlayer: PlayerState;
  others: Record<string, PlayerState>;
  isBlockedRef?: React.RefObject<(target: BlockTarget) => boolean>;
  tasting: boolean;
  consumables: Map<string, Consumable>;
}

export function useTavernAudio({
  roomSlug, seats, fireplace, counter, hearth, soundMuted, selfPlayer, others, isBlockedRef, tasting, consumables, subscribeNamespaceEvent,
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
  const distance = fireplace ? Math.hypot(x - fireplace[0], z - fireplace[2]) : null;
  const previousRoom = useRef(roomSlug);
  useLayoutEffect(() => {
    const changed = previousRoom.current && previousRoom.current !== roomSlug;
    previousRoom.current = roomSlug;
    if (changed) sounds.current?.stopAll("door");
    sounds.current?.setScene(!roomSlug || soundMuted, distance, hearth);
  }, [roomSlug, soundMuted, distance, hearth]);

  // One clock for the room. Movement updates the listener and guests
  // without restarting anyone's cadence or scheduling faraway sounds.
  const nearby = useRef({ selfPlayer, others });
  useLayoutEffect(() => {
    nearby.current = { selfPlayer, others };
  }, [selfPlayer, others]);
  useEffect(() => subscribeNamespaceEvent(EMOTE_NAMESPACE, EMOTE_EVENT, (id, { senderId, position }) => {
    if (!isEmote(id)) return;
    const listener = nearby.current.selfPlayer;
    if (senderId !== listener.id && isBlockedRef?.current(nearby.current.others[senderId] ?? senderId)) {
      sounds.current?.stopEmote(senderId);
      return;
    }
    sounds.current?.stopEmote(senderId);
    if (senderId === listener.id) sounds.current?.play(id, 0, 1, senderId);
    else if (position) sounds.current?.playGuest(id, guestDistance(listener.position, position), senderId);
  }), [subscribeNamespaceEvent, isBlockedRef]);

  useEffect(() => {
    if (!roomSlug || !seats.length || soundMuted) return;
    const due = new Map<string, { activity: string; time: number }>();
    const timer = window.setInterval(() => {
      const { selfPlayer, others } = nearby.current;
      // The listener gets the same quiet close-up gain at zero meters.
      const nearest = [selfPlayer, ...Object.values(others)]
        .filter((guest) => (guest.away || (guest.activity && (!guest.nametagStatus || guest.nametagStatus === "typing_chat"))) && guest.activity !== "phone" &&
          seats.some((seat) => seat.id === guest.seatId))
        .map((guest) => ({ guest, meters: guestDistance(selfPlayer.position, guest.position) }))
        .filter(({ meters }) => meters < 7)
        .sort((a, b) => a.meters - b.meters).slice(0, 2);
      for (const id of due.keys()) {
        if (!nearest.some(({ guest }) => guest.id === id)) due.delete(id);
      }
      const now = performance.now();
      for (const { guest, meters } of nearest) {
        const { id } = guest;
        // A selected activity takes precedence over the automatic away laptop.
        const activity = guest.activity ?? (guest.away ? "laptop" : null);
        if (!activity || activity === "phone") continue;
        const next = due.get(id);
        if (next?.activity === activity && now < next.time) continue;
        if (next?.activity === activity) sounds.current?.playGuest(activity, meters);
        const interval = activity === "book" ? 4900 + Math.random() * 2300 : 960 + Math.random() * 1900;
        due.set(id, { activity, time: now + interval });
      }
    }, 300);
    return () => window.clearInterval(timer);
  }, [roomSlug, seats, soundMuted]);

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
      if (!after || !consumables.has(after.item)) return;
      if (before?.id === after.id && before.phase === after.phase) return;
      const recipe = consumables.get(after.item);
      if (after.phase === "preparing" && recipe) {
        sounds.current?.play(recipe.kind === "drink" ? "brew" : "cupboard");
      }
      if (after.phase === "ready") sounds.current?.play("serve");
    }

    barSound(last.order, order);
    if (!last.heldItem && item) sounds.current?.play(item.kind === "drink" ? "pickup" : "plate");
    if (others === last.others) return;
    for (const guest of Object.values(others)) {
      const before = last.others[guest.id];
      if (!before) continue;
      const meters = guestDistance(nearby.current.selfPlayer.position, guest.position);
      const recipe = guest.heldItem && consumables.get(guest.heldItem);
      if (recipe && guest.heldItem === before.heldItem && guest.portionsLeft !== undefined &&
          guest.portionsLeft < (before.portionsLeft ?? recipe.portions)) {
        sounds.current?.playGuest(recipe.kind === "drink" ? "sip" : "bite", meters);
      }
      const ticket = guest.order;
      if (!counter || ticket?.source !== sharedCounter) continue;
      const sameTicket = before.order?.id === ticket.id;
      if (sameTicket && before.order?.phase === ticket.phase) continue;
      // Queued orders belong to the customer even while the barista pours.
      const sourceDistance = ticket.direct ? meters : guestDistance(nearby.current.selfPlayer.position, counter);
      const kind = consumables.get(ticket.item)?.kind;
      if (ticket.phase === "preparing" && kind === "drink") {
        sounds.current?.playGuest("steam", sourceDistance);
      } else if (role === "bartender" && sameTicket) {
        if (ticket.phase === "ready") sounds.current?.playGuest("serve", sourceDistance);
        if (ticket.phase === "preparing" && kind) sounds.current?.playGuest("cupboard", sourceDistance);
      }
    }
  }, [roomSlug, order, role, seatId, heldItem, item, others, consumables, counter]);

  return sounds;
}

import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { CoasterSlide } from "./coasterSlide";
import type { RoomDefinition } from "@/sdk/types";
import type { ClientMessage, PlayerState, ProfilePatch, ServerMessage } from "../../../../party/protocol";
import { handoffSlot, initialSettings, transfer, type Settings, type Transfer } from "../../../../party/servings";

type ServingMessage = Extract<ServerMessage, { type: "serving_changed" | "serving_denied" }>;

export function useServings(
  player: RefObject<PlayerState>,
  patchLocal: (patch: Partial<PlayerState>) => void,
  updateProfile: (patch: ProfilePatch) => void,
  send: (msg: ClientMessage) => void,
  { slug, servingSpots }: RoomDefinition,
) {
  const [settings, setSettings] = useState(() => initialSettings(slug));
  const [slides, setSlides] = useState<Record<string, CoasterSlide>>({});
  useLayoutEffect(() => {
    // A pickup can remove the last mesh sampling an unfinished slide.
    for (const slide of Object.values(slides)) {
      if (settings[slide.to]?.id !== slide.dishId) slide.finish();
    }
  }, [settings, slides]);
  const applySlide = useCallback(({ from, to, settings }: { from: string; to: string; settings: Settings }) => {
    setSettings(settings);
    const dish = settings[to];
    const origin = servingSpots?.[from];
    const destination = servingSpots?.[to];
    if (!dish || !origin || !destination) return;
    const slide = new CoasterSlide(from, to, dish.id, origin, destination);
    setSlides((previous) => ({ ...previous, [from]: slide }));
    return slide;
  }, [servingSpots]);
  const shared = useRef(false);
  const pending = useRef<string | null>(null);

  const confirm = useCallback(() => {
    if (pending.current) send({ type: "confirm_serving", transferId: pending.current });
    pending.current = null;
  }, [send]);

  const resetSettings = useCallback((snapshot?: Settings, selfId = player.current.id, room = slug) => {
    const handoff = snapshot?.[handoffSlot(selfId)];
    const restored = !!handoff && handoff.id === pending.current;
    if (restored) {
      // The server committed before we lost the reply. Correct the paw
      // sent by join, including any remaining bites, without taking twice.
      updateProfile({ heldItem: handoff.item || null, portionsLeft: handoff.portionsLeft });
      confirm();
    }
    shared.current = !!snapshot;
    pending.current = null;
    setSettings(snapshot ?? initialSettings(room));
    setSlides({});
    return restored;
  }, [confirm, player, slug, updateProfile]);

  const disconnectServings = useCallback(() => {
    // Keep the pending request for welcome, but never make a local copy
    // of dishes from the last shared snapshot while reconnecting.
    if (shared.current) setSettings({});
    shared.current = false;
  }, []);

  const abandonServing = useCallback(() => {
    if (shared.current || !pending.current) return;
    pending.current = null;
    // An unconfirmed set-down may already be on another guest's plate.
    // Only leave it behind when the guest explicitly chooses to do so.
    updateProfile({ heldItem: null });
  }, [updateProfile]);

  const receiveServing = useCallback((msg: ServingMessage) => {
    if (msg.type === "serving_denied") {
      pending.current = null;
      return;
    }
    setSettings(msg.settings);
    const { id, order } = player.current;
    if (msg.collected?.owner === id && order?.id === msg.collected.id) patchLocal({ order: null });
    if (msg.guestId === id && msg.heldItem !== undefined) {
      confirm();
      patchLocal({
        heldItem: msg.heldItem,
        portionsLeft: msg.heldItem ? msg.portionsLeft : undefined,
        ...(msg.heldItem ? { activity: null } : {}),
      });
    }
  }, [confirm, patchLocal, player]);

  const moveServing = useCallback((action: Transfer) => {
    if (pending.current) return;
    if (shared.current) {
      pending.current = crypto.getRandomValues(new Uint32Array(3)).join("-");
      send({ ...action, transferId: pending.current });
      return;
    }

    const result = transfer(action, settings, player.current, player.current);
    if (!result) return;
    setSettings(result.settings);
    updateProfile({
      heldItem: result.heldItem, portionsLeft: result.portionsLeft,
      ...(action.type === "take_order" && { order: null }),
    });
  }, [player, send, settings, updateProfile]);

  return {
    settings, slides, applySlide, resetSettings, disconnectServings, receiveServing, moveServing, pending,
    recoveringServing: !shared.current && !!pending.current, abandonServing,
  };
}

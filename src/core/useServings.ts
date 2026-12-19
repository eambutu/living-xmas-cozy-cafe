import { useCallback, useRef, useState, type RefObject } from "react";
import type { ClientMessage, PlayerState, ProfilePatch, ServerMessage } from "../../party/protocol";
import { initialSettings, transfer, type Settings, type Transfer } from "../../party/servings";

type ServingMessage = Extract<ServerMessage, { type: "serving_changed" | "serving_denied" }>;

export function useServings(
  player: RefObject<PlayerState>,
  patchLocal: (patch: Partial<PlayerState>) => void,
  updateProfile: (patch: ProfilePatch) => void,
  send: (msg: ClientMessage) => void,
) {
  const [settings, setSettings] = useState(initialSettings);
  const shared = useRef(false);
  const pending = useRef(false);

  const resetSettings = useCallback((snapshot?: Settings) => {
    shared.current = !!snapshot;
    pending.current = false;
    setSettings(snapshot ?? initialSettings());
  }, []);

  const receiveServing = useCallback((msg: ServingMessage) => {
    if (msg.type === "serving_denied") {
      pending.current = false;
      return;
    }
    setSettings(msg.settings);
    const { id, order } = player.current;
    if (msg.collected?.owner === id && order?.id === msg.collected.id) patchLocal({ order: null });
    if (msg.guestId === id && msg.heldItem !== undefined) {
      pending.current = false;
      patchLocal({ heldItem: msg.heldItem, portionsLeft: msg.portionsLeft });
    }
  }, [patchLocal, player]);

  const moveServing = useCallback((action: Transfer) => {
    if (pending.current) return;
    if (shared.current) {
      pending.current = true;
      send(action);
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

  return { settings, resetSettings, receiveServing, moveServing, pending };
}

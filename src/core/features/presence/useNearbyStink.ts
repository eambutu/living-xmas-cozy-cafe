import { useEffect, useReducer } from "react";
import type { PlayerState, Vec3 } from "@/sdk/types";
import { useRoomTransport } from "../../transport/RoomTransportContext";
import { useModeration } from "../moderation/ModerationProvider";

const STINK_RADIUS = 2;

export function useNearbyStink([x, , z]: Vec3, others: Record<string, PlayerState>, hideWisps: boolean) {
  const { serverNow } = useRoomTransport();
  const { isBlocked } = useModeration();
  const [tick, wake] = useReducer((n: number) => n + 1, 0);
  let firstWisp = Infinity;
  if (!hideWisps) {
    for (const id in others) {
      const guest = others[id];
      if (guest.wispsAt === undefined || guest.wispsAt >= firstWisp) continue;
      if (Math.hypot(guest.position[0] - x, guest.position[2] - z) <= STINK_RADIUS && !isBlocked(guest)) {
        firstWisp = guest.wispsAt;
      }
    }
  }

  // Two stationary guests can cross the wisp threshold without a presence update.
  const reacting = firstWisp <= serverNow();
  useEffect(() => {
    if (reacting || !Number.isFinite(firstWisp)) return;
    const timer = window.setTimeout(wake, Math.ceil(firstWisp - serverNow()));
    return () => window.clearTimeout(timer);
  }, [firstWisp, reacting, serverNow, tick]);
  return reacting;
}

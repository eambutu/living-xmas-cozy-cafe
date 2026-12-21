import { useEffect, useMemo, useState } from "react";
import { CAT_HALF_MS, CAT_INVITE_MS, catTrip, type CatVisit } from "../../party/cafe-cat";
import { seatRoute, type Floor } from "./floor";
import { useWorldContext } from "./WorldContext";
import type { Vec3 } from "@/sdk/types";

export function useCatClock(enabled: boolean, serverNow: () => number, local: boolean) {
  // A solo visit starts with a nap. Switch to room time on welcome.
  const now = useMemo(() => {
    if (!local) return serverNow;
    const origin = performance.now();
    return () => performance.now() - origin;
  }, [local, serverNow]);
  const [start, setStart] = useState<number | null>(null);
  useEffect(() => {
    if (!enabled) {
      setStart(null);
      return;
    }
    // Recheck after clock corrections and background-tab throttling.
    const sync = () => setStart(catTrip(now()));
    sync();
    const timer = setInterval(sync, 250);
    return () => clearInterval(timer);
  }, [enabled, now]);
  return { now, start };
}

const perches = ["window-2", "tea-left", "oak-back-0", "hearth-right"];
export const aisle: Vec3 = [-7.2, 0, 7.05];

export function catRoute(floor: Floor, start: number, seatId?: string) {
  const round = Math.floor(start / (2 * CAT_HALF_MS));
  const fallback = perches[round % perches.length];
  const seat = floor.seats.find(s => s.id === seatId) ?? floor.seats.find(s => s.id === fallback);
  const path = seat && seatRoute(aisle, seat, floor);
  if (!seat || !path) return null;
  // Convert the player's pop stack to a distance-indexed, reversible walk.
  let previous = aisle;
  let length = 0;
  const steps = path.reverse().map(point => {
    length += Math.hypot(point[0] - previous[0], point[2] - previous[2]);
    previous = point;
    return { point, distance: length };
  });
  return { steps, length, seat, aisle };
}

export function useCafeCat() {
  const { catClock, floor, selfPlayer, players, roomState, setNamespaceState } = useWorldContext();
  const { now, start } = catClock;
  const visit = roomState["cafe-cat"]?.visit as CatVisit | undefined;
  const destination = visit?.start === start ? visit.seatId : undefined;
  const seated = selfPlayer.seatId;
  useEffect(() => {
    if (start === null || !seated || destination || now() - start >= CAT_INVITE_MS) return;
    // Only the server chooses a seat online. Offline the local lap is the only one.
    setNamespaceState("cafe-cat", "visit", { start, seatId: seated });
  }, [destination, now, seated, setNamespaceState, start]);
  const route = useMemo(() => start === null ? null : catRoute(floor, start, destination),
    [destination, floor, start]);
  const lap = !!route && Object.values(players).some(player => player.seatId === route.seat.id);
  return { ...catClock, route, lap };
}

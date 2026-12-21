export const CAT_HALF_MS = 45_000;
export const CAT_INVITE_MS = 9_000;
export type CatVisit = { start: number; seatId: string };

/** UTC anchors the same outing for everyone, including mid-trip arrivals. */
export function catTrip(now: number) {
  const elapsed = now % (2 * CAT_HALF_MS);
  return elapsed < CAT_HALF_MS ? null : now - elapsed + CAT_HALF_MS;
}

// Pick once while Cinnamon explores the nook. Keep the destination
// even if the guest gets up so she never teleports to a different chair.
export function chooseVisit(
  now: number, previous: CatVisit | undefined, guests: Iterable<{ seatId?: string | null }>,
): CatVisit | null {
  const start = catTrip(now);
  if (start === null || now - start >= CAT_INVITE_MS || previous?.start === start) return null;
  const seats = Array.from(guests, guest => guest.seatId).filter((id): id is string => !!id).sort();
  if (!seats.length) return null;
  const round = Math.floor(start / (2 * CAT_HALF_MS));
  return { start, seatId: seats[round % seats.length] };
}

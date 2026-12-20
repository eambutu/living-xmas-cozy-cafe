import type { PlayerState, Vec3 } from "./protocol";

export interface BaristaClaim {
  playerId: string;
  playerName: string;
}

// Matches the bar counter's own rule: the staff side lies behind the
// counter at [3.94, 0, -3.7], inside the tavern's back wall.
export function atWorkstation([x, , z]: Vec3) {
  return x > 0.94 && x <= 6.8 && z < -4.45 && z >= -5.8;
}

// A holder who left or stepped away no longer keeps the counter.
export function baristaOnDuty(holder: string | null, players: ReadonlyMap<string, PlayerState>) {
  const player = holder ? players.get(holder) : undefined;
  return player && !player.away ? player : undefined;
}

// Like the candle lighter, a guest can only claim a free counter from
// behind it, and only the holder can step down.
export function changeBarista(
  holder: string | null,
  sender: string,
  claim: boolean,
  players: ReadonlyMap<string, PlayerState>,
): string | null {
  if (!claim) return holder === sender ? null : holder;
  const guest = players.get(sender);
  if (!guest || guest.away || !atWorkstation(guest.position) || baristaOnDuty(holder, players)) return holder;
  return sender;
}

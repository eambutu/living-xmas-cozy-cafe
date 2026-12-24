import type { Order, PlayerState } from "../../party/protocol";

function sameOrder(a: Order | null | undefined, b: Order | null | undefined): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return (
    a.id === b.id &&
    a.source === b.source &&
    a.item === b.item &&
    a.phase === b.phase &&
    !!a.direct === !!b.direct &&
    a.stationId === b.stationId &&
    a.handoff?.baristaId === b.handoff?.baristaId &&
    a.handoff?.startedAt === b.handoff?.startedAt
  );
}

export function reconcileAuthoritativePlayer(
  local: PlayerState,
  authoritative: PlayerState,
  { snapshot = false, preserveHeldItem = false } = {},
): Partial<PlayerState> | null {
  const patch: Partial<PlayerState> = {};
  if (local.snowball !== authoritative.snowball) patch.snowball = authoritative.snowball;
  if (local.snowballMeltsAt !== authoritative.snowballMeltsAt) {
    patch.snowballMeltsAt = authoritative.snowballMeltsAt;
  }
  if (!sameOrder(local.order, authoritative.order)) patch.order = authoritative.order ?? null;

  const item = authoritative.heldItem ?? null;
  const portions = item ? authoritative.portionsLeft : undefined;
  // A late echo of the final sip must not put an empty cup back in the paw.
  const finishedEcho = !snapshot && !local.heldItem && portions === 0;
  if (!preserveHeldItem && !finishedEcho) {
    if (item !== local.heldItem) {
      patch.heldItem = item;
      patch.portionsLeft = portions;
      if (item) patch.activity = null;
    } else if (portions !== local.portionsLeft && (
      snapshot || !item || (portions ?? Infinity) < (local.portionsLeft ?? Infinity)
    )) {
      // Only snapshots can rewind a predicted bite on the same item.
      patch.portionsLeft = portions;
    }
  }
  return Object.keys(patch).length ? patch : null;
}

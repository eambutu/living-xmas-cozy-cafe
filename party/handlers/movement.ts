import type { RoomContext, RoomFeatureHandler } from "../dispatch";
import { newStride, stride, type Stride } from "../movement";
import { isActivity } from "../protocol/activities";
import type { Vec3 } from "../protocol/common";
import type { PlayerState } from "../protocol/presence";
import { KEY_RE, sanitizeVec3 } from "../storage";
import type { ActivitiesHandler } from "./activities";
import type { ServingsHandler } from "./servings";

export interface MovementHandler extends RoomFeatureHandler {
  initStride: (id: string) => void;
}

export function createMovementHandler(deps: {
  servings: ServingsHandler;
  activities: ActivitiesHandler;
}): MovementHandler {
  const { servings, activities } = deps;
  const strides = new Map<string, Stride & { timer?: ReturnType<typeof setTimeout> }>();

  // Cap reported motion at walking speed. A longer jump is caught up once
  // the guest could have walked it, so other guests still see them arrive.
  function walk(ctx: RoomContext, player: PlayerState, target: Vec3): Vec3 {
    let state = strides.get(player.id);
    if (!state) {
      state = newStride(Date.now());
      strides.set(player.id, state);
    }
    if (state.timer) clearTimeout(state.timer);
    state.timer = undefined;
    const { position, waitMs } = stride(player.position, target, state, Date.now(), Boolean(player.sprinting));
    if (waitMs) {
      state.timer = setTimeout(() => {
        const current = ctx.players.get(player.id);
        if (!current) return;
        current.position = walk(ctx, current, target);
        servings.onPlayerMoved(ctx, current);
        ctx.relayPlayer(current.id, false);
      }, waitMs);
    }
    return position;
  }

  return {
    name: "movement",
    types: ["move", "set_gait"],
    initStride(id) {
      const walkTimer = strides.get(id)?.timer;
      if (walkTimer) clearTimeout(walkTimer);
      strides.set(id, newStride(Date.now()));
    },
    onClose(_ctx, connId) {
      const walkTimer = strides.get(connId)?.timer;
      if (walkTimer) clearTimeout(walkTimer);
      strides.delete(connId);
    },
    handle(ctx, sender, msg) {
      if (msg.type === "set_gait") {
        const player = ctx.players.get(sender.id);
        if (!player || (msg.gait !== "walk" && msg.gait !== "skate") || player.gait === msg.gait) {
          return;
        }
        player.gait = msg.gait;
        player.coasting = undefined;
        ctx.relayPlayer(sender.id, false);
        return;
      }

      if (msg.type !== "move") return;
      const existing = ctx.players.get(sender.id);
      if (!existing) return;
      // No await between testing and claiming a seat. Keeping its ID on
      // the occupant releases the seat on movement or disconnect.
      if (msg.seatId != null) {
        if (typeof msg.seatId !== "string" || !KEY_RE.test(msg.seatId)) return;
        for (const player of ctx.players.values()) {
          if (player.id !== sender.id && player.seatId === msg.seatId) {
            ctx.send(sender, {
              type: "error",
              code: "SEAT_TAKEN",
              message: "Someone just sat here.",
              seatId: msg.seatId,
            });
            return;
          }
        }
      }
      const nextSeatId = msg.seatId ?? null;
      const sameSeat = nextSeatId !== null && existing.seatId === nextSeatId;
      // Match the local movement path. Seated glances use "look", while a
      // same-seat reconnect/reclaim keeps the guest's chosen activity only
      // while the seat's workspace rules still hold at the updated position.
      if (!sameSeat) existing.activity = null;
      // A jump can be overwritten by a walk before the next relay. Keep
      // the boundary on the player, not just on the outgoing frame.
      existing.walking = typeof msg.walking === "boolean"
        ? msg.walking && !existing.seatId && msg.seatId == null
        : undefined;
      if (!existing.walking) existing.walkEpoch = (existing.walkEpoch ?? 0) + 1;
      existing.coasting = existing.walking && existing.gait === "skate" && msg.coasting === true
        ? true
        : undefined;
      existing.sprinting = existing.walking && msg.sprinting === true
        ? true
        : undefined;
      existing.seatId = nextSeatId;
      existing.position = walk(ctx, existing, sanitizeVec3(msg.position, existing.position));
      existing.rotationY = Number.isFinite(msg.rotationY)
        ? msg.rotationY
        : existing.rotationY;
      servings.onPlayerMoved(ctx, existing);
      let clearedWorkspace = false;
      if (sameSeat && existing.activity && !activities.canKeepActivity(existing)) {
        existing.activity = null;
        clearedWorkspace = true;
      }
      if (nextSeatId && msg.activity && isActivity(msg.activity) && (existing.activity ?? null) !== msg.activity) {
        if (activities.applyActivity(ctx, sender, existing, msg.activity, false)) return;
        ctx.relayPlayer(sender.id, true);
        return;
      }
      ctx.relayPlayer(sender.id, clearedWorkspace);
    },
  };
}

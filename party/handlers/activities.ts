import type { RoomConnection, RoomContext, RoomFeatureHandler } from "../dispatch";
import { isActivity, type Activity } from "../protocol/activities";
import type { PlayerState } from "../protocol/presence";
import { prepareActivity } from "../servings";
import type { CandlesHandler } from "./candles";
import type { ServingsHandler } from "./servings";

export interface ActivitiesHandler extends RoomFeatureHandler {
  canKeepActivity: (player: PlayerState) => boolean;
  applyActivity: (
    ctx: RoomContext,
    sender: RoomConnection,
    player: PlayerState,
    activity: Activity | null,
    echoRejection?: boolean,
  ) => boolean;
}

export function createActivitiesHandler(deps: {
  servings: ServingsHandler;
  candles: CandlesHandler;
}): ActivitiesHandler {
  const { servings, candles } = deps;

  function canKeepActivity(player: PlayerState): boolean {
    if (!player.activity) return true;
    return Boolean(prepareActivity(servings.getSettings(), player, player.activity)) &&
      !candles.isHolder(player.id);
  }

  function applyActivity(
    ctx: RoomContext,
    sender: RoomConnection,
    player: PlayerState,
    activity: Activity | null,
    echoRejection = true,
  ): boolean {
    if ((player.activity ?? null) === activity || (activity !== null && !isActivity(activity))) {
      return false;
    }
    if (!ctx.checkEventRateLimit(sender.id)) return false;
    const result = prepareActivity(servings.getSettings(), player, activity);
    if (!result || (activity && candles.isHolder(sender.id))) {
      if (echoRejection && activity !== null) ctx.send(sender, { type: "player_updated", player });
      return false;
    }
    // Reserve the center in the same turn as moving the original dish.
    player.activity = activity;
    if (activity) player.preferredActivity = activity;
    servings.setSettings(ctx, result.settings, Boolean(result.slide));
    ctx.clearPendingRelay(sender.id, true);
    ctx.broadcast({
      type: "player_updated",
      player,
      slide: result.slide && { ...result.slide, settings: servings.getSettings() },
    });
    return true;
  }

  return {
    name: "activities",
    types: ["set_activity"],
    canKeepActivity,
    applyActivity,
    handle(ctx, sender, msg) {
      if (msg.type !== "set_activity") return;
      const player = ctx.players.get(sender.id);
      if (!player || !player.seatId || player.seatId !== msg.seatId) return;
      applyActivity(ctx, sender, player, msg.activity);
    },
  };
}

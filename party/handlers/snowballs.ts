import type { RoomFeatureHandler } from "../dispatch";
import { hasSnowballs, inSnowballRange, SNOWBALL_COOLDOWN_MS } from "../protocol/snowballs";

export function createSnowballsHandler(): RoomFeatureHandler {
  // Separate limits let someone throw back immediately, but not get piled on.
  const protectedUntil = new Map<string, number>();
  return {
    name: "snowballs",
    types: ["throw_snowball"],
    onClose(ctx, id) {
      protectedUntil.delete(id);
      ctx.clearCooldown("snowball:" + id);
    },
    handle(ctx, sender, msg) {
      if (msg.type !== "throw_snowball" || !hasSnowballs(ctx.roomName)) return;
      const player = ctx.players.get(sender.id);
      if (!player || player.away || player.snowballsOff || !ctx.checkEventRateLimit(sender.id)) return;
      const target = ctx.players.get(msg.targetId);
      if (!target || target === player || target.away || target.snowballsOff) return;
      if (!inSnowballRange(player.position, target.position)) return;

      const at = Date.now();
      if (at < (protectedUntil.get(target.id) ?? 0)) return;
      if (!ctx.takeCooldown("snowball:" + sender.id, SNOWBALL_COOLDOWN_MS, at)) return;
      protectedUntil.set(target.id, at + SNOWBALL_COOLDOWN_MS);
      ctx.broadcast({
        type: "snowball", senderId: sender.id, targetId: target.id, from: player.position, at,
      });
    },
  };
}

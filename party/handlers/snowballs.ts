import type { RoomFeatureHandler } from "../dispatch";
import { inSnowballRange, PILE_REACH, SNOWBALL_COOLDOWN_MS, snowballPiles } from "../protocol/snowballs";

export function createSnowballsHandler(): RoomFeatureHandler {
  // Separate limits let someone throw back immediately, but not get piled on.
  const protectedUntil = new Map<string, number>();
  return {
    name: "snowballs",
    types: ["pickup_snowball", "aim_snowball", "drop_snowball", "throw_snowball"],
    onClose(ctx, id) {
      protectedUntil.delete(id);
      ctx.clearCooldown("snowball:" + id);
    },
    handle(ctx, sender, msg) {
      const piles = snowballPiles(ctx.roomName);
      if (!piles.length) return;
      const player = ctx.players.get(sender.id);
      if (!player || player.away || player.snowballsOff || !ctx.checkEventRateLimit(sender.id)) return;
      if (msg.type === "pickup_snowball") {
        const [x, , z] = player.position;
        if (player.snowball || !piles.some(([px, , pz]) => Math.hypot(px - x, pz - z) <= PILE_REACH)) return;
        player.snowball = "held";
        ctx.flushPlayer(sender.id, true);
        return;
      }
      if (!player.snowball) return;
      if (msg.type === "drop_snowball" || msg.type === "aim_snowball") {
        if (msg.type === "aim_snowball" && player.snowball !== "held") return;
        player.snowball = msg.type === "aim_snowball" ? "aiming" : undefined;
        ctx.flushPlayer(sender.id, true);
        return;
      }
      if (msg.type !== "throw_snowball" || player.snowball !== "aiming") return;
      const target = ctx.players.get(msg.targetId);
      if (!target || target === player || target.away || target.snowballsOff) return;
      if (!inSnowballRange(player.position, target.position)) return;

      const at = Date.now();
      if (at < (protectedUntil.get(target.id) ?? 0)) return;
      if (!ctx.takeCooldown("snowball:" + sender.id, SNOWBALL_COOLDOWN_MS, at)) return;
      protectedUntil.set(target.id, at + SNOWBALL_COOLDOWN_MS);
      player.snowball = undefined;
      ctx.flushPlayer(sender.id, true);
      ctx.broadcast({
        type: "snowball", senderId: sender.id, targetId: target.id, from: player.position, at,
      });
    },
  };
}

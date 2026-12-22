import type { RoomContext, RoomFeatureHandler } from "../dispatch";
import type { PlayerState } from "../protocol/presence";
import {
  inSnowballRange,
  PILE_REACH,
  SNOWBALL_COOLDOWN_MS,
  SNOWBALL_MELT_MS,
  snowballMeltsAt,
  snowballPiles,
} from "../protocol/snowballs";

export interface SnowballsHandler extends RoomFeatureHandler {
  clear(ctx: RoomContext, player: PlayerState): void;
  resolveJoinSnowball(
    ctx: RoomContext,
    id: string,
    previous: PlayerState | undefined,
    rawSnowball: unknown,
    rawRemainingMs: unknown,
    snowballsOff: boolean,
    now: number,
  ): Pick<PlayerState, "snowball" | "snowballMeltsAt">;
}

export function createSnowballsHandler(): SnowballsHandler {
  // Separate limits let someone throw back immediately, but not get piled on.
  const protectedUntil = new Map<string, number>();
  const melts = new Map<string, number>();

  function clear(ctx: RoomContext, player: PlayerState) {
    player.snowball = undefined;
    player.snowballMeltsAt = undefined;
    if (melts.delete(player.id)) ctx.syncAlarms();
  }

  function expire(ctx: RoomContext, player: PlayerState, now: number): boolean {
    if (!player.snowball || player.snowballMeltsAt === undefined || now < player.snowballMeltsAt) {
      return false;
    }
    clear(ctx, player);
    ctx.flushPlayer(player.id, true);
    return true;
  }

  return {
    name: "snowballs",
    types: ["pickup_snowball", "aim_snowball", "drop_snowball", "throw_snowball"],
    clear,
    resolveJoinSnowball(ctx, id, previous, rawSnowball, rawRemainingMs, snowballsOff, now) {
      if (snowballsOff) {
        if (melts.delete(id)) ctx.syncAlarms();
        return {};
      }
      if (previous?.snowball && previous.snowballMeltsAt !== undefined) {
        if (previous.snowballMeltsAt > now) {
          melts.set(id, previous.snowballMeltsAt);
          ctx.syncAlarms();
          return { snowball: previous.snowball, snowballMeltsAt: previous.snowballMeltsAt };
        }
        if (melts.delete(id)) ctx.syncAlarms();
        return {};
      }
      if (rawSnowball !== "held" && rawSnowball !== "aiming") {
        if (melts.delete(id)) ctx.syncAlarms();
        return {};
      }
      const meltsAt = snowballMeltsAt(rawRemainingMs, ctx.roomName, now);
      if (meltsAt === undefined) {
        if (melts.delete(id)) ctx.syncAlarms();
        return {};
      }
      melts.set(id, meltsAt);
      ctx.syncAlarms();
      return { snowball: "held", snowballMeltsAt: meltsAt };
    },
    onRestore(_ctx, conn, state) {
      if (state.player?.snowball && state.player.snowballMeltsAt !== undefined) {
        melts.set(conn.id, state.player.snowballMeltsAt);
      }
    },
    onClose(ctx, id) {
      protectedUntil.delete(id);
      ctx.clearCooldown("snowball:" + id);
      if (melts.delete(id)) ctx.syncAlarms();
    },
    onAlarm(ctx, now) {
      for (const [id, at] of melts) {
        if (at > now) continue;
        melts.delete(id);
        const player = ctx.players.get(id);
        if (player?.snowball) {
          player.snowball = undefined;
          player.snowballMeltsAt = undefined;
          ctx.flushPlayer(id, true);
        }
      }
    },
    nextAlarmAt() {
      let next = Infinity;
      for (const at of melts.values()) {
        if (at < next) next = at;
      }
      return Number.isFinite(next) ? next : undefined;
    },
    handle(ctx, sender, msg) {
      const player = ctx.players.get(sender.id);
      if (!player || player.away || player.snowballsOff || !ctx.checkEventRateLimit(sender.id)) return;
      const now = Date.now();
      if (msg.type === "pickup_snowball") {
        expire(ctx, player, now);
        const piles = snowballPiles(ctx.roomName);
        if (!piles.length) return;
        const [x, , z] = player.position;
        if (player.snowball || !piles.some(([px, , pz]) => Math.hypot(px - x, pz - z) <= PILE_REACH)) return;
        const meltsAt = snowballMeltsAt(SNOWBALL_MELT_MS, ctx.roomName, now)!;
        player.snowball = "held";
        player.snowballMeltsAt = meltsAt;
        melts.set(sender.id, meltsAt);
        ctx.syncAlarms();
        ctx.relayPlayer(sender.id, true);
        return;
      }
      if (!player.snowball || expire(ctx, player, now)) return;
      if (msg.type === "drop_snowball") {
        clear(ctx, player);
        ctx.relayPlayer(sender.id, true);
        return;
      }
      if (msg.type === "aim_snowball") {
        if (player.snowball !== "held") return;
        player.snowball = "aiming";
        ctx.relayPlayer(sender.id, true);
        return;
      }
      if (msg.type !== "throw_snowball" || player.snowball !== "aiming") return;
      const target = ctx.players.get(msg.targetId);
      if (!target || target === player || target.away || target.snowballsOff) return;
      if (!inSnowballRange(player.position, target.position)) return;

      if (now < (protectedUntil.get(target.id) ?? 0)) return;
      if (!ctx.takeCooldown("snowball:" + sender.id, SNOWBALL_COOLDOWN_MS, now)) return;
      protectedUntil.set(target.id, now + SNOWBALL_COOLDOWN_MS);
      clear(ctx, player);
      ctx.flushPlayer(sender.id, true);
      ctx.broadcast({
        type: "snowball", senderId: sender.id, targetId: target.id, from: player.position, at: now,
      });
    },
  };
}

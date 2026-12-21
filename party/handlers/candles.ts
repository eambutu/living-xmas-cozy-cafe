import { changeCandles, initialCandles, type CandleAction } from "../candles";
import type { RoomContext, RoomFeatureHandler } from "../dispatch";

const LIGHTER_IDLE_MS = 120_000;

export interface CandlesHandler extends RoomFeatureHandler {
  isHolder: (id: string) => boolean;
}

export function createCandlesHandler(): CandlesHandler {
  let candles = initialCandles;
  let lighterReturn: number | undefined;

  function handleCandle(
    ctx: RoomContext,
    senderId: string,
    action: CandleAction,
    automatic = false,
  ) {
    const next = changeCandles(candles, senderId, action);
    if (next === candles) return;
    // Limit repeated cycles on one prop across the room. The per-prop
    // cooldown never delays a relight or a return, including disconnects.
    if (action.kind === "blow" || action.kind === "take") {
      const prop = action.kind === "blow" ? action.id : "lighter";
      if (!ctx.takeCooldown(prop)) return;
    }
    if (candles.out !== next.out) void ctx.storage.put("unlit", next.out);
    candles = next;
    const player = ctx.players.get(senderId);
    if (action.kind === "take" && player?.activity) {
      player.activity = null;
      ctx.broadcast({ type: "player_updated", player });
    }
    if (action.kind !== "blow") {
      lighterReturn = next.holder ? Date.now() + LIGHTER_IDLE_MS : undefined;
      ctx.checkpoint(senderId);
      ctx.syncAlarms();
    }
    // Automatic returns update the stand silently, like a welcome snapshot.
    const effect: CandleAction = action.kind === "blow" || action.kind === "light"
      ? { kind: action.kind, id: action.id }
      : { kind: action.kind };
    ctx.broadcast({
      type: "ns_state_updated",
      namespace: "tavern",
      key: "candles",
      senderId,
      value: next,
      candleAction: automatic ? undefined : effect,
    });
  }

  return {
    name: "candles",
    types: ["candle"],
    isHolder: (id) => candles.holder === id,
    async onStart(ctx) {
      if (ctx.roomName === "tavern") {
        const out = await ctx.storage.get<typeof candles.out>("unlit");
        if (out) candles = { holder: null, out };
      }
    },
    onRestore(_ctx, conn, state) {
      if (state.returnAt) {
        candles = { ...candles, holder: conn.id };
        lighterReturn = state.returnAt;
      }
    },
    onCheckpoint(_ctx, id, draft) {
      draft.returnAt = candles.holder === id ? lighterReturn : undefined;
    },
    onWelcome(ctx, _conn, welcome) {
      if (ctx.roomName === "tavern") {
        welcome.roomState.tavern = { ...welcome.roomState.tavern, candles };
      }
    },
    onClose(ctx, connId) {
      if (candles.holder === connId) handleCandle(ctx, connId, { kind: "return" }, true);
    },
    onAlarm(ctx, now) {
      if (candles.holder && lighterReturn && lighterReturn <= now) {
        handleCandle(ctx, candles.holder, { kind: "return" }, true);
      }
    },
    nextAlarmAt: () => lighterReturn,
    handle(ctx, sender, msg) {
      if (msg.type !== "candle") return;
      if (ctx.roomName !== "tavern" || !ctx.players.has(sender.id)) return;
      const wick = msg.action?.kind === "blow" || msg.action?.kind === "light";
      if (!ctx.checkEventRateLimit(sender.id, wick)) return;
      handleCandle(ctx, sender.id, msg.action);
    },
  };
}

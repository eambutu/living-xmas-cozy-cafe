import type { RoomContext, RoomFeatureHandler } from "../dispatch";
import { TENNIS, isTennisSwingAction, leaveTennis, tennisAction, tennisTick, type Tennis } from "../tennis";
import type { NamespaceHookRegistrar } from "./namespace";

const namespace = "tennis";
const key = "match";
const storageKey = "tennis-match";

export function createTennisHandler(hooks: NamespaceHookRegistrar): RoomFeatureHandler {
  let match: Tennis | null = null;

  // Advertise the running referee's capabilities, not the version that saved the match.
  const snapshot = () => match && { ...match, supportsShotTypes: true };

  function update(ctx: RoomContext, next: Tennis | null) {
    if (next === match) return;
    match = next;
    if (next) void ctx.storage.put(storageKey, next);
    else void ctx.storage.delete(storageKey);
    ctx.syncAlarms();
    ctx.broadcast({
      type: "ns_state_updated", namespace, key, value: snapshot(),
      senderId: "server", serverTime: Date.now(),
    });
  }

  hooks.registerNamespaceStateHook({
    namespace,
    beforeRateLimit: (_, __, msg) => msg.key === key ? "handled" : "continue",
  });
  hooks.registerNamespaceEventHook({
    namespace,
    afterSizeCheck(ctx, sender, msg) {
      if (msg.event !== "play") return "continue";
      const player = ctx.players.get(sender.id);
      if (ctx.roomName !== namespace || !player) return "drop";
      const action = (msg.payload as { action?: unknown } | null)?.action;
      if (action === "join" && !ctx.takeCooldown("tennis-join:" + sender.id, 1000)) return "drop";
      if (isTennisSwingAction(action) &&
          !ctx.takeCooldown("tennis-swing:" + sender.id, TENNIS.swingMs)) return "drop";
      update(ctx, tennisAction(match, player, msg.payload, Date.now()));
      return "handled";
    },
  });

  // Inputs run through the shared namespace rate limiter. The referee needs
  // its own durable alarm so an idle room can hibernate between shots.
  return {
    name: namespace, types: [], handle() {},
    async onStart(ctx) {
      if (ctx.roomName !== namespace) return;
      const saved = await ctx.storage.get<Tennis>(storageKey);
      match = saved && saved.sets && saved.games && typeof saved.served === "number" ? saved : null;
    },
    nextAlarmAt: () => match?.deadline,
    onAlarm(ctx, now) {
      if (!match) return;
      let next: Tennis | null = match;
      for (const id of [...match.teams.west, ...match.teams.east]) {
        if (id !== TENNIS.bot && !ctx.players.has(id)) next = leaveTennis(next, id);
      }
      update(ctx, next && tennisTick(next, now));
    },
    onWelcome(ctx, _, welcome) {
      if (ctx.roomName === namespace) welcome.roomState.tennis = { ...welcome.roomState.tennis, match: snapshot() };
    },
    onClose(ctx, id) {
      if (ctx.roomName !== namespace) return;
      ctx.clearCooldown("tennis-join:" + id);
      ctx.clearCooldown("tennis-swing:" + id);
      update(ctx, leaveTennis(match, id));
    },
  };
}

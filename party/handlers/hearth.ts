import type { RoomFeatureHandler } from "../dispatch";
import { initialHearth, stoke } from "../hearth";
import { loadHearth, saveHearth } from "../storage";

export function createHearthHandler(): RoomFeatureHandler {
  let hearth = initialHearth();

  return {
    name: "hearth",
    types: ["stoke"],
    async onStart(ctx) {
      if (ctx.roomName === "tavern") {
        hearth = await loadHearth(ctx.storage, hearth);
      }
    },
    onWelcome(ctx, _conn, welcome) {
      if (ctx.roomName === "tavern") {
        welcome.hearth = hearth;
      }
    },
    async handle(ctx, sender, msg) {
      if (msg.type !== "stoke") return;
      if (ctx.roomName !== "tavern" || !ctx.players.has(sender.id)) return;
      // Check and commit synchronously so simultaneous clicks share a cooldown.
      const next = stoke(hearth, Date.now());
      if (!next) return;
      hearth = next;
      ctx.broadcast({ type: "hearth_stoked", hearth: next, senderId: sender.id }, [sender.id]);
      ctx.send(sender, { type: "hearth_stoked", hearth: next, byYou: true });
      await saveHearth(ctx.storage, next);
    },
  };
}

import type { WorldFeatureHandler } from "../../dispatch";
import type { WorldEvent } from "../../protocol/world";
import { sanitizeMessageBody } from "../../storage";
import { validateStickerBody } from "../stickers";

const CHAT_COOLDOWN_MS = 600;
const DM_INBOX_INTERVAL_MS = 250;
const DM_INBOX_BURST = 4;

export function createDmHandler(): WorldFeatureHandler {
  const dmLimits = new Map<string, { sendAt: number; inboxAt: number }>();

  return {
    name: "dm",
    types: ["dm"],
    onRestore(_ctx, _socket, state) {
      dmLimits.set(state.id, { sendAt: 0, inboxAt: 0 });
    },
    onGuestJoined(_ctx, id) {
      dmLimits.set(id, { sendAt: 0, inboxAt: 0 });
    },
    onGuestRemoved(_ctx, id) {
      dmLimits.delete(id);
    },
    handle(ctx, sender, msg) {
      if (msg.type !== "dm") return;
      const senderId = sender.state?.id;
      if (!senderId) return;
      const { recipientId } = msg;
      if (typeof recipientId !== "string" || recipientId === senderId) return;
      const body = msg.stickerId !== undefined ? validateStickerBody(msg) : sanitizeMessageBody(msg);
      if (!body) return;
      const recipient = ctx.sockets.get(recipientId);
      const now = Date.now();
      const outbox = dmLimits.get(senderId);
      const inbox = dmLimits.get(recipientId);
      const available = recipient?.readyState === WebSocket.OPEN && inbox;
      if (
        !available || !outbox || now < outbox.sendAt ||
        inbox.inboxAt > now + (DM_INBOX_BURST - 1) * DM_INBOX_INTERVAL_MS
      ) {
        const reason = available ? "Wait a moment and try again." : "This guest has left.";
        ctx.send(sender, { type: "dm_failed", recipientId, reason });
        return;
      }
      outbox.sendAt = now + CHAT_COOLDOWN_MS;
      inbox.inboxAt = Math.max(now, inbox.inboxAt) + DM_INBOX_INTERVAL_MS;
      const data = JSON.stringify({
        type: "dm",
        message: { id: crypto.randomUUID(), senderId, recipientId, ...body },
      } satisfies WorldEvent);
      recipient.send(data);
      sender.send(data);
    },
  };
}

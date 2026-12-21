import type { WorldFeatureHandler } from "../../dispatch";
import { TAP_COOLDOWN_MS } from "../../protocol/common";
import type { WorldEvent } from "../../protocol/world";

export function createShoulderTapHandler(): WorldFeatureHandler {
  const nextTapAt = new Map<string, number>();

  return {
    name: "shoulder-tap",
    types: ["shoulder_tap"],
    onGuestRemoved(_ctx, id) {
      nextTapAt.delete("send:" + id);
      nextTapAt.delete("receive:" + id);
    },
    handle(ctx, sender, msg) {
      if (msg.type !== "shoulder_tap") return;
      const senderId = sender.state?.id;
      if (!senderId) return;
      const { recipientId } = msg;
      const guest = ctx.guests.get(senderId);
      const target = ctx.guests.get(recipientId);
      if (!guest || !target?.away || senderId === recipientId) return;
      const now = Date.now();
      // Limit both ends, even if several guests tap the same person at once.
      const outbox = "send:" + senderId;
      const inbox = "receive:" + recipientId;
      if (now < (nextTapAt.get(outbox) ?? 0) || now < (nextTapAt.get(inbox) ?? 0)) return;
      nextTapAt.set(outbox, now + TAP_COOLDOWN_MS);
      nextTapAt.set(inbox, now + TAP_COOLDOWN_MS);

      // The sender sees the acknowledgement even when tapping across rooms.
      const data = JSON.stringify({
        type: "shoulder_tap",
        senderId,
        senderName: guest.name,
        recipientId,
      } satisfies WorldEvent);
      for (const [id, peer] of ctx.sockets) {
        if (id !== senderId && ctx.guests.get(id)?.roomSlug !== target.roomSlug) continue;
        if (peer.readyState === WebSocket.OPEN) peer.send(data);
      }
    },
  };
}

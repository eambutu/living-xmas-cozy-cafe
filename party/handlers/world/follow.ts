import type { WorldFeatureHandler } from "../../dispatch";

const FOLLOW_COOLDOWN_MS = 500;

export function createFollowHandler(): WorldFeatureHandler {
  const following = new Map<string, string>();
  const nextFollowAt = new Map<string, number>();

  return {
    name: "follow",
    types: ["follow"],
    onRestore(_ctx, _socket, state) {
      if (state.following) following.set(state.id, state.following);
    },
    onGuestRemoved(ctx, id, state) {
      nextFollowAt.delete(id);
      const departing = state?.guest;
      const followed = state?.following;
      following.delete(id);
      if (followed) {
        const target = ctx.sockets.get(followed);
        if (target) {
          ctx.send(target, {
            type: "follower",
            followerId: id,
            followerName: departing?.name ?? "",
            active: false,
          });
        }
      }
      for (const [followerId, targetId] of following) {
        if (targetId !== id) continue;
        following.delete(followerId);
        const follower = ctx.sockets.get(followerId);
        if (follower?.state) follower.setState({ ...follower.state, following: undefined });
      }
    },
    handle(ctx, sender, msg) {
      if (msg.type !== "follow") return;
      const senderId = sender.state?.id;
      if (!senderId) return;
      const { targetId } = msg;
      const guest = ctx.guests.get(senderId);
      if (!guest) return;
      if (targetId !== null && (typeof targetId !== "string" || targetId === senderId || !ctx.guests.has(targetId))) {
        return;
      }
      const previous = following.get(senderId) ?? null;
      if (previous === targetId) return;
      if (targetId !== null) {
        const now = Date.now();
        if (now < (nextFollowAt.get(senderId) ?? 0)) return;
        nextFollowAt.set(senderId, now + FOLLOW_COOLDOWN_MS);
      }
      const socket = ctx.sockets.get(senderId);
      if (socket?.state) socket.setState({ ...socket.state, following: targetId ?? undefined });
      if (previous) {
        const oldTarget = ctx.sockets.get(previous);
        if (oldTarget) {
          ctx.send(oldTarget, {
            type: "follower",
            followerId: senderId,
            followerName: guest.name,
            active: false,
          });
        }
      }
      if (targetId) {
        following.set(senderId, targetId);
        const target = ctx.sockets.get(targetId);
        if (target) {
          ctx.send(target, {
            type: "follower",
            followerId: senderId,
            followerName: guest.name,
            active: true,
          });
        }
      } else {
        following.delete(senderId);
      }
    },
  };
}

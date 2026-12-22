import type { WorldConnection, WorldContext, WorldFeatureHandler } from "../../dispatch";
import { ROOM_JOIN_TIMEOUT_MS } from "../../protocol/common";
import { KICKED_CLOSE_CODE, KICKED_CLOSE_REASON } from "../../protocol/moderation";
import type { WorldGuest, WorldTicket } from "../../protocol/world";
import { KEY_RE, KNOWN_ROOMS } from "../../storage";

export interface DirectoryHandler extends WorldFeatureHandler {
  expireSwitches: (ctx: WorldContext) => Promise<void> | void;
  roomClosed: (ctx: WorldContext, token: string, switching: boolean) => Promise<void> | void;
}

export function createDirectoryHandler(): DirectoryHandler {
  let nextSwitchDeadline: number | undefined;

  function expireSwitches(ctx: WorldContext) {
    let next = Infinity;
    for (const socket of ctx.sockets.values()) {
      const deadline = socket.state?.closeAt;
      if (!deadline) continue;
      if (deadline <= Date.now()) {
        ctx.removeGuest(socket);
        socket.close(4003, "Room connection ended");
      } else {
        next = Math.min(next, deadline);
      }
    }
    nextSwitchDeadline = Number.isFinite(next) ? next : undefined;
    ctx.syncAlarms();
  }

  async function syncProfile(ctx: WorldContext, socket: WorldConnection, ticket: WorldTicket) {
    const { roomSlug, playerId, token } = ticket;
    if (
      typeof roomSlug !== "string" || !KNOWN_ROOMS.has(roomSlug) ||
      typeof playerId !== "string" || !KEY_RE.test(playerId) ||
      typeof token !== "string" || token.length !== 36
    ) {
      return;
    }
    // Coalesce rapid appearance changes without dropping the final edit.
    const now = Date.now();
    const state = socket.state;
    if (state && now < state.nextSync) {
      if (!state.pending) {
        setTimeout(() => {
          if (socket.state?.pending && socket.readyState === WebSocket.OPEN) {
            void syncProfile(ctx, socket, socket.state.pending);
          }
        }, state.nextSync - now);
      }
      socket.setState({ ...state, pending: { type: "presence", playerId, roomSlug, token } });
      return;
    }
    // Only the room can vouch for a player. A later room switch or close
    // supersedes a lookup that's still in flight.
    const id = state?.id || crypto.randomUUID();
    const revision = (state?.revision ?? 0) + 1;
    socket.setState({ ...state, id, revision, nextSync: now + 300, pending: undefined, checking: token });
    const profile = await ctx.getRoomProfile(roomSlug, playerId, token);
    if (!profile || socket.state?.revision !== revision || socket.readyState !== WebSocket.OPEN) return;
    if (
      ctx.isKicked?.(
        profile.visitorId,
        socket.state?.hasClientIp !== false ? socket.state?.ipHash : undefined,
      )
    ) {
      ctx.removeGuest(socket);
      socket.close(KICKED_CLOSE_CODE, KICKED_CLOSE_REASON);
      if (ctx.kickRoomPlayer) {
        try {
          await ctx.kickRoomPlayer(roomSlug, playerId, token);
        } catch {
          // Ignore if the room socket already closed.
        }
      }
      return;
    }
    // Claim the verified room connection atomically after the RPC. Two
    // concurrent registrations must never get separate IDs for one visit.
    for (const peer of ctx.sockets.values()) {
      if (peer !== socket && peer.state?.token === token) {
        socket.close(4001, "Room connection already listed");
        return;
      }
    }
    const guest: WorldGuest = { id, roomSlug, playerId, ...profile };
    const current = socket.state;
    socket.setState({
      ...current,
      token,
      guest,
      checking: undefined,
      closeAt: current.token === token ? current.closeAt : undefined,
    });
    if (current.closeAt && current.token !== token) void expireSwitches(ctx);
    const existing = ctx.guests.get(id);
    if (existing && JSON.stringify(existing) === JSON.stringify(guest)) return;
    ctx.guests.set(id, guest);
    ctx.publish({ type: "present", guest });
    if (!ctx.sockets.has(id)) {
      ctx.sockets.set(id, socket);
      ctx.send(socket, {
        type: "directory",
        selfId: id,
        guests: [...ctx.guests.values()],
      });
      ctx.onGuestJoined(id, socket);
    } else if (existing?.roomSlug !== guest.roomSlug || existing?.visitorId !== guest.visitorId) {
      ctx.onGuestUpdated(id, socket);
    }
  }

  return {
    name: "directory",
    types: ["presence"],
    allowUnauthenticated: true,
    nextAlarmAt() {
      return nextSwitchDeadline;
    },
    async onStart(ctx) {
      expireSwitches(ctx);
    },
    onAlarm(ctx) {
      nextSwitchDeadline = undefined;
      expireSwitches(ctx);
    },
    expireSwitches,
    roomClosed(ctx, token, switching) {
      for (const socket of ctx.getConnections()) {
        const state = socket.state;
        if (state?.token === token) {
          // A verified destination replaces the token and cancels this deadline.
          socket.setState({ ...state, closeAt: Date.now() + (switching ? ROOM_JOIN_TIMEOUT_MS : 0) });
        } else if (state?.checking === token) {
          socket.setState({ ...state, revision: state.revision + 1, checking: undefined });
        }
      }
      return expireSwitches(ctx);
    },
    handle(ctx, sender, msg) {
      if (msg.type !== "presence") return;
      return syncProfile(ctx, sender, msg);
    },
  };
}

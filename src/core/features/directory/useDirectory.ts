import { useCallback, useEffect, useRef, useState } from "react";
import PartySocket from "partysocket";
import { KICKED_CLOSE_CODE, SOCKET_BACKOFF } from "../../../../party/protocol";
import type {
  DirectMessage,
  MessageBody,
  ModerationWorldEvent,
  ModerationWorldRequest,
  WorldEvent,
  WorldGuest,
  WorldRequest,
  WorldTicket,
} from "../../../../party/protocol";
import type { BlockTarget } from "../moderation/blockList";
import type { usePings } from "../notifications/usePings";

interface Entry extends WorldGuest {
  tappedAt?: number;
  sentTapAt?: number;
  followingYou?: boolean;
  messages: DirectMessage[];
  unread: boolean;
  error?: string;
}

function entry(guest: WorldGuest): Entry {
  return { ...guest, messages: [], unread: false };
}

function send(socket: PartySocket, request: WorldRequest) {
  socket.send(JSON.stringify(request));
}

export function useDirectory(
  host: string, ticket: WorldTicket | null,
  ping: ReturnType<typeof usePings>["ping"], notice: ReturnType<typeof usePings>["notice"],
  isBlockedRef?: React.RefObject<(target: BlockTarget) => boolean>,
  onCommunityMutes?: (visitorIds: readonly string[], selfVisitorId?: string) => void,
  onModActionResult?: (result: Extract<ModerationWorldEvent, { type: "mod_action_result" }>) => void,
) {
  const socket = useRef<PartySocket | null>(null);
  const [selfId, setSelfId] = useState<string>();
  const [guests, setGuests] = useState<Entry[]>([]);
  const enabled = !!ticket;
  const latest = useRef<WorldTicket | null>(null);
  const pendingModeration = useRef<Map<string, ModerationWorldRequest>>(new Map());

  // Publish only profile, presence and room changes, never movement or room chat.
  useEffect(() => {
    latest.current = ticket;
    if (ticket && socket.current?.readyState === WebSocket.OPEN) send(socket.current, ticket);
  }, [ticket]);

  useEffect(() => {
    if (!enabled) return;
    const world = new PartySocket({ ...SOCKET_BACKOFF, host, party: "world-server", room: "lobby" });
    socket.current = world;
    let me: string | undefined;
    let meVisitorId: string | undefined;
    // DMs carry only IDs. Keep names and guest identities in wire order even if a profile
    // update and a DM arrive before React commits the guest list.
    const names = new Map<string, string>();
    const guestIndex = new Map<string, WorldGuest>();
    const recentDMs = new Set<string>();
    const toastedFollowers = new Set<string>();
    const isGuestBlocked = (id: string) => {
      const check = isBlockedRef?.current;
      if (!check) return false;
      const guest = guestIndex.get(id);
      return check(guest ?? id);
    };
    function clear() {
      me = undefined;
      meVisitorId = undefined;
      names.clear();
      guestIndex.clear();
      toastedFollowers.clear();
      setSelfId(undefined);
      setGuests([]);
    }
    world.addEventListener("open", () => {
      if (socket.current === world && latest.current) send(world, latest.current);
    });
    world.addEventListener("close", (event) => {
      if (socket.current !== world) return;
      clear();
      if (event.code === KICKED_CLOSE_CODE) {
        world.close(1000);
        notice("You were removed from the café by a maintainer. Please wait a few minutes before rejoining.");
      }
    });
    world.addEventListener("message", (event) => {
      if (socket.current !== world) return;
      const update: WorldEvent = JSON.parse(event.data);
      switch (update.type) {
        case "directory":
          me = update.selfId;
          meVisitorId = update.guests.find((guest) => guest.id === me)?.visitorId;
          names.clear();
          guestIndex.clear();
          for (const guest of update.guests) {
            names.set(guest.id, guest.name);
            guestIndex.set(guest.id, guest);
          }
          setSelfId(me);
          setGuests(update.guests.map(entry));
          if (Array.isArray(update.communityMuted)) {
            onCommunityMutes?.(update.communityMuted, meVisitorId);
          }
          if (pendingModeration.current.size > 0 && world.readyState === WebSocket.OPEN) {
            for (const queued of pendingModeration.current.values()) {
              send(world, queued);
            }
            pendingModeration.current.clear();
          }
          break;
        case "present":
          if (update.guest.id === me && update.guest.visitorId) {
            meVisitorId = update.guest.visitorId;
          }
          names.set(update.guest.id, update.guest.name);
          guestIndex.set(update.guest.id, update.guest);
          setGuests((list) => list.some((g) => g.id === update.guest.id)
            ? list.map((g) => g.id === update.guest.id ? { ...g, ...update.guest } : g)
            : [...list, entry(update.guest)]);
          break;
        case "community_mutes":
          onCommunityMutes?.(update.visitorIds, meVisitorId);
          break;
        case "mod_action_result":
          onModActionResult?.(update);
          break;
        case "left":
          names.delete(update.id);
          guestIndex.delete(update.id);
          setGuests((list) => list.filter((guest) => guest.id !== update.id));
          break;
        case "shoulder_tap": {
          if (update.senderId !== me && isGuestBlocked(update.senderId)) break;
          const tappedAt = Date.now();
          if (update.recipientId === me) ping("tap", update.senderName);
          setGuests((list) => list.map((g) => g.id !== update.recipientId ? g : {
            ...g, tappedAt, sentTapAt: update.senderId === me ? tappedAt : g.sentTapAt,
          }));
          break;
        }
        case "follower":
          if (update.followerId !== me && isGuestBlocked(update.followerId)) break;
          if (update.active && !toastedFollowers.has(update.followerId)) {
            toastedFollowers.add(update.followerId);
            notice(`${update.followerName} is following you`);
          }
          setGuests((list) => list.map((g) => g.id === update.followerId ? { ...g, followingYou: update.active } : g));
          break;
        case "dm": {
          const { message } = update;
          if (recentDMs.has(message.id)) break;
          recentDMs.add(message.id);
          if (recentDMs.size > 50) recentDMs.delete(recentDMs.values().next().value!);
          const incoming = message.recipientId === me;
          const peer = incoming ? message.senderId : message.recipientId;
          if (incoming && isGuestBlocked(peer)) break;
          if (incoming) ping("dm", names.get(peer) ?? "a guest");
          setGuests((list) => list.map((guest) => guest.id !== peer ? guest : {
            ...guest, messages: [...guest.messages.slice(-49), message],
            unread: incoming || guest.unread, error: incoming ? guest.error : undefined,
          }));
          break;
        }
        case "dm_failed":
          setGuests((list) => list.map((g) => g.id === update.recipientId ? { ...g, error: update.reason } : g));
          break;
      }
    });
    const onPageHide = () => {
      if (socket.current === world) world.close(1000);
    };
    window.addEventListener("pagehide", onPageHide);
    return () => {
      window.removeEventListener("pagehide", onPageHide);
      socket.current = null;
      world.close();
      clear();
    };
  }, [enabled, host, ping, notice, isBlockedRef, onCommunityMutes, onModActionResult]);

  const markRead = useCallback((id: string) => {
    setGuests((list) => list.map((g) => g.id === id ? { ...g, unread: false } : g));
  }, []);

  const setFollowing = useCallback((targetId: string | null) => {
    if (socket.current?.readyState !== WebSocket.OPEN) return;
    send(socket.current, { type: "follow", targetId });
  }, []);

  const sendModeration = useCallback((request: ModerationWorldRequest) => {
    const queueKey =
      request.type === "mod_action"
        ? `mod:${request.action}:${request.visitorId}:${request.guestId ?? ""}`
        : `block:${request.visitorId}`;
    if (socket.current?.readyState === WebSocket.OPEN) {
      pendingModeration.current.delete(queueKey);
      send(socket.current, request);
      return;
    }
    if (pendingModeration.current.size >= 50 && !pendingModeration.current.has(queueKey)) {
      const oldestKey = pendingModeration.current.keys().next().value;
      if (oldestKey) pendingModeration.current.delete(oldestKey);
    }
    pendingModeration.current.set(queueKey, request);
  }, []);

  function sendDM(recipientId: string, body: MessageBody) {
    if (socket.current?.readyState !== WebSocket.OPEN) return;
    send(socket.current, { type: "dm", recipientId, ...body });
  }

  function tap(recipientId: string) {
    if (socket.current?.readyState !== WebSocket.OPEN) return;
    send(socket.current, { type: "shoulder_tap", recipientId });
  }

  return { selfId, guests, markRead, sendDM, tap, setFollowing, sendModeration };
}

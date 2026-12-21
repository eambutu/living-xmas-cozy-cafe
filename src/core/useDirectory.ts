import { useCallback, useEffect, useRef, useState } from "react";
import PartySocket from "partysocket";
import { SOCKET_BACKOFF } from "../../party/protocol";
import type { DirectMessage, MessageBody, WorldEvent, WorldGuest, WorldRequest, WorldTicket } from "../../party/protocol";
import type { useTavernAudio } from "./useTavernAudio";
import type { usePings } from "./usePings";
import type { Notify } from "./useBrowserNotifications";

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
  host: string, ticket: WorldTicket | null, sounds: ReturnType<typeof useTavernAudio>,
  ping: ReturnType<typeof usePings>["ping"], notice: ReturnType<typeof usePings>["notice"], notify: Notify,
) {
  const socket = useRef<PartySocket | null>(null);
  const [selfId, setSelfId] = useState<string>();
  const [guests, setGuests] = useState<Entry[]>([]);
  const enabled = !!ticket;
  const latest = useRef<WorldTicket | null>(null);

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
    // DMs carry only IDs. Keep names in wire order even if a profile
    // update and a DM arrive before React commits the guest list.
    const names = new Map<string, string>();
    const toastedFollowers = new Set<string>();
    function clear() {
      me = undefined;
      names.clear();
      toastedFollowers.clear();
      setSelfId(undefined);
      setGuests([]);
    }
    world.addEventListener("open", () => {
      if (socket.current === world && latest.current) send(world, latest.current);
    });
    world.addEventListener("close", () => {
      if (socket.current === world) clear();
    });
    world.addEventListener("message", (event) => {
      if (socket.current !== world) return;
      const update: WorldEvent = JSON.parse(event.data);
      switch (update.type) {
        case "directory":
          me = update.selfId;
          names.clear();
          for (const guest of update.guests) names.set(guest.id, guest.name);
          setSelfId(me);
          setGuests(update.guests.map(entry));
          break;
        case "present":
          names.set(update.guest.id, update.guest.name);
          setGuests((list) => list.some((g) => g.id === update.guest.id)
            ? list.map((g) => g.id === update.guest.id ? { ...g, ...update.guest } : g)
            : [...list, entry(update.guest)]);
          break;
        case "left":
          names.delete(update.id);
          setGuests((list) => list.filter((guest) => guest.id !== update.id));
          break;
        case "shoulder_tap": {
          const tappedAt = Date.now();
          if (update.recipientId === me) ping("tap", update.senderName);
          setGuests((list) => list.map((g) => g.id !== update.recipientId ? g : {
            ...g, tappedAt, sentTapAt: update.senderId === me ? tappedAt : g.sentTapAt,
          }));
          break;
        }
        case "follower":
          if (update.active && !toastedFollowers.has(update.followerId)) {
            toastedFollowers.add(update.followerId);
            notice(`${update.followerName} is following you`);
          }
          setGuests((list) => list.map((g) => g.id === update.followerId ? { ...g, followingYou: update.active } : g));
          break;
        case "dm": {
          const { message } = update;
          const incoming = message.recipientId === me;
          const peer = incoming ? message.senderId : message.recipientId;
          if (incoming) {
            sounds.current?.play("dm");
            notify("dm", `DM from ${names.get(peer) ?? "a guest"}`);
          }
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
  }, [enabled, host, sounds, ping, notice, notify]);

  const markRead = useCallback((id: string) => {
    setGuests((list) => list.map((g) => g.id === id ? { ...g, unread: false } : g));
  }, []);

  const setFollowing = useCallback((targetId: string | null) => {
    if (socket.current?.readyState !== WebSocket.OPEN) return;
    send(socket.current, { type: "follow", targetId });
  }, []);

  function sendDM(recipientId: string, body: MessageBody) {
    if (socket.current?.readyState !== WebSocket.OPEN) return;
    send(socket.current, { type: "dm", recipientId, ...body });
  }

  function tap(recipientId: string) {
    if (socket.current?.readyState !== WebSocket.OPEN) return;
    send(socket.current, { type: "shoulder_tap", recipientId });
  }

  return { selfId, guests, markRead, sendDM, tap, setFollowing };
}

import { useCallback, useEffect, useRef, useState } from "react";
import PartySocket from "partysocket";
import type { DirectMessage, PlayerState, WorldEvent, WorldGuest, WorldRequest } from "../../party/protocol";
import type { useTavernAudio } from "./useTavernAudio";

interface Entry extends WorldGuest {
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
  host: string, enabled: boolean, roomSlug: string, player: PlayerState, sounds: ReturnType<typeof useTavernAudio>,
) {
  const socket = useRef<PartySocket | null>(null);
  const [selfId, setSelfId] = useState<string>();
  const [guests, setGuests] = useState<Entry[]>([]);
  const { id: playerId, name, avatarId, color, hatColor } = player;
  const profile = useRef<WorldRequest | null>(null);

  // Publish only appearance and room changes, never movement or room chat.
  useEffect(() => {
    if (!enabled || playerId === "local-guest") return;
    profile.current = { type: "presence", guest: { roomSlug, playerId, name, avatarId, color, hatColor } };
    if (socket.current?.readyState === WebSocket.OPEN) send(socket.current, profile.current);
  }, [enabled, roomSlug, playerId, name, avatarId, color, hatColor]);

  useEffect(() => {
    if (!enabled) return;
    const world = new PartySocket({ host, party: "world-server", room: "lobby" });
    socket.current = world;
    let me: string | undefined;
    function clear() {
      me = undefined;
      setSelfId(undefined);
      setGuests([]);
    }
    world.addEventListener("open", () => {
      if (socket.current === world && profile.current) send(world, profile.current);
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
          setSelfId(me);
          setGuests(update.guests.map(entry));
          break;
        case "present":
          setGuests((list) => list.some((g) => g.id === update.guest.id)
            ? list.map((g) => g.id === update.guest.id ? { ...g, ...update.guest } : g)
            : [...list, entry(update.guest)]);
          break;
        case "left":
          setGuests((list) => list.filter((guest) => guest.id !== update.id));
          break;
        case "dm": {
          const { message } = update;
          const incoming = message.recipientId === me;
          const peer = incoming ? message.senderId : message.recipientId;
          if (incoming) sounds.current?.play("chat");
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
    return () => {
      socket.current = null;
      world.close();
      clear();
    };
  }, [enabled, host, sounds]);

  const markRead = useCallback((id: string) => {
    setGuests((list) => list.map((g) => g.id === id ? { ...g, unread: false } : g));
  }, []);

  function sendDM(recipientId: string, text: string) {
    if (socket.current?.readyState !== WebSocket.OPEN) return;
    send(socket.current, { type: "dm", recipientId, text });
  }

  return { selfId, guests, markRead, sendDM };
}

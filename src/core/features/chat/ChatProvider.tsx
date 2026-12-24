"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
} from "react";
import type { SpatialChatMessage, Vec3 } from "../../../../party/protocol";
import { removeGuestReactions, setChatReaction, type ChatEmoji } from "../../../../party/protocol/chat";
import { isStickerId, stickerLabels, type StickerId } from "../../../../party/stickers";
import type { SpatialChatEntry } from "@/sdk/types";
import { useRoomTransport } from "../../transport/RoomTransportContext";
import { useModeration } from "../moderation/ModerationProvider";
import { useNotifications } from "../notifications/NotificationsProvider";
import { usePresence } from "../presence/PresenceProvider";

const HEARING_RADIUS = 12;
const FULL_CLARITY_RADIUS = 5;
const AUDIBILITY_THRESHOLD = 0.05;

function chatClarity(distance: number) {
  const fade = (distance - FULL_CLARITY_RADIUS) / (HEARING_RADIUS - FULL_CLARITY_RADIUS);
  return Math.max(0, Math.min(1, 1 - fade));
}

function distance3D(a: Vec3, b: Vec3): number {
  const dx = a[0] - b[0];
  const dy = a[1] - b[1];
  const dz = a[2] - b[2];
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

export interface ChatContextValue {
  spatialChat: SpatialChatEntry[];
  latestBubbleByPlayer: Record<string, SpatialChatEntry>;
  hearingRadius: number;
  nowTick: number;
  sendChat: (message: string | { stickerId: StickerId }) => void;
  reactToChat: (messageId: string, emoji: ChatEmoji | null) => void;
}

const ChatContext = createContext<ChatContextValue | null>(null);

export function useChat(): ChatContextValue {
  const ctx = useContext(ChatContext);
  if (!ctx) {
    throw new Error("useChat must be used inside <ChatProvider>");
  }
  return ctx;
}

export function ChatProvider({ children }: { children: React.ReactNode }) {
  const {
    room,
    send: sendSocket,
    subscribeMessage,
    subscribeClose,
    subscribeRoomEnter,
  } = useRoomTransport();
  const { ping, notify } = useNotifications();
  const { isBlocked, isBlockedRef } = useModeration();
  const {
    selfId,
    selfPlayer,
    localPlayer,
    players,
    presentRef,
    tutorial: { complete },
    roomReady,
  } = usePresence();

  const [rawChat, setRawChat] = useState<SpatialChatMessage[]>([]);

  useLayoutEffect(() => {
    return subscribeRoomEnter(() => {
      setRawChat([]);
    });
  }, [subscribeRoomEnter]);

  useEffect(() => {
    if (!roomReady || !room) return;
    let welcomed = false;
    let recentIds = new Set<string>();

    const unsubClose = subscribeClose((wasWelcomed) => {
      if (wasWelcomed) welcomed = false;
    });

    const unsubWelcome = subscribeMessage("welcome", (msg) => {
      if (msg.recentChat.length > 0) {
        recentIds = new Set();
        const history = msg.recentChat.filter(({ id }) => {
          if (recentIds.has(id)) return false;
          recentIds.add(id);
          return true;
        });
        setRawChat(history);
      } else {
        setRawChat((prev) => {
          let changed = false;
          const next = prev.map((m) => {
            if (!m.reactions) return m;
            const entries = Object.entries(m.reactions).filter(([reactorId]) =>
              Object.hasOwn(msg.players, reactorId),
            );
            if (entries.length === Object.keys(m.reactions).length) return m;
            changed = true;
            return { ...m, reactions: entries.length > 0 ? Object.fromEntries(entries) : undefined };
          });
          return changed ? next : prev;
        });
      }
      welcomed = true;
    });

    const unsubChat = subscribeMessage("chat", (msg) => {
      const message = msg.message;
      if (recentIds.has(message.id)) return;
      recentIds.add(message.id);
      if (recentIds.size > 30) recentIds.delete(recentIds.values().next().value!);
      const listener = localPlayer.current;
      const sender = presentRef.current.get(message.senderId);
      const senderBlocked =
        message.senderId !== listener.id &&
        (isBlockedRef.current({ visitorId: message.senderVisitorId, id: message.senderId }) ||
          isBlockedRef.current(sender));
      if (senderBlocked) return;
      const speaker = sender?.position ?? message.position;
      const audible = chatClarity(distance3D(listener.position, speaker)) > AUDIBILITY_THRESHOLD;
      if (message.kind === "action" && message.senderId !== listener.id && !audible) return;
      if (welcomed && message.senderId !== listener.id && message.kind !== "action") {
        if (message.mentionedIds?.includes(listener.id)) ping("mention", message.senderName);
        else if (audible) {
          ping("chat", message.senderName);
          const content = message.stickerId ? stickerLabels[message.stickerId] : message.text;
          const snippet = Array.from(content.replace(/\s+/g, " ").trim());
          const preview = snippet.length > 64 ? snippet.slice(0, 63).join("") + "…" : snippet.join("");
          notify("room", `${message.senderName}: ${preview}`);
        }
      }
      setRawChat((prev) => [...prev.slice(-29), message]);
    });

    const unsubReaction = subscribeMessage("chat_reaction", ({ messageId, reactions }) => {
      setRawChat((prev) => prev.map((m) => m.id === messageId ? { ...m, reactions } : m));
    });
    const unsubLeft = subscribeMessage("player_left", ({ id }) => {
      setRawChat((prev) => removeGuestReactions(prev, id));
    });

    return () => {
      unsubClose();
      unsubWelcome();
      unsubChat();
      unsubReaction();
      unsubLeft();
    };
  }, [roomReady, room, subscribeClose, subscribeMessage, localPlayer, presentRef, ping, notify, isBlockedRef]);

  const sendChat = useCallback(
    (message: string | { stickerId: StickerId }) => {
      const body =
        typeof message === "string"
          ? { text: message.trim().slice(0, 180) }
          : { stickerId: message.stickerId };
      if (!body.text && !isStickerId(body.stickerId)) return;
      complete("greet");
      if (!sendSocket({ type: "chat", ...body })) {
        // Offline / solo fallback so spatial chat works locally even without PartyKit
        const localMsg: SpatialChatMessage = {
          id: `local-${Date.now()}`,
          senderId: selfId,
          senderName: selfPlayer.name,
          ...body,
          position: [...selfPlayer.position] as Vec3,
          timestamp: Date.now(),
        };
        setRawChat((prev) => [...prev.slice(-29), localMsg]);
      }
    },
    [selfId, selfPlayer.name, selfPlayer.position, sendSocket, complete],
  );

  const reactToChat = useCallback((messageId: string, emoji: ChatEmoji | null) => {
    if (!messageId.startsWith("local-")) {
      sendSocket({ type: "chat_reaction", messageId, emoji });
      return;
    }
    setRawChat((prev) => prev.map((m) => m.id === messageId
      ? { ...m, reactions: setChatReaction(m.reactions, selfId, emoji) }
      : m));
  }, [sendSocket, selfId]);

  // Annotate chat with 3D spatial distance & clarity, hiding blocked guests and their reactions.
  const spatialChat: SpatialChatEntry[] = useMemo(() => {
    return rawChat
      .filter((m) => {
        if (m.senderId === selfId) return true;
        if (isBlocked({ visitorId: m.senderVisitorId, id: m.senderId })) return false;
        if (isBlocked(players[m.senderId])) return false;
        return true;
      })
      .map((m) => {
        const senderPos = players[m.senderId]?.position ?? m.position;
        const dist = distance3D(selfPlayer.position, senderPos);
        let reactions = m.reactions;
        if (reactions) {
          const entries = Object.entries(reactions).filter(
            ([reactorId]) => reactorId === selfId || !isBlocked(players[reactorId] ?? reactorId),
          );
          reactions = entries.length === Object.keys(reactions).length
            ? reactions
            : entries.length > 0
              ? Object.fromEntries(entries)
              : undefined;
        }
        return {
          ...m,
          reactions,
          distance: dist,
          clarity: m.mentionedIds?.includes(selfId) ? 1 : chatClarity(dist),
        };
      })
      .filter((m) => m.clarity > AUDIBILITY_THRESHOLD || m.senderId === selfId);
  }, [rawChat, players, selfPlayer.position, selfId, isBlocked]);

  // Latest bubble per player (expires after 8s)
  const [nowTick, setNowTick] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const latestBubbleByPlayer = useMemo(() => {
    const map: Record<string, SpatialChatEntry> = {};
    for (const entry of spatialChat) {
      if (entry.kind !== "action" && nowTick - entry.timestamp < 8000) {
        map[entry.senderId] = entry;
      }
    }
    return map;
  }, [spatialChat, nowTick]);

  const value = useMemo<ChatContextValue>(
    () => ({
      spatialChat,
      latestBubbleByPlayer,
      hearingRadius: HEARING_RADIUS,
      nowTick,
      sendChat,
      reactToChat,
    }),
    [spatialChat, latestBubbleByPlayer, nowTick, sendChat, reactToChat],
  );

  return <ChatContext.Provider value={value}>{children}</ChatContext.Provider>;
}
